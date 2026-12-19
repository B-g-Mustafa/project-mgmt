import AuthenticationServices
import Foundation
import PaceSync

/// Opens a web page for the user to sign in and returns the address it ends up at. Tests use a fake.
public protocol WebAuthenticator: Sendable {
    /// Throws `AuthError(.cancelled, …)` if the user closes the page.
    @MainActor func authenticate(url: URL, callbackScheme: String) async throws -> URL
}

/// The system's sign-in sheet (ASWebAuthenticationSession): Safari's cookies and password manager, and Google never sees the app.
public final class SystemWebAuthenticator: NSObject, WebAuthenticator, ASWebAuthenticationPresentationContextProviding, @unchecked Sendable {
    public override init() { super.init() }
    private var session: ASWebAuthenticationSession?

    @MainActor public func authenticate(url: URL, callbackScheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { cont in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { callback, error in
                if let callback { cont.resume(returning: callback); return }
                if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin { cont.resume(throwing: AuthError(.cancelled, "Sign-in was cancelled.")) }
                else { cont.resume(throwing: AuthError(.other, error?.localizedDescription ?? "Sign-in failed.")) }
            }
            s.presentationContextProvider = self
            s.prefersEphemeralWebBrowserSession = false      // reuse the browser's Google login, so it is one tap for most people
            session = s
            if !s.start() { cont.resume(throwing: AuthError(.other, "Could not open the sign-in page.")) }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        return scene?.keyWindow ?? scene?.windows.first ?? ASPresentationAnchor()
        #else
        return NSApplication.shared.keyWindow ?? ASPresentationAnchor()
        #endif
    }
}
