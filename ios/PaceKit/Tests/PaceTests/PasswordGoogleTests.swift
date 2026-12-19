import Foundation
import Testing
@testable import PaceCore
@testable import PaceSync
@testable import PaceUI

private let cfg = SupabaseConfig(url: "https://abc.supabase.co", publishableKey: "sb_publishable_x")!
private func session(_ user: String = "u1", email: String? = "me@example.com") -> [String: Any] { ["access_token": "A-\(user)", "refresh_token": "R-\(user)", "expires_in": 3600, "user": ["id": user, "email": email as Any]] }
private func auth(_ http: StubHTTP, store: SessionStore = MemorySessionStore()) -> SupabaseAuth { SupabaseAuth(config: cfg, http: http, store: store, now: { Date(timeIntervalSince1970: 1_800_000_000) }) }

@Suite struct PKCETests {
    @Test func matchesTheOfficialTestVector() {
        // RFC 7636, appendix B
        #expect(PKCE.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }
    @Test func verifiersAreLongUnguessableAndSafeInAURL() {
        let vs = (0..<50).map { _ in PKCE.makeVerifier() }
        #expect(Set(vs).count == 50)
        #expect(vs.allSatisfy { $0.count == 43 && $0.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil })
    }
}

@Suite struct PasswordAuth {
    @Test func logsInWithAPasswordAndKeepsTheSession() async throws {
        let http = StubHTTP { _, _ in (200, session()) }; let store = MemorySessionStore()
        let s = try await auth(http, store: store).signInWithPassword(email: " me@example.com ", password: "long-enough-1")
        #expect(http.requests[0].url!.absoluteString == "https://abc.supabase.co/auth/v1/token?grant_type=password")
        #expect(http.body(0)?["email"] as? String == "me@example.com" && http.body(0)?["password"] as? String == "long-enough-1")
        #expect(http.requests[0].value(forHTTPHeaderField: "apikey") == "sb_publishable_x")
        #expect(s.userId == "u1" && store.load() == s)
    }

    @Test func aWrongPasswordIsNotReportedAsAWrongCode() async {
        let a = auth(StubHTTP { _, _ in (400, ["error_code": "invalid_credentials", "msg": "Invalid login credentials"]) })
        await #expect(throws: AuthError(.invalidCredentials, "That email and password do not match.")) { _ = try await a.signInWithPassword(email: "a@b.co", password: "x") }
    }

    @Test func otherPasswordFailuresGetTheirOwnReasons() async {
        func kind(_ status: Int, _ body: [String: Any]) async -> AuthErrorKind? {
            do { _ = try await auth(StubHTTP { _, _ in (status, body) }).signUp(email: "a@b.co", password: "x"); return nil } catch { return (error as? AuthError)?.kind }
        }
        #expect(await kind(422, ["error_code": "weak_password", "msg": "Password should be at least 8 characters."]) == .weakPassword)
        #expect(await kind(422, ["error_code": "user_already_exists", "msg": "User already registered"]) == .exists)
        #expect(await kind(400, ["error_code": "email_not_confirmed", "msg": "Email not confirmed"]) == .unconfirmed)
        #expect(await kind(429, ["msg": "x"]) == .rateLimit)
    }

    @Test func signUpSignsInWhenTheProjectDoesNotNeedConfirmation() async throws {
        let http = StubHTTP { _, _ in (200, session()) }
        let r = try await auth(http).signUp(email: "me@example.com", password: "long-enough-1")
        #expect(http.requests[0].url!.path == "/auth/v1/signup")
        guard case .signedIn(let s) = r else { Issue.record("expected signedIn"); return }
        #expect(s.userId == "u1")
    }

    @Test func signUpAsksToConfirmTheEmailWhenTheProjectRequiresIt() async throws {
        let a = auth(StubHTTP { _, _ in (200, ["id": "u9", "email": "new@example.com", "identities": [["provider": "email"]]]) })
        #expect(try await a.signUp(email: "new@example.com", password: "long-enough-1") == .confirmEmail)
        #expect(await a.session == nil)                                                  // not signed in yet
        let nested = auth(StubHTTP { _, _ in (200, ["user": ["id": "u9", "identities": [["provider": "email"]]]]) })
        #expect(try await nested.signUp(email: "new@example.com", password: "long-enough-1") == .confirmEmail)
    }

    @Test func signUpForAnAddressThatAlreadyHasAnAccountSaysSo() async {
        let a = auth(StubHTTP { _, _ in (200, ["id": "u1", "identities": [Any]()]) })      // how Supabase hides duplicates
        await #expect(throws: AuthError.self) { _ = try await a.signUp(email: "me@example.com", password: "long-enough-1") }
    }
}

@Suite struct GoogleAuth {
    @Test func theSignInPageAddressCarriesTheRedirectAndTheChallenge() {
        let a = auth(StubHTTP())
        let r = a.googleRequest(redirectTo: "pace://auth-callback", verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        let c = URLComponents(url: r.url, resolvingAgainstBaseURL: false)!, q = Dictionary(uniqueKeysWithValues: c.queryItems!.map { ($0.name, $0.value!) })
        #expect(c.host == "abc.supabase.co" && c.path == "/auth/v1/authorize")
        #expect(q["provider"] == "google" && q["redirect_to"] == "pace://auth-callback" && q["code_challenge_method"] == "s256")
        #expect(q["code_challenge"] == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        #expect(!r.url.absoluteString.contains("dBjftJeZ4CVP"))                          // the verifier itself never goes in the address
    }

    @Test func theCodeFromTheBrowserIsTradedForASession() async throws {
        let http = StubHTTP { _, _ in (200, session()) }; let store = MemorySessionStore(); let a = auth(http, store: store)
        let req = a.googleRequest(redirectTo: "pace://auth-callback", verifier: "my-verifier")
        let s = try await a.completeOAuth(callback: URL(string: "pace://auth-callback?code=abc123")!, request: req)
        #expect(http.requests[0].url!.absoluteString == "https://abc.supabase.co/auth/v1/token?grant_type=pkce")
        #expect(http.body(0)?["auth_code"] as? String == "abc123" && http.body(0)?["code_verifier"] as? String == "my-verifier")
        #expect(s.userId == "u1" && store.load() == s)
    }

    @Test func aFailureOrMissingCodeInTheCallbackIsReported() async {
        let a = auth(StubHTTP()); let req = a.googleRequest(redirectTo: "pace://auth-callback", verifier: "v")
        await #expect(throws: AuthError(.other, "Unable to exchange external code")) { _ = try await a.completeOAuth(callback: URL(string: "pace://auth-callback?error=server_error&error_description=Unable+to+exchange+external+code")!, request: req) }
        await #expect(throws: AuthError.self) { _ = try await a.completeOAuth(callback: URL(string: "pace://auth-callback")!, request: req) }
    }
}

final class FakeWebAuth: WebAuthenticator, @unchecked Sendable {
    var result: Result<URL, Error>; private(set) var opened: [(URL, String)] = []
    init(_ r: Result<URL, Error>) { result = r }
    @MainActor func authenticate(url: URL, callbackScheme: String) async throws -> URL { opened.append((url, callbackScheme)); return try result.get() }
}

@MainActor @Suite struct ModelSignIn {
    func make(user: String = "u1", web: FakeWebAuth, signup: (Int, Any) = (200, ["id": "u1", "identities": [["provider": "email"]]]), remote: FakeRemote = FakeRemote()) throws -> (AppModel, SQLiteStore, StubHTTP) {
        let store = try SQLiteStore.inMemory()
        let http = StubHTTP { req, _ in req.url!.path == "/auth/v1/signup" ? signup : (200, session(user)) }
        return (AppModel(store: store, auth: auth(http), remote: remote, uploadDelay: 0.01, webAuth: web), store, http)
    }

    @Test func passwordLogInPullsYourProjects() async throws {
        let remote = FakeRemote(); let other = try SQLiteStore.inMemory(); try await other.commit(projects: [proj("p1")], tasks: [task("t1")])
        await SyncEngine(store: other, remote: remote).sync()
        let (m, _, _) = try make(web: FakeWebAuth(.failure(AuthError(.other, "unused"))), remote: remote); await m.start()
        try await m.signInWithPassword(email: "me@example.com", password: "long-enough-1")
        #expect(m.phase == .ready && m.workspace.projects.keys.sorted() == ["p1"])
    }

    @Test func signUpEitherSignsInOrAsksForConfirmation() async throws {
        let (confirm, _, _) = try make(web: FakeWebAuth(.failure(AuthError(.other, "x")))); await confirm.start()
        #expect(try await confirm.signUp(email: "n@example.com", password: "long-enough-1") == .confirmEmail)
        #expect(confirm.phase == .signedOut)
        let (instant, _, _) = try make(web: FakeWebAuth(.failure(AuthError(.other, "x"))), signup: (200, session()))
        await instant.start()
        #expect(try await instant.signUp(email: "n@example.com", password: "long-enough-1") == .signedIn)
        #expect(instant.phase == .ready)
    }

    @Test func googleOpensTheSheetAndSignsYouInWithWhatComesBack() async throws {
        let web = FakeWebAuth(.success(URL(string: "pace://auth-callback?code=abc")!))
        let (m, _, http) = try make(web: web); await m.start()
        try await m.signInWithGoogle()
        #expect(web.opened.count == 1 && web.opened[0].1 == "pace" && web.opened[0].0.path == "/auth/v1/authorize")
        #expect(http.requests.last!.url!.absoluteString.hasSuffix("grant_type=pkce"))
        #expect(m.phase == .ready && m.session?.userId == "u1")
    }

    @Test func closingTheGoogleSheetLeavesYouWhereYouWere() async throws {
        let (m, _, _) = try make(web: FakeWebAuth(.failure(AuthError(.cancelled, "Sign-in was cancelled.")))); await m.start()
        await #expect(throws: AuthError(.cancelled, "Sign-in was cancelled.")) { try await m.signInWithGoogle() }
        #expect(m.phase == .signedOut && m.session == nil)
    }

    @Test func anotherAccountsDataIsStillRemovedWhicheverWayYouSignIn() async throws {
        let web = FakeWebAuth(.success(URL(string: "pace://auth-callback?code=abc")!))
        let (m, store, _) = try make(user: "u2", web: web)
        try await store.commit(projects: [proj("old")], tasks: []); try await store.setMeta("syncUser", "someone-else")
        await m.start()
        try await m.signInWithGoogle()
        #expect(try await store.loadAll().projects.isEmpty && m.notice?.contains("another account") == true)
    }
}
