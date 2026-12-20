import SwiftUI
import PaceCore
import PaceUI

extension View {
    /// Applies the person's light / dark / automatic choice (also inside sheets, which are presented separately).
    func themed(_ model: AppModel) -> some View { preferredColorScheme(model.theme.colorScheme) }
}

// MARK: - theme

/// The theme button: Automatic, Light or Dark.
struct ThemeMenu: View {
    @ObservedObject var model: AppModel
    var body: some View {
        Menu {
            Picker("Theme", selection: $model.theme) {
                ForEach(ThemeChoice.allCases) { Label($0.label, systemImage: $0.icon).tag($0) }
            }
        } label: { Image(systemName: model.theme.icon) }
        .accessibilityLabel("Theme")
        .accessibilityValue(model.theme.label)
    }
}

// MARK: - project form

enum ProjectFormTarget: Identifiable {
    case new(parent: String?)
    case edit(String)
    var id: String { switch self { case .new(let p): return "new-\(p ?? "top")"; case .edit(let id): return "edit-\(id)" } }
}

/// Create a project (or subproject), or edit one: name, descriptions, priority, colour, due date, status, where it lives.
struct ProjectFormSheet: View {
    @ObservedObject var model: AppModel
    let target: ProjectFormTarget
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var shortDescription = ""
    @State private var longDescription = ""
    @State private var priority = 0
    @State private var color: String?
    @State private var hasDue = false
    @State private var due = Date()
    @State private var status = ProjectStatus.active
    @State private var parent = ""                    // "" = top level
    @State private var error: String?
    @State private var busy = false
    @State private var confirmDelete = false
    @State private var loaded = false

    private var editingId: String? { if case .edit(let id) = target { return id }; return nil }
    private var title: String { editingId == nil ? (parent.isEmpty ? "New project" : "New subproject") : "Edit project" }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $name)
                    TextField("Short description", text: $shortDescription)
                }
                Section("About") {
                    TextEditor(text: $longDescription).frame(minHeight: 96).accessibilityLabel("Long description")
                }
                Section {
                    Picker("Priority", selection: $priority) {
                        Text("None").tag(0); Text("! Low").tag(1); Text("!! Medium").tag(2); Text("!!! High").tag(3)
                    }
                    ColourPicker(selection: $color, canMatchParent: !parent.isEmpty, parentColor: parentColor)
                    Toggle("Due date", isOn: $hasDue.animation())
                    if hasDue { DatePicker("Due", selection: $due, displayedComponents: .date) }
                }
                Section("Where it lives") {
                    Picker("Inside", selection: $parent) {
                        Text("Nothing (top level)").tag("")
                        ForEach(model.workspace.projectOutline(excludingTree: editingId), id: \.project.id) { row in
                            Text(String(repeating: "   ", count: row.depth) + row.project.name).tag(row.project.id)
                        }
                    }
                    if editingId != nil {
                        Picker("Status", selection: $status) {
                            Text("Active").tag(ProjectStatus.active); Text("Paused").tag(ProjectStatus.paused); Text("Archived").tag(ProjectStatus.archived)
                        }
                    }
                }
                if let error { Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
                if let id = editingId {
                    Section {
                        Button("Delete project", role: .destructive) { confirmDelete = true }
                    } footer: { Text("Deletes “\(model.workspace.projects[id]?.name ?? "this project")”, its subprojects and every task in them. You can undo it right after.") }
                }
            }
            .navigationTitle(title)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(editingId == nil ? "Create" : "Save") { save() }.disabled(busy || name.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
            .confirmationDialog("Delete this project and everything in it?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { if let id = editingId { Task { await model.deleteProject(id); dismiss() } } }
                Button("Cancel", role: .cancel) {}
            }
            .onAppear(perform: load)
        }
        .themed(model)
    }

    private var parentColor: Color? {
        guard !parent.isEmpty else { return nil }
        return Color(hex: model.workspace.color(ofProject: parent))
    }

    private func load() {
        guard !loaded else { return }; loaded = true
        switch target {
        case .new(let p): parent = p ?? ""; color = p == nil ? ProjectColor.palette[0] : nil        // a subproject starts as a shade of its parent
        case .edit(let id):
            guard let p = model.workspace.projects[id] else { return }
            name = p.name; shortDescription = p.shortDescription; longDescription = p.longDescription; priority = p.priority
            color = p.color; status = p.status; parent = p.parentId ?? ""
            if let d = DayText.date(p.dueDate) { hasDue = true; due = d }
        }
    }

    private func save() {
        busy = true; error = nil
        let dueText = hasDue ? DayText.string(due) : nil
        Task { @MainActor in
            defer { busy = false }
            switch target {
            case .new:
                if await model.createProject(name: name, shortDescription: shortDescription, longDescription: longDescription, color: color, priority: priority, dueDate: dueText, parentId: parent.isEmpty ? nil : parent) != nil { dismiss() }
            case .edit(let id):
                let patch = ProjectPatch(name: name, shortDescription: shortDescription, longDescription: longDescription, status: status, color: .some(color), priority: priority, dueDate: .some(dueText))
                if await model.editProject(id, patch, newParent: .some(parent.isEmpty ? nil : parent)) { dismiss() }
            }
            if let n = model.notice { error = n; model.notice = nil }        // shown here: an alert behind this sheet would not be seen
        }
    }
}

/// Five colours, or "Match parent" for a subproject.
struct ColourPicker: View {
    @Binding var selection: String?
    let canMatchParent: Bool
    let parentColor: Color?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Colour")
            HStack(spacing: 12) {
                if canMatchParent {
                    Button { selection = nil } label: {
                        Text("Match parent").font(.footnote.weight(selection == nil ? .semibold : .regular))
                            .padding(.horizontal, 10).frame(height: 30)
                            .overlay(Capsule().strokeBorder(selection == nil ? Color.primary : Color.secondary.opacity(0.5), style: StrokeStyle(lineWidth: 1.5, dash: selection == nil ? [] : [4, 3])))
                    }.buttonStyle(.plain).accessibilityAddTraits(selection == nil ? .isSelected : [])
                }
                ForEach(ProjectColor.palette, id: \.self) { hex in
                    Button { selection = hex } label: {
                        Circle().fill(Color(hex: hex) ?? .accentColor).frame(width: 30, height: 30)
                            .overlay { if selection?.lowercased() == hex { Image(systemName: "checkmark").font(.footnote.bold()).foregroundStyle(.white) } }
                    }
                    .buttonStyle(.plain).accessibilityLabel("Colour \(hex)").accessibilityAddTraits(selection?.lowercased() == hex ? .isSelected : [])
                }
            }
        }
        .padding(.vertical, 4)
    }
}

// MARK: - task editor

/// Everything about one task: title, descriptions, priority, due date, tags. Also where a task is deleted.
struct TaskEditorSheet: View {
    @ObservedObject var model: AppModel
    let taskId: String
    @Environment(\.dismiss) private var dismiss

    @State private var title = ""
    @State private var shortDescription = ""
    @State private var details = ""
    @State private var priority = 0
    @State private var hasDue = false
    @State private var due = Date()
    @State private var tags = ""
    @State private var error: String?
    @State private var loaded = false
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $title)
                    TextField("Short description", text: $shortDescription)
                }
                Section("Details") { TextEditor(text: $details).frame(minHeight: 96).accessibilityLabel("Description") }
                Section {
                    Picker("Priority", selection: $priority) { Text("None").tag(0); Text("Low").tag(1); Text("Medium").tag(2); Text("High").tag(3) }
                    Toggle("Due date", isOn: $hasDue.animation())
                    if hasDue { DatePicker("Due", selection: $due, displayedComponents: .date) }
                    TextField("Tags, separated by commas", text: $tags)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                }
                if let error { Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
                Section {
                    Button("Delete task", role: .destructive) { confirmDelete = true }
                } footer: {
                    if model.workspace.isBranch(taskId) { Text("This also deletes its subtasks. You can undo it right after.") }
                }
            }
            .navigationTitle("Edit task")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save", action: save).disabled(title.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
            .confirmationDialog("Delete this task?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { Task { await model.deleteTask(taskId); dismiss() } }
                Button("Cancel", role: .cancel) {}
            }
            .onAppear(perform: load)
        }
        .themed(model)
    }

    private func load() {
        guard !loaded, let t = model.workspace.tasks[taskId] else { return }; loaded = true
        title = t.title; shortDescription = t.shortDescription; details = t.description; priority = t.priority
        tags = t.tags.joined(separator: ", ")
        if let d = DayText.date(t.dueDate) { hasDue = true; due = d }
    }

    private func save() {
        error = nil
        let list = tags.split(separator: ",").map(String.init)
        Task { @MainActor in
            if await model.editTask(taskId, title: title, shortDescription: shortDescription, description: details, dueDate: .some(hasDue ? DayText.string(due) : nil), priority: priority, tags: list) { dismiss() }
            else if let n = model.notice { error = n; model.notice = nil }
        }
    }
}
