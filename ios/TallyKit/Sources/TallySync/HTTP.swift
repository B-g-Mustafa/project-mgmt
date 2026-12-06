import Foundation

/// The one network call the app makes. `URLSession` conforms; tests pass a stub.
public protocol HTTPClient: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

extension URLSession: HTTPClient {
    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await self.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
}

/// Where the backend is. Comes from the app's Info.plist, which is filled from the repository's `.env` (see ios/README.md).
public struct SupabaseConfig: Sendable, Equatable {
    public let url: URL
    public let publishableKey: String

    /// Nil (with a reason in `problem`) if the values cannot be used. https is required, except for a local Supabase.
    public init?(url: String, publishableKey: String) {
        guard let u = URL(string: url.trimmingCharacters(in: .whitespaces)), let host = u.host, !publishableKey.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        let local = host == "localhost" || host == "127.0.0.1"
        guard u.scheme == "https" || (u.scheme == "http" && local) else { return nil }
        self.url = u; self.publishableKey = publishableKey.trimmingCharacters(in: .whitespaces)
    }

    public func endpoint(_ path: String, query: [URLQueryItem] = []) -> URL {
        var c = URLComponents(url: url.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { c.queryItems = query }
        return c.url!
    }
}

/// What PostgREST and GoTrue put in an error body (their field names differ between versions, so read all of them).
struct ServerError {
    var code: String = ""
    var message: String = ""
    init(_ data: Data) {
        guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        code = (o["error_code"] as? String) ?? (o["code"] as? String) ?? (o["code"] as? Int).map(String.init) ?? ""
        message = (o["msg"] as? String) ?? (o["message"] as? String) ?? (o["error_description"] as? String) ?? (o["error"] as? String) ?? ""
    }
}
