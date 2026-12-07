import SwiftUI
import TallyCore
import TallySync
import TallyUI

// MARK: - root

/// What the app is when it launches: ready, or a problem worth explaining (no backend configured, database cannot open).
public enum AppBoot {
    case ready(AppModel)
    case problem(title: String, detail: String)

    @MainActor public static func make(bundle: Bundle = .main) -> AppBoot {
        switch AppConfig.load(bundle) {
        case .notConfigured:
            return .problem(title: "Sync is not set up", detail: "Put VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in the .env file at the root of the repository, run  npm run ios:config  and build again. See ios/README.md.")
        case .invalid(let why): return .problem(title: "The sync settings are not valid", detail: why)
        case .ready(let config):
            do { return .ready(try AppModel(config: config)) }
            catch { return .problem(title: "Tally can't open its local database", detail: "\(error)") }
        }
    }
}

public struct RootView: View {
    let boot: AppBoot
    public init(boot: AppBoot) { self.boot = boot }
    public var body: some View {
        switch boot {
        case .problem(let title, let detail): ProblemView(title: title, detail: detail)
        case .ready(let model): ReadyRoot(model: model)
        }
    }
}

struct ProblemView: View {
    let title: String, detail: String
    var body: some View {
        ContentUnavailableView { Label(title, systemImage: "exclamationmark.triangle") } description: { Text(detail) }.padding()
    }
}

struct ReadyRoot: View {
    @ObservedObject var model: AppModel
    @Environment(\.scenePhase) private var scenePhase
    var body: some View {
        Group {
            switch model.phase {
            case .starting: ProgressView("Opening…")
            case .signedOut: SignInView(model: model)
            case .ready: ProjectListView(model: model)
            }
        }
        .task { await model.start() }
        .onChange(of: scenePhase) { _, p in if p == .active { Task { await model.becameActive() } } }
        .alert("Tally", isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) { Button("OK", role: .cancel) {} } message: { Text(model.notice ?? "") }
    }
}

// MARK: - sign in

struct SignInView: View {
    @ObservedObject var model: AppModel
    @State private var email = ""
    @State private var code = ""
    @State private var sentTo: String?
    @State private var busy = false
    @State private var error: String?
    @FocusState private var focus: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if let sent = sentTo {
                        Text("We emailed a code to **\(sent)**. Enter it here.")
                        TextField("Code", text: $code)
                            #if os(iOS)
                            .keyboardType(.numberPad).textContentType(.oneTimeCode)
                            #endif
                            .focused($focus).submitLabel(.go).onSubmit(verify)
                    } else {
                        Text("Sign in to see your projects on this phone. We email you a one-time code; there is no password.")
                        TextField("Email", text: $email)
                            #if os(iOS)
                            .keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                            #endif
                            .focused($focus).submitLabel(.send).onSubmit(send)
                    }
                }
                if let error { Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red).accessibilityAddTraits(.isStaticText) } }
                Section {
                    if sentTo == nil {
                        Button(busy ? "Sending…" : "Email me a code", action: send).disabled(busy || email.trimmingCharacters(in: .whitespaces).isEmpty)
                    } else {
                        Button(busy ? "Checking…" : "Sign in", action: verify).disabled(busy || code.trimmingCharacters(in: .whitespaces).count < 4)
                        Button("Send a new code") { sendAgain() }.disabled(busy)
                        Button("Use another email", role: .cancel) { sentTo = nil; code = ""; error = nil }
                    }
                }
            }
            .navigationTitle("Tally")
            .onAppear { focus = true }
        }
    }

    private func send() {
        guard !busy else { return }
        run { try await model.sendCode(email: email); sentTo = email.trimmingCharacters(in: .whitespaces); code = ""; focus = true }
    }
    private func sendAgain() { if let e = sentTo { run { try await model.sendCode(email: e) } } }
    private func verify() {
        guard !busy, let e = sentTo else { return }
        run { try await model.verifyCode(email: e, code: code) }
    }
    private func run(_ work: @escaping () async throws -> Void) {
        busy = true; error = nil
        Task { @MainActor in
            do { try await work() } catch { self.error = (error as? AuthError)?.message ?? error.localizedDescription }
            busy = false
        }
    }
}

// MARK: - projects

struct ProjectListView: View {
    @ObservedObject var model: AppModel
    @State private var showAccount = false

    var body: some View {
        NavigationStack {
            let nodes = model.workspace.projectNodes(of: nil)
            Group {
                if nodes.isEmpty {
                    ContentUnavailableView("No projects yet", systemImage: "tray", description: Text("Create projects in the web or Mac app. They appear here after they sync. Pull down to refresh."))
                } else {
                    List(nodes) { node in
                        NavigationLink(value: node.id) { ProjectRow(node: node) }
                    }
                }
            }
            .navigationTitle("Projects")
            .navigationDestination(for: String.self) { id in ProjectView(model: model, projectId: id) }
            .refreshable { await model.sync() }
            .toolbar { ToolbarItem(placement: .primaryAction) { Button { showAccount = true } label: { SyncPill(status: SyncSummary(model.status)) } } }
            .sheet(isPresented: $showAccount) { AccountView(model: model) }
        }
    }
}

struct ProjectRow: View {
    let node: ProjectNode
    var body: some View {
        HStack(spacing: 12) {
            ProgressRing(counts: node.counts, tint: Color(hex: node.project.color) ?? .accentColor)
            VStack(alignment: .leading, spacing: 2) {
                Text(node.project.name).font(.headline)
                if !node.project.shortDescription.isEmpty { Text(node.project.shortDescription).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
            }
            Spacer()
            CountsLabel(counts: node.counts)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - one project

struct ProjectView: View {
    @ObservedObject var model: AppModel
    let projectId: String
    enum Tab: String, CaseIterable { case tasks = "Tasks", dashboard = "Dashboard" }
    @State private var tab = Tab.tasks
    @State private var addTarget: AddTarget?

    struct AddTarget: Identifiable { let id = UUID(); let parentId: String?; let parentTitle: String? }

    var body: some View {
        let ws = model.workspace
        VStack(spacing: 0) {
            if let project = ws.projects[projectId] {
                Picker("View", selection: $tab) { ForEach(Tab.allCases, id: \.self) { Text($0.rawValue) } }.pickerStyle(.segmented).padding([.horizontal, .top])
                switch tab {
                case .tasks: TaskOutline(model: model, project: project) { addTarget = $0 }
                case .dashboard: DashboardView(model: model, project: project)
                }
            } else {
                ContentUnavailableView("This project is gone", systemImage: "questionmark.folder", description: Text("It was deleted on another device."))
            }
        }
        .navigationTitle(ws.projects[projectId]?.name ?? "Project")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .primaryAction) { Button { addTarget = AddTarget(parentId: nil, parentTitle: nil) } label: { Label("Add task", systemImage: "plus") } }
        }
        .sheet(item: $addTarget) { t in QuickAddSheet(model: model, projectId: projectId, target: t) }
        .refreshable { await model.sync() }
        .overlay(alignment: .bottom) {
            if let offer = model.undoOffer { UndoBar(message: offer.message, undo: { Task { await model.undo() } }, dismiss: { model.dismissUndo() }) }
        }
        .animation(.default, value: model.undoOffer)
    }
}

struct TaskOutline: View {
    @ObservedObject var model: AppModel
    let project: Project
    let addSubtask: (ProjectView.AddTarget) -> Void

    var body: some View {
        let ws = model.workspace
        let subs = ws.projectNodes(of: project.id), tasks = ws.taskOutline(project: project.id)
        List {
            if !subs.isEmpty {
                Section("Subprojects") { ForEach(subs) { n in NavigationLink(value: n.id) { ProjectRow(node: n) } } }
            }
            Section(subs.isEmpty ? "" : "Tasks") {
                if tasks.isEmpty { Text("No tasks yet. Tap + to add one.").foregroundStyle(.secondary) }
                OutlineRows(nodes: tasks, model: model, addSubtask: addSubtask)
            }
        }
    }
}

/// The task tree. Recursive rows with a disclosure arrow on every group.
struct OutlineRows: View {
    let nodes: [TaskNode]
    @ObservedObject var model: AppModel
    let addSubtask: (ProjectView.AddTarget) -> Void

    var body: some View {
        ForEach(nodes) { node in
            if let kids = node.children {
                DisclosureGroup { OutlineRows(nodes: kids, model: model, addSubtask: addSubtask) } label: { row(node) }
            } else { row(node) }
        }
    }
    private func row(_ node: TaskNode) -> some View {
        TaskRowView(node: node, today: model.today, toggle: { Task { await model.toggle(node.id) } })
            .swipeActions(edge: .trailing) { Button { addSubtask(.init(parentId: node.id, parentTitle: node.task.title)) } label: { Label("Subtask", systemImage: "text.badge.plus") }.tint(.indigo) }
            .contextMenu { Button { addSubtask(.init(parentId: node.id, parentTitle: node.task.title)) } label: { Label("Add subtask", systemImage: "text.badge.plus") } }
    }
}

struct TaskRowView: View {
    let node: TaskNode
    let today: String
    let toggle: () -> Void

    private var complete: Bool { node.counts.total > 0 && node.counts.done == node.counts.total }
    private var isGroup: Bool { node.children != nil }
    private var icon: String { complete ? "checkmark.circle.fill" : (isGroup && node.counts.done > 0) ? "circle.lefthalf.filled" : "circle" }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Button(action: toggle) {
                Image(systemName: icon).font(.title3).foregroundStyle(complete ? Color.green : Color.secondary).frame(width: 32, height: 32)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isGroup ? (complete ? "Reopen all tasks in \(node.task.title)" : "Tick all tasks in \(node.task.title)") : (complete ? "Mark \(node.task.title) not done" : "Mark \(node.task.title) done"))
            .accessibilityValue(complete ? "Done" : isGroup ? "\(node.counts.done) of \(node.counts.total) done" : "Not done")
            VStack(alignment: .leading, spacing: 3) {
                Text(node.task.title).strikethrough(complete && !isGroup).foregroundStyle(complete && !isGroup ? .secondary : .primary)
                if !node.task.shortDescription.isEmpty { Text(node.task.shortDescription).font(.footnote).foregroundStyle(.secondary).lineLimit(2) }
                if let due = node.task.dueDate, !complete { DueChip(due: due, today: today) }
            }
            Spacer(minLength: 4)
            if isGroup { CountsLabel(counts: node.counts) }
        }
        .padding(.vertical, 2)
    }
}

// MARK: - dashboard

struct DashboardView: View {
    @ObservedObject var model: AppModel
    let project: Project
    var body: some View {
        let m = model.workspace.metrics(project: project.id, today: model.today)
        List {
            Section {
                HStack(spacing: 20) {
                    ProgressRing(counts: m.counts, size: 96, line: 10, tint: Color(hex: project.color) ?? .accentColor)
                    VStack(alignment: .leading, spacing: 6) {
                        Text("\(m.counts.done) of \(m.counts.total) done").font(.title3.bold())
                        Text("\(m.counts.remaining) remaining").foregroundStyle(.secondary)
                    }
                }.padding(.vertical, 6)
                LabeledContent("Overdue") { Text("\(m.overdue.count)").foregroundStyle(m.overdue.isEmpty ? Color.secondary : Color.red).bold() }
                LabeledContent("Due in the next 7 days") { Text("\(m.dueSoon.count)").bold() }
            }
            if !m.overdue.isEmpty { Section("Overdue") { ForEach(m.overdue) { t in dueRow(t) } } }
            if !m.dueSoon.isEmpty { Section("Due soon") { ForEach(m.dueSoon) { t in dueRow(t) } } }
            if !m.sections.isEmpty {
                Section("Progress by section") {
                    ForEach(m.sections, id: \.task.id) { s in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack { Text(s.task.title); Spacer(); CountsLabel(counts: s.counts) }
                            ProgressView(value: s.counts.fraction).tint(s.counts.done == s.counts.total ? .green : .accentColor)
                        }
                        .accessibilityElement(children: .combine).accessibilityValue("\(s.counts.done) of \(s.counts.total) done")
                    }
                }
            }
        }
    }
    private func dueRow(_ t: TaskItem) -> some View {
        HStack { Text(t.title); Spacer(); if let d = t.dueDate { DueChip(due: d, today: model.today) } }
    }
}

// MARK: - quick add

struct QuickAddSheet: View {
    @ObservedObject var model: AppModel
    let projectId: String
    let target: ProjectView.AddTarget
    @State private var title = ""
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section(target.parentTitle.map { "Subtask of “\($0)”" } ?? "New task") {
                    TextField("What needs doing?", text: $title).focused($focused).submitLabel(.done).onSubmit(add)
                }
            }
            .navigationTitle("Quick add")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Add", action: add).disabled(title.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium])
    }
    private func add() {
        let t = title
        guard !t.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        Task { await model.addTask(projectId: projectId, parentId: target.parentId, title: t) }
        dismiss()
    }
}

// MARK: - account & sync

struct AccountView: View {
    @ObservedObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var confirmSignOut = false

    var body: some View {
        let s = SyncSummary(model.status)
        NavigationStack {
            Form {
                Section("Account") { LabeledContent("Signed in as", value: model.session?.email ?? model.session?.userId ?? "—") }
                Section("Sync") {
                    LabeledContent("Status") { SyncPill(status: s) }
                    LabeledContent("Waiting to upload", value: "\(model.status.pending)")
                    LabeledContent("Last synced", value: model.status.lastSyncAt.flatMap(Self.display) ?? "never")
                    if model.status.rejected > 0 { Label("\(model.status.rejected) item\(model.status.rejected == 1 ? "" : "s") could not be saved to the cloud. They stay on this phone.", systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                    if let e = model.status.error { Text(e).font(.footnote).foregroundStyle(.secondary) }
                    Button("Sync now") { Task { await model.sync() } }.disabled(model.status.state == .syncing)
                }
                Section { Button("Sign out", role: .destructive) { confirmSignOut = true } } footer: { Text("Signing out removes this account's data from the phone. It stays in the cloud.") }
            }
            .navigationTitle("Account & sync")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .confirmationDialog(model.status.pending > 0 ? "\(model.status.pending) change\(model.status.pending == 1 ? "" : "s") have not been uploaded and will be lost." : "Sign out of Tally?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button(model.status.pending > 0 ? "Sign out and discard them" : "Sign out", role: .destructive) { Task { await model.signOut(); dismiss() } }
                Button("Cancel", role: .cancel) {}
            }
        }
    }
    private static func display(_ iso: String) -> String? {
        guard let ms = Iso.parseMillis(iso) else { return nil }
        return Date(timeIntervalSince1970: Double(ms) / 1000).formatted(date: .abbreviated, time: .shortened)
    }
}
