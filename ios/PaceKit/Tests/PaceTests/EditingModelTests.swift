import Foundation
import Testing
@testable import PaceCore
@testable import PaceSync
@testable import PaceUI

private func eventually(_ timeout: TimeInterval = 3, _ cond: @MainActor () async -> Bool) async -> Bool {
    let end = Date().addingTimeInterval(timeout)
    while Date() < end { if await cond() { return true }; try? await Task.sleep(nanoseconds: 10_000_000) }
    return await cond()
}

extension AppModelTests {
    @Test func creatingAProjectAndASubprojectSavesAndUploadsThem() async throws {
        let remote = FakeRemote()
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        let p = try #require(await r.model.createProject(name: "  Garden  ", shortDescription: "Spring jobs", color: "#00b894", priority: 2, dueDate: "2027-04-01"))
        let kid = try #require(await r.model.createProject(name: "Shed", parentId: p.id))
        #expect(p.name == "Garden" && p.priority == 2 && kid.parentId == p.id && kid.color == nil)
        #expect(r.model.workspace.subprojects(of: nil).map(\.name) == ["Garden"] && r.model.workspace.subprojects(of: p.id).map(\.name) == ["Shed"])
        #expect(r.model.workspace.color(ofProject: kid.id) != "#00b894")                    // a shade of its parent's, not the same colour
        #expect(await eventually { await remote.projects.count == 2 })
        let row = await remote.projects[p.id]
        #expect(row?.priority == 2 && row?.color == "#00b894" && row?.due_date == "2027-04-01")
        #expect(await eventually { (try? await r.store.outboxSize()) == 0 })
    }

    @Test func aRefusedProjectExplainsWhyAndChangesNothing() async throws {
        let r = try rig(signedInAs: "u1"); await r.model.start()
        #expect(await r.model.createProject(name: "   ") == nil)
        #expect(r.model.notice == "The name cannot be empty."); r.model.notice = nil
        #expect(await r.model.createProject(name: "x", color: "pink") == nil)
        #expect(r.model.notice == "A colour looks like #2F5BEA.")
        #expect(r.model.workspace.projects.isEmpty)
        #expect(try await r.store.outboxSize() == 0)
    }

    @Test func editingAProjectChangesItsDetailsAndCanMoveItInOneSave() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        let other = try #require(await r.model.createProject(name: "Other"))
        #expect(await r.model.editProject("p1", ProjectPatch(name: "Renamed", status: .paused, color: .some("#f47230"), priority: 3), newParent: .some(other.id)))
        let p = try #require(r.model.workspace.projects["p1"])
        #expect(p.name == "Renamed" && p.status == .paused && p.color == "#f47230" && p.priority == 3 && p.parentId == other.id)
        #expect(await eventually { let row = await remote.projects["p1"]; return row?.name == "Renamed" && row?.parent_id == other.id && row?.priority == 3 })
        // moving into its own subproject is refused, with a message
        let kid = try #require(await r.model.createProject(name: "Kid", parentId: "p1"))
        #expect(!(await r.model.editProject("p1", ProjectPatch(), newParent: .some(kid.id))))
        #expect(r.model.notice == "A project cannot be moved inside itself.")
        #expect(r.model.workspace.projects["p1"]?.parentId == other.id)
    }

    @Test func deletingAProjectRemovesItsTasksAndUndoBringsEverythingBack() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        let kid = try #require(await r.model.createProject(name: "Kid", parentId: "p1"))
        await r.model.deleteProject("p1")
        #expect(r.model.workspace.projects.isEmpty && r.model.workspace.tasks.isEmpty)
        #expect(r.model.undoOffer?.message == "Deleted “p1” and 2 tasks")
        #expect(await eventually { let ps = await remote.projects, ts = await remote.tasks; return ps["p1"]?.deleted_at != nil && ps[kid.id]?.deleted_at != nil && ts["t1"]?.deleted_at != nil })
        await r.model.undo()
        #expect(r.model.workspace.projects.keys.sorted() == ["p1", kid.id].sorted() && r.model.workspace.tasks.count == 2)
        #expect(await eventually { let ps = await remote.projects, ts = await remote.tasks; return ps["p1"]?.deleted_at == nil && ts["t1"]?.deleted_at == nil })        // the undo syncs too
    }

    @Test func editingATaskKeepsItsTickAndValidatesWhatWasTyped() async throws {
        let remote = FakeRemote(); try await seedCloud(remote)
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.toggle("t1")
        #expect(await r.model.editTask("t1", title: "Call the printer", description: "ask about paper", dueDate: .some("2027-01-05"), priority: 3, tags: ["errand", " urgent "]))
        let t = try #require(r.model.workspace.tasks["t1"])
        #expect(t.title == "Call the printer" && t.done && t.tags == ["errand", "urgent"] && t.priority == 3 && t.dueDate == "2027-01-05")
        #expect(await eventually { let row = await remote.tasks["t1"]; return row?.title == "Call the printer" && row?.done == true && row?.tags == ["errand", "urgent"] })
        #expect(!(await r.model.editTask("t1", title: "")))
        #expect(r.model.notice == "The title cannot be empty." && r.model.workspace.tasks["t1"]?.title == "Call the printer")
    }

    @Test func deletingATaskTakesItsSubtasksAndCanBeUndone() async throws {
        let remote = FakeRemote()
        try await seedCloud(remote, tasks: [task("g"), task("a") { $0.parentId = "g"; $0.position = "a0" }, task("b") { $0.parentId = "g"; $0.position = "a1" }, task("other")])
        let r = try rig(signedInAs: "u1", remote: remote); await r.model.start()
        await r.model.deleteTask("g")
        #expect(r.model.workspace.tasks.keys.sorted() == ["other"] && r.model.undoOffer?.message == "Deleted “g” and 2 subtasks")
        await r.model.undo()
        #expect(r.model.workspace.tasks.keys.sorted() == ["a", "b", "g", "other"])
    }

    @Test func theThemeIsRememberedBetweenLaunches() async throws {
        let suite = "pace-test-\(UUID().uuidString)"; let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        func model() throws -> AppModel {
            let http = StubHTTP(); let auth = SupabaseAuth(config: SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "k")!, http: http, store: MemorySessionStore())
            return AppModel(store: try SQLiteStore.inMemory(), auth: auth, remote: FakeRemote(), defaults: defaults)
        }
        let first = try model()
        #expect(first.theme == .system && first.theme.colorScheme == nil)
        first.theme = .dark
        let second = try model()
        #expect(second.theme == .dark && second.theme.colorScheme == .dark)
        defaults.set("nonsense", forKey: "pace.theme")
        #expect(try model().theme == .system)                                            // an unknown stored value falls back to automatic
        #expect(ThemeChoice.allCases.map(\.label) == ["Automatic", "Light", "Dark"])
    }
}
