import Foundation
import Testing
@testable import PaceCore
@testable import PaceSync

/// The same cases as test/store-contract.test.ts (IndexedDB, in-memory and SQLite stores in TypeScript): every store must behave alike.
@Suite struct SQLiteStoreContract {
    func store() throws -> SQLiteStore { try SQLiteStore.inMemory() }
    func tempPath() -> String { FileManager.default.temporaryDirectory.appendingPathComponent("pace-\(UUID().uuidString).db").path }

    @Test func commitSavesAndQueuesTogetherApplyRemoteOnlySaves() async throws {
        let s = try store()
        try await s.commit(projects: [proj("p1")], tasks: [task("t1")])
        try await s.applyRemote(projects: [proj("p2")], tasks: [task("t2")])
        let all = try await s.loadAll()
        #expect(all.projects.map(\.id).sorted() == ["p1", "p2"] && all.tasks.map(\.id).sorted() == ["t1", "t2"])
        #expect(try await s.outboxSize() == 2)
        let box = try await s.peekOutbox(limit: 10)
        #expect(box.projects.map(\.id) == ["p1"] && box.tasks.map(\.id) == ["t1"])
    }

    @Test func roundTripsEveryTaskField() async throws {
        let s = try store()
        let t = task("t1") { $0.title = "Ünï \"quoted\" 'single' ✓; DROP TABLE tasks;--"; $0.tags = ["a", "b"]; $0.priority = 3; $0.done = true; $0.completedAt = "2026-12-02T00:00:00.000Z"; $0.dueDate = "2027-01-01"; $0.collapsed = true; $0.description = "line1\nline2" }
        try await s.commit(projects: [], tasks: [t])
        #expect(try await s.getTasks(["t1"]) == [t])
        #expect(try await s.getTasks(["missing"]).isEmpty)
        let p = proj("p1") { $0.status = .paused; $0.color = "#fff"; $0.parentId = "root"; $0.dueDate = "2027-02-02" }
        try await s.commit(projects: [p], tasks: [])
        #expect(try await s.getProjects(["p1"]) == [p])
    }

    @Test func keepsOneQueueEntryPerIdTheLatest() async throws {
        let s = try store()
        try await s.commit(projects: [], tasks: [task("t1") { $0.title = "v1"; $0.updatedAt = "2026-12-02T00:00:00.000Z" }])
        try await s.commit(projects: [], tasks: [task("t1") { $0.title = "v2"; $0.updatedAt = "2026-12-03T00:00:00.000Z" }])
        #expect(try await s.outboxSize() == 1)
        #expect(try await s.peekOutbox(limit: 5).tasks[0].title == "v2")
    }

    @Test func peeksOldestFirstAndHonoursTheLimit() async throws {
        let s = try store()
        for id in ["c", "a", "b"] { try await s.commit(projects: [], tasks: [task(id)]) }
        #expect(try await s.peekOutbox(limit: 2).tasks.map(\.id) == ["c", "a"])
    }

    @Test func ackRemovesAnEntryOnlyIfItWasNotSuperseded() async throws {
        let s = try store()
        let v1 = task("t1") { $0.updatedAt = "2026-12-02T00:00:00.000Z" }
        try await s.commit(projects: [], tasks: [v1])
        try await s.commit(projects: [], tasks: [task("t1") { $0.title = "newer"; $0.updatedAt = "2026-12-03T00:00:00.000Z" }])
        try await s.ackOutbox(projects: [], tasks: [RowKey(id: "t1", updatedAt: "2026-12-02T00:00:00.000Z")])
        #expect(try await s.outboxSize() == 1)                                    // the ack was for the old version
        try await s.ackOutbox(projects: [], tasks: [RowKey(id: "t1", updatedAt: "2026-12-03T00:00:00.000Z")])
        #expect(try await s.outboxSize() == 0)
    }

    @Test func rejectOutboxMovesARowOutAndRemembersWhy() async throws {
        let s = try store()
        try await s.commit(projects: [proj("p1")], tasks: [task("t1")])
        try await s.rejectOutbox(table: .tasks, id: "t1", reason: "check constraint")
        #expect(try await s.outboxSize() == 1)
        #expect(try await s.rejected() == [RejectedRow(table: .tasks, id: "t1", reason: "check constraint")])
        #expect(try await s.getTasks(["t1"]).count == 1)                           // the local copy stays
    }

    @Test func enqueueAllQueuesEverythingClearAllEmptiesIt() async throws {
        let s = try store()
        try await s.applyRemote(projects: [proj("p1")], tasks: [task("t1"), task("t2")])
        #expect(try await s.outboxSize() == 0)
        try await s.enqueueAll()
        #expect(try await s.outboxSize() == 3)
        try await s.clearAll()
        #expect(try await s.outboxSize() == 0)
        #expect(try await s.loadAll().tasks.isEmpty)
    }

    @Test func storesMetaAndDeletesWithNil() async throws {
        let s = try store()
        #expect(try await s.getMeta("k") == nil)
        try await s.setMeta("k", "v"); #expect(try await s.getMeta("k") == "v")
        try await s.setMeta("k", nil); #expect(try await s.getMeta("k") == nil)
    }

    @Test func survivesClosingAndReopeningAFileQueueIncluded() async throws {
        let path = tempPath(); defer { try? FileManager.default.removeItem(atPath: path) }
        do {
            let a = try SQLiteStore(path: path)
            try await a.commit(projects: [proj("p1")], tasks: [task("t1") { $0.title = "saved" }])
            try await a.setMeta("cursor.tasks", "2026-12-01T00:00:00.000Z")
        }
        let b = try SQLiteStore(path: path)
        #expect(try await b.loadAll().tasks.first?.title == "saved")
        #expect(try await b.outboxSize() == 2)
        #expect(try await b.getMeta("cursor.tasks") == "2026-12-01T00:00:00.000Z")
    }

    @Test func aBatchIsAllOrNothing() async throws {
        let s = try store()
        try await s.commit(projects: [proj("p1")], tasks: [])
        // a write that fails halfway: 't1' is valid, the second statement breaks a NOT NULL column
        #expect(throws: SQLiteError.self) {
            try s.raw.batch([SQLStatement("INSERT INTO meta (key, value) VALUES ('a', 'b')"), SQLStatement("INSERT INTO meta (key, value) VALUES ('c', NULL)")])
        }
        #expect(try await s.getMeta("a") == nil)
    }

    @Test func handlesMoreIdsThanSQLiteAllowsInOneStatement() async throws {
        let s = try store()
        let tasks = (0..<1500).map { task(String(format: "t%04d", $0)) }
        try await s.commit(projects: [proj("p1")], tasks: tasks)
        #expect(try await s.getTasks(tasks.map(\.id)).count == 1500)
        #expect(try await s.peekOutbox(limit: 2000).tasks.count == 1500)
    }

    @Test func theRowToUploadIsTheCurrentOne() async throws {
        let s = try store()
        try await s.commit(projects: [], tasks: [task("t1") { $0.title = "v1"; $0.updatedAt = "2026-12-02T00:00:00.000Z" }])
        try await s.commit(projects: [], tasks: [task("t1") { $0.title = "v2"; $0.updatedAt = "2026-12-03T00:00:00.000Z" }, task("t0") { $0.updatedAt = "2026-12-03T00:00:00.000Z" }])
        #expect(try await s.peekOutbox(limit: 10).tasks.map { [$0.id, $0.title] } == [["t1", "v2"], ["t0", "t0"]])    // the re-edited one moved to the back
    }
}

@Suite struct SQLiteMigrations {
    @Test func aDatabaseFromBeforeProjectsHadAPriorityUpgradesInPlace() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("pace-\(UUID().uuidString).db").path
        defer { try? FileManager.default.removeItem(atPath: path) }
        // exactly what the first release created, with a project already in it
        let first = try SQLiteStore(path: path, migrations: [SQLiteStore.migrations[0]])
        try first.raw.batch([SQLStatement("INSERT INTO projects VALUES ('p1', NULL, 'a0', 'Old project', '', '', 'active', '#00b894', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL)")])
        let s = try SQLiteStore(path: path)
        let p = try #require(try await s.loadAll().projects.first)
        #expect(p.name == "Old project" && p.color == "#00b894" && p.priority == 0)
        try await s.commit(projects: [proj("p2") { $0.priority = 3 }], tasks: [])
        #expect(try await s.getProjects(["p2"])[0].priority == 3)
        #expect(try await s.peekOutbox(limit: 5).projects[0].priority == 3)          // and it is what gets uploaded
    }

    @Test func versionIsRecordedAndANewerFileIsRefused() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("pace-\(UUID().uuidString).db").path
        defer { try? FileManager.default.removeItem(atPath: path) }
        let v2 = ["ALTER TABLE tasks ADD COLUMN note TEXT"]
        let a = try SQLiteStore(path: path, migrations: SQLiteStore.migrations + [v2])
        #expect(try a.raw.select("PRAGMA user_version").first?["user_version"] == .int(Int64(SQLiteStore.migrations.count + 1)))
        #expect(throws: SQLiteError.self) { try SQLiteStore(path: path) }           // this build does not know the newer step
    }

    @Test func aFailingStepRollsTheWholeUpgradeBackIncludingTheVersion() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("pace-\(UUID().uuidString).db").path
        defer { try? FileManager.default.removeItem(atPath: path) }
        let old = try SQLiteStore(path: path)
        try await old.commit(projects: [proj("p1")], tasks: [task("t1")])
        #expect(throws: SQLiteError.self) { try SQLiteStore(path: path, migrations: SQLiteStore.migrations + [["CREATE TABLE half (x)", "THIS IS NOT SQL"]]) }
        let again = try SQLiteStore(path: path)
        #expect(try again.raw.select("PRAGMA user_version").first?["user_version"] == .int(Int64(SQLiteStore.migrations.count)))
        #expect(try again.raw.select("SELECT name FROM sqlite_master WHERE name = 'half'").isEmpty)
        #expect(try await again.loadAll().tasks.map(\.id) == ["t1"])
    }
}
