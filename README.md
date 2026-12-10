# Pace

A project tracker where **progress rolls up by itself**.

A project is a tree of tasks of any depth, and projects can nest too. Tick a task and every parent, subproject, progress ring and the dashboard update instantly. Create projects by hand or import and export them as JSON. Everything is stored on your device first and works offline; syncing between devices is optional and uses Supabase (or another backend).

| App | Location | Status |
|---|---|---|
| **Web** (installable, works offline) | `apps/web` | Complete |
| **Mac** (Tauri, SQLite file) | `apps/mac` | Written, **not yet compiled** |
| **iPhone** (SwiftUI, minimal: track, tick, quick add) | `ios/` | Logic tested; screens **not yet run** |

Each app's README says exactly what has and has not been verified.

## Contents

- [Quick start (web)](#quick-start-web)
- [Connect a database](#connect-a-database)
- [Build the Mac app](#build-the-mac-app)
- [Build the iPhone app](#build-the-iphone-app)
- [Use another database](#use-another-database)
- [Repository layout](#repository-layout)
- [Commands](#commands)
- [Further reading](#further-reading)

## Quick start (web)

Requires Node 22 or newer.

```bash
npm install
npm run dev -w @pace/web        # http://localhost:5173
```

That is all you need to use it on one device; no account or database is required.

**Production build and install**

```bash
npm run build -w @pace/web      # output: apps/web/dist
```

Serve `apps/web/dist` from any static host (Netlify, Vercel, GitHub Pages, nginx). Open it in Chrome, Edge or Safari and choose **Install** / **Add to Home Screen**; it then opens offline.

## Connect a database

Sync is optional. The default backend is [Supabase](https://supabase.com) (the free plan is enough). **All settings live in one git-ignored file, `.env`.**

**1. Configure.**

```bash
cp .env.example .env
```

Fill in these two values (Supabase dashboard → Project Settings → API):

```
VITE_SUPABASE_URL=https://<your-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<your publishable key>
```

The publishable key is safe to ship in an app. Never put the `service_role` key anywhere in this project.

**2. Create the tables** (the *migration*, `supabase/migrations/0001_init.sql`: it creates the `projects` and `tasks` tables, the "newest edit wins" rule and per-user security). Use either:

- **SQL Editor:** paste the file into the Supabase dashboard's SQL Editor and click Run; or
- **Command line:** set `SUPABASE_DB_PASSWORD=` in `.env` (Project Settings → Database) and run `npm run db:migrate`.

**3. Set up sign-in** (Supabase dashboard → Authentication):

- Email provider: **on**.
- URL Configuration: Site URL `http://localhost:5173` (or wherever you host the web app), and add it to Redirect URLs.
- Email Templates → Magic Link: add `{{ .Token }}` so the email contains the 6-digit code the apps ask for.

**4. Check it.**

```bash
npm run sync:doctor
```

It confirms the project is reachable, email sign-in is on, both tables exist and are closed to signed-out visitors, and tells you what to fix if not.

**5. Sign in.** Restart the web app, open **Account & sync**, enter your email, then the code. A pill in the toolbar shows Synced / Syncing / Offline.

Notes: Supabase's built-in email sender allows only a few emails per hour, so use your own SMTP for real use. Free projects pause after about a week of inactivity; restore them from the dashboard.

## Build the Mac app

Requires a Mac with [Rust](https://rustup.rs/) and the Xcode command line tools (`xcode-select --install`).

```bash
npm install
cp .env.example .env            # optional, only if you want sync
cd apps/mac
npm run dev                     # development window with live reload
npm run build                   # release build
```

The release build produces `apps/mac/src-tauri/target/release/bundle/macos/Pace.app` and a `.dmg` next to it. Drag `Pace.app` into Applications. It is unsigned, so macOS will warn the first time: right-click the app and choose Open.

Your data is one SQLite file, `~/Library/Application Support/app.pace.desktop/pace.db`. Sync settings from `.env` are compiled in at build time.

> **Status:** the Rust code has never been compiled. Expect small fixes on the first build. See [`apps/mac/README.md`](apps/mac/README.md).

## Build the iPhone app

Requires a Mac with **Xcode 16+** and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`). Running on your own phone works with a free Apple ID (the app expires after 7 days) or a paid developer account.

```bash
cp .env.example .env            # fill in the two VITE_SUPABASE_* values (the app needs a backend to show data)
npm run ios:config              # writes ios/Config/Pace.xcconfig from .env
cd ios && xcodegen              # creates Pace.xcodeproj
open Pace.xcodeproj
```

In Xcode: select your iPhone or a simulator, set your team under *Signing & Capabilities*, press Run. Sign in with the same email you use on the web app; your projects appear. Projects are created in the web or Mac app; the phone is for tracking, ticking tasks and quick-adding.

Without XcodeGen, the manual steps are in [`ios/README.md`](ios/README.md).

> **Status:** the engine, storage, sync and app logic have 81 passing tests. The screens were type-checked but never run, and the Xcode project spec has not been run. Expect small fixes.

## Use another database

Settings are never hard-coded; they come from `.env`.

**Another Supabase project:** change the two `VITE_SUPABASE_*` values, run the migration on the new project (step 2 above), run `npm run sync:doctor`, then restart the web app, re-run `npm run ios:config` and rebuild iOS, and rebuild the Mac app. A device that signs in to a different account first clears the previous account's data, so accounts never mix.

**A different service or database:** the apps talk to the backend through two small interfaces, so you add an adapter rather than rewrite anything.

1. Implement `SyncRemote` (push and pull rows) and `AuthProvider` (sign-in) from `packages/sync`, the way `SupabaseRemote` and `SupabaseAuth` do.
2. Register it in `PROVIDERS` in `apps/web/src/sync/backends.ts` with its `id`, the env variables it needs, and a `create(env)` function.
3. Set `VITE_SYNC_PROVIDER=<id>` and its variables in `.env`.
4. Mac app only: add the backend's address to `connect-src` in `apps/mac/src-tauri/tauri.conf.json`.
5. iPhone: implement the same two roles in `ios/PaceKit/Sources/PaceSync`.

The server must enforce owner-only access, newest-write-wins, soft deletes, and a server-set `server_updated_at`; the Supabase migration is the reference. Plain Postgres works if it provides Supabase's `auth.users` and `auth.uid()`. Full details and troubleshooting: [`docs/07-setup-and-backends.md`](docs/07-setup-and-backends.md).

## Repository layout

```
apps/web        React + Vite web app (PWA)
apps/mac        Tauri 2 shell for the Mac app
ios/            Swift package PaceKit + app entry point
packages/core   Data model, progress engine, JSON import/export, ordering
packages/store  App model, undo/redo, IndexedDB and SQLite stores, sync controller
packages/sync   Sync engine and the Supabase adapter
supabase/       Database migration
schema/         JSON Schema, sample project, fixtures shared with Swift
scripts/        db:migrate, sync:doctor, ios:config
docs/           Research, spec, architecture, design system, setup guide
design/         Interactive design prototype, and the logo masters (design/brand)
```

## Commands

| Command | Does |
|---|---|
| `npm test` | 402 TypeScript tests |
| `npm run typecheck` | Type-check every package |
| `npm run ios:test` | 81 Swift tests (command line tools are enough) |
| `npm run sync:doctor` | Check your Supabase project from the outside |
| `npm run db:migrate` | Apply `supabase/migrations/*.sql` using `DATABASE_URL` |
| `npm run ios:config` | Generate the iPhone app's settings from `.env` |
| `npm run icons` | Regenerate every app icon from the logo in `design/brand/` (macOS) |

## Further reading

[Research](docs/01-research.md) · [Product spec](docs/02-product-spec.md) · [Data model and JSON format](docs/03-data-model-and-json.md) · [Architecture](docs/04-architecture.md) · [Design system](docs/05-design-system.md) · [Sync and iOS design](docs/06-sync-and-ios.md) · [Setup and backends](docs/07-setup-and-backends.md)
