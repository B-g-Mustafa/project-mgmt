import Foundation
import SwiftUI
import PaceCore
import PaceSync

/// Everything the screens read and every action they take. One object, main-actor only.
///
///  - edits are saved and queued in ONE transaction before the screen changes, then uploaded after a short pause
///  - edits are applied one at a time (`serial`), so a refresh that lands mid-edit can never overwrite it
///  - signing out wipes this device's copy, and so does signing in as a different account
@MainActor
public final class AppModel: ObservableObject {
    public enum Phase: Equatable { case starting, signedOut, ready }
    public struct UndoOffer: Equatable {
        public let message: String
        let restore: [TaskItem]
        var restoreProjects: [Project] = []
    }

    @Published public private(set) var phase: Phase = .starting
    @Published public private(set) var workspace = Workspace()
    @Published public private(set) var status = SyncStatus()
    @Published public private(set) var session: AuthSession?
    @Published public private(set) var undoOffer: UndoOffer?
    /// A one-line message the user should see once (an error, or why data was removed).
    @Published public var notice: String?
    /// How the app looks: follow the phone, or always light or dark. Remembered between launches.
    @Published public var theme: ThemeChoice { didSet { defaults.set(theme.rawValue, forKey: Self.themeKey) } }
    static let themeKey = "pace.theme"
    private let defaults: UserDefaults

    private let store: LocalStore
    private let auth: SupabaseAuth
    private let engine: SyncEngine
    private let webAuth: WebAuthenticator
    private let clock: @Sendable () -> Date
    private let uploadDelay: TimeInterval
    private let retryDelays: [TimeInterval]
    private var tail: Task<Void, Never> = Task {}
    private var uploadTask: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?
    private var failures = 0

    public init(store: LocalStore, auth: SupabaseAuth, remote: SyncRemote, clock: @escaping @Sendable () -> Date = { Date() },
                uploadDelay: TimeInterval = 0.8, retryDelays: [TimeInterval] = [5, 15, 60, 300], webAuth: WebAuthenticator = SystemWebAuthenticator(), defaults: UserDefaults = .standard) {
        self.defaults = defaults; self.theme = ThemeChoice(rawValue: defaults.string(forKey: Self.themeKey) ?? "") ?? .system
        self.webAuth = webAuth; self.store = store; self.auth = auth; self.clock = clock; self.uploadDelay = uploadDelay; self.retryDelays = retryDelays
        self.engine = SyncEngine(store: store, remote: remote, now: clock)
    }

    /// Production wiring: SQLite file in Application Support, Keychain session, URLSession.
    public convenience init(config: SupabaseConfig, http: HTTPClient = URLSession.shared) throws {
        let dir = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let store = try SQLiteStore(path: dir.appendingPathComponent("pace.db").path)
        let auth = SupabaseAuth(config: config, http: http, store: KeychainSessionStore())
        self.init(store: store, auth: auth, remote: SupabaseRemote(config: config, auth: auth, http: http))
    }

    // ───────────── lifecycle ─────────────
    public func start() async {
        await engine.observe { [weak self] s in Task { @MainActor in self?.status = s } }
        await serial { await self.reload() }
        session = await auth.session
        phase = session == nil ? .signedOut : .ready
        if session != nil { await sync() }
    }

    /// Call when the app returns to the foreground.
    public func becameActive() async { if phase == .ready { await sync() } }

    // ───────────── sign in / out ─────────────
    public func sendCode(email: String) async throws { try await auth.sendCode(email: email) }

    public func verifyCode(email: String, code: String) async throws {
        try await finishSignIn(try await auth.verifyCode(email: email, code: code))
    }

    public func signInWithPassword(email: String, password: String) async throws {
        try await finishSignIn(try await auth.signInWithPassword(email: email, password: password))
    }

    public enum SignUpOutcome: Equatable { case signedIn, confirmEmail }
    /// `.confirmEmail`: the account exists but the project wants the address confirmed first, so the user logs in after that.
    public func signUp(email: String, password: String) async throws -> SignUpOutcome {
        switch try await auth.signUp(email: email, password: password) {
        case .signedIn(let s): try await finishSignIn(s); return .signedIn
        case .confirmEmail: return .confirmEmail
        }
    }

    /// Google, in the system's sign-in sheet. A cancelled sheet throws `AuthError(.cancelled)`: the screen stays as it was.
    public func signInWithGoogle() async throws {
        let request = auth.googleRequest(redirectTo: Self.oauthRedirect)
        let callback = try await webAuth.authenticate(url: request.url, callbackScheme: Self.oauthScheme)
        try await finishSignIn(try await auth.completeOAuth(callback: callback, request: request))
    }

    /// Add this exact address to Redirect URLs in the Supabase dashboard (Authentication → URL Configuration).
    public static let oauthScheme = "pace", oauthRedirect = "pace://auth-callback"

    private func finishSignIn(_ s: AuthSession) async throws {
        if let previous = try await store.getMeta("syncUser"), previous != s.userId {
            await wipeLocal()
            notice = "This device held another account's data. It was removed."
        }
        try await store.setMeta("syncUser", s.userId)
        session = s; phase = .ready
        await sync()
    }

    /// Ends the session and removes this account's data from the device. Anything not yet uploaded is lost: the screen asks first.
    public func signOut() async {
        uploadTask?.cancel(); retryTask?.cancel()
        await auth.signOut()
        await wipeLocal()
        session = nil; phase = .signedOut; undoOffer = nil
    }

    private func wipeLocal() async {
        await serial {
            try? await self.store.clearAll()
            for k in ["syncUser", "cursor.projects", "cursor.tasks", "lastSyncAt"] { try? await self.store.setMeta(k, nil) }
            self.workspace = Workspace()
        }
        await engine.refreshStatus()
    }

    // ───────────── sync ─────────────
    public func sync() async {
        guard phase == .ready else { return }
        let r = await engine.sync()
        if r.changed { await serial { await self.reload() } }
        switch r.error?.kind {
        case nil: failures = 0; retryTask?.cancel()
        case .auth?:
            phase = .signedOut; notice = "Your session ended. Sign in again; nothing on this device was lost."
        case .rejected?: break
        case .offline?, .unavailable?: scheduleRetry()
        }
    }

    /// Edits upload shortly after the last one, so a burst of ticks is one request.
    private func scheduleUpload() {
        uploadTask?.cancel()
        uploadTask = Task { [weak self, uploadDelay] in
            try? await Task.sleep(nanoseconds: UInt64(uploadDelay * 1_000_000_000))
            if !Task.isCancelled { await self?.sync() }
        }
        Task { await engine.refreshStatus() }
    }

    private func scheduleRetry() {
        retryTask?.cancel()
        let delay = retryDelays[min(failures, retryDelays.count - 1)]; failures += 1
        retryTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            if !Task.isCancelled { await self?.sync() }
        }
    }

    // ───────────── edits ─────────────
    public func toggle(_ taskId: String) async {
        await serial {
            let now = Iso.now(self.clock)
            guard let task = self.workspace.tasks[taskId], let changed = try? self.workspace.toggle(taskId, now: now), !changed.isEmpty else { return }
            let before = changed.compactMap { self.workspace.tasks[$0.id] }
            guard await self.save(changed) else { return }
            let ticked = changed[0].done, n = changed.count
            let message = self.workspace.isBranch(taskId)
                ? "\(ticked ? "Ticked" : "Reopened") \(n) task\(n == 1 ? "" : "s") in “\(task.title)”"
                : "\(ticked ? "Ticked" : "Reopened") “\(task.title)”"
            self.undoOffer = UndoOffer(message: message, restore: before)
        }
    }

    public func addTask(projectId: String, parentId: String? = nil, title: String) async {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        await serial {
            do {
                let changed = try self.workspace.addTask(projectId: projectId, parentId: parentId, title: t, now: Iso.now(self.clock))
                if await self.save(changed) { self.undoOffer = nil }
            } catch { self.notice = "Could not add the task: \(error)" }
        }
    }

    /// Puts tasks back as they were before the last tick. It is a new edit (a newer timestamp), so it syncs like any other.
    public func undo() async {
        guard let offer = undoOffer else { return }
        undoOffer = nil
        await serial {
            let now = Iso.now(self.clock)
            _ = await self.save(offer.restore.map { var t = $0; t.updatedAt = now; return t },
                                projects: offer.restoreProjects.map { var p = $0; p.updatedAt = now; return p })
        }
    }
    public func dismissUndo() { undoOffer = nil }

    private func save(_ tasks: [TaskItem], projects: [Project] = []) async -> Bool {
        do { try await store.commit(projects: projects, tasks: tasks) }
        catch { notice = "Could not save your change: \(error)"; return false }
        workspace.apply(projects: projects, tasks: tasks)
        scheduleUpload()
        return true
    }

    /// What to tell the person when a command is refused: our own validation messages as they are, anything else generically.
    private func explain(_ error: Error) -> String {
        if case WorkspaceError.invalid(let m) = error { return m }
        switch error {
        case WorkspaceError.projectCycle: return "A project cannot be moved inside itself."
        case WorkspaceError.projectTooDeep: return "Projects can be nested at most \(Workspace.maxProjectDepth) levels deep."
        case WorkspaceError.tooDeep: return "Tasks can be nested at most \(Workspace.maxTaskDepth) levels deep."
        default: return "That did not work: \(error)"
        }
    }

    // ───────────── projects ─────────────

    /// Creates a project, or a subproject when `parentId` is given. Returns it, or nil (with `notice` set) if something was not acceptable.
    @discardableResult
    public func createProject(name: String, shortDescription: String = "", longDescription: String = "", color: String? = nil, priority: Int = 0, dueDate: String? = nil, parentId: String? = nil) async -> Project? {
        var made: Project?
        await serial {
            do {
                let p = try self.workspace.addProject(parentId: parentId, name: name, shortDescription: shortDescription, longDescription: longDescription, color: color, priority: priority, dueDate: dueDate, now: Iso.now(self.clock))
                if await self.save([], projects: [p]) { made = p; self.undoOffer = nil }
            } catch { self.notice = self.explain(error) }
        }
        return made
    }

    /// Edits a project; `newParent` (only when given) also moves it, to the top level if it is `.some(nil)`. All in one save.
    @discardableResult
    public func editProject(_ id: String, _ patch: ProjectPatch, newParent: String?? = nil) async -> Bool {
        var ok = false
        await serial {
            do {
                let now = Iso.now(self.clock)
                var p = try self.workspace.editProject(id, patch, now: now)
                if let target = newParent, target != self.workspace.projects[id]?.parentId {
                    let moved = try self.workspace.moveProject(id, to: target, now: now)
                    p.parentId = moved.parentId; p.position = moved.position
                }
                ok = await self.save([], projects: [p])
            } catch { self.notice = self.explain(error) }
        }
        return ok
    }

    /// Deletes a project with its subprojects and every task in them. Offers Undo.
    public func deleteProject(_ id: String) async {
        await serial {
            guard let project = self.workspace.projects[id], let gone = try? self.workspace.removeProject(id, now: Iso.now(self.clock)) else { return }
            let beforeProjects = gone.projects.compactMap { self.workspace.projects[$0.id] }, beforeTasks = gone.tasks.compactMap { self.workspace.tasks[$0.id] }
            guard await self.save(gone.tasks, projects: gone.projects) else { return }
            let n = gone.tasks.count
            self.undoOffer = UndoOffer(message: "Deleted “\(project.name)”\(n > 0 ? " and \(n) task\(n == 1 ? "" : "s")" : "")", restore: beforeTasks, restoreProjects: beforeProjects)
        }
    }

    // ───────────── editing tasks ─────────────

    /// Edits a task's details. `dueDate: .some(nil)` clears the date.
    @discardableResult
    public func editTask(_ id: String, title: String? = nil, shortDescription: String? = nil, description: String? = nil, dueDate: String?? = nil, priority: Int? = nil, tags: [String]? = nil) async -> Bool {
        var ok = false
        await serial {
            do {
                let t = try self.workspace.editTask(id, title: title, shortDescription: shortDescription, description: description, dueDate: dueDate, priority: priority, tags: tags, now: Iso.now(self.clock))
                ok = await self.save([t])
            } catch { self.notice = self.explain(error) }
        }
        return ok
    }

    /// Deletes a task and everything under it. Offers Undo.
    public func deleteTask(_ id: String) async {
        await serial {
            guard let task = self.workspace.tasks[id], let gone = try? self.workspace.removeTask(id, now: Iso.now(self.clock)) else { return }
            let before = gone.compactMap { self.workspace.tasks[$0.id] }
            guard await self.save(gone) else { return }
            let n = gone.count
            self.undoOffer = UndoOffer(message: "Deleted “\(task.title)”\(n > 1 ? " and \(n - 1) subtask\(n == 2 ? "" : "s")" : "")", restore: before)
        }
    }

    private func reload() async {
        if let all = try? await store.loadAll() { workspace = Workspace(projects: all.projects, tasks: all.tasks) }
    }

    /// Runs `op` after every earlier operation has finished.
    private func serial(_ op: @escaping @MainActor () async -> Void) async {
        let previous = tail
        let t = Task { @MainActor in await previous.value; await op() }
        tail = t
        await t.value
    }

    // ───────────── for the screens ─────────────
    /// Today as YYYY-MM-DD in the user's time zone.
    public var today: String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f.string(from: clock())
    }
}
