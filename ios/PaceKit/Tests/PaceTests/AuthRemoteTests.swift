import Foundation
import Testing
@testable import PaceCore
@testable import PaceSync

private let cfg = SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "sb_publishable_x")!
private func sessionJSON(access: String = "A1", refresh: String = "R1", expiresIn: Double = 3600, email: String? = "me@example.com") -> [String: Any] {
    ["access_token": access, "refresh_token": refresh, "expires_in": expiresIn, "token_type": "bearer", "user": ["id": "u1", "email": email as Any]]
}
private func makeAuth(_ http: StubHTTP, store: SessionStore = MemorySessionStore(), clock: Box<Double> = Box(1_800_000_000)) -> SupabaseAuth {
    SupabaseAuth(config: cfg, http: http, store: store, now: { Date(timeIntervalSince1970: clock.value) })
}
private func signedIn(_ expiresAt: Double = 1_800_003_600) -> MemorySessionStore { MemorySessionStore(AuthSession(accessToken: "A1", refreshToken: "R1", expiresAt: expiresAt, userId: "u1", email: "me@example.com")) }

@Suite struct ConfigRules {
    @Test func requiresHttpsExceptForLocalSupabase() {
        #expect(SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "k") != nil)
        #expect(SupabaseConfig(url: " https://abc.supabase.co ", publishableKey: " k ")?.publishableKey == "k")
        #expect(SupabaseConfig(url: "http://localhost:54321", publishableKey: "k") != nil)
        #expect(SupabaseConfig(url: "http://evil.example.com", publishableKey: "k") == nil)
        #expect(SupabaseConfig(url: "abc.supabase.co", publishableKey: "k") == nil)
        #expect(SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "  ") == nil)
    }
}

@Suite struct AuthTests {
    @Test func sendCodeAsksForACodeAndAllowsFirstTimeSignUps() async throws {
        let http = StubHTTP(); let auth = makeAuth(http)
        try await auth.sendCode(email: " me@example.com ")
        let r = http.requests[0]
        #expect(r.url!.absoluteString == "https://abc.supabase.co/auth/v1/otp" && r.httpMethod == "POST")
        #expect(r.value(forHTTPHeaderField: "apikey") == "sb_publishable_x")
        #expect(http.body(0)?["email"] as? String == "me@example.com" && http.body(0)?["create_user"] as? Bool == true)
    }

    @Test func verifyStoresTheSessionAndTrimsTheCode() async throws {
        let http = StubHTTP { _, _ in (200, sessionJSON()) }; let store = MemorySessionStore()
        let s = try await makeAuth(http, store: store).verifyCode(email: "me@example.com", code: " 123456\n")
        #expect(http.requests[0].url!.absoluteString == "https://abc.supabase.co/auth/v1/verify")
        #expect(http.body(0)?["token"] as? String == "123456" && http.body(0)?["type"] as? String == "email")
        #expect(s == AuthSession(accessToken: "A1", refreshToken: "R1", expiresAt: 1_800_003_600, userId: "u1", email: "me@example.com"))
        #expect(store.load() == s)
    }

    @Test func serverFailuresBecomePlainWordsReasons() async {
        func failure(_ status: Int, _ body: [String: Any], send: Bool = false) async -> AuthError? {
            let auth = makeAuth(StubHTTP { _, _ in (status, body) })
            do { if send { try await auth.sendCode(email: "a@b.co") } else { _ = try await auth.verifyCode(email: "a@b.co", code: "1") }; return nil } catch { return error as? AuthError }
        }
        #expect(await failure(403, ["error_code": "otp_expired", "msg": "Token has expired or is invalid"])?.kind == .invalidCode)
        #expect(await failure(429, ["msg": "x"], send: true)?.kind == .rateLimit)
        #expect(await failure(429, ["error_code": "over_email_send_rate_limit", "msg": "email rate limit exceeded"], send: true)?.kind == .rateLimit)
        #expect(await failure(422, ["error_code": "signup_disabled", "msg": "Signups not allowed for this instance"], send: true)?.kind == .disabled)
        let bad = await failure(400, ["error_code": "email_address_invalid", "msg": "Email address \"nope@x\" is invalid"], send: true)
        #expect(bad?.kind == .other && bad?.message.contains("is invalid") == true)           // an address problem is not reported as a bad code
        #expect(await failure(500, ["msg": "Database error saving new user"], send: true) == AuthError(.other, "Database error saving new user"))
    }

    @Test func networkFailureIsReportedAsNetwork() async {
        let auth = makeAuth(StubHTTP { _, _ in throw URLError(.notConnectedToInternet) })
        await #expect(throws: AuthError(.network, "Could not reach the server. Check your connection.")) { try await auth.sendCode(email: "a@b.co") }
    }

    @Test func aWrongCodeThatYieldsNoSessionIsAnInvalidCode() async {
        let auth = makeAuth(StubHTTP { _, _ in (200, ["something": "else"]) })
        await #expect(throws: AuthError.self) { _ = try await auth.verifyCode(email: "a@b.co", code: "1") }
        #expect(await auth.session == nil)
    }

    @Test func aFreshTokenIsUsedAsIsAndAnExpiringOneIsRefreshed() async throws {
        let clock = Box(1_800_000_000.0)
        let http = StubHTTP { _, _ in (200, sessionJSON(access: "A2", refresh: "R2")) }
        let auth = makeAuth(http, store: signedIn(1_800_003_600), clock: clock)
        let first = try await auth.accessToken()
        #expect(first == "A1" && http.requests.isEmpty)
        clock.value = 1_800_003_600 - 30                                          // inside the 60-second margin
        #expect(try await auth.accessToken() == "A2")
        #expect(http.requests[0].url!.absoluteString == "https://abc.supabase.co/auth/v1/token?grant_type=refresh_token")
        #expect(http.body(0)?["refresh_token"] as? String == "R1")
        #expect(await auth.session?.refreshToken == "R2")
    }

    @Test func aRefreshTheServerRefusesSignsYouOutButAnOfflineOneDoesNot() async throws {
        let store = signedIn(1_700_000_000)                                       // already expired
        let refused = makeAuth(StubHTTP { _, _ in (400, ["error_code": "refresh_token_not_found", "msg": "Invalid Refresh Token"]) }, store: store)
        await #expect(throws: SyncError(.auth, "Your session has ended. Sign in again.")) { _ = try await refused.accessToken() }
        let afterRefusal = await refused.session
        #expect(store.load() == nil && afterRefusal == nil)

        let store2 = signedIn(1_700_000_000)
        let offline = makeAuth(StubHTTP { _, _ in throw URLError(.notConnectedToInternet) }, store: store2)
        await #expect(throws: SyncError.self) { _ = try await offline.accessToken() }
        #expect(store2.load() != nil)                                              // still signed in: we are just offline
    }

    @Test func signOutAlwaysWorksLocallyEvenWhenTheServerCannotBeReached() async {
        let store = signedIn()
        let auth = makeAuth(StubHTTP { _, _ in throw URLError(.notConnectedToInternet) }, store: store)
        await auth.signOut()
        let afterSignOut = await auth.session
        #expect(store.load() == nil && afterSignOut == nil)
        await #expect(throws: SyncError(.auth, "Not signed in")) { _ = try await auth.accessToken() }
    }

    @Test func aSavedSessionIsRestoredOnLaunch() async {
        #expect(await makeAuth(StubHTTP(), store: signedIn()).session?.userId == "u1")
    }
}

@Suite struct RemoteTests {
    private func remote(_ http: StubHTTP, store: SessionStore? = nil, clock: Box<Double> = Box(1_800_000_000)) -> SupabaseRemote {
        SupabaseRemote(config: cfg, auth: makeAuth(http, store: store ?? signedIn(), clock: clock), http: http)
    }
    private let row: [String: Any] = ["id": "t1", "project_id": "p1", "parent_id": NSNull(), "position": "a0", "title": "Hi", "short_description": "", "description": "", "done": false, "completed_at": NSNull(), "due_date": NSNull(), "priority": 0, "tags": ["x"], "collapsed": false, "created_at": "2026-12-10T10:00:00.123456+00:00", "client_updated_at": "2026-12-10T10:00:00.123456+00:00", "deleted_at": NSNull(), "server_updated_at": "2026-12-10T10:00:01.654321+00:00", "owner_id": "u1"]

    @Test func pullAsksForRowsAfterTheCursorInOrderAndDecodesPostgresTimestamps() async throws {
        let http = StubHTTP { _, _ in (200, [row]) }
        let rows = try await remote(http).pullTasks(since: "2026-12-10T10:00:00.000Z", limit: 500)
        let url = http.requests[0].url!.absoluteString
        #expect(url.hasPrefix("https://abc.supabase.co/rest/v1/tasks?") && url.contains("select=*") && url.contains("order=server_updated_at.asc,id.asc") && url.contains("limit=500") && url.contains("server_updated_at=gt.2026-12-10T10:00:00.000Z"))
        #expect(http.requests[0].value(forHTTPHeaderField: "Authorization") == "Bearer A1" && http.requests[0].value(forHTTPHeaderField: "apikey") == "sb_publishable_x")
        let t = TaskItem(row: rows[0])
        #expect(t.updatedAt == "2026-12-10T10:00:00.123Z" && t.createdAt == "2026-12-10T10:00:00.123Z")      // microseconds and +00:00 normalised
        #expect(rows[0].server_updated_at == "2026-12-10T10:00:01.654321+00:00" && t.tags == ["x"])
    }

    @Test func pullFromTheStartHasNoCursorFilter() async throws {
        let http = StubHTTP { _, _ in (200, [Any]()) }
        _ = try await remote(http).pullProjects(since: nil, limit: 10)
        #expect(!http.requests[0].url!.absoluteString.contains("server_updated_at=gt"))
    }

    @Test func pushUpsertsByIdAndSendsNullsExplicitly() async throws {
        let http = StubHTTP { _, _ in (201, NSNull()) }
        try await remote(http).pushTasks([task("t1").row])
        let r = http.requests[0]
        #expect(r.httpMethod == "POST" && r.url!.absoluteString == "https://abc.supabase.co/rest/v1/tasks?on_conflict=id")
        #expect(r.value(forHTTPHeaderField: "Prefer") == "resolution=merge-duplicates,return=minimal")
        let sent = try JSONSerialization.jsonObject(with: r.httpBody!) as! [[String: Any]]
        #expect(sent[0]["parent_id"] is NSNull && sent[0]["completed_at"] is NSNull && sent[0]["deleted_at"] is NSNull)       // an omitted column would keep its old value on the server
        #expect(sent[0]["server_updated_at"] == nil)                                                                         // the server stamps this itself
        #expect(sent[0]["client_updated_at"] as? String == T0)
    }

    @Test func pushingNothingMakesNoRequest() async throws {
        let http = StubHTTP(); try await remote(http).pushProjects([]); #expect(http.requests.isEmpty)
    }

    @Test func anExpiredTokenIsRefreshedOnceAndTheCallRetried() async throws {
        let http = StubHTTP { req, n in
            if req.url!.path == "/auth/v1/token" { return (200, sessionJSON(access: "A2", refresh: "R2")) }
            return req.value(forHTTPHeaderField: "Authorization") == "Bearer A2" ? (200, [Any]()) : (401, ["code": "PGRST301", "message": "JWT expired"])
        }
        _ = try await remote(http).pullProjects(since: nil, limit: 10)
        #expect(http.requests.map { $0.url!.path } == ["/rest/v1/projects", "/auth/v1/token", "/rest/v1/projects"])
    }

    @Test func aSecondRejectionIsAnAuthErrorNotALoop() async {
        let http = StubHTTP { req, _ in req.url!.path == "/auth/v1/token" ? (200, sessionJSON(access: "A2")) : (401, ["message": "JWT expired"]) }
        await #expect(throws: SyncError.self) { _ = try await remote(http).pullProjects(since: nil, limit: 10) }
        #expect(http.requests.count == 3)
    }

    @Test func failuresAreClassifiedForTheEngine() async {
        func kind(_ status: Int, _ body: [String: Any]) async -> SyncErrorKind? {
            do { _ = try await remote(StubHTTP { _, _ in (status, body) }).pullProjects(since: nil, limit: 1); return nil } catch { return (error as? SyncError)?.kind }
        }
        #expect(await kind(403, ["code": "42501", "message": "new row violates row-level security policy"]) == .auth)
        #expect(await kind(503, ["message": "Service Unavailable"]) == .unavailable)
        #expect(await kind(400, ["code": "PGRST204", "message": "Could not find the 'priority' column of 'projects' in the schema cache"]) == .unavailable)     // missing migration: never set aside
        #expect(await kind(400, ["code": "23514", "message": "violates check constraint"]) == .rejected)
        #expect(await kind(409, ["code": "23505", "message": "duplicate key"]) == .rejected)
        #expect(await kind(422, ["message": "bad"]) == .rejected)
        #expect(await kind(404, ["code": "PGRST205", "message": "Could not find the table 'public.projects' in the schema cache"]) == .unavailable)
    }

    @Test func noConnectionIsOfflineAndNotSignedInIsAuth() async {
        await #expect(throws: SyncError.self) { _ = try await remote(StubHTTP { _, _ in throw URLError(.notConnectedToInternet) }).pullProjects(since: nil, limit: 1) }
        do { _ = try await remote(StubHTTP { _, _ in throw URLError(.timedOut) }).pullProjects(since: nil, limit: 1) } catch { #expect((error as? SyncError)?.kind == .offline) }
        let signedOut = SupabaseRemote(config: cfg, auth: makeAuth(StubHTTP(), store: MemorySessionStore()), http: StubHTTP())
        do { _ = try await signedOut.pullProjects(since: nil, limit: 1); Issue.record("should have thrown") } catch { #expect((error as? SyncError)?.kind == .auth) }
    }
}
