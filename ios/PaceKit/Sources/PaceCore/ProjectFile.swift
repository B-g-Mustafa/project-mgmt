import Foundation

/// Reads the JSON interchange format (schema/project.schema.json) into entities. Used by tests and previews;
/// the app itself gets its data from sync. It is deliberately lenient: full validation lives in the TypeScript importer.
public enum ProjectFile {
    public enum LoadError: Error, Equatable { case notAProjectFile }
    static let priorityNames = ["none", "low", "medium", "high"]

    public static func load(_ data: Data, now: String = Iso.now(), ids: UlidGenerator = .shared) throws -> (projects: [Project], tasks: [TaskItem]) {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw LoadError.notAProjectFile }
        let top = (root["projects"] as? [[String: Any]]) ?? (root["project"] as? [String: Any]).map { [$0] }
        guard let list = top else { throw LoadError.notAProjectFile }
        var projects: [Project] = [], tasks: [TaskItem] = []
        var last: String?
        for raw in list { last = try add(raw, parent: nil, after: last, now: now, ids: ids, projects: &projects, tasks: &tasks) }
        return (projects, tasks)
    }

    @discardableResult
    private static func add(_ raw: [String: Any], parent: String?, after: String?, now: String, ids: UlidGenerator, projects: inout [Project], tasks: inout [TaskItem]) throws -> String {
        let key = try OrderKey.between(after, nil)
        let created = (raw["createdAt"] as? String).flatMap(Iso.normalize) ?? now
        let p = Project(id: ids.next(), parentId: parent, position: key, name: raw["name"] as? String ?? "Untitled",
                        shortDescription: raw["shortDescription"] as? String ?? "", longDescription: raw["longDescription"] as? String ?? "",
                        status: (raw["status"] as? String).flatMap(ProjectStatus.init(rawValue:)) ?? .active, color: raw["color"] as? String,
                        priority: (raw["priority"] as? String).flatMap { priorityNames.firstIndex(of: $0) } ?? 0,
                        dueDate: raw["dueDate"] as? String, createdAt: created, updatedAt: now)
        projects.append(p)
        var lastTask: String?
        for t in raw["tasks"] as? [[String: Any]] ?? [] { lastTask = try addTask(t, project: p.id, parent: nil, after: lastTask, now: now, ids: ids, tasks: &tasks) }
        var lastSub: String?
        for s in raw["subprojects"] as? [[String: Any]] ?? [] { lastSub = try add(s, parent: p.id, after: lastSub, now: now, ids: ids, projects: &projects, tasks: &tasks) }
        return key
    }

    private static func addTask(_ raw: [String: Any], project: String, parent: String?, after: String?, now: String, ids: UlidGenerator, tasks: inout [TaskItem]) throws -> String {
        let key = try OrderKey.between(after, nil)
        let subs = raw["subtasks"] as? [[String: Any]] ?? []
        let done = subs.isEmpty && (raw["done"] as? Bool ?? false)          // only a leaf can be ticked
        let prio: Int = {
            if let n = raw["priority"] as? Int { return min(3, max(0, n)) }
            if let s = raw["priority"] as? String, let i = priorityNames.firstIndex(of: s) { return i }
            return 0
        }()
        let t = TaskItem(id: ids.next(), projectId: project, parentId: parent, position: key, title: raw["title"] as? String ?? "Untitled",
                         shortDescription: raw["shortDescription"] as? String ?? "", description: raw["description"] as? String ?? "",
                         done: done, completedAt: done ? ((raw["completedAt"] as? String).flatMap(Iso.normalize) ?? now) : nil,
                         dueDate: raw["dueDate"] as? String, priority: prio, tags: raw["tags"] as? [String] ?? [],
                         createdAt: (raw["createdAt"] as? String).flatMap(Iso.normalize) ?? now, updatedAt: now)
        tasks.append(t)
        var lastSub: String?
        for s in subs { lastSub = try addTask(s, project: project, parent: t.id, after: lastSub, now: now, ids: ids, tasks: &tasks) }
        return key
    }
}
