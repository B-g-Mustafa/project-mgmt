import Foundation
import TallySync

/// Where the backend is, read from the app's Info.plist. The plist values come from the repository's `.env`
/// (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY) through ios/Config/Tally.xcconfig, which
/// `npm run ios:config` writes. Nothing is hard-coded here, so pointing the app at another Supabase project is a config change.
public enum AppConfig: Equatable {
    case ready(SupabaseConfig)
    /// Nothing configured: the app explains how instead of failing mysteriously.
    case notConfigured
    case invalid(String)

    public static let urlKey = "TallySupabaseURL", keyKey = "TallySupabasePublishableKey"

    public static func resolve(url: String?, key: String?) -> AppConfig {
        let u = (url ?? "").trimmingCharacters(in: .whitespaces), k = (key ?? "").trimmingCharacters(in: .whitespaces)
        // an unfilled Xcode build setting arrives as the literal "$(NAME)" text
        func blank(_ s: String) -> Bool { s.isEmpty || s.hasPrefix("$(") }
        if blank(u) && blank(k) { return .notConfigured }
        if blank(u) { return .invalid("The Supabase URL is missing (TallySupabaseURL).") }
        if blank(k) { return .invalid("The Supabase publishable key is missing (TallySupabasePublishableKey).") }
        guard let c = SupabaseConfig(url: u, publishableKey: k) else { return .invalid("The Supabase URL must start with https:// (http:// is only allowed for localhost).") }
        return .ready(c)
    }

    public static func load(_ bundle: Bundle = .main) -> AppConfig {
        resolve(url: bundle.object(forInfoDictionaryKey: urlKey) as? String, key: bundle.object(forInfoDictionaryKey: keyKey) as? String)
    }
}
