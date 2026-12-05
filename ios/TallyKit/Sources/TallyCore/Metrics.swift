import Foundation

/// What the project dashboard shows. `today` is `YYYY-MM-DD`. Mirrors metrics() in packages/core.
public struct Metrics: Equatable, Sendable {
    public var counts: Counts
    public var overdue: [TaskItem]
    public var dueSoon: [TaskItem]      // due today or within the next 7 days
    public var sections: [Section]
    public struct Section: Equatable, Sendable { public var task: TaskItem; public var counts: Counts }
}

public extension Workspace {
    func metrics(project projectId: String, today: String) -> Metrics {
        let ids = Set(projectTree(projectId))
        let open = tasks.values.filter { ids.contains($0.projectId) && !isBranch($0.id) && !$0.done && $0.dueDate != nil }
            .sorted { ($0.dueDate!, $0.id) < ($1.dueDate!, $1.id) }
        let overdue = open.filter { (Iso.dayDiff(today, $0.dueDate!) ?? 0) < 0 }
        let soon = open.filter { let n = Iso.dayDiff(today, $0.dueDate!) ?? -1; return n >= 0 && n <= 7 }
        let sections = rootTasks(of: projectId).map { Metrics.Section(task: $0, counts: counts(task: $0.id)) }
        return Metrics(counts: counts(project: projectId), overdue: overdue, dueSoon: soon, sections: sections)
    }
}
