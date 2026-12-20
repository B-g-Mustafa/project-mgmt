import Foundation
import Testing
@testable import PaceCore

private let N0 = "2026-12-20T10:00:00.000Z", N1 = "2026-12-20T11:00:00.000Z"

private func world() throws -> Workspace {
    var ws = Workspace()
    let a = try ws.addProject(id: "A", name: "Alpha", color: "#00b894", priority: 3, now: N0); ws.apply(projects: [a])
    let b = try ws.addProject(id: "B", parentId: "A", name: "Beta", now: N0); ws.apply(projects: [b])
    let c = try ws.addProject(id: "C", parentId: "B", name: "Gamma", now: N0); ws.apply(projects: [c])
    let d = try ws.addProject(id: "D", name: "Delta", now: N0); ws.apply(projects: [d])
    ws.apply(tasks: try ws.addTask(id: "t1", projectId: "B", title: "in beta", now: N0) + ws.addTask(id: "t2", projectId: "C", title: "in gamma", now: N0))
    return ws
}

@Suite struct ProjectCommands {
    @Test func newProjectsAreLastAmongTheirSiblingsAndSubprojectsNest() throws {
        let ws = try world()
        #expect(ws.subprojects(of: nil).map(\.id) == ["A", "D"])
        #expect(ws.subprojects(of: "A").map(\.id) == ["B"] && ws.subprojects(of: "B").map(\.id) == ["C"])
        #expect(ws.projects["A"]!.priority == 3 && ws.projects["B"]!.color == nil)
    }

    @Test func nameAndFieldsAreValidatedWithAMessageForThePerson() throws {
        let ws = try world()
        #expect(throws: WorkspaceError.invalid("The name cannot be empty.")) { try ws.addProject(name: "   ", now: N0) }
        #expect(throws: WorkspaceError.invalid("The name can be at most 120 characters.")) { try ws.addProject(name: String(repeating: "x", count: 121), now: N0) }
        #expect(throws: WorkspaceError.invalid("A colour looks like #2F5BEA.")) { try ws.addProject(name: "x", color: "green", now: N0) }
        #expect(throws: WorkspaceError.invalid("Priority must be none, low, medium or high.")) { try ws.addProject(name: "x", priority: 4, now: N0) }
        #expect(throws: WorkspaceError.invalid("2027-02-30 is not a real date.")) { try ws.addProject(name: "x", dueDate: "2027-02-30", now: N0) }
        #expect(throws: WorkspaceError.unknownProject("nope")) { try ws.addProject(parentId: "nope", name: "x", now: N0) }
        #expect(try ws.addProject(name: "  Trimmed  ", color: "#00B894", now: N0).name == "Trimmed")
        #expect(try ws.addProject(name: "x", color: "#00B894", now: N0).color == "#00b894")
    }

    @Test func editChangesOnlyWhatWasAskedAndCanClear() throws {
        var ws = try world()
        let e = try ws.editProject("A", ProjectPatch(name: "Alpha 2", status: .paused, color: .some(nil), priority: 1, dueDate: .some("2027-03-01")), now: N1)
        #expect(e.name == "Alpha 2" && e.status == .paused && e.color == nil && e.priority == 1 && e.dueDate == "2027-03-01" && e.updatedAt == N1)
        #expect(e.shortDescription == ws.projects["A"]!.shortDescription)
        ws.apply(projects: [e])
        #expect(try ws.editProject("A", ProjectPatch(dueDate: .some(nil)), now: N1).dueDate == nil)
        #expect(throws: WorkspaceError.unknownProject("nope")) { try ws.editProject("nope", ProjectPatch(), now: N1) }
    }

    @Test func movingKeepsTheTreeValid() throws {
        var ws = try world()
        let m = try ws.moveProject("D", to: "A", now: N1)
        #expect(m.parentId == "A")
        ws.apply(projects: [m])
        #expect(ws.subprojects(of: "A").map(\.id) == ["B", "D"])                         // placed last
        #expect(try ws.moveProject("B", to: nil, now: N1).parentId == nil)
        #expect(throws: WorkspaceError.projectCycle) { try ws.moveProject("A", to: "C", now: N1) }       // under its own descendant
        #expect(throws: WorkspaceError.projectCycle) { try ws.moveProject("A", to: "A", now: N1) }
        #expect(try ws.moveProject("D", to: nil, now: N1).parentId == nil)                // and back to the top level
        #expect(try ws.moveProject("D", to: "A", now: "2026-12-21T00:00:00.000Z").updatedAt == m.updatedAt)     // already there: not an edit, so no new timestamp
    }

    @Test func nestingIsLimitedSoEveryProjectCanStillBeExported() throws {
        var ws = Workspace(); var parent: String? = nil
        for i in 0..<Workspace.maxProjectDepth { let p = try ws.addProject(id: "p\(i)", parentId: parent, name: "p\(i)", now: N0); ws.apply(projects: [p]); parent = p.id }
        #expect(throws: WorkspaceError.projectTooDeep) { try ws.addProject(parentId: parent, name: "one too many", now: N0) }
        let loose = try ws.addProject(id: "loose", name: "loose", now: N0); ws.apply(projects: [loose])
        let sub = try ws.addProject(id: "loose-kid", parentId: "loose", name: "kid", now: N0); ws.apply(projects: [sub])
        #expect(throws: WorkspaceError.projectTooDeep) { try ws.moveProject("loose", to: parent, now: N1) }         // moving a whole subtree counts its height too
    }

    @Test func deletingRemovesTheWholeTreeAndItsTasksAndCountsFollow() throws {
        var ws = try world()
        let gone = try ws.removeProject("B", now: N1)
        #expect(Set(gone.projects.map(\.id)) == ["B", "C"] && Set(gone.tasks.map(\.id)) == ["t1", "t2"])
        #expect(gone.projects.allSatisfy { $0.deletedAt == N1 && $0.updatedAt == N1 } && gone.tasks.allSatisfy { $0.deletedAt == N1 })
        ws.apply(projects: gone.projects, tasks: gone.tasks)
        #expect(ws.projects.keys.sorted() == ["A", "D"] && ws.tasks.isEmpty)
        #expect(ws.counts(project: "A").total == 0)
    }

    @Test func taskEditsAreValidatedAndTagsCleaned() throws {
        let ws = try world()
        #expect(throws: WorkspaceError.invalid("The title cannot be empty.")) { try ws.editTask("t1", title: "  ", now: N1) }
        #expect(throws: WorkspaceError.invalid("2027-13-01 is not a real date.")) { try ws.editTask("t1", dueDate: .some("2027-13-01"), now: N1) }
        let t = try ws.editTask("t1", title: " Renamed ", shortDescription: "s", description: "long", dueDate: .some("2027-01-05"), priority: 2, tags: [" a ", "b", "a", "", "b"], now: N1)
        #expect(t.title == "Renamed" && t.tags == ["a", "b"] && t.dueDate == "2027-01-05" && t.priority == 2)
        #expect(throws: WorkspaceError.invalid("A tag can be at most 40 characters.")) { try ws.editTask("t1", tags: [String(repeating: "x", count: 41)], now: N1) }
    }
}

@Suite struct ColourShades {
    @Test func matchTheWebAppsShadesExactly() throws {
        let f = try Fixtures.json("colour-variants.json") as! [String: Any]
        var wrong: [String] = []
        for c in f["cases"] as! [[String: Any]] {
            let hex = c["hex"] as! String, depth = c["depth"] as! Int, idx = c["idx"] as! Int, want = c["expect"] as! String
            let got = ProjectColor.variant(of: hex, depth: depth, siblingIndex: idx)
            if got != want { wrong.append("\(hex) depth \(depth) idx \(idx): \(got) != \(want)") }
        }
        #expect(wrong.isEmpty, "\(wrong.count) differ, first: \(wrong.first ?? "")")
    }

    @Test func aProjectUsesItsOwnColourElseAShadeOfTheNearestColouredAncestor() throws {
        var ws = try world()
        #expect(ws.color(ofProject: "A") == "#00b894")
        let b = ws.color(ofProject: "B"), c = ws.color(ofProject: "C")
        #expect(b == ProjectColor.variant(of: "#00b894", depth: 1) && c == ProjectColor.variant(of: "#00b894", depth: 2, siblingIndex: 0))
        #expect(b != "#00b894" && c != b)
        #expect(ws.color(ofProject: "D") == ProjectColor.fallback)                                      // nothing set anywhere above
        ws.apply(projects: [try ws.editProject("B", ProjectPatch(color: .some("#f47230")), now: N1)])
        #expect(ws.color(ofProject: "B") == "#f47230")
        #expect(ws.color(ofProject: "C") == ProjectColor.variant(of: "#f47230", depth: 1))               // the child now follows B
    }

    @Test func projectFilesCanCarryAPriority() throws {
        let json = #"{"schemaVersion":1,"project":{"name":"P","priority":"high","subprojects":[{"name":"S","priority":"low"}]}}"#
        let (ps, _) = try ProjectFile.load(Data(json.utf8), now: N0)
        #expect(ps.map(\.priority) == [3, 1])
    }
}
