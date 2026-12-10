import Foundation

public struct Counts: Equatable, Sendable {
    public var done: Int
    public var total: Int
    public init(done: Int, total: Int) { self.done = done; self.total = total }
    public var remaining: Int { total - done }
    /// 0...1 (an empty project is 0, not NaN)
    public var fraction: Double { total == 0 ? 0 : Double(done) / Double(total) }
    public var percent: Int { Int((fraction * 100).rounded()) }
}

public enum WorkspaceError: Error, Equatable {
    case unknownProject(String), unknownTask(String), parentInAnotherProject, tooDeep, notALeaf(String)
}

/// The live projects and tasks of one user, with progress worked out. A port of the progress engine in packages/core,
/// checked against schema/fixtures/engine-cases.json.
///
///  - progress = ticked LEAVES ÷ all leaves; a task with subtasks has no tick of its own
///  - a project's counts include its subprojects
///  - it is a value type: change it by `apply`-ing the entities a command returned, then read again
public struct Workspace: Sendable {
    public static let maxTaskDepth = 64

    public private(set) var projects: [String: Project] = [:]
    public private(set) var tasks: [String: TaskItem] = [:]
    private var subprojectIds: [String: [String]] = [:]        // "" = top level
    private var rootIds: [String: [String]] = [:]              // project id -> its top-level tasks
    private var childIds: [String: [String]] = [:]             // task id -> its subtasks
    private var taskCount: [String: Counts] = [:]
    private var projectCount: [String: Counts] = [:]
    private var ownCount: [String: Counts] = [:]

    public init(projects ps: [Project] = [], tasks ts: [TaskItem] = []) { rebuild(projects: ps, tasks: ts) }

    /// Replace/add entities (a tombstone, `deletedAt != nil`, removes one) and recompute.
    public mutating func apply(projects ps: [Project] = [], tasks ts: [TaskItem] = []) {
        var p = projects, t = tasks
        for x in ps { p[x.id] = x }
        for x in ts { t[x.id] = x }
        rebuild(projects: Array(p.values), tasks: Array(t.values))
    }

    private mutating func rebuild(projects ps: [Project], tasks ts: [TaskItem]) {
        // Only live entities whose whole ancestry is live: a child never shows under a deleted parent.
        let liveProjects = Dictionary(uniqueKeysWithValues: ps.filter { $0.deletedAt == nil }.map { ($0.id, $0) })
        func projectIsLive(_ id: String) -> Bool {
            var seen = Set<String>(), cur: String? = id
            while let c = cur { guard let p = liveProjects[c], seen.insert(c).inserted else { return false }; cur = p.parentId }
            return true
        }
        projects = liveProjects.filter { projectIsLive($0.key) }
        let liveTasks = Dictionary(uniqueKeysWithValues: ts.filter { $0.deletedAt == nil && projects[$0.projectId] != nil }.map { ($0.id, $0) })
        func taskIsLive(_ id: String) -> Bool {
            var seen = Set<String>(), cur: String? = id
            while let c = cur { guard let t = liveTasks[c], seen.insert(c).inserted else { return false }; cur = t.parentId }
            return true
        }
        tasks = liveTasks.filter { taskIsLive($0.key) }

        subprojectIds = [:]; rootIds = [:]; childIds = [:]
        for p in projects.values { subprojectIds[p.parentId ?? "", default: []].append(p.id) }
        for t in tasks.values {
            if let par = t.parentId { childIds[par, default: []].append(t.id) } else { rootIds[t.projectId, default: []].append(t.id) }
        }
        let projectOrder = { (a: String, b: String) in comparePosition((self.projects[a]!.position, a), (self.projects[b]!.position, b)) }
        let taskOrder = { (a: String, b: String) in comparePosition((self.tasks[a]!.position, a), (self.tasks[b]!.position, b)) }
        for k in subprojectIds.keys { subprojectIds[k]!.sort(by: projectOrder) }
        for k in rootIds.keys { rootIds[k]!.sort(by: taskOrder) }
        for k in childIds.keys { childIds[k]!.sort(by: taskOrder) }

        taskCount = [:]; ownCount = [:]; projectCount = [:]
        for id in tasks.keys { _ = counts(ofTaskId: id) }
        for id in projects.keys { _ = counts(ofProjectId: id) }
    }

    @discardableResult private mutating func counts(ofTaskId id: String) -> Counts {
        if let c = taskCount[id] { return c }
        let kids = childIds[id] ?? []
        var c = Counts(done: 0, total: 0)
        if kids.isEmpty { c = Counts(done: tasks[id]!.done ? 1 : 0, total: 1) }
        else { for k in kids { let kc = counts(ofTaskId: k); c.done += kc.done; c.total += kc.total } }
        taskCount[id] = c
        return c
    }
    @discardableResult private mutating func counts(ofProjectId id: String) -> Counts {
        if let c = projectCount[id] { return c }
        var own = Counts(done: 0, total: 0)
        for r in rootIds[id] ?? [] { let c = counts(ofTaskId: r); own.done += c.done; own.total += c.total }
        ownCount[id] = own
        var all = own
        for s in subprojectIds[id] ?? [] { let c = counts(ofProjectId: s); all.done += c.done; all.total += c.total }
        projectCount[id] = all
        return all
    }

    // ───────────── reads ─────────────
    public func subprojects(of parentId: String?) -> [Project] { (subprojectIds[parentId ?? ""] ?? []).compactMap { projects[$0] } }
    public func rootTasks(of projectId: String) -> [TaskItem] { (rootIds[projectId] ?? []).compactMap { tasks[$0] } }
    public func children(of taskId: String) -> [TaskItem] { (childIds[taskId] ?? []).compactMap { tasks[$0] } }
    public func isBranch(_ taskId: String) -> Bool { !(childIds[taskId] ?? []).isEmpty }
    public func counts(task id: String) -> Counts { taskCount[id] ?? Counts(done: 0, total: 0) }
    /// Includes subprojects.
    public func counts(project id: String) -> Counts { projectCount[id] ?? Counts(done: 0, total: 0) }
    /// This project's own tasks only.
    public func ownCounts(project id: String) -> Counts { ownCount[id] ?? Counts(done: 0, total: 0) }
    public func isComplete(_ taskId: String) -> Bool { let c = counts(task: taskId); return c.total > 0 && c.done == c.total }

    /// Leaves under a task (or the task itself if it is a leaf), in outline order. Iterative.
    public func leaves(under taskId: String) -> [TaskItem] {
        var out: [TaskItem] = [], stack = [taskId]
        while let id = stack.popLast() {
            let kids = childIds[id] ?? []
            if kids.isEmpty { if let t = tasks[id] { out.append(t) } } else { stack.append(contentsOf: kids.reversed()) }
        }
        return out
    }
    /// Every project id under `projectId`, itself included.
    public func projectTree(_ projectId: String) -> [String] {
        var out: [String] = [], stack = [projectId]
        while let id = stack.popLast() { out.append(id); stack.append(contentsOf: (subprojectIds[id] ?? []).reversed()) }
        return out
    }
    public func depth(ofTask id: String) -> Int {
        var d = 0, cur = tasks[id]?.parentId
        while let c = cur { d += 1; cur = tasks[c]?.parentId }
        return d
    }

    // ───────────── commands: each returns the entities to save (and does not change the workspace) ─────────────

    /// Leaf: flip it. Group: tick every leaf under it, or, if they are all ticked already, reopen them all.
    public func toggle(_ id: String, now: String) throws -> [TaskItem] {
        guard let t = tasks[id] else { throw WorkspaceError.unknownTask(id) }
        if !isBranch(id) { return [setDone(t, !t.done, now)] }
        let complete = isComplete(id)
        return leaves(under: id).filter { $0.done == complete }.map { setDone($0, !complete, now) }
    }

    /// Set a leaf's state. Throws for a task with subtasks, whose state is derived.
    public func setDone(_ id: String, _ done: Bool, now: String) throws -> [TaskItem] {
        guard let t = tasks[id] else { throw WorkspaceError.unknownTask(id) }
        if isBranch(id) { throw WorkspaceError.notALeaf(id) }
        return t.done == done ? [] : [setDone(t, done, now)]
    }
    private func setDone(_ t: TaskItem, _ done: Bool, _ now: String) -> TaskItem {
        var x = t; x.done = done; x.completedAt = done ? now : nil; x.updatedAt = now; return x
    }

    /// Append a new task at the end of `parentId`'s subtasks (or the project's top level). If the parent was a leaf it
    /// becomes a group and reopens: its own tick is replaced by its children's. Returns the new task, then the parent if it changed.
    public func addTask(id: String = UlidGenerator.shared.next(), projectId: String, parentId: String? = nil, title: String, shortDescription: String = "", now: String) throws -> [TaskItem] {
        guard projects[projectId] != nil else { throw WorkspaceError.unknownProject(projectId) }
        var out: [TaskItem] = []
        let siblings: [TaskItem]
        if let pid = parentId {
            guard var parent = tasks[pid] else { throw WorkspaceError.unknownTask(pid) }
            guard parent.projectId == projectId else { throw WorkspaceError.parentInAnotherProject }
            guard depth(ofTask: pid) + 2 <= Self.maxTaskDepth else { throw WorkspaceError.tooDeep }
            siblings = children(of: pid)
            if siblings.isEmpty { parent.done = false; parent.completedAt = nil; parent.updatedAt = now; out.append(parent) }
        } else { siblings = rootTasks(of: projectId) }
        let task = TaskItem(id: id, projectId: projectId, parentId: parentId, position: try OrderKey.between(siblings.last?.position, nil), title: title, shortDescription: shortDescription, createdAt: now, updatedAt: now)
        return [task] + out
    }

    /// Tombstone a task and everything under it (so the deletion syncs).
    public func removeTask(_ id: String, now: String) throws -> [TaskItem] {
        guard tasks[id] != nil else { throw WorkspaceError.unknownTask(id) }
        var out: [TaskItem] = [], stack = [id]
        while let c = stack.popLast() { var t = tasks[c]!; t.deletedAt = now; t.updatedAt = now; out.append(t); stack.append(contentsOf: childIds[c] ?? []) }
        return out
    }

    /// Edit the text fields of a task.
    public func editTask(_ id: String, title: String? = nil, shortDescription: String? = nil, description: String? = nil, dueDate: String?? = nil, priority: Int? = nil, now: String) throws -> TaskItem {
        guard var t = tasks[id] else { throw WorkspaceError.unknownTask(id) }
        if let v = title { t.title = v }
        if let v = shortDescription { t.shortDescription = v }
        if let v = description { t.description = v }
        if let v = dueDate { t.dueDate = v }
        if let v = priority { t.priority = min(3, max(0, v)) }
        t.updatedAt = now
        return t
    }
}
