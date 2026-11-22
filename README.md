# Tally (working title): a project tracker where progress rolls up by itself

A small, fast project tool. A project is a **tree of tasks of any depth**, and **projects nest too**. Tick leaves and every parent, subproject, project ring and the dashboard update instantly. Create projects with the keyboard and mouse, or **import / export JSON**. Planned as a **web app**, a **native Mac app** and a **minimal iOS app**, all local-first, syncing through **Supabase**.

**Status:** design done · M1 done (`@tally/core` + Supabase schema) · sync package done (`@tally/sync`) · **M2, M3 and M4 done: the web app is feature-complete for local use** (`apps/web`) · 296 tests · next: wire sync into the app, Mac shell, iOS.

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
| [`packages/core`](packages/core) | **M1**: engine, importer/exporter, metrics, sync row mapping |
| [`apps/web`](apps/web) | **The web app (M2)**: React + Vite. Home, outline editor, inspector, dashboard, import/export, command palette, undo/redo, themes, hideable sidebar. Saves to IndexedDB |
| [`packages/store`](packages/store) | **App model (`Tally`)**: every command, undo/redo, background saving, and the IndexedDB store |
| [`packages/sync`](packages/sync) | **Sync**: outbox, push, cursor pull, realtime, backoff, Supabase adapter, fake remote for tests |
| [`supabase/`](supabase) | Postgres migration (row-level security, last-writer-wins) + setup steps |
| [`schema/`](schema) | JSON Schema, sample project, shared fixtures for other languages (Swift) |

## Commands

```bash
npm install                 # once
npm test                    # 296 tests: engine, importer, SQL migration, sync (two devices through real Postgres), app model, IndexedDB, web UI
npm run dev -w @tally/web   # the web app at http://localhost:5173
npm run build -w @tally/web # production build (about 76 kB gzipped)
npm run typecheck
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

**Not yet:** cloud sync wiring and sign-in screens (the engine is built and tested; the app does not call it yet), a manual screen-reader pass (an automated axe-core audit of every screen and dialog is clean, and dialogs trap and restore focus, but no one has listened to it with VoiceOver yet), real-browser end-to-end tests (Playwright), and the PWA has only been verified in one browser.

## Next steps

1. **You:** create the free Supabase project and run the migration ([`supabase/README.md`](supabase/README.md)); I can't create accounts for you.
2. **Wire sync into the web app:** sign-in screen, `SyncEngine` + `SupabaseRemote`, sync status indicator. Needs your Supabase URL and anon key to test for real.
3. **Then:** Mac shell (Tauri, SQLite `LocalStore`), and the iOS app.
