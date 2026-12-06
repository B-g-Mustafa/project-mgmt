import Foundation
import TallyCore

public enum Table: String, Sendable, Equatable { case projects, tasks }

/// Why a call failed. The engine decides what to do from this, never from a backend's error text.
///  - offline:     no network. Keep working; try again later.
///  - auth:        not signed in or the session ended. Stop until the user signs in again.
///  - unavailable: the server answered 5xx or is unreachable in some other way (for example a paused free project).
///  - rejected:    the server refused this data (a constraint failed). Retrying cannot help.
public enum SyncErrorKind: String, Sendable, Equatable { case offline, auth, unavailable, rejected }
public struct SyncError: Error, Equatable, Sendable, CustomStringConvertible {
    public let kind: SyncErrorKind
    public let message: String
    public init(_ kind: SyncErrorKind, _ message: String) { self.kind = kind; self.message = message }
    public var description: String { "\(kind.rawValue): \(message)" }
}

/// The one thing a backend has to provide. Supabase is one implementation; tests use an in-memory one.
public protocol SyncRemote: Sendable {
    func pushProjects(_ rows: [ProjectRow]) async throws
    func pushTasks(_ rows: [TaskRow]) async throws
    /// Rows with `server_updated_at` strictly after `since` (nil = from the beginning), oldest first, at most `limit`.
    func pullProjects(since: String?, limit: Int) async throws -> [ProjectRow]
    func pullTasks(since: String?, limit: Int) async throws -> [TaskRow]
}

public struct RowKey: Equatable, Sendable { public let id: String; public let updatedAt: String
    public init(id: String, updatedAt: String) { self.id = id; self.updatedAt = updatedAt } }
public struct RejectedRow: Equatable, Sendable { public let table: Table; public let id: String; public let reason: String
    public init(table: Table, id: String, reason: String) { self.table = table; self.id = id; self.reason = reason } }

/// Device storage. The engine never touches files directly. Same contract as `LocalStore` in packages/sync.
public protocol LocalStore: Sendable {
    func loadAll() async throws -> (projects: [Project], tasks: [TaskItem])
    func getProjects(_ ids: [String]) async throws -> [Project]
    func getTasks(_ ids: [String]) async throws -> [TaskItem]
    /// A local edit: save the entities AND queue them for upload, in ONE transaction.
    func commit(projects: [Project], tasks: [TaskItem]) async throws
    /// Entities that came from the server: save only.
    func applyRemote(projects: [Project], tasks: [TaskItem]) async throws
    /// Oldest-first slice of the upload queue (one entry per id).
    func peekOutbox(limit: Int) async throws -> (projects: [ProjectRow], tasks: [TaskRow])
    /// Remove queue entries that were uploaded, but only if a newer edit has not replaced them meanwhile.
    func ackOutbox(projects: [RowKey], tasks: [RowKey]) async throws
    func rejectOutbox(table: Table, id: String, reason: String) async throws
    func rejected() async throws -> [RejectedRow]
    func clearAll() async throws
    func outboxSize() async throws -> Int
    func getMeta(_ key: String) async throws -> String?
    func setMeta(_ key: String, _ value: String?) async throws
}

public enum SyncState: String, Sendable, Equatable { case idle, syncing, offline, signedOut, unavailable }
public struct SyncStatus: Equatable, Sendable {
    public var state: SyncState = .idle
    public var pending = 0
    public var rejected = 0
    public var lastSyncAt: String?
    public var error: String?
    public init() {}
}
