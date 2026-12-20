import Foundation
import SQLite3
import PaceCore

public enum SQLValue: Equatable, Sendable { case null, int(Int64), text(String) }
public struct SQLStatement: Sendable { public var sql: String; public var params: [SQLValue]
    public init(_ sql: String, _ params: [SQLValue] = []) { self.sql = sql; self.params = params } }
public struct SQLiteError: Error, CustomStringConvertible { public let message: String; public var description: String { message } }

private let TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/// A thin wrapper over the system SQLite. Two operations only, mirroring the SqlDriver interface of the TypeScript stores:
/// `select` (one read) and `batch` (several writes as ONE transaction: all take effect or none do).
public final class SQLiteDatabase: @unchecked Sendable {
    private var db: OpaquePointer?
    private let lock = NSLock()

    /// `path` may be ":memory:".
    public init(path: String) throws {
        guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else {
            let m = db.map { String(cString: sqlite3_errmsg($0)) } ?? "cannot open database"; sqlite3_close(db); throw SQLiteError(message: m)
        }
        // WAL keeps a crash mid-write from corrupting the file. These pragmas cannot run inside a transaction, so not via `batch`.
        if path != ":memory:" { try execute("PRAGMA journal_mode = WAL"); try execute("PRAGMA synchronous = NORMAL") }
    }

    private func execute(_ sql: String) throws {
        lock.lock(); defer { lock.unlock() }
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw SQLiteError(message: message) }
    }
    deinit { sqlite3_close(db) }

    private var message: String { String(cString: sqlite3_errmsg(db)) }

    private func bind(_ st: OpaquePointer?, _ params: [SQLValue]) throws {
        for (i, p) in params.enumerated() {
            let idx = Int32(i + 1)
            let rc: Int32
            switch p {
            case .null: rc = sqlite3_bind_null(st, idx)
            case .int(let v): rc = sqlite3_bind_int64(st, idx, v)
            case .text(let s): rc = sqlite3_bind_text(st, idx, s, -1, TRANSIENT)
            }
            guard rc == SQLITE_OK else { throw SQLiteError(message: message) }
        }
    }

    public func select(_ sql: String, _ params: [SQLValue] = []) throws -> [[String: SQLValue]] {
        lock.lock(); defer { lock.unlock() }
        var st: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK else { throw SQLiteError(message: message) }
        defer { sqlite3_finalize(st) }
        try bind(st, params)
        var rows: [[String: SQLValue]] = []
        let n = sqlite3_column_count(st)
        while true {
            let rc = sqlite3_step(st)
            if rc == SQLITE_DONE { break }
            guard rc == SQLITE_ROW else { throw SQLiteError(message: message) }
            var row: [String: SQLValue] = [:]
            for c in 0..<n {
                let name = String(cString: sqlite3_column_name(st, c))
                switch sqlite3_column_type(st, c) {
                case SQLITE_INTEGER: row[name] = .int(sqlite3_column_int64(st, c))
                case SQLITE_TEXT: row[name] = .text(String(cString: sqlite3_column_text(st, c)))
                default: row[name] = .null
                }
            }
            rows.append(row)
        }
        return rows
    }

    public func batch(_ statements: [SQLStatement]) throws {
        if statements.isEmpty { return }
        lock.lock(); defer { lock.unlock() }
        guard sqlite3_exec(db, "BEGIN", nil, nil, nil) == SQLITE_OK else { throw SQLiteError(message: message) }
        do {
            for s in statements {
                var st: OpaquePointer?
                guard sqlite3_prepare_v2(db, s.sql, -1, &st, nil) == SQLITE_OK else { throw SQLiteError(message: message) }
                defer { sqlite3_finalize(st) }
                try bind(st, s.params)
                var rc = sqlite3_step(st)
                while rc == SQLITE_ROW { rc = sqlite3_step(st) }          // e.g. PRAGMA statements that report a value
                guard rc == SQLITE_DONE else { throw SQLiteError(message: message) }
            }
            guard sqlite3_exec(db, "COMMIT", nil, nil, nil) == SQLITE_OK else { throw SQLiteError(message: message) }
        } catch {
            sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            throw error
        }
    }
}

/// LocalStore on SQLite. The schema and the SQL are the same as `SqlLocalStore` in packages/store (the Mac app's store),
/// so the two apps agree on what is saved and queued. The upload queue stores pointers (id + timestamp), not row copies:
/// the row sent is built from the entity table at upload time.
public actor SQLiteStore: LocalStore {
    /// Schema history, oldest first; SQLite's `user_version` is the number of steps applied. NEVER edit a step, only append.
    public static let migrations: [[String]] = [[
        """
        CREATE TABLE projects (
          id TEXT PRIMARY KEY, parent_id TEXT, position TEXT NOT NULL, name TEXT NOT NULL,
          short_description TEXT NOT NULL, long_description TEXT NOT NULL, status TEXT NOT NULL, color TEXT, due_date TEXT,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
        ) WITHOUT ROWID
        """,
        """
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, position TEXT NOT NULL, title TEXT NOT NULL,
          short_description TEXT NOT NULL, description TEXT NOT NULL, done INTEGER NOT NULL, completed_at TEXT, due_date TEXT,
          priority INTEGER NOT NULL, tags TEXT NOT NULL, collapsed INTEGER NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
        ) WITHOUT ROWID
        """,
        "CREATE INDEX tasks_by_project ON tasks (project_id)",
        "CREATE TABLE outbox_projects (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, updated_at TEXT NOT NULL)",
        "CREATE TABLE outbox_tasks (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, updated_at TEXT NOT NULL)",
        "CREATE TABLE rejected (n INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, id TEXT NOT NULL, reason TEXT NOT NULL)",
        "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
    ], [
        // 2: projects get a priority (0 none … 3 high). Same step as the Mac app's database.
        "ALTER TABLE projects ADD COLUMN priority INTEGER NOT NULL DEFAULT 0",
    ]]

    private let db: SQLiteDatabase
    private static let pcols = "id, parent_id, position, name, short_description, long_description, status, color, priority, due_date, created_at, updated_at, deleted_at"
    private static let tcols = "id, project_id, parent_id, position, title, short_description, description, done, completed_at, due_date, priority, tags, collapsed, created_at, updated_at, deleted_at"
    private static let chunk = 400          // under SQLite's default 999-variable limit

    public init(path: String, migrations: [[String]] = SQLiteStore.migrations) throws {
        let d = try SQLiteDatabase(path: path)
        let have = Int(Self.int(try d.select("PRAGMA user_version").first?["user_version"]))
        if have > migrations.count { throw SQLiteError(message: "The data on this device was written by a newer version of Pace. Update the app to open it.") }
        if have < migrations.count {        // every missing step and the version bump in ONE transaction
            try d.batch(migrations[have...].flatMap { $0 }.map { SQLStatement($0) } + [SQLStatement("PRAGMA user_version = \(migrations.count)")])
        }
        db = d
    }

    public static func inMemory() throws -> SQLiteStore { try SQLiteStore(path: ":memory:") }
    public nonisolated var raw: SQLiteDatabase { db }

    private static func text(_ v: SQLValue?) -> String { if case .text(let s)? = v { return s }; return "" }
    private static func textOpt(_ v: SQLValue?) -> String? { if case .text(let s)? = v { return s }; return nil }
    private static func int(_ v: SQLValue?) -> Int64 { if case .int(let n)? = v { return n }; return 0 }
    private static func opt(_ s: String?) -> SQLValue { s.map(SQLValue.text) ?? .null }

    private static func project(_ r: [String: SQLValue]) -> Project {
        Project(id: text(r["id"]), parentId: textOpt(r["parent_id"]), position: text(r["position"]), name: text(r["name"]), shortDescription: text(r["short_description"]), longDescription: text(r["long_description"]), status: ProjectStatus(rawValue: text(r["status"])) ?? .active, color: textOpt(r["color"]), priority: Int(int(r["priority"])), dueDate: textOpt(r["due_date"]), createdAt: text(r["created_at"]), updatedAt: text(r["updated_at"]), deletedAt: textOpt(r["deleted_at"]))
    }
    private static func task(_ r: [String: SQLValue]) -> TaskItem {
        let tags = (try? JSONDecoder().decode([String].self, from: Data(text(r["tags"]).utf8))) ?? []
        return TaskItem(id: text(r["id"]), projectId: text(r["project_id"]), parentId: textOpt(r["parent_id"]), position: text(r["position"]), title: text(r["title"]), shortDescription: text(r["short_description"]), description: text(r["description"]), done: int(r["done"]) == 1, completedAt: textOpt(r["completed_at"]), dueDate: textOpt(r["due_date"]), priority: Int(int(r["priority"])), tags: tags, collapsed: int(r["collapsed"]) == 1, createdAt: text(r["created_at"]), updatedAt: text(r["updated_at"]), deletedAt: textOpt(r["deleted_at"]))
    }
    private static func upsert(_ p: Project) -> SQLStatement {
        SQLStatement("INSERT OR REPLACE INTO projects (\(pcols)) VALUES (\(Array(repeating: "?", count: 13).joined(separator: ",")))",
                     [.text(p.id), opt(p.parentId), .text(p.position), .text(p.name), .text(p.shortDescription), .text(p.longDescription), .text(p.status.rawValue), opt(p.color), .int(Int64(p.priority)), opt(p.dueDate), .text(p.createdAt), .text(p.updatedAt), opt(p.deletedAt)])
    }
    private static func upsert(_ t: TaskItem) -> SQLStatement {
        let tags = String(decoding: (try? JSONEncoder().encode(t.tags)) ?? Data("[]".utf8), as: UTF8.self)
        return SQLStatement("INSERT OR REPLACE INTO tasks (\(tcols)) VALUES (\(Array(repeating: "?", count: 16).joined(separator: ",")))",
                            [.text(t.id), .text(t.projectId), opt(t.parentId), .text(t.position), .text(t.title), .text(t.shortDescription), .text(t.description), .int(t.done ? 1 : 0), opt(t.completedAt), opt(t.dueDate), .int(Int64(t.priority)), .text(tags), .int(t.collapsed ? 1 : 0), .text(t.createdAt), .text(t.updatedAt), opt(t.deletedAt)])
    }
    // INSERT OR REPLACE on the UNIQUE id drops the old queue entry and appends a new one: one entry per id, newest last
    private static func queue(_ table: Table, _ id: String, _ updatedAt: String) -> SQLStatement {
        SQLStatement("INSERT OR REPLACE INTO outbox_\(table.rawValue) (id, updated_at) VALUES (?, ?)", [.text(id), .text(Iso.normalize(updatedAt) ?? updatedAt)])
    }

    public func loadAll() throws -> (projects: [Project], tasks: [TaskItem]) {
        (try db.select("SELECT \(Self.pcols) FROM projects").map(Self.project), try db.select("SELECT \(Self.tcols) FROM tasks").map(Self.task))
    }
    private func byIds<T>(_ table: String, _ cols: String, _ ids: [String], _ map: ([String: SQLValue]) -> T) throws -> [T] {
        var out: [T] = []
        var i = 0
        while i < ids.count {
            let part = Array(ids[i..<min(i + Self.chunk, ids.count)]); i += Self.chunk
            out += try db.select("SELECT \(cols) FROM \(table) WHERE id IN (\(Array(repeating: "?", count: part.count).joined(separator: ",")))", part.map(SQLValue.text)).map(map)
        }
        return out
    }
    public func getProjects(_ ids: [String]) throws -> [Project] { try byIds("projects", Self.pcols, ids, Self.project) }
    public func getTasks(_ ids: [String]) throws -> [TaskItem] { try byIds("tasks", Self.tcols, ids, Self.task) }

    public func commit(projects: [Project], tasks: [TaskItem]) throws {
        try db.batch(projects.flatMap { [Self.upsert($0), Self.queue(.projects, $0.id, $0.updatedAt)] } + tasks.flatMap { [Self.upsert($0), Self.queue(.tasks, $0.id, $0.updatedAt)] })
    }
    public func applyRemote(projects: [Project], tasks: [TaskItem]) throws { try db.batch(projects.map(Self.upsert) + tasks.map(Self.upsert)) }

    public func peekOutbox(limit: Int) throws -> (projects: [ProjectRow], tasks: [TaskRow]) {
        func pick(_ table: String, _ cols: String) throws -> [[String: SQLValue]] {
            try db.select("SELECT \(cols.components(separatedBy: ", ").map { "e." + $0 }.joined(separator: ", ")) FROM outbox_\(table) q JOIN \(table) e ON e.id = q.id ORDER BY q.seq LIMIT ?", [.int(Int64(limit))])
        }
        return (try pick("projects", Self.pcols).map { Self.project($0).row }, try pick("tasks", Self.tcols).map { Self.task($0).row })
    }

    public func ackOutbox(projects: [RowKey], tasks: [RowKey]) throws {
        try db.batch(projects.map { SQLStatement("DELETE FROM outbox_projects WHERE id = ? AND updated_at = ?", [.text($0.id), .text($0.updatedAt)]) }
                   + tasks.map { SQLStatement("DELETE FROM outbox_tasks WHERE id = ? AND updated_at = ?", [.text($0.id), .text($0.updatedAt)]) })
    }
    public func rejectOutbox(table: Table, id: String, reason: String) throws {
        try db.batch([SQLStatement("DELETE FROM outbox_\(table.rawValue) WHERE id = ?", [.text(id)]), SQLStatement("INSERT INTO rejected (tbl, id, reason) VALUES (?, ?, ?)", [.text(table.rawValue), .text(id), .text(reason)])])
    }
    public func rejected() throws -> [RejectedRow] {
        try db.select("SELECT tbl, id, reason FROM rejected ORDER BY n").map { RejectedRow(table: Table(rawValue: Self.text($0["tbl"])) ?? .tasks, id: Self.text($0["id"]), reason: Self.text($0["reason"])) }
    }
    /// Queue every local row for upload.
    public func enqueueAll() throws {
        try db.batch([SQLStatement("INSERT OR REPLACE INTO outbox_projects (id, updated_at) SELECT id, updated_at FROM projects ORDER BY id"),
                      SQLStatement("INSERT OR REPLACE INTO outbox_tasks (id, updated_at) SELECT id, updated_at FROM tasks ORDER BY id")])
    }
    public func clearAll() throws { try db.batch(["projects", "tasks", "outbox_projects", "outbox_tasks", "rejected"].map { SQLStatement("DELETE FROM \($0)") }) }
    public func outboxSize() throws -> Int {
        Int(Self.int(try db.select("SELECT (SELECT COUNT(*) FROM outbox_projects) + (SELECT COUNT(*) FROM outbox_tasks) AS n").first?["n"]))
    }
    public func getMeta(_ key: String) throws -> String? { Self.textOpt(try db.select("SELECT value FROM meta WHERE key = ?", [.text(key)]).first?["value"]) }
    public func setMeta(_ key: String, _ value: String?) throws {
        try db.batch([value.map { SQLStatement("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [.text(key), .text($0)]) } ?? SQLStatement("DELETE FROM meta WHERE key = ?", [.text(key)])])
    }
}
