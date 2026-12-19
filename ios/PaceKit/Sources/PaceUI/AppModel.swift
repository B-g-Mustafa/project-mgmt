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
    public struct UndoOffer: Equatable { public let message: String; let restore: [TaskItem] }

    @Published public private(set) var phase: Phase = .starting
    @Published public private(set) var workspace = Workspace()
    @Published public private(set) var status = SyncStatus()
    @Published public private(set) var session: AuthSession?
    @Published public private(set) var undoOffer: UndoOffer?
    /// A one-line message the user should see once (an error, or why data was removed).
    @Published public var notice: String?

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
                uploadDelay: TimeInterval = 0.8, retryDelays: [TimeInterval] = [5, 15, 60, 300], webAuth: WebAuthenticator = SystemWebAuthenticator()) {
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
            _ = await self.save(offer.restore.map { var t = $0; t.updatedAt = now; return t })
        }
    }
    public func dismissUndo() { undoOffer = nil }

    private func save(_ tasks: [TaskItem]) async -> Bool {
        do { try await store.commit(projects: [], tasks: tasks) }
        catch { notice = "Could not save your change: \(error)"; return false }
        workspace.apply(tasks: tasks)
        scheduleUpload()
        return true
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
