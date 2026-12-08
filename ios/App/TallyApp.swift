import SwiftUI
import TallyScreens
import TallyUI

/// The app's entry point: everything else lives in the TallyKit package.
/// AppBoot reads the Supabase URL and key from Info.plist (filled from the repository's .env) and opens the local database;
/// if either is not possible it shows a screen that says what to fix instead of crashing.
@main
struct TallyApp: App {
    @State private var boot = AppBoot.make()

    var body: some Scene {
        WindowGroup { RootView(boot: boot) }
    }
}
