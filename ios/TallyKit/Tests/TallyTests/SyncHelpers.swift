import Foundation
@testable import TallyCore
@testable import TallySync

final class Box<T>: @unchecked Sendable { private let l = NSLock(); private var v: T
    init(_ v: T) { self.v = v }
    var value: T { get { l.lock(); defer { l.unlock() }; return v } set { l.lock(); v = newValue; l.unlock() } }
    func mutate(_ f: (inout T) -> Void) { l.lock(); f(&v); l.unlock() } }

let T0 = "2026-12-01T00:00:00.000Z"
func proj(_ id: String, _ extra: (inout Project) -> Void = { _ in }) -> Project { var p = Project(id: id, position: "a0", name: id, createdAt: T0, updatedAt: T0); extra(&p); return p }
func task(_ id: String, project: String = "p1", _ extra: (inout TaskItem) -> Void = { _ in }) -> TaskItem { var t = TaskItem(id: id, projectId: project, position: "a0", title: id, createdAt: T0, updatedAt: T0); extra(&t); return t }

/// Scripted HTTP: records every request, answers from a handler.
final class StubHTTP: HTTPClient, @unchecked Sendable {
    typealias Handler = @Sendable (URLRequest, Int) throws -> (Int, Any)
    private let l = NSLock(); private var _requests: [URLRequest] = []; var handler: Handler
    init(_ handler: @escaping Handler = { _, _ in (200, [String: Any]()) }) { self.handler = handler }
    var requests: [URLRequest] { l.lock(); defer { l.unlock() }; return _requests }
    func body(_ i: Int) -> [String: Any]? { requests[i].httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        l.lock(); _requests.append(request); let n = _requests.count; l.unlock()
        let (status, json) = try handler(request, n)
        let data = (json is NSNull) ? Data() : try JSONSerialization.data(withJSONObject: json)
        return (data, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }
}

/// An in-memory backend that behaves like the Supabase table: a server clock stamps `server_updated_at`, and the
/// last-writer-wins trigger ignores a write older than the stored row.
actor FakeRemote: SyncRemote {
    private(set) var projects: [String: ProjectRow] = [:], tasks: [String: TaskRow] = [:]
    private var tick = 0
    var online = true, authOK = true
    var refuse: Set<String> = []                 // ids the "database" rejects (a constraint failure)
    var pushCalls = 0, pullSince: [String?] = []
    var beforePush: (@Sendable () async -> Void)?

    func set(online: Bool? = nil, authOK: Bool? = nil, refuse: Set<String>? = nil, beforePush: (@Sendable () async -> Void)?? = nil) {
        if let o = online { self.online = o }; if let a = authOK { self.authOK = a }; if let r = refuse { self.refuse = r }; if let b = beforePush { self.beforePush = b }
    }
    private func gate() throws { if !online { throw SyncError(.offline, "offline") }; if !authOK { throw SyncError(.auth, "JWT expired") } }
    // a minute apart, so the engine's 5-second pull overlap does not re-fetch the previous write
    private func stamp() -> String { tick += 1; return Iso.format(millis: Iso.parseMillis("2026-12-10T10:00:00Z")! + Int64(tick) * 60_000) }

    func pushProjects(_ rows: [ProjectRow]) async throws {
        try gate(); pushCalls += 1; await beforePush?()
        if rows.contains(where: { refuse.contains($0.id) }) { throw SyncError(.rejected, "violates check constraint") }
        for var r in rows { if let old = projects[r.id], old.client_updated_at > r.client_updated_at { continue }; r.server_updated_at = stamp(); projects[r.id] = r }
    }
    func pushTasks(_ rows: [TaskRow]) async throws {
        try gate(); pushCalls += 1; await beforePush?()
        if rows.contains(where: { refuse.contains($0.id) }) { throw SyncError(.rejected, "violates check constraint") }
        for var r in rows { if let old = tasks[r.id], old.client_updated_at > r.client_updated_at { continue }; r.server_updated_at = stamp(); tasks[r.id] = r }
    }
    func pullProjects(since: String?, limit: Int) async throws -> [ProjectRow] {
        try gate(); pullSince.append(since)
        return Array(projects.values.filter { since == nil || $0.server_updated_at! > since! }.sorted { ($0.server_updated_at!, $0.id) < ($1.server_updated_at!, $1.id) }.prefix(limit))
    }
    func pullTasks(since: String?, limit: Int) async throws -> [TaskRow] {
        try gate(); pullSince.append(since)
        return Array(tasks.values.filter { since == nil || $0.server_updated_at! > since! }.sorted { ($0.server_updated_at!, $0.id) < ($1.server_updated_at!, $1.id) }.prefix(limit))
    }
}
