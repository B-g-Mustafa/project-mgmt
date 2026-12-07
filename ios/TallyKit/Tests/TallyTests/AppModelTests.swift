import Foundation
import Testing
@testable import TallyCore
@testable import TallySync
@testable import TallyUI

private let cfg = SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "sb_publishable_x")!

private func eventually(_ timeout: TimeInterval = 3, _ cond: @MainActor () async -> Bool) async -> Bool {
    let end = Date().addingTimeInterval(timeout)
    while Date() < end { if await cond() { return true }; try? await Task.sleep(nanoseconds: 10_000_000) }
    return await cond()
}

@MainActor @Suite struct AppModelTests {
    struct Rig { let model: AppModel; let store: SQLiteStore; let remote: FakeRemote; let http: StubHTTP; let sessions: MemorySessionStore }

    /// A model wired to a fake server and a stubbed sign-in endpoint. `user` is who the emailed code signs in as.
    func rig(user: String = "u1", signedInAs: String? = nil, remote: FakeRemote = FakeRemote(), store: SQLiteStore? = nil, uploadDelay: TimeInterval = 0.01, retry: [TimeInterval] = [0.02]) throws -> Rig {
        let store = try store ?? SQLiteStore.inMemory()
        let http = StubHTTP { req, _ in
            switch req.url!.path {
            case "/auth/v1/verify", "/auth/v1/token": return (200, ["access_token": "A-\(user)", "refresh_token": "R-\(user)", "expires_in": 3600, "user": ["id": user, "email": "\(user)@example.com"]])
            default: return (200, [String: Any]())
            }
        }
        let sessions = MemorySessionStore(signedInAs.map { AuthSession(accessToken: "A", refreshToken: "R", expiresAt: Date().timeIntervalSince1970 + 3600, userId: $0, email: "\($0)@example.com") })
        let auth = SupabaseAuth(config: cfg, http: http, store: sessions)
        return Rig(model: AppModel(store: store, auth: auth, remote: remote, uploadDelay: uploadDelay, retryDelays: retry), store: store, remote: remote, http: http, sessions: sessions)
    }

    /// Put a project with tasks "on the server", the way another device would.
    func seedCloud(_ remote: FakeRemote, tasks: [TaskItem] = [task("t1"), task("t2")]) async throws {
        let other = try SQLiteStore.inMemory(); try await other.commit(projects: [proj("p1")], tasks: tasks)
        #expect(await SyncEngine(store: other, remote: remote).sync().error == nil)
    }

    @Test func startsSignedOutWhenThereIsNoSession() async throws {
        let r = try rig(); await r.model.start()
        #expect(r.model.phase == .signedOut)
    }

    @Test func signingInPullsEverythingAndShowsIt() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(remote: remote); await r.model.start()
        try await r.model.sendCode(email: "u1@example.com")
        try await r.model.verifyCode(email: "u1@example.com", code: "123456")
        #expect(r.model.phase == .ready && r.model.session?.userId == "u1")
        #expect(r.model.workspace.projects.keys.sorted() == ["p1"] && r.model.workspace.counts(project: "p1") == Counts(done: 0, total: 2))
    }

    @Test func aWrongCodeLeavesYouSignedOutWithAReason() async throws {
        let http = StubHTTP { _, _ in (403, ["error_code": "otp_expired", "msg": "Token has expired or is invalid"]) }
        let auth = SupabaseAuth(config: cfg, http: http, store: MemorySessionStore())
        let model = AppModel(store: try SQLiteStore.inMemory(), auth: auth, remote: FakeRemote()); await model.start()
        await #expect(throws: AuthError.self) { try await model.verifyCode(email: "a@b.co", code: "000000") }
        #expect(model.phase == .signedOut)
    }

    @Test func tickingSavesAndQueuesAtOnceThenUploadsAfterAShortPause() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.toggle("t1")
        #expect(r.model.workspace.counts(project: "p1") == Counts(done: 1, total: 2))     // the screen changes at once
        #expect(try await r.store.getTasks(["t1"])[0].done == true)                        // and it is already on disk
        let uploaded = await eventually { await remote.tasks["t1"]?.done == true }
        #expect(uploaded)
        #expect(await eventually { (try? await r.store.outboxSize()) == 0 })
    }

    @Test func tickingAGroupAndUndoingItRestoresEveryTask() async throws {
        let remote = FakeRemote()
        try await seedCloud(remote, tasks: [task("g"), task("a") { $0.parentId = "g"; $0.position = "a0" }, task("b") { $0.parentId = "g"; $0.position = "a1"; $0.done = true; $0.completedAt = T0 }])
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.toggle("g")
        #expect(r.model.workspace.counts(task: "g") == Counts(done: 2, total: 2))
        #expect(r.model.undoOffer?.message == "Ticked 1 task in “g”")                 // only the leaf that was open changed
        await r.model.undo()
        #expect(r.model.workspace.counts(task: "g") == Counts(done: 1, total: 2) && r.model.undoOffer == nil)
        #expect(await eventually { let a = await remote.tasks["a"]; return a?.done == false && a?.completed_at == nil })     // the undo syncs like any edit
    }

    @Test func theUndoMessageSaysWhatHappened() async throws {
        let remote = FakeRemote(); try await seedCloud(remote, tasks: [task("solo"), task("g"), task("a") { $0.parentId = "g"; $0.position = "a0" }, task("b") { $0.parentId = "g"; $0.position = "a1" }])
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.toggle("solo"); #expect(r.model.undoOffer?.message == "Ticked “solo”")
        await r.model.toggle("solo"); #expect(r.model.undoOffer?.message == "Reopened “solo”")
        await r.model.toggle("g"); #expect(r.model.undoOffer?.message == "Ticked 2 tasks in “g”")
        await r.model.toggle("g"); #expect(r.model.undoOffer?.message == "Reopened 2 tasks in “g”")
    }

    @Test func addingATaskAppendsItAndIgnoresBlankTitles() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.addTask(projectId: "p1", title: "   ")
        #expect(r.model.workspace.counts(project: "p1").total == 2)
        await r.model.addTask(projectId: "p1", title: "  Call the printer  ")
        #expect(r.model.workspace.rootTasks(of: "p1").last?.title == "Call the printer" && r.model.workspace.counts(project: "p1").total == 3)
        #expect(await eventually { await remote.tasks.values.contains { $0.title == "Call the printer" } })
    }

    @Test func manyQuickTicksBecomeOneUploadRun() async throws {
        let remote = FakeRemote(); try await seedCloud(remote, tasks: (1...5).map { task("t\($0)") })
        let r = try rig(signedInAs: "u1", remote: remote, uploadDelay: 0.15); await r.model.start()
        let before = await remote.pushCalls
        for i in 1...5 { await r.model.toggle("t\(i)") }
        #expect(await eventually { await remote.tasks.values.filter(\.done).count == 5 })
        #expect(await remote.pushCalls - before <= 2)                                // projects + tasks tables once, not five times
    }

    @Test func signingInAsADifferentAccountRemovesTheOldAccountsData() async throws {
        let store = try SQLiteStore.inMemory()
        try await store.commit(projects: [proj("old")], tasks: [task("oldtask", project: "old")]); try await store.setMeta("syncUser", "someone-else")
        let r = try rig(user: "u2", store: store); await r.model.start()
        try await r.model.verifyCode(email: "u2@example.com", code: "123456")
        #expect(r.model.workspace.projects.isEmpty && r.model.notice?.contains("another account") == true)
        let leftProjects = try await store.loadAll().projects, leftQueue = try await store.outboxSize()
        #expect(leftProjects.isEmpty && leftQueue == 0)
        #expect(await r.remote.projects["old"] == nil)                                // the other account's data was NOT uploaded under this one
        #expect(try await store.getMeta("syncUser") == "u2")
    }

    @Test func signingOutWipesTheDeviceAndTheSession() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        #expect(r.model.workspace.projects.count == 1)
        await r.model.signOut()
        #expect(r.model.phase == .signedOut && r.model.workspace.projects.isEmpty && r.model.session == nil)
        let leftProjects = try await r.store.loadAll().projects, user = try await r.store.getMeta("syncUser"), cursor = try await r.store.getMeta("cursor.tasks")
        #expect(leftProjects.isEmpty && user == nil && cursor == nil)
        #expect(r.sessions.load() == nil)
        #expect(r.http.requests.contains { $0.url!.path == "/auth/v1/logout" })
    }

    @Test func anExpiredSessionReturnsToSignInButKeepsEverythingOnTheDevice() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.toggle("t1")
        await remote.set(authOK: false)
        await r.model.sync()
        #expect(r.model.phase == .signedOut && r.model.notice?.contains("Sign in again") == true)
        let kept = try await r.store.getTasks(["t1"])[0].done, queued = try await r.store.outboxSize()
        #expect(kept && queued == 1)                                                  // the unsent tick is safe
    }

    @Test func offlineEditsUploadByThemselvesWhenTheConnectionReturns() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await remote.set(online: false)
        await r.model.toggle("t2")
        #expect(await eventually { r.model.status.state == .offline && r.model.status.pending == 1 })
        await remote.set(online: true)
        #expect(await eventually(5) { await remote.tasks["t2"]?.done == true })        // the retry timer fired without any user action
        #expect(await eventually { r.model.status.state == .idle && r.model.status.pending == 0 })
    }

    @Test func aRefreshBringsInAnotherDevicesChanges() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        let phone = try SQLiteStore.inMemory(); let engine = SyncEngine(store: phone, remote: remote)
        await engine.sync()
        try await phone.commit(projects: [], tasks: [task("t1") { $0.done = true; $0.completedAt = "2030-01-01T00:00:00.000Z"; $0.updatedAt = "2030-01-01T00:00:00.000Z" }])
        await engine.sync()
        await r.model.sync()
        #expect(r.model.workspace.counts(project: "p1") == Counts(done: 1, total: 2))
    }
}

@Suite struct ConfigResolution {
    @Test func resolvesFromPlistValues() {
        #expect(AppConfig.resolve(url: "https://abc.supabase.co", key: "k") == .ready(SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "k")!))
        #expect(AppConfig.resolve(url: nil, key: nil) == .notConfigured)
        #expect(AppConfig.resolve(url: "$(SUPABASE_URL)", key: "$(SUPABASE_KEY)") == .notConfigured)          // an unfilled Xcode build setting
        #expect(AppConfig.resolve(url: "https://abc.supabase.co", key: "") == .invalid("The Supabase publishable key is missing (TallySupabasePublishableKey)."))
        #expect(AppConfig.resolve(url: "", key: "k") == .invalid("The Supabase URL is missing (TallySupabaseURL)."))
        if case .invalid(let m) = AppConfig.resolve(url: "http://example.com", key: "k") { #expect(m.contains("https://")) } else { Issue.record("expected invalid") }
    }
}
