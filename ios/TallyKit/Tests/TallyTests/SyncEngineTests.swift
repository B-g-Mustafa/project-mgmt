import Foundation
import Testing
@testable import TallyCore
@testable import TallySync

/// One simulated device: its own SQLite database, sharing a "server" with the others.
private struct Device {
    let store: SQLiteStore, engine: SyncEngine
    init(_ remote: FakeRemote, now: @escaping @Sendable () -> Date = { Date(timeIntervalSince1970: 1_800_000_000) }) throws {
        store = try SQLiteStore.inMemory(); engine = SyncEngine(store: store, remote: remote, pageSize: 3, now: now)
    }
    func titles() async throws -> [String] { try await store.loadAll().tasks.filter { $0.deletedAt == nil }.map(\.title).sorted() }
}
private func at(_ n: Int) -> String { Iso.format(millis: Iso.parseMillis("2026-12-10T10:00:00Z")! + Int64(n) * 60_000) }

@Suite struct EngineTests {
    @Test func uploadsLocalEditsAndAnotherDevicePullsThemAcrossPages() async throws {
        let remote = FakeRemote(); let a = try Device(remote), b = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: (1...8).map { n in task("t\(n)") { $0.title = "Task \(n)"; $0.updatedAt = at(n) } })
        let up = await a.engine.sync()
        let leftToUpload = try await a.store.outboxSize()
        #expect(up.error == nil && leftToUpload == 0)
        let down = await b.engine.sync()                                           // page size 3: three pages of tasks
        #expect(down.error == nil && down.changedTasks.count == 8 && down.changedProjects.count == 1)
        #expect(try await b.titles() == (1...8).map { "Task \($0)" }.sorted())
        #expect(await b.engine.sync().changed == false)                            // nothing new: the second pull changes nothing
        #expect(try await b.store.outboxSize() == 0)                               // and pulling never queues anything to upload
    }

    @Test func theNewerEditWinsOnEveryDeviceWhoeverSyncsFirst() async throws {
        let remote = FakeRemote(); let a = try Device(remote), b = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1") { $0.title = "original"; $0.updatedAt = at(1) }])
        await a.engine.sync(); await b.engine.sync()
        try await a.store.commit(projects: [], tasks: [task("t1") { $0.title = "A's edit"; $0.updatedAt = at(5) }])
        try await b.store.commit(projects: [], tasks: [task("t1") { $0.title = "B's later edit"; $0.updatedAt = at(9) }])
        await b.engine.sync(); await a.engine.sync(); await b.engine.sync()
        let onA = try await a.titles(), onB = try await b.titles()
        #expect(onA == ["B's later edit"] && onB == ["B's later edit"])
        #expect(await remote.tasks["t1"]?.title == "B's later edit")
    }

    @Test func aStaleServerCopyNeverOverwritesANewerLocalEditThatIsStillQueued() async throws {
        let remote = FakeRemote(); let a = try Device(remote), b = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1") { $0.updatedAt = at(1) }]); await a.engine.sync()
        try await b.store.commit(projects: [], tasks: [task("t1") { $0.title = "newer, offline"; $0.updatedAt = at(9) }])
        await remote.set(online: false); #expect(await b.engine.sync().error?.kind == .offline)
        await remote.set(online: true)
        try await a.store.commit(projects: [], tasks: [task("t1") { $0.title = "older edit"; $0.updatedAt = at(3) }]); await a.engine.sync()
        await b.engine.sync()                                                      // pulls A's older edit while B's newer one is queued
        #expect(try await b.titles() == ["newer, offline"])
        #expect(await remote.tasks["t1"]?.title == "newer, offline")
    }

    @Test func deletionsTravelAsTombstones() async throws {
        let remote = FakeRemote(); let a = try Device(remote), b = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1"), task("t2")]); await a.engine.sync(); await b.engine.sync()
        try await a.store.commit(projects: [], tasks: [task("t1") { $0.deletedAt = at(4); $0.updatedAt = at(4) }]); await a.engine.sync()
        let r = await b.engine.sync()
        #expect(r.changedTasks.map(\.id) == ["t1"] && r.changedTasks[0].deletedAt != nil)
        var ws = Workspace(); let all = try await b.store.loadAll(); ws.apply(projects: all.projects, tasks: all.tasks)
        #expect(ws.tasks.keys.sorted() == ["t2"])
    }

    @Test func aRowTheServerRefusesIsQuarantinedAndTheRestStillUpload() async throws {
        let remote = FakeRemote(); let a = try Device(remote)
        await remote.set(refuse: ["bad"])
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1"), task("bad"), task("t3")])
        let r = await a.engine.sync()
        #expect(r.error == nil)
        #expect(Set(await remote.tasks.keys) == ["t1", "t3"])
        #expect(try await a.store.rejected() == [RejectedRow(table: .tasks, id: "bad", reason: "violates check constraint")])
        let left = try await a.store.outboxSize(), kept = try await a.store.getTasks(["bad"]).count
        #expect(left == 0 && kept == 1)                                            // not blocking the queue, and the local copy stays
        #expect(await a.engine.status.rejected == 1)
    }

    @Test func offlineKeepsEverythingQueuedAndRecoversByItself() async throws {
        let remote = FakeRemote(); let a = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1")])
        await remote.set(online: false)
        let r = await a.engine.sync()
        let off = await a.engine.status
        #expect(r.error?.kind == .offline && off.state == .offline && off.pending == 2)
        await remote.set(online: true)
        #expect(await a.engine.sync().error == nil)
        let st = await a.engine.status
        #expect(st.state == .idle && st.pending == 0 && st.error == nil && st.lastSyncAt != nil)
    }

    @Test func anExpiredSessionStopsSyncingAndSaysSo() async throws {
        let remote = FakeRemote(); let a = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [])
        await remote.set(authOK: false)
        #expect(await a.engine.sync().error?.kind == .auth)
        #expect(await a.engine.status.state == .signedOut)
        #expect(try await a.store.outboxSize() == 1)                               // nothing lost
    }

    @Test func eachPullStartsFiveSecondsBeforeTheSavedCursor() async throws {
        let remote = FakeRemote(); let a = try Device(remote), b = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1")]); await a.engine.sync()
        await b.engine.sync()
        let cursor = try #require(try await b.store.getMeta("cursor.tasks"))
        await b.engine.sync()
        let last = try #require(await remote.pullSince.last ?? nil)
        #expect(Iso.parseMillis(cursor)! - Iso.parseMillis(last)! == 5000)
    }

    @Test func afterThirtyDaysAwayEverythingIsPulledAgain() async throws {
        let remote = FakeRemote(); let clock = Box(1_800_000_000.0)
        let a = try Device(remote), b = try Device(remote, now: { Date(timeIntervalSince1970: clock.value) })
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1")]); await a.engine.sync()
        try await a.store.commit(projects: [], tasks: [task("t2") { $0.updatedAt = at(2) }]); await a.engine.sync()      // written a minute later
        await b.engine.sync()
        try await b.store.clearAll()                                               // local data lost, but the saved cursor says "up to date"
        clock.value += 29 * 86_400
        #expect(await b.engine.sync().changedTasks.map(\.id) == ["t2"])             // only the newest row, which the 5-second overlap re-reads: t1 is not re-fetched
        clock.value += 31 * 86_400
        #expect(await b.engine.sync().changedTasks.map(\.id) == ["t1"])            // 31 days since the last sync: the cursor is dropped and t1 (which no overlap could reach) comes back; t2 is already here
    }

    @Test func aCallMadeDuringARunIsFoldedIntoAFollowUpSoTheEditIsNotMissed() async throws {
        let remote = FakeRemote(); let a = try Device(remote)
        try await a.store.commit(projects: [proj("p1")], tasks: [task("t1")])
        let once = Box(true)
        await remote.set(beforePush: { [store = a.store, engine = a.engine] in
            guard once.value else { return }; once.value = false
            try? await store.commit(projects: [], tasks: [task("t2")])             // an edit lands while the first upload is in flight
            Task { await engine.sync() }                                           // and the app asks for another sync
        })
        await a.engine.sync()
        try await Task.sleep(nanoseconds: 100_000_000)
        #expect(Set(await remote.tasks.keys) == ["t1", "t2"])
        #expect(try await a.store.outboxSize() == 0)
    }

    @Test func statusObserversHearAboutProgress() async throws {
        let remote = FakeRemote(); let a = try Device(remote); let seen = Box<[SyncState]>([])
        await a.engine.observe { status in seen.mutate { $0.append(status.state) } }
        try await a.store.commit(projects: [proj("p1")], tasks: [])
        await a.engine.sync()
        #expect(seen.value.first == .idle && seen.value.contains(.syncing) && seen.value.last == .idle)
    }
}
