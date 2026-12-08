# 04 · Architecture: web app + Mac app

## 1. Decision summary

| Question | Decision | Why |
|---|---|---|
| UI codebase | **One** React + TypeScript UI, used by both web and Mac | You asked for both; one UI means one set of features and bugs |
| Mac packaging | **Tauri 2** (system WebKit, real `.app`) | Small bundle, native menus / file dialogs / SQLite plugin, no bundled Chromium |
| Backend | **Supabase (free plan) as an optional sync target**; apps stay local-first and fully work offline without an account | You asked for iOS plus a free DB. Postgres + auth + row-level security + realtime, with a Swift SDK. See [06](06-sync-and-ios.md) |
| iOS | **Minimal native SwiftUI app** (track progress, tick, quick add) | Native feel; shares the JSON/SQL contracts and the engine fixtures, not code |
| Storage | `ProjectRepository` interface: **IndexedDB** (web), **SQLite file** (Mac) | Simple on web; real file on disk for Mac that users can back up |
| Interchange | **JSON schema v1** | The portable contract, independent of UI tech |
| Sync | Row-level last-writer-wins, enforced by a database trigger; outbox + cursor pull + realtime | Simple, testable, and fits one person on several devices. Per-field merging or CRDTs only if it ever matters |
| Collaboration (several people) | Out of scope | Different product |

**Alternative considered: fully native SwiftUI Mac app.** Best feel and lowest memory, but a second codebase to build and keep in step with the web app. Because the **JSON schema and the SQLite schema don't depend on the UI**, a SwiftUI client can still be added later without migrating data. *This is your call; see open question 3 in the spec.*

## 2. Layers

```
┌──────────────────────────────────────────────────────────────┐
│  apps/web (Vite, PWA)            apps/mac (Tauri 2 shell)    │  ← thin shells
│   · IndexedDB adapter             · SQLite adapter (plugin)  │
│   · File System Access / <input>  · native menu, dialogs,    │
│                                     file association         │
├──────────────────────────────────────────────────────────────┤
│  packages/ui        React components, screens, shortcuts     │  ← shared
├──────────────────────────────────────────────────────────────┤
│  packages/store     state, commands, undo/redo               │  ← shared
├──────────────────────────────────────────────────────────────┤
│  packages/core      pure TS: types, progress engine, JSON    │  ← shared, no DOM
│                     import/export + validation, ordering     │
└──────────────────────────────────────────────────────────────┘
        ▲ packages/storage defines ProjectRepository; shells provide implementations
```

`core` imports nothing from the UI and runs in Node, so it is **unit-tested without a browser** and could later be reused by a CLI or a server.

## 3. Proposed repository layout

```
project-mgmt/
├─ docs/                     this plan
├─ schema/                   project.schema.json, sample, fixtures/
├─ design/prototype/         interactive HTML design (reference for the UI)
├─ supabase/                 migrations (Postgres schema, RLS, LWW trigger) + setup README
├─ packages/
│  ├─ core/            ✔ DONE  workspace.ts (engine), importer, exporter, order, ids, metrics, rows (sync mapping)
│  ├─ store/           ✔ DONE  Tally app model (commands, undo/redo, write-behind saving with retry) + IndexedDbStore + SqlLocalStore + SyncController. No zustand: a small subscribe/version model was enough
│  ├─ storage/               ProjectRepository interface + memory impl (tests)
│  ├─ sync/            ✔ DONE  engine, LocalStore + SyncRemote + AuthProvider contracts, MemoryStore, FakeRemote, SupabaseRemote, SupabaseAuth
│  └─ ui/                    components, screens, shortcuts, theme tokens
└─ apps/
   ├─ web/                   Vite app, IndexedDB repo, PWA manifest
   ├─ mac/                   Tauri 2 (src-tauri/), SQLite via rusqlite, native menu (not yet compiled)
   (ios/ is at the repository root)   SwiftUI, SQLite store, URLSession client, Swift port of the engine
```

npm workspaces (pnpm isn't installed here; either works) + Vite. Library versions: latest stable at build time.

## 4. Recommended libraries (all swappable)

| Need | Choice | Note |
|---|---|---|
| UI | React + TypeScript | |
| State | Zustand (+ Immer) | Small, easy incremental updates |
| Long lists | TanStack Virtual | Needed for 10k-row trees |
| Drag and drop | dnd-kit | Keyboard-accessible; tree drops need depth logic |
| Command palette | cmdk | |
| Primitives | Radix UI | Menus, dialogs, popovers with a11y built in |
| Styling | CSS variables (tokens) + CSS modules *or* Tailwind | Tokens already defined in the design |
| Charts | Hand-written SVG | 4 simple charts; no chart library needed |
| Validation | Ajv (JSON Schema 2020-12) | Gives JSON-Pointer error paths |
| Markdown | `marked` or `remark` + sanitiser | **No raw HTML** (see security) |
| IndexedDB | Dexie | |
| Ordering keys | `fractional-indexing` | |
| Tests | Vitest (core, store), Playwright (web e2e) | |

## 5. Data flow

```
user input ─▶ command (e.g. toggleDone, indent, moveTask, importProject)
                │
                ├─▶ store updates in-memory tree + progress counters (sync, <16 ms)
                ├─▶ history stack records inverse command (undo/redo)
                └─▶ repository.write(batch)   (async, debounced ~100 ms, transactional)
```

- The **in-memory store is the source of truth for the UI**; the repository is a write-behind persistence layer. This is what makes the app feel instant.
- Every user action is a **command** with an inverse, so undo/redo, "Undo" toasts, and cascade ticking all share one mechanism.
- On start: `repository.loadAll()` → build maps → one post-order pass to compute progress.
- Crash safety: writes are batched in a single transaction; on next launch the repository is the last committed state.

## 6. Web app specifics

- **PWA**: installable, offline, service worker caches the app shell.
- **Files**: import via `<input type=file>` and window-level drag-and-drop (works everywhere); export via `showSaveFilePicker` where available (Chromium), download link elsewhere.
- **Storage durability:** request persistent storage (`navigator.storage.persist()`); show an "Export backup" nudge, because browsers can evict site data under pressure.
- **Hosting:** any static host. No server code.

## 7. Mac app specifics (Tauri 2)

| Area | Plan |
|---|---|
| Window | Transparent title bar with traffic lights inset into the toolbar, vibrant sidebar, remembers size and position |
| Menus | Native menu bar: **File** (New Project ⌘N, Import JSON… ⌘⇧I, Export JSON… ⌘⇧E, Close), **Edit** (Undo/Redo, Cut/Copy/Paste, Find ⌘F), **View** (Outline ⌘1, Dashboard ⌘2, Inspector ⌘⌥I, Theme), **Window**, **Help** (Shortcuts ?) |
| Files | Native open / save panels; register `.tally.json` / JSON document type so double-click or dropping on the Dock icon opens the Import dialog |
| Storage | SQLite file in `~/Library/Application Support/<bundle-id>/tally.db` via the Tauri SQL plugin (sqlx); migrations run on start from `meta.schema_version` |
| Permissions | Tauri capabilities least-privilege: dialog + fs scoped to user-picked paths only; no network |
| Distribution | Sign with a Developer ID certificate and **notarise** (needs an Apple Developer Program membership) for direct download; optional Mac App Store later (sandbox + entitlements) |
| Updates | Tauri updater (signed update manifest) or Sparkle-style channel; decide at M5 |
| Quick wins later | Menu-bar quick-add, Spotlight indexing, Dock badge with overdue count, macOS notifications for due dates |

Same `packages/ui` runs inside the webview; the shell injects the SQLite repository and menu event bridge. **No feature should exist only on one platform in v1** except the OS-specific items above.

## 8. Performance plan

| Target | Technique |
|---|---|
| Tick in <16 ms at 10k tasks | Incremental counters: O(depth) per toggle |
| Open 10k tasks in <300 ms | Maps keyed by id; one iterative post-order pass; render only visible rows |
| Smooth scroll | Virtualised flat list of **visible** rows (flatten with collapse state) |
| Cheap re-render | Selector-based subscriptions; a row re-renders only if its own or its subtree counters change |
| Large imports | Parse in a Web Worker (web) / Rust side (Mac) if file > 1 MB; batch insert in one transaction |

## 9. Security and robustness

- **Treat imported JSON and Markdown as untrusted.** Validate with schema and limits (5 MB, 20k tasks, depth 64); iterative traversal; no `eval`, no dynamic keys into prototypes (use `Map`).
- **Markdown rendering:** no raw HTML, sanitised output, links `rel="noopener noreferrer"` and open in the system browser on Mac.
- **CSP** (web): `default-src 'self'`; no inline script; no third-party origins.
- **Tauri:** minimal capabilities; no shell, no arbitrary fs; app is offline by design.
- **Privacy:** no analytics, no accounts, no network calls in v1.

## 10. Testing strategy

| Level | Tooling | What |
|---|---|---|
| Unit | Vitest | progress engine (property tests: incremental result always equals full recompute), ordering keys, importer/exporter, every fixture in `schema/fixtures/` |
| Store | Vitest | commands and undo/redo round-trips |
| Component | Vitest + Testing Library | keyboard handling in the outline |
| E2E (web) | Playwright | create by keyboard, import JSON, tick → dashboard updates, reload persists |
| E2E (Mac) | Tauri WebDriver smoke test | launch, import via menu, quit and relaunch |
| Accessibility | axe in Playwright | no serious violations on each screen |

## 11. Milestones (sequenced; sizes are relative, not dates)

| # | Milestone | Size | Done when |
|---|---|---|---|
| M0 | **Design & plan** (this) | S | Prototype + docs reviewed |
| M1 | **`core` package + Supabase schema** ✔ **done** | M | 111 tests green: engine with incremental O(depth) counters (checked against a full recompute by a property test, and mutation-tested), nested projects, importer/exporter, ordering, ULIDs, dashboard metrics, sync row mapping and merge, and the SQL migration (RLS, last-writer-wins, privileges) tested in Postgres. Shared fixtures in `schema/fixtures/` |
| M2 | **Web MVP** ✔ **done** | L | Home, outline editor (keyboard, mouse, ⌥-arrows), inspector, new project, subprojects, import/export, IndexedDB persistence, undo/redo, drag-and-drop, project re-parenting, windowed rows (10k tasks: open 39 ms, was 754 ms), plus the dashboard, ⌘K palette, themes and hideable sidebar pulled forward from M3/M4 |
| M3 | **Dashboard** ✔ **done** | M | Six widgets, click-through to the outline or subproject, burn-up ranges (all / 30 / 7 days), keyboard-readable chart, paused and archived projects, 19 dashboard tests, metrics checked at 10,000 tasks (8 ms) |
| M4 | **Polish** ✔ **done** | M | ⌘K palette, quick filters and search highlight, themes that follow the system, shortcut sheet, automated accessibility audit (axe-core on every screen and dialog) with fixes, focus trapping and restore, skip link, perf pass (10k tasks measured, windowed rows), installable PWA that opens offline (verified by stopping the server). Not done: manual screen-reader pass, cross-browser matrix |
| M5 | **Mac app** ◐ **written, not compiled** | M | Done and tested: `SqlLocalStore` on SQLite (same contract tests, real SQLite, sync through the real engine), the web-side bridge (driver, save panel, menu events). Written but **never compiled** (no Rust on the build machine): the Tauri shell in `apps/mac` (rusqlite commands, native menu, capabilities). Not done: signed + notarised build, updater, file association. See `apps/mac/README.md` |
| M5b | **Sync** ✔ **done, not yet run against a live project** | M | Engine (`packages/sync`) and the app side: `SyncController` (sign-in, merge-or-replace choice before anything uploads, other-account guard), IndexedDB and SQLite stores, sign-in and status UI in the web app, Supabase email-code sign-in. `.env`-driven provider registry. `npm run db:migrate` and `npm run sync:doctor`. Blocked on: the migration has not been applied to the live project yet (needs the database password or a Supabase connector) |
| M5c | **iOS app (minimal)** ◐ **logic done and tested; screens not run** | M | Swift port of the engine passes `engine-cases.json`, 720 order-key results and the timestamp cases generated from the TypeScript libraries; SQLite store; Supabase sign-in and REST over URLSession; sync engine; app model (81 tests). SwiftUI screens (sign in, projects, outline, dashboard, quick add, account) were **type-checked only**, never run: no Xcode here. See `ios/README.md` |
| M6 | **Beta hardening** ✔ **done for the web app** | S | Back up everything / restore, 30-day backup reminder, failed saves kept in order and retried (and a warning before closing the tab while one is failing), IndexedDB and SQLite schema upgrades tested (open tabs step aside, newer data refused, failing migration leaves the data untouched), migration runner with per-file transactions |
| later | Reminders, tags/filters views, board view, templates, iOS widget, per-field conflict resolution | | |

M1 is deliberately first: the progress engine and JSON handling are the product's core and are fully testable with no UI.

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Tree drag-and-drop with re-parenting is fiddly | Keyboard indent/outdent/move are primary; drag is a progressive enhancement, built after them |
| Browser storage eviction loses data | Persistent-storage request, backup nudge, one-click export |
| Two storage adapters diverge | Single `ProjectRepository` contract test-suite run against both |
| WebKit differences between Safari and the Tauri webview vs Chrome | Develop and test in Safari too; Playwright WebKit project |
| Scope creep toward Jira | Spec §3 "not in v1" list; every addition must serve "tick → progress" |
| Sync needs a data-model change | Done up front: ULIDs, fractional order keys, soft deletes, `updatedAt`, mutations are commands that report exactly what changed |
| Supabase Free pauses after ~1 week idle; no automatic backups | Apps work offline and keep a full local copy; clear "sync paused" state; JSON export as backup; syncing on launch keeps the project active in normal use. Swappable behind `SyncRemote` |
| Secret leakage (service_role key) | Only the public anon key is ever in an app; RLS does the protecting; documented in `supabase/README.md` |
| Whole-row conflicts lose a simultaneous edit to another field | Accepted for one person on several devices; per-field timestamps are a contained later change in the sync layer |
