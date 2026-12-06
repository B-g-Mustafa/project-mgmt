import Foundation
import Security

public enum AuthErrorKind: String, Sendable, Equatable { case invalidCode, rateLimit, network, disabled, other }
public struct AuthError: Error, Equatable, Sendable, LocalizedError {
    public let kind: AuthErrorKind
    public let message: String
    public init(_ kind: AuthErrorKind, _ message: String) { self.kind = kind; self.message = message }
    public var errorDescription: String? { message }
}

public struct AuthSession: Codable, Equatable, Sendable {
    public var accessToken: String
    public var refreshToken: String
    public var expiresAt: Double          // seconds since 1970
    public var userId: String
    public var email: String?
    public init(accessToken: String, refreshToken: String, expiresAt: Double, userId: String, email: String?) {
        self.accessToken = accessToken; self.refreshToken = refreshToken; self.expiresAt = expiresAt; self.userId = userId; self.email = email
    }
}

/// Where the session lives between launches: the Keychain in the app, memory in tests.
public protocol SessionStore: Sendable {
    func load() -> AuthSession?
    func save(_ session: AuthSession)
    func clear()
}

public final class MemorySessionStore: SessionStore, @unchecked Sendable {
    private let lock = NSLock(); private var s: AuthSession?
    public init(_ s: AuthSession? = nil) { self.s = s }
    public func load() -> AuthSession? { lock.lock(); defer { lock.unlock() }; return s }
    public func save(_ session: AuthSession) { lock.lock(); s = session; lock.unlock() }
    public func clear() { lock.lock(); s = nil; lock.unlock() }
}

/// Keeps the session in the Keychain (this device only, readable after first unlock), never in UserDefaults.
public final class KeychainSessionStore: SessionStore, @unchecked Sendable {
    private let service: String, account: String
    public init(service: String = "app.tally.session", account: String = "supabase") { self.service = service; self.account = account }
    private var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] }
    public func load() -> AuthSession? {
        var q = query; q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(AuthSession.self, from: data)
    }
    public func save(_ session: AuthSession) {
        guard let data = try? JSONEncoder().encode(session) else { return }
        SecItemDelete(query as CFDictionary)
        var q = query; q[kSecValueData as String] = data; q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
    public func clear() { SecItemDelete(query as CFDictionary) }
}

/// Email-code sign-in against Supabase Auth (GoTrue) over plain HTTPS, so the app needs no third-party package.
public actor SupabaseAuth {
    private let config: SupabaseConfig
    private let http: HTTPClient
    private let store: SessionStore
    private let now: @Sendable () -> Date
    private var current: AuthSession?
    /// Refresh this long before the token actually expires.
    public static let refreshMargin: Double = 60

    public init(config: SupabaseConfig, http: HTTPClient = URLSession.shared, store: SessionStore, now: @escaping @Sendable () -> Date = { Date() }) {
        self.config = config; self.http = http; self.store = store; self.now = now; self.current = store.load()
    }

    public var session: AuthSession? { current }

    /// Email a one-time code (and create the user the first time).
    public func sendCode(email: String) async throws {
        _ = try await post("auth/v1/otp", body: ["email": email.trimmingCharacters(in: .whitespaces), "create_user": true])
    }

    public func verifyCode(email: String, code: String) async throws -> AuthSession {
        let data = try await post("auth/v1/verify", body: ["type": "email", "email": email.trimmingCharacters(in: .whitespaces), "token": code.trimmingCharacters(in: .whitespacesAndNewlines)])
        guard let s = parseSession(data) else { throw AuthError(.invalidCode, "That code is wrong or has expired. Request a new one.") }
        current = s; store.save(s)
        return s
    }

    /// A token that is valid now: refreshed first if it is about to expire. Throws `SyncError(.auth)` if signed out.
    public func accessToken(forceRefresh: Bool = false) async throws -> String {
        guard let s = current else { throw SyncError(.auth, "Not signed in") }
        if !forceRefresh && s.expiresAt - now().timeIntervalSince1970 > Self.refreshMargin { return s.accessToken }
        return try await refresh(s).accessToken
    }

    private func refresh(_ s: AuthSession) async throws -> AuthSession {
        var req = URLRequest(url: config.endpoint("auth/v1/token", query: [URLQueryItem(name: "grant_type", value: "refresh_token")]))
        req.httpMethod = "POST"; req.httpBody = try JSONSerialization.data(withJSONObject: ["refresh_token": s.refreshToken])
        req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
        let data: Data, resp: HTTPURLResponse
        do { (data, resp) = try await http.send(req) }
        catch { throw SyncError(.offline, "Could not reach the server") }               // keep the session: we may simply be offline
        if resp.statusCode >= 500 { throw SyncError(.unavailable, "The server is unavailable (\(resp.statusCode))") }
        guard (200..<300).contains(resp.statusCode), let fresh = parseSession(data, fallbackEmail: s.email) else {
            current = nil; store.clear()                                                  // the refresh token is no longer valid: signed out
            throw SyncError(.auth, "Your session has ended. Sign in again.")
        }
        current = fresh; store.save(fresh)
        return fresh
    }

    /// Ends the session here, and on the server when reachable. Never throws: signing out always works locally.
    public func signOut() async {
        if let s = current {
            var req = URLRequest(url: config.endpoint("auth/v1/logout"))
            req.httpMethod = "POST"; req.setValue(config.publishableKey, forHTTPHeaderField: "apikey"); req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
            _ = try? await http.send(req)
        }
        current = nil; store.clear()
    }

    // ───────────── plumbing ─────────────
    private func post(_ path: String, body: [String: Any]) async throws -> Data {
        var req = URLRequest(url: config.endpoint(path))
        req.httpMethod = "POST"; req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.setValue(config.publishableKey, forHTTPHeaderField: "apikey")
        let data: Data, resp: HTTPURLResponse
        do { (data, resp) = try await http.send(req) } catch { throw AuthError(.network, "Could not reach the server. Check your connection.") }
        if (200..<300).contains(resp.statusCode) { return data }
        throw Self.authError(status: resp.statusCode, body: ServerError(data))
    }

    /// Plain-words reasons for the sign-in screen (the same rules as toAuthError in packages/sync).
    static func authError(status: Int, body: ServerError) -> AuthError {
        let msg = body.message.isEmpty ? "Sign-in failed" : body.message, code = body.code
        if status == 429 || code == "over_email_send_rate_limit" || msg.range(of: "rate limit|too many", options: [.regularExpression, .caseInsensitive]) != nil {
            return AuthError(.rateLimit, "Too many sign-in emails were requested. Wait a few minutes and try again.")
        }
        // a bad email ADDRESS is not a bad code: keep the server's wording so the user can fix the address
        if code == "email_address_invalid" || code == "validation_failed" || msg.range(of: "email address", options: .caseInsensitive) != nil { return AuthError(.other, msg) }
        if code == "otp_expired" || msg.range(of: "expired|invalid", options: [.regularExpression, .caseInsensitive]) != nil {
            return AuthError(.invalidCode, "That code is wrong or has expired. Request a new one.")
        }
        if code == "signup_disabled" || code == "otp_disabled" || msg.range(of: "signups? not allowed|disabled", options: [.regularExpression, .caseInsensitive]) != nil {
            return AuthError(.disabled, "This server does not allow signing in with email codes.")
        }
        return AuthError(.other, msg)
    }

    private func parseSession(_ data: Data, fallbackEmail: String? = nil) -> AuthSession? {
        guard let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let access = o["access_token"] as? String, let refresh = o["refresh_token"] as? String,
              let user = o["user"] as? [String: Any], let id = user["id"] as? String else { return nil }
        let expires = (o["expires_at"] as? Double) ?? (o["expires_at"] as? Int).map(Double.init) ?? now().timeIntervalSince1970 + ((o["expires_in"] as? Double) ?? 3600)
        return AuthSession(accessToken: access, refreshToken: refresh, expiresAt: expires, userId: id, email: (user["email"] as? String) ?? fallbackEmail)
    }
}
