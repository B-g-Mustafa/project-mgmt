# Pace for iPhone

A minimal native app to **track progress on the go**: see where every project stands, tick tasks off, and create and edit projects and tasks, the same things as the web and Mac apps. Everything syncs between your devices. It works offline and uploads when the connection returns.

| Screen | |
|---|---|
| Sign in | Continue with Google, or log in / create an account with email and password. Dark branded screen with the logo |
| Projects | Subprojects nested under their project (tap the arrow), each in its own colour (a subproject without one is a shade of its parent's), with `!` / `!!` / `!!!` priority marks, a progress ring and `done/total`. **+** creates a project; swipe or long-press a project to **Edit**, add a **subproject** or **Delete** (with Undo) |
| Project form | Name, short and long description, priority, colour (five choices or *Match parent*), due date, status (active, paused, archived) and where it lives (move it under another project or to the top) |
| Project | Subprojects, then the task tree. Tap a circle to tick; ticking a group ticks everything in it, with an **Undo** bar. The **…** menu edits, adds a subproject to, or deletes the project |
| Task | Tap a task's words to edit title, descriptions, priority, due date and tags, or delete it (and its subtasks) with Undo. Swipe for **Subtask** / **Delete** |
| Theme | The button at the top left (and Account & sync) switches Automatic / Light / Dark; remembered |
| Dashboard | Ring, remaining, overdue, due this week, progress by section |
| Quick add | `+` adds a task to the project, or swipe a task for **Subtask** |
| Account & sync | Status (Synced / Syncing / Offline · n waiting …), Sync now, Sign out |

Not in this version: drag to reorder, JSON import/export and backups, the command palette and filters, widgets. (Reorder, import and backup are done in the web or Mac app and arrive by sync.)

## What is verified, and what is not

Written on a machine with only the Swift command line tools (no full Xcode, no iOS SDK, no simulator). Be clear about the difference:

| Part | Verified how |
|---|---|
| **Engine**: progress counts, tick and cascade, add, remove, dashboard metrics | 117 tests (`npm run ios:test`), including the shared `schema/fixtures/engine-cases.json` and `nested-projects.json` that the TypeScript tests also use |
| **Order keys and timestamps** | 720 key results and 17 timestamp cases generated from the real TypeScript libraries (`schema/fixtures/order-keys.json`, `timestamps.json`); Swift must match every one |
| **Local database** (SQLite) | The same contract tests as the TypeScript stores, on a real file; migrations, crash-safe batches |
| **Sync engine** (push, pull, newest-wins, quarantine of refused rows, offline, 30-day resync) | Tested with two simulated devices against an in-memory server |
| **Sign-in and REST calls** | Tested against a stubbed HTTP layer: request shapes, error mapping, token refresh. **Not run against the real Supabase server** |
| **App model** (project and task create / edit / move / delete with validation messages, undo, theme, retry, account switching, sign-out wipe) | Tested end to end with the real engine and SQLite. Colour shades match the web app's output exactly (`schema/fixtures/colour-variants.json`) |
| **SwiftUI screens** (`PaceScreens`) | **Type-checked against the macOS SDK only, with `@State` stubbed** (its macro plugin needs full Xcode). Never run or looked at on a screen. The `#if os(iOS)` parts were not compiled at all |
| **The Xcode project** (`project.yml`), signing, running on a phone | **Not done** |

Expect to fix small things in the screens on first run.

## Build and run it

Needs a Mac with **Xcode 16 or newer** and (optional) [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```bash
npm run ios:config           # writes ios/Config/Pace.xcconfig from the repository .env (never committed)
brew install xcodegen        # once
cd ios && xcodegen           # creates Pace.xcodeproj from project.yml
open Pace.xcodeproj         # pick your iPhone or a simulator, set your team under Signing, press Run
```

Without XcodeGen: in Xcode choose **File → New → Project → iOS App** (Interface: SwiftUI, name Pace), delete its generated source files, drag `ios/App/PaceApp.swift` in, **File → Add Package Dependencies → Add Local…** and pick `ios/PaceKit` (add the `PaceScreens` and `PaceUI` products), then in the target's **Info** tab add two keys, `PaceSupabaseURL` = `$(PACE_SUPABASE_URL)` and `PaceSupabasePublishableKey` = `$(PACE_SUPABASE_PUBLISHABLE_KEY)`, and set `ios/Config/Pace.xcconfig` as the configuration file for Debug and Release.

Run on your own iPhone with a free Apple ID (the app expires after 7 days) or with a paid Apple Developer membership (TestFlight).

## Google sign-in on the iPhone

The app opens Google in the system's sign-in sheet and comes back through the address `pace://auth-callback`. For that to work:

1. Enable the Google provider in Supabase (Authentication → Sign In / Providers → Google), as described in the main README.
2. Add `pace://auth-callback` under Authentication → URL Configuration → **Redirect URLs**.

No change is needed in Xcode (the sheet does not need a registered URL scheme). If tapping the button shows "sign-in was cancelled" straight away, or Google's page ends with an error, check step 2 first.

## Settings come from `.env`

The backend is not written into the Swift code. `npm run ios:config` turns the repository's `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) into an `.xcconfig`, which fills two Info.plist keys that `AppConfig` reads at launch. Point `.env` at another Supabase project, re-run the command, rebuild. If the keys are missing the app shows a screen that says so, instead of failing mysteriously.

Another database (not Supabase) means implementing `SyncRemote` and a sign-in client in `PaceSync` the way `SupabaseRemote` and `SupabaseAuth` do; the engine, store and screens do not change.

## Layout

```
ios/
├─ PaceKit/                 Swift package (build and test from the command line)
│  ├─ Sources/PaceCore      models, progress engine, order keys, timestamps, ULIDs
│  ├─ Sources/PaceSync      SQLite store, Supabase sign-in and REST, sync engine
│  ├─ Sources/PaceUI        app model, configuration, view pieces (no @State)
│  ├─ Sources/PaceScreens   the SwiftUI screens (needs full Xcode to build)
│  ├─ Tests/PaceTests
│  └─ test.sh                builds the testable targets and runs the tests
├─ App/PaceApp.swift        the @main entry point
├─ project.yml               XcodeGen spec (not yet run)
└─ Config/                   generated xcconfig (git-ignored)
```

## Behaviour worth knowing

- **Signing out removes this account's data from the phone** (it stays in the cloud). If changes are still waiting to upload, the app says how many will be lost and asks first.
- **Signing in as a different account** removes the previous account's data from the device before anything is uploaded, so one account's data can never land in another.
- **An expired session** returns to the sign-in screen but keeps everything on the phone, including unsent ticks; signing in again as the same account uploads them.
- The session token is kept in the **Keychain** (this device only), never in UserDefaults.
- Sync runs on launch, when the app returns to the foreground, a moment after each edit, on pull-to-refresh, and by itself after a failure (5 s, 15 s, 1 min, then every 5 min). There is no live push from other devices yet; pull down to refresh.
- **Running `swift test` here**: with only the command line tools, SwiftPM sometimes fails with "plugin for module … not found". `test.sh` retries only that message.
