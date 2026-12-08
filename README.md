# Tally (working title): a project tracker where progress rolls up by itself

A small, fast project tool. A project is a **tree of tasks of any depth**, and **projects nest too**. Tick leaves and every parent, subproject, project ring and the dashboard update instantly. Create projects with the keyboard and mouse, or **import / export JSON**. A **web app** (done), a **Mac app** (written, not yet compiled) and a **minimal iPhone app** (logic tested, screens not yet run), all local-first, syncing through **Supabase** (or another backend: see [`docs/07`](docs/07-setup-and-backends.md)).

**Status:** the **web app is complete and syncs** (sign-in, status, merge-or-replace, backup and restore) · Mac app: storage and bridge tested, Rust shell **written but never compiled** · iPhone app: engine, store, sync and app model tested (81 Swift tests), screens **type-checked only, never run** · **nothing has yet been tested against the live Supabase project**: its tables do not exist until the migration is applied (see below) · 483 tests (402 TypeScript + 81 Swift).

## Start here

| Read | What it is |
|---|---|
| [`design/prototype/index.html`](design/prototype/index.html) | **Interactive prototype.** Nested projects (subprojects panel, breadcrumbs), a flat sidebar you can hide with `⌘\`, real progress roll-up, outline editing, JSON import, dashboard. Light/dark, Web/Mac frames |
| [`docs/01-research.md`](docs/01-research.md) | Survey of 12 tools, the gap we fill, sources |
| [`docs/02-product-spec.md`](docs/02-product-spec.md) | Scope, user stories, keyboard map, dashboard, open questions |
| [`docs/03-data-model-and-json.md`](docs/03-data-model-and-json.md) | Data model, progress algorithm, JSON format and import rules |
| [`docs/04-architecture.md`](docs/04-architecture.md) | Web + Mac + iOS architecture, repo layout, milestones, risks |
| [`docs/05-design-system.md`](docs/05-design-system.md) | Tokens, components, sidebar behaviour, accessibility |
| [`docs/06-sync-and-ios.md`](docs/06-sync-and-ios.md) | Supabase sync design, free-plan realities, the iOS app |
| [`docs/07-setup-and-backends.md`](docs/07-setup-and-backends.md) | **`.env` settings, connecting Supabase (every dashboard setting), switching to another backend, troubleshooting** |
| [`packages/core`](packages/core) | **M1**: engine, importer/exporter, metrics, sync row mapping |
| [`apps/web`](apps/web) | **The web app (M2)**: React + Vite. Home, outline editor, inspector, dashboard, import/export, command palette, undo/redo, themes, hideable sidebar. Saves to IndexedDB |
| [`packages/store`](packages/store) | **App model (`Tally`)**: every command, undo/redo, background saving with retry, `SyncController`, and the IndexedDB and SQLite stores |
| [`packages/sync`](packages/sync) | **Sync**: outbox, push, cursor pull, realtime, backoff, Supabase adapter, fake remote for tests |
| [`supabase/`](supabase) | Postgres migration (row-level security, last-writer-wins) + setup steps |
| [`apps/mac`](apps/mac) | **Mac app**: Tauri 2 shell (`README.md` says what is and is not verified) |
| [`ios/`](ios) | **iPhone app**: Swift package `TallyKit` (engine, SQLite, sync, screens) + entry point (`README.md`) |
| [`scripts/`](scripts) | `db:migrate`, `sync:doctor`, `ios:config`, fixture generator |
| [`schema/`](schema) | JSON Schema, sample project, shared fixtures for other languages (Swift) |

## Commands

```bash
npm install                 # once
cp .env.example .env        # then fill in your backend (optional: without it the app is local-only)
npm test                    # 402 tests: engine, importer, SQL migration, sync (two devices through real Postgres), app model, IndexedDB + SQLite stores, web UI, DB scripts
npm run dev -w @tally/web   # the web app at http://localhost:5173
npm run build -w @tally/web # production build
npm run typecheck
npm run sync:doctor         # is my Supabase project reachable and set up? (public key only)
npm run db:migrate          # apply supabase/migrations to DATABASE_URL (needs SUPABASE_DB_PASSWORD in .env)
npm run ios:test            # 81 Swift tests (command line tools are enough)
npm run ios:config          # write the iPhone app's settings from .env
python3 -m http.server 4173 --directory design/prototype    # then open http://localhost:4173
```

## Key decisions (change any of them)

1. **One recursive task type and one recursive project type**, unlimited depth (capped at 64 task levels / 32 project levels so every project can always be exported and re-imported).
2. **Progress is derived**: `done leaves ÷ total leaves`, including subprojects. Incremental updates keep a tick O(depth).
3. **Local-first; Supabase is an optional sync target.** Apps work offline without an account. Conflicts: newest row wins, enforced by a database trigger.
4. **One React + TypeScript UI** for web and Mac (Tauri 2); **native SwiftUI** for iOS.
5. **Open JSON format** that round-trips, including nested projects.

## Questions for you

1. Tasks get a **title** plus a short and a long description, or should the short description *be* the title?
2. Leaf-weighted progress (default) or each top-level section counts equally?
3. Tauri (shared UI, recommended) or fully native SwiftUI for the Mac app?
4. Keep the name "Tally"?
5. Email sign-in only, or Sign in with Apple too (needs a paid Apple Developer account)? Do you have one?
6. Are you fine with the Supabase free plan pausing after about a week idle, or would you rather self-host later?

## What the web app does today (M2)

Create projects and subprojects (and move a project under another one); build task trees from the keyboard (Enter, Tab, Shift+Tab, Alt+arrows) or by **dragging rows** (before, after or inside another row); tick tasks with live roll-up; edit details in the inspector; filter; zoom into a branch; dashboard with burn-up chart (all time / 30 / 7 days, keyboard readable); pause and archive projects; JSON import with validation and preview, and export; ⌘K palette; undo/redo; light/dark; hideable sidebar; quick filters (open, overdue, high priority, tags) with search highlighting; follows the system light/dark setting; installable as an app and opens offline after the first visit (service worker); everything saved locally (IndexedDB) and restored on reload.

**Performance:** outlines longer than 300 rows are windowed. Measured in the browser with a 10,000-task project: open 39 ms (was 754 ms), tick about 25 ms including two animation frames (was 369 ms), 853 DOM nodes (was 125,000). The engine itself ticks in under a microsecond.

**Sync, backup and hardening (this round):** sign in with an emailed code from **Account & sync**; a toolbar pill shows Synced / Syncing / Offline · n waiting; the first sign-in on a device that already has data asks **Merge** or **Replace** before anything is uploaded, and signing in as a different account never mixes data. **Back up everything** to one file and restore from it, with a reminder after 30 days. A save that fails is kept and retried instead of dropped, and the browser warns before closing the tab while one is failing. Upgrades of the local database are tested: open tabs step aside, data from a newer version is refused, a failing upgrade leaves everything as it was.

**Not yet:** a sign-in against the live project (see below), live push to the iPhone app, a manual screen-reader pass (an automated axe-core audit of every screen and dialog is clean, but no one has listened to it with VoiceOver), real-browser end-to-end tests (Playwright), and a signed, notarised Mac build.

## What you need to do next

1. **Create the tables** in your Supabase project (`projects` and `tasks` do not exist yet, which `npm run sync:doctor` reports). Fastest: open the dashboard's **SQL Editor**, paste [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) and run it. Or put your database password in `.env` (`SUPABASE_DB_PASSWORD=`) and run `npm run db:migrate`. Or connect Supabase's tool server to Claude and ask it to apply the migration.
2. **Set the email template** to include `{{ .Token }}` and the **Site URL** to `http://localhost:5173` ([`docs/07`](docs/07-setup-and-backends.md) §2). Then run `npm run sync:doctor` and sign in from the app.
3. **Mac:** install [Rust](https://rustup.rs/), then `cd apps/mac && npm run dev`; expect small compile fixes on the first build (`apps/mac/README.md`).
4. **iPhone:** on a Mac with Xcode, `npm run ios:config`, `cd ios && xcodegen`, run it; expect small fixes in the screens (`ios/README.md`).
