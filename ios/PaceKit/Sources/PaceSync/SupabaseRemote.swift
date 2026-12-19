import Foundation
import PaceCore

/// SyncRemote over Supabase's REST API (PostgREST). Row-level security on the server makes every call see only the
/// signed-in user's rows; the same migration (supabase/migrations/0001_init.sql) serves the web, Mac and iOS apps.
public struct SupabaseRemote: SyncRemote {
    private let config: SupabaseConfig
    private let http: HTTPClient
    private let auth: SupabaseAuth

    public init(config: SupabaseConfig, auth: SupabaseAuth, http: HTTPClient = URLSession.shared) { self.config = config; self.auth = auth; self.http = http }

    public func pushProjects(_ rows: [ProjectRow]) async throws { try await upsert("projects", rows) }
    public func pushTasks(_ rows: [TaskRow]) async throws { try await upsert("tasks", rows) }
    public func pullProjects(since: String?, limit: Int) async throws -> [ProjectRow] { try await select("projects", since: since, limit: limit) }
    public func pullTasks(since: String?, limit: Int) async throws -> [TaskRow] { try await select("tasks", since: since, limit: limit) }

    private func upsert<R: Encodable>(_ table: String, _ rows: [R]) async throws {
        if rows.isEmpty { return }
        let body = try JSONEncoder().encode(rows)
        _ = try await send(method: "POST", table: table, query: [URLQueryItem(name: "on_conflict", value: "id")], body: body,
                           headers: ["Prefer": "resolution=merge-duplicates,return=minimal", "Content-Type": "application/json"])
    }

    private func select<R: Decodable>(_ table: String, since: String?, limit: Int) async throws -> [R] {
        var q = [URLQueryItem(name: "select", value: "*"), URLQueryItem(name: "order", value: "server_updated_at.asc,id.asc"), URLQueryItem(name: "limit", value: String(limit))]
        if let since { q.append(URLQueryItem(name: "server_updated_at", value: "gt.\(since)")) }
        let data = try await send(method: "GET", table: table, query: q, body: nil, headers: [:])
        do { return try JSONDecoder().decode([R].self, from: data) }
        catch { throw SyncError(.unavailable, "The server's answer could not be read: \(error)") }
    }

    private func send(method: String, table: String, query: [URLQueryItem], body: Data?, headers: [String: String]) async throws -> Data {
        var forceRefresh = false
        for attempt in 0..<2 {
            let token = try await auth.accessToken(forceRefresh: forceRefresh)
            var req = URLRequest(url: config.endpoint("rest/v1/\(table)", query: query))
            req.httpMethod = method; req.httpBody = body
            req.setValue(config.publishableKey, forHTTPHeaderField: "apikey"); req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
            let data: Data, resp: HTTPURLResponse
            do { (data, resp) = try await http.send(req) }
            catch let e as URLError where [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .internationalRoamingOff, .dataNotAllowed].contains(e.code) { throw SyncError(.offline, e.localizedDescription) }
            catch { throw SyncError(.offline, error.localizedDescription) }
            if (200..<300).contains(resp.statusCode) { return data }
            if resp.statusCode == 401 && attempt == 0 { forceRefresh = true; continue }     // an expired token: refresh once and retry
            throw Self.syncError(status: resp.statusCode, body: ServerError(data))
        }
        throw SyncError(.auth, "Not signed in")
    }

    /// Same classification as toSyncError in packages/sync.
    static func syncError(status: Int, body: ServerError) -> SyncError {
        let msg = body.message.isEmpty ? "HTTP \(status)" : body.message, code = body.code
        if status == 401 || status == 403 || code == "42501" || code == "PGRST301" || msg.range(of: "jwt|not authenticated|row-level security", options: [.regularExpression, .caseInsensitive]) != nil { return SyncError(.auth, msg) }
        // The server lacks a column or table the app expects: migrations not applied. Not bad data, so nothing may be set aside.
        if ["PGRST204", "PGRST205", "42703", "42P01"].contains(code) || msg.range(of: "could not find the .* (column|table)|schema cache|does not exist", options: [.regularExpression, .caseInsensitive]) != nil {
            return SyncError(.unavailable, "The database is out of date: \(msg). Apply every file in supabase/migrations, then pull to refresh.")
        }
        if status >= 500 || code.hasPrefix("08") || code == "57P03" { return SyncError(.unavailable, msg) }
        // constraint violations (23xxx), bad data (22xxx), malformed request: retrying the same data cannot help
        if code.hasPrefix("23") || code.hasPrefix("22") || [400, 413, 422].contains(status) { return SyncError(.rejected, msg) }
        return SyncError(.unavailable, msg)
    }
}
