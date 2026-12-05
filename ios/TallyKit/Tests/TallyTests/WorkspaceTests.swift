import Foundation
import Testing
@testable import TallyCore

private let t0 = "2026-12-19T10:00:00.000Z", t1 = "2026-12-19T11:00:00.000Z", t2 = "2026-12-19T12:00:00.000Z"

private func sample() throws -> Workspace {
    let (p, t) = try ProjectFile.load(Data(contentsOf: Fixtures.sample), now: t0)
    return Workspace(projects: p, tasks: t)
}
private func id(_ ws: Workspace, _ title: String) -> String { ws.tasks.values.first { $0.title == title }!.id }
private func pair(_ c: Counts) -> [Int] { [c.done, c.total] }

@Suite struct EngineFixture {
    /// schema/fixtures/engine-cases.json: the numbers the TypeScript engine must produce, and so must this one.
    @Test func reproducesTheSharedEngineCases() throws {
        var ws = try sample()
        let spec = try Fixtures.json("engine-cases.json") as! [String: Any]
        func check(_ expect: [String: Any], _ label: String) {
            for (key, v) in expect {
                let want = (v as! [Int]), got: Counts
                if key == "project" { got = ws.counts(project: ws.projects.values.first { $0.parentId == nil }!.id) } else { got = ws.counts(task: id(ws, key)) }
                #expect(pair(got) == want, "\(label): \(key) is \(pair(got)), expected \(want)")
            }
        }
        check(spec["initial"] as! [String: Any], "initial")
        var step = 0, clock = Int64(Iso.parseMillis(t1)!)
        for s in spec["steps"] as! [[String: Any]] {
            step += 1; clock += 1000
            #expect(s["op"] as? String == "toggle")
            ws.apply(tasks: try ws.toggle(id(ws, s["title"] as! String), now: Iso.format(millis: clock)))
            check(s["expect"] as! [String: Any], "step \(step) (toggle \(s["title"]!))")
        }
    }

    @Test func loadsTheSharedNestedProjectsFixture() throws {
        let (p, t) = try ProjectFile.load(Fixtures.data("nested-projects.json"), now: t0)
        let ws = Workspace(projects: p, tasks: t)
        let stats = ((try Fixtures.json("manifest.json") as! [[String: Any]]).first { $0["file"] as? String == "nested-projects.json" }!["stats"]) as! [String: Int]
        #expect(ws.projects.count == stats["projects"] && ws.tasks.count == stats["tasks"])
        let top = ws.subprojects(of: nil)
        #expect(top.count == 1)
        #expect(ws.counts(project: top[0].id).total == stats["leaves"])              // the project total includes every subproject
    }
}

@Suite struct Commands {
    @Test func toggleOnALeafFlipsItAndStampsTime() throws {
        var ws = try sample()
        let leaf = id(ws, "Hero component"), before = ws.tasks[leaf]!
        let changed = try ws.toggle(leaf, now: t1)
        #expect(changed.count == 1 && changed[0].done != before.done && changed[0].updatedAt == t1)
        #expect(changed[0].completedAt == (changed[0].done ? t1 : nil))
        ws.apply(tasks: changed)
        #expect(ws.tasks[leaf]!.done == changed[0].done)
    }

    @Test func toggleOnAGroupTouchesOnlyLeavesThatMustChange() throws {
        let ws = try sample()
        let g = id(ws, "Frontend"), changed = try ws.toggle(g, now: t1)           // 1 of 5 done: the other 4 get ticked
        #expect(changed.count == 4 && changed.allSatisfy { $0.done && $0.updatedAt == t1 })
        #expect(!changed.contains { ws.isBranch($0.id) })                         // the group itself is never written
    }

    @Test func setDoneRefusesAGroup() throws {
        let ws = try sample()
        #expect(throws: WorkspaceError.notALeaf(id(ws, "Frontend"))) { try ws.setDone(id(ws, "Frontend"), true, now: t1) }
        #expect(try ws.setDone(id(ws, "Hero component"), ws.tasks[id(ws, "Hero component")]!.done, now: t1).isEmpty)       // already in that state: nothing to save
    }

    @Test func addTaskAppendsAtTheEndAndOrdersAfterSiblings() throws {
        var ws = try sample()
        let pid = ws.projects.values.first { $0.parentId == nil }!.id
        let before = ws.rootTasks(of: pid).map(\.id)
        let added = try ws.addTask(projectId: pid, title: "Quick one", now: t1)
        #expect(added.count == 1 && added[0].parentId == nil && !added[0].done)
        ws.apply(tasks: added)
        #expect(ws.rootTasks(of: pid).map(\.id) == before + [added[0].id])
        #expect(ws.counts(project: pid).total == 31)                              // 30 leaves + the new one
    }

    @Test func addingASubtaskToALeafTurnsItIntoAGroupAndReopensIt() throws {
        var ws = try sample()
        let doneLeaf = ws.tasks.values.first { !ws.isBranch($0.id) && $0.done }!
        let totalBefore = ws.counts(project: doneLeaf.projectId)
        let changed = try ws.addTask(projectId: doneLeaf.projectId, parentId: doneLeaf.id, title: "Follow-up", now: t1)
        #expect(changed.count == 2)
        let parent = changed.first { $0.id == doneLeaf.id }!
        #expect(!parent.done && parent.completedAt == nil && parent.updatedAt == t1)
        ws.apply(tasks: changed)
        #expect(ws.isBranch(doneLeaf.id))
        #expect(pair(ws.counts(task: doneLeaf.id)) == [0, 1])
        #expect(pair(ws.counts(project: doneLeaf.projectId)) == [totalBefore.done - 1, totalBefore.total])     // the parent's old tick is replaced by the child's state
    }

    @Test func addTaskRejectsBadParentsAndTooMuchNesting() throws {
        let ws = try sample()
        let pid = ws.projects.values.first { $0.parentId == nil }!.id
        #expect(throws: WorkspaceError.unknownTask("nope")) { try ws.addTask(projectId: pid, parentId: "nope", title: "x", now: t1) }
        #expect(throws: WorkspaceError.unknownProject("nope")) { try ws.addTask(projectId: "nope", title: "x", now: t1) }
        var deep = Workspace(projects: [Project(id: "p", position: "a0", name: "P", createdAt: t0, updatedAt: t0)])
        var parent: String? = nil
        for i in 0..<Workspace.maxTaskDepth { let add = try deep.addTask(id: "t\(i)", projectId: "p", parentId: parent, title: "d\(i)", now: t0); deep.apply(tasks: add); parent = "t\(i)" }
        #expect(throws: WorkspaceError.tooDeep) { try deep.addTask(projectId: "p", parentId: parent, title: "one too many", now: t0) }
    }

    @Test func removeTaskTombstonesTheWholeSubtreeAndCountsFollow() throws {
        var ws = try sample()
        let g = id(ws, "Frontend"), pid = ws.tasks[g]!.projectId, before = ws.counts(project: pid)    // 7 tasks, 5 of them leaves
        let gone = try ws.removeTask(g, now: t2)
        #expect(gone.count == 7 && gone.allSatisfy { $0.deletedAt == t2 && $0.updatedAt == t2 })
        ws.apply(tasks: gone)
        #expect(ws.tasks[g] == nil)
        #expect(ws.counts(project: pid).total == before.total - 5)
    }

    @Test func aChildOfADeletedParentDoesNotAppear() throws {
        var ws = try sample()
        let g = id(ws, "Frontend"), kid = ws.children(of: g)[0]
        var parent = ws.tasks[g]!; parent.deletedAt = t2; parent.updatedAt = t2
        ws.apply(tasks: [parent])                                   // only the parent's tombstone arrived so far
        #expect(ws.tasks[kid.id] == nil)
    }

    @Test func editTaskClampsPriorityAndStampsTime() throws {
        let ws = try sample(), t = id(ws, "Hero component")
        let e = try ws.editTask(t, title: "Hero v2", dueDate: .some("2027-01-05"), priority: 9, now: t2)
        #expect(e.title == "Hero v2" && e.dueDate == "2027-01-05" && e.priority == 3 && e.updatedAt == t2)
        #expect(try ws.editTask(t, dueDate: .some(nil), now: t2).dueDate == nil)
    }
}

@Suite struct Dashboard {
    @Test func overdueAndDueSoonAreOpenLeavesOnly() throws {
        var ws = Workspace(projects: [Project(id: "p", position: "a0", name: "P", createdAt: t0, updatedAt: t0)])
        func leaf(_ id: String, due: String?, done: Bool = false) -> TaskItem { TaskItem(id: id, projectId: "p", position: id, title: id, done: done, completedAt: done ? t0 : nil, dueDate: due, createdAt: t0, updatedAt: t0) }
        ws.apply(tasks: [leaf("a", due: "2026-12-18"), leaf("b", due: "2026-12-19"), leaf("c", due: "2026-12-26"), leaf("d", due: "2026-12-27"), leaf("e", due: "2026-12-01", done: true), leaf("f", due: nil)])
        let m = ws.metrics(project: "p", today: "2026-12-19")
        #expect(m.overdue.map(\.id) == ["a"])                      // the ticked one is not overdue
        #expect(m.dueSoon.map(\.id) == ["b", "c"])                 // today and 7 days ahead are soon; 8 is not
        #expect(pair(m.counts) == [1, 6])
    }
}
