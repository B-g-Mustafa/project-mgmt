import Foundation

public enum ProjectStatus: String, Codable, Sendable, CaseIterable { case active, paused, archived }

/// A project. Projects nest: `parentId == nil` is a top-level project. (Mirrors `Project` in packages/core.)
public struct Project: Equatable, Identifiable, Sendable {
    public var id: String
    public var parentId: String?
    public var position: String
    public var name: String
    public var shortDescription: String
    public var longDescription: String
    public var status: ProjectStatus
    public var color: String?
    public var priority: Int             // 0 none, 1 low (!), 2 medium (!!), 3 high (!!!)
    public var dueDate: String?          // YYYY-MM-DD
    public var createdAt: String         // normalised ISO 8601 UTC, e.g. 2026-12-10T10:00:00.000Z
    public var updatedAt: String
    public var deletedAt: String?

    public init(id: String, parentId: String? = nil, position: String, name: String, shortDescription: String = "", longDescription: String = "", status: ProjectStatus = .active, color: String? = nil, priority: Int = 0, dueDate: String? = nil, createdAt: String, updatedAt: String, deletedAt: String? = nil) {
        self.id = id; self.parentId = parentId; self.position = position; self.name = name; self.shortDescription = shortDescription
        self.longDescription = longDescription; self.status = status; self.color = color; self.priority = priority; self.dueDate = dueDate
        self.createdAt = createdAt; self.updatedAt = updatedAt; self.deletedAt = deletedAt
    }
}

/// A task. Tasks nest to any depth; `done` is authoritative for LEAVES only (always false on a task that has subtasks).
public struct TaskItem: Equatable, Identifiable, Sendable {
    public var id: String
    public var projectId: String
    public var parentId: String?
    public var position: String
    public var title: String
    public var shortDescription: String
    public var description: String
    public var done: Bool
    public var completedAt: String?
    public var dueDate: String?
    public var priority: Int             // 0 none, 1 low, 2 medium, 3 high
    public var tags: [String]
    public var collapsed: Bool
    public var createdAt: String
    public var updatedAt: String
    public var deletedAt: String?

    public init(id: String, projectId: String, parentId: String? = nil, position: String, title: String, shortDescription: String = "", description: String = "", done: Bool = false, completedAt: String? = nil, dueDate: String? = nil, priority: Int = 0, tags: [String] = [], collapsed: Bool = false, createdAt: String, updatedAt: String, deletedAt: String? = nil) {
        self.id = id; self.projectId = projectId; self.parentId = parentId; self.position = position; self.title = title
        self.shortDescription = shortDescription; self.description = description; self.done = done; self.completedAt = completedAt
        self.dueDate = dueDate; self.priority = priority; self.tags = tags; self.collapsed = collapsed
        self.createdAt = createdAt; self.updatedAt = updatedAt; self.deletedAt = deletedAt
    }
}

/// Row shapes of supabase/migrations/0001_init.sql (snake_case), as PostgREST sends and receives them.
public struct ProjectRow: Codable, Equatable, Sendable {
    public var id: String
    public var parent_id: String?
    public var position: String
    public var name: String
    public var short_description: String
    public var long_description: String
    public var status: ProjectStatus
    public var color: String?
    public var priority: Int?            // absent on rows written before projects had a priority
    public var due_date: String?
    public var created_at: String
    public var client_updated_at: String
    public var deleted_at: String?
    public var server_updated_at: String?

    // `null` fields must be SENT as null (not omitted): an omitted column would keep its old value on the server.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id); try c.encode(parent_id, forKey: .parent_id); try c.encode(position, forKey: .position)
        try c.encode(name, forKey: .name); try c.encode(short_description, forKey: .short_description); try c.encode(long_description, forKey: .long_description)
        try c.encode(status, forKey: .status); try c.encode(color, forKey: .color); try c.encode(priority ?? 0, forKey: .priority); try c.encode(due_date, forKey: .due_date)
        try c.encode(created_at, forKey: .created_at); try c.encode(client_updated_at, forKey: .client_updated_at); try c.encode(deleted_at, forKey: .deleted_at)
    }
}

public struct TaskRow: Codable, Equatable, Sendable {
    public var id: String
    public var project_id: String
    public var parent_id: String?
    public var position: String
    public var title: String
    public var short_description: String
    public var description: String
    public var done: Bool
    public var completed_at: String?
    public var due_date: String?
    public var priority: Int
    public var tags: [String]
    public var collapsed: Bool
    public var created_at: String
    public var client_updated_at: String
    public var deleted_at: String?
    public var server_updated_at: String?

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id); try c.encode(project_id, forKey: .project_id); try c.encode(parent_id, forKey: .parent_id)
        try c.encode(position, forKey: .position); try c.encode(title, forKey: .title); try c.encode(short_description, forKey: .short_description)
        try c.encode(description, forKey: .description); try c.encode(done, forKey: .done); try c.encode(completed_at, forKey: .completed_at)
        try c.encode(due_date, forKey: .due_date); try c.encode(priority, forKey: .priority); try c.encode(tags, forKey: .tags)
        try c.encode(collapsed, forKey: .collapsed); try c.encode(created_at, forKey: .created_at)
        try c.encode(client_updated_at, forKey: .client_updated_at); try c.encode(deleted_at, forKey: .deleted_at)
    }
}

private func norm(_ s: String) -> String { Iso.normalize(s) ?? s }
private func normOpt(_ s: String?) -> String? { s.flatMap { $0.isEmpty ? nil : norm($0) } }

public extension Project {
    var row: ProjectRow { ProjectRow(id: id, parent_id: parentId, position: position, name: name, short_description: shortDescription, long_description: longDescription, status: status, color: color, priority: priority, due_date: dueDate, created_at: createdAt, client_updated_at: updatedAt, deleted_at: deletedAt, server_updated_at: nil) }
    init(row r: ProjectRow) {
        self.init(id: r.id, parentId: r.parent_id, position: r.position, name: r.name, shortDescription: r.short_description, longDescription: r.long_description, status: r.status, color: r.color, priority: min(3, max(0, r.priority ?? 0)), dueDate: r.due_date, createdAt: norm(r.created_at), updatedAt: norm(r.client_updated_at), deletedAt: normOpt(r.deleted_at))
    }
}
public extension TaskItem {
    var row: TaskRow { TaskRow(id: id, project_id: projectId, parent_id: parentId, position: position, title: title, short_description: shortDescription, description: description, done: done, completed_at: completedAt, due_date: dueDate, priority: priority, tags: tags, collapsed: collapsed, created_at: createdAt, client_updated_at: updatedAt, deleted_at: deletedAt, server_updated_at: nil) }
    init(row r: TaskRow) {
        self.init(id: r.id, projectId: r.project_id, parentId: r.parent_id, position: r.position, title: r.title, shortDescription: r.short_description, description: r.description, done: r.done, completedAt: normOpt(r.completed_at), dueDate: r.due_date, priority: r.priority, tags: r.tags, collapsed: r.collapsed, createdAt: norm(r.created_at), updatedAt: norm(r.client_updated_at), deletedAt: normOpt(r.deleted_at))
    }
}

/// Newer `updatedAt` wins; on an exact tie the remote copy wins, so every device converges on the same row.
public func lastWriterWins<T>(local: T, remote: T, updatedAt: (T) -> String) -> T {
    updatedAt(local) > updatedAt(remote) ? local : remote
}
