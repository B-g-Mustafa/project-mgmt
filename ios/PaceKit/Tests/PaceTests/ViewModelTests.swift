import Foundation
import SwiftUI
import Testing
@testable import PaceCore
@testable import PaceSync
@testable import PaceUI

@Suite struct SyncSummaryWording {
    private func status(_ state: SyncState, pending: Int = 0) -> SyncStatus { var s = SyncStatus(); s.state = state; s.pending = pending; return s }
    @Test func sameWordsAsTheWebApp() {
        #expect(SyncSummary(status(.idle)) == SyncSummary(status(.idle)))
        #expect(SyncSummary(status(.idle)).label == "Synced" && SyncSummary(status(.idle)).tone == .ok)
        #expect(SyncSummary(status(.idle, pending: 3)).label == "3 waiting to upload")
        #expect(SyncSummary(status(.syncing)).label == "Syncing…" && SyncSummary(status(.syncing)).tone == .busy)
        #expect(SyncSummary(status(.offline)).label == "Offline")
        #expect(SyncSummary(status(.offline, pending: 2)).label == "Offline · 2 waiting" && SyncSummary(status(.offline, pending: 2)).tone == .warn)
        #expect(SyncSummary(status(.signedOut)).label == "Sign in again")
        #expect(SyncSummary(status(.unavailable)).label == "Server unavailable · will retry")
        #expect(SyncSummary(status(.idle), signedIn: false).label == "Sign in to sync")
    }
}

@Suite struct OutlineBuilding {
    @Test func projectsAndTasksBecomeTreesWithCounts() throws {
        let (p, t) = try ProjectFile.load(Data(contentsOf: Fixtures.sample), now: T0)
        let ws = Workspace(projects: p, tasks: t)
        let top = ws.projectNodes(of: nil)
        #expect(top.count == 1 && top[0].counts == Counts(done: 13, total: 30))
        let outline = ws.taskOutline(project: top[0].id)
        #expect(outline.map(\.task.title).first == "Research & discovery")
        func total(_ ns: [TaskNode]) -> Int { ns.reduce(0) { $0 + 1 + total($1.children ?? []) } }
        #expect(total(outline) == ws.tasks.count)                                        // every task appears exactly once
        #expect(outline.allSatisfy { $0.children == nil || !$0.children!.isEmpty })        // a leaf has no disclosure arrow, a group has children
        let build = outline.first { $0.task.title == "Build" }!
        #expect(build.counts == Counts(done: 3, total: 10) && build.children!.contains { $0.task.title == "Frontend" })
    }

    @Test func subprojectsAreNotInTheTopLevelListButInsideTheirParent() throws {
        let (p, t) = try ProjectFile.load(Fixtures.data("nested-projects.json"), now: T0)
        let ws = Workspace(projects: p, tasks: t)
        #expect(ws.projectNodes(of: nil).count == 1)
        let root = ws.projectNodes(of: nil)[0]
        #expect(!ws.projectNodes(of: root.id).isEmpty)
    }
}

@Suite struct Colours {
    @Test func parsesProjectColours() {
        #expect(Color(hex: "#2F5BEA") != nil)
        #expect(Color(hex: " #00ff00 ") != nil)
        #expect(Color(hex: nil) == nil && Color(hex: "2F5BEA") == nil && Color(hex: "#abc") == nil && Color(hex: "#GGGGGG") == nil)
    }
}

@Suite struct FormHelpers {
    @Test func dueDatesRoundTripBetweenTextAndPickerInAnyTimeZone() {
        for tz in ["UTC", "Pacific/Auckland", "America/Los_Angeles", "Asia/Kolkata"] {
            var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: tz)!
            for day in ["2026-12-31", "2027-01-01", "2028-02-29", "2026-03-29"] {
                let d = DayText.date(day, calendar: cal)
                #expect(d != nil && DayText.string(d!, calendar: cal) == day, "\(tz) \(day)")
            }
        }
        #expect(DayText.date("2027-02-30") == nil && DayText.date("soon") == nil && DayText.date(nil) == nil && DayText.date("2027-1-5") == nil)
    }

    @Test func theMoveUnderPickerListsProjectsDepthFirstWithoutTheOneBeingMoved() throws {
        var ws = Workspace()
        for (id, parent) in [("A", nil), ("B", "A"), ("C", "B"), ("D", nil), ("E", "D")] as [(String, String?)] {
            ws.apply(projects: [try ws.addProject(id: id, parentId: parent, name: id, now: T0)])
        }
        #expect(ws.projectOutline().map { "\($0.project.id)\($0.depth)" } == ["A0", "B1", "C2", "D0", "E1"])
        #expect(ws.projectOutline(excludingTree: "B").map(\.project.id) == ["A", "D", "E"])          // B and its subproject C are not offered
    }
}
