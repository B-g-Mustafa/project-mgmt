import Foundation
import TallyCore

/// Pushes the upload queue, pulls what changed on the server, and merges newest-wins. A port of SyncEngine in
/// packages/sync (same cursors, same 5-second pull overlap, same quarantine of rows the server refuses), minus realtime
/// and timers: the app calls `sync()` on launch, on returning to the foreground, after edits and on pull-to-refresh.
public actor SyncEngine {
    /// Pull this far behind the cursor each time. Covers transactions that commit slightly out of order; merging is idempotent.
    public static let pullOverlap: TimeInterval = 5
    /// After this long without a successful sync the cursors are discarded and everything is pulled again.
    public static let fullResyncAfter: TimeInterval = 30 * 86_400

    public struct Result: Sendable, Equatable {
        public var changedProjects: [Project] = []
        public var changedTasks: [TaskItem] = []
        public var error: SyncError?
        public var changed: Bool { !changedProjects.isEmpty || !changedTasks.isEmpty }
    }

    private let store: LocalStore
    private let remote: SyncRemote
    private let pageSize: Int
    private let now: @Sendable () -> Date
    public private(set) var status = SyncStatus()
    private var onStatus: (@Sendable (SyncStatus) -> Void)?
    private var inflight: Task<Result, Never>?
    private var again = false

    public init(store: LocalStore, remote: SyncRemote, pageSize: Int = 500, now: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store; self.remote = remote; self.pageSize = pageSize; self.now = now
    }

    public func observe(_ handler: @escaping @Sendable (SyncStatus) -> Void) { onStatus = handler; handler(status) }

    /// Never overlaps itself: a call made while a run is in progress marks "run once more" and waits, so an edit made
    /// during the run is still uploaded.
    @discardableResult public func sync() async -> Result {
        if let running = inflight { again = true; return await running.value }
        let task = Task { await self.runLoop() }
        inflight = task
        let r = await task.value
        inflight = nil
        return r
    }

    private func runLoop() async -> Result {
        var total = await once()
        while again && total.error == nil {
            again = false
            let r = await once()
            total.changedProjects += r.changedProjects; total.changedTasks += r.changedTasks; total.error = r.error
        }
        again = false
        return total
    }

    private func once() async -> Result {
        await publish { $0.state = .syncing }
        var result = Result()
        do {
            try await push()
            let (ps, ts) = try await pull()
            result.changedProjects = ps; result.changedTasks = ts
            let stamp = Iso.now(now)
            try await store.setMeta("lastSyncAt", stamp)
            await publish { $0.state = .idle; $0.error = nil; $0.lastSyncAt = stamp }
        } catch {
            let err = (error as? SyncError) ?? SyncError(.unavailable, "\(error)")
            result.error = err
            await publish { $0.state = err.kind == .offline ? .offline : err.kind == .auth ? .signedOut : .unavailable; $0.error = err.message }
        }
        return result
    }

    private func publish(_ change: (inout SyncStatus) -> Void) async {
        change(&status)
        status.pending = (try? await store.outboxSize()) ?? status.pending
        status.rejected = (try? await store.rejected().count) ?? status.rejected
        if status.lastSyncAt == nil { status.lastSyncAt = try? await store.getMeta("lastSyncAt") }
        onStatus?(status)
    }
    /// Refresh the counters shown in the UI after a local edit.
    public func refreshStatus() async { await publish { _ in } }

    // ───────────── push ─────────────
    private func push() async throws {
        while true {
            let batch = try await store.peekOutbox(limit: pageSize)
            if batch.projects.isEmpty && batch.tasks.isEmpty { return }
            try await pushProjects(batch.projects)
            try await pushTasks(batch.tasks)
            await publish { _ in }
        }
    }
    private func pushProjects(_ rows: [ProjectRow]) async throws {
        try await pushRows(.projects, rows, send: { try await self.remote.pushProjects($0) }, key: { RowKey(id: $0.id, updatedAt: Iso.normalize($0.client_updated_at) ?? $0.client_updated_at) },
                           ack: { try await self.store.ackOutbox(projects: $0, tasks: []) })
    }
    private func pushTasks(_ rows: [TaskRow]) async throws {
        try await pushRows(.tasks, rows, send: { try await self.remote.pushTasks($0) }, key: { RowKey(id: $0.id, updatedAt: Iso.normalize($0.client_updated_at) ?? $0.client_updated_at) },
                           ack: { try await self.store.ackOutbox(projects: [], tasks: $0) })
    }
    private func pushRows<R>(_ table: Table, _ rows: [R], send: ([R]) async throws -> Void, key: (R) -> RowKey, ack: ([RowKey]) async throws -> Void) async throws where R: Identifiable, R.ID == String {
        if rows.isEmpty { return }
        do { try await send(rows); try await ack(rows.map(key)); return }
        catch let e as SyncError where e.kind == .rejected {
            if rows.count == 1 { try await store.rejectOutbox(table: table, id: rows[0].id, reason: e.message); return }
        }
        // The server refused the batch: find the bad row(s), so one poison row cannot block the queue.
        for row in rows {
            do { try await send([row]); try await ack([key(row)]) }
            catch let e as SyncError where e.kind == .rejected { try await store.rejectOutbox(table: table, id: row.id, reason: e.message) }
        }
    }

    // ───────────── pull ─────────────
    private func pull() async throws -> ([Project], [TaskItem]) {
        if let last = try await store.getMeta("lastSyncAt"), let ms = Iso.parseMillis(last), now().timeIntervalSince1970 - Double(ms) / 1000 > Self.fullResyncAfter {
            try await store.setMeta("cursor.projects", nil); try await store.setMeta("cursor.tasks", nil)
        }
        // projects first, so a child never arrives before the project it belongs to
        let ps: [Project] = try await pullTable("cursor.projects",
            fetch: { try await self.remote.pullProjects(since: $0, limit: self.pageSize).map { ($0.server_updated_at, Project(row: $0)) } },
            merge: { remote in
                let local = Dictionary(uniqueKeysWithValues: try await self.store.getProjects(remote.map(\.id)).map { ($0.id, $0) })
                let take = remote.filter { r in local[r.id].map { r.updatedAt > $0.updatedAt } ?? true }
                if !take.isEmpty { try await self.store.applyRemote(projects: take, tasks: []) }
                return take
            })
        let ts: [TaskItem] = try await pullTable("cursor.tasks",
            fetch: { try await self.remote.pullTasks(since: $0, limit: self.pageSize).map { ($0.server_updated_at, TaskItem(row: $0)) } },
            merge: { remote in
                let local = Dictionary(uniqueKeysWithValues: try await self.store.getTasks(remote.map(\.id)).map { ($0.id, $0) })
                let take = remote.filter { r in local[r.id].map { r.updatedAt > $0.updatedAt } ?? true }
                if !take.isEmpty { try await self.store.applyRemote(projects: [], tasks: take) }
                return take
            })
        return (ps, ts)
    }

    private func pullTable<T>(_ key: String, fetch: (String?) async throws -> [(String?, T)], merge: ([T]) async throws -> [T]) async throws -> [T] {
        let saved = try await store.getMeta(key)
        var since: String? = saved.flatMap(Iso.parseMillis).map { Iso.format(millis: $0 - Int64(Self.pullOverlap * 1000)) }
        var newest = saved
        var out: [T] = []
        while true {
            let rows = try await fetch(since)
            if rows.isEmpty { break }
            out += try await merge(rows.map(\.1))
            let top = rows.compactMap { $0.0.flatMap(Iso.normalize) }.max() ?? ""
            if !top.isEmpty, newest == nil || top > newest! { newest = top }
            if rows.count < pageSize || top.isEmpty || top == since { break }
            since = top
        }
        if let n = newest, n != saved { try await store.setMeta(key, n) }
        return out
    }
}

extension ProjectRow: Identifiable {}
extension TaskRow: Identifiable {}
