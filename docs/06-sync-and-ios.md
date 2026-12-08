# 06 · Sync (Supabase) and the iOS app

## 1. What changed

You asked for a minimal iOS app that tracks the same projects, backed by a free database such as Supabase. That replaces the earlier "no backend in v1" decision with this one:

> **The web, Mac and iOS apps all stay local-first.** Each keeps a complete local copy and works offline. **Supabase is the sync target**, so one change shows up on your other devices. Signing in is optional: without an account, the web and Mac apps work exactly as before.

## 2. Why Supabase, and what the free plan really means

Supabase is Postgres with built-in auth, row-level security, realtime change feeds and a Swift SDK. That fits a relational, nested tree of projects and tasks better than a document store, and it has a native iOS client.

Free-plan facts to plan around (from [Supabase's docs](https://supabase.com/docs/guides/platform/pausing-projects) and [pricing](https://supabase.com/docs/pricing); re-check before relying on them):

| Fact | What we do about it |
|---|---|
| 500 MB database per project, 2 active projects | A 20,000-task project is a few MB. No problem for personal use |
| **A Free project is paused after about a week of low activity**; it can be restored from the dashboard | Data is not lost. The apps keep working offline and sync resumes after you restore it. Syncing on app launch keeps it active in normal use. The apps show a clear "sync paused" state, not an error loop |
| **No automatic backups on Free** (third-party guide; confirm in the dashboard) | One-click JSON export is the backup. Every device also holds a full local copy. A "Back up now" nudge appears if the last export is over 30 days old |
| Auth: 50,000 monthly active users | Irrelevant for personal use |

Alternatives considered: **CloudKit** is free and zero-setup for Apple devices but has no web client; **Firebase** is document-oriented and a poorer fit for a relational tree; **self-hosting** (e.g. PocketBase) removes the pause but needs a server you run. The sync layer sits behind a small interface (`SyncRemote`), so swapping the backend later does not touch the apps.

## 3. Data on the server

Migration: [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql). Two tables, `projects` and `tasks`, mirroring the core types.

- **IDs** are client-generated ULIDs (text), so any device can create rows offline.
- **No foreign keys** on `parent_id` / `project_id`: an offline device may push a child before its parent. Clients validate the tree on load (`Workspace.from`).
- **Soft deletes** (`deleted_at`) so deletions reach other devices; tombstones can be purged after 90 days.
- **Progress is never stored.** Each device derives it from the tasks.
- **Two timestamps:** `client_updated_at` (set by the device; decides conflicts) and `server_updated_at` (set by a trigger; used as the pull cursor).
- **Security:** row-level security restricts every row to its `owner_id` (`auth.uid()`); `anon` has no access; signed-in users can select, insert and update but **not** hard-delete. All of this is covered by tests that run the migration in a real Postgres engine (`packages/core/test/supabase.test.ts`).

## 4. Sync protocol

```
 local edit ─▶ Workspace mutation ─▶ local store (SQLite / IndexedDB) + outbox
                                         │
        push (when online) ◀─────────────┘   upsert rows, any order, safe to retry
        pull (on launch, on realtime event, every few minutes)
              select … where server_updated_at > cursor − 5 s  order by server_updated_at
              merge each row into the local store with last-writer-wins
        realtime: subscribe to changes on both tables (RLS limits it to your rows)
```

| Topic | Rule |
|---|---|
| **Conflicts** | Whole row, newer `client_updated_at` wins. The database trigger enforces it, so a stale offline device can never overwrite newer data. Clients use the same rule (`lastWriterWins` / `mergeById` in `@tally/core`), so all devices converge |
| **Idempotent pushes** | Re-sending a row is harmless: an equal or older write is skipped |
| **Pull cursor** | `server_updated_at` of the last row seen, minus a 5-second overlap. The overlap covers transactions that commit slightly out of order; merging is idempotent, so duplicates do nothing |
| **Bad clocks** | The trigger never accepts a `client_updated_at` more than 5 minutes ahead of the server, so one wrong clock cannot win every conflict |
| **Deletes** | Tombstone rows. The local store hides them; the Workspace never loads them |
| **Offline > 30 days** | Reset the cursor and do a full pull, so purged tombstones cannot resurrect rows |
| **First sign-in on a device that already has data** | Ask: *Merge* (push everything; last-writer-wins resolves overlaps) or *Replace this device with the cloud copy* |

**Ordering collisions (found by a randomized test, handled in `@tally/store`):** two devices that insert at the same spot while offline compute the *same* ordering key, and no key exists between two equal keys. The display order stays deterministic (ties are broken by id), and the app model re-keys the affected siblings (same order, evenly spaced) the first time anything is inserted or moved among them. That re-key is saved and synced like an edit but is not an undo step.

**Known limitation (by design, for simplicity):** conflict resolution is per row, not per field. If you tick a task on your phone while editing its title on your Mac at nearly the same moment, the later write wins and the other is lost. For one person on two devices this is rare. If it ever matters, the fix is per-field timestamps, a change confined to this layer.

## 5. Sign-in

- **Email one-time code / magic link** on all three apps: no Apple account needed, works on the free plan.
- **Sign in with Apple** on iOS (native; needs an Apple Developer Program membership to ship). Supabase's docs note Apple returns the user's name only on the first sign-in, so capture it then.
- The **anon key is public by design**; security comes from RLS. **Never put the `service_role` key in any app.** Keep keys in config files that are not committed.
- Sessions live in the Keychain (iOS and Mac) or browser storage (web).

## 6. Setting it up (you do this; it needs your account)

I can't create accounts for you, so these steps are yours. Details in [`supabase/README.md`](../supabase/README.md).

1. Create a free Supabase project.
2. Run `0001_init.sql` in the SQL editor.
3. Enable email sign-in (and later Apple).
4. Copy the project URL and anon key into the apps' config.

## 7. The iOS app (minimal)

**Purpose:** *track the changes*. See where every project stands, tick things off on the go, jot a quick task. Heavy editing stays on the web and Mac apps.

**In scope**

| Screen | What it does |
|---|---|
| Sign in | Email code (Sign in with Apple later) |
| Projects | Top-level projects (the web sidebar is flat too): rings and `n/m`. Subprojects are listed inside their project |
| Project | Subprojects on top, then the task tree with disclosure arrows. Tap a box to tick; ticking a group ticks everything in it, with an Undo toast |
| Task | Edit title, short and long description, due date, priority |
| Dashboard | Ring, done / remaining / overdue / due soon, progress by section |
| Quick add | `+` adds a task to the current project or group |
| Sync status | Small indicator (synced / syncing / offline / paused) and pull-to-refresh |

**Out of scope for v1:** drag to reorder, JSON import and export, burn-up chart, tags editing, widgets (a progress-ring widget is the obvious first follow-up).

**Tech (as built):** SwiftUI, iOS 17+, a SQLite store with the same schema as the Mac app, and Supabase sign-in and REST over `URLSession`. No third-party packages: that avoids tying the app to a particular supabase-swift and Xcode version. No live push from other devices yet (it syncs on launch, on foreground, after edits and on pull-to-refresh).

**Shared behaviour:** the Swift app gets its own small port of the progress engine (counts, tick, cascade, move). It is **verified against the same fixtures as the TypeScript core**: `schema/fixtures/engine-cases.json` and `manifest.json`. If both languages reproduce those files, they agree.

**Distribution:** run on your own iPhone from Xcode with a free Apple ID (limited provisioning), or TestFlight with a paid Apple Developer Program membership.

## 8. What is built so far

| Piece | Status |
|---|---|
| `@tally/core`: types, engine, importer/exporter, row mapping, merge | ✔ done, 121 tests |
| Supabase migration with RLS and last-writer-wins trigger | ✔ done, tested in Postgres (PGlite); **not yet applied to your live project** |
| Shared fixtures for other languages | ✔ `schema/fixtures/` (engine cases, order keys, timestamps) |
| `@tally/sync`: engine, contracts, Supabase REST + email-code adapters, fakes | ✔ done |
| `@tally/store`: `SyncController`, IndexedDB and SQLite stores | ✔ done, 96 tests |
| Web app: sign-in, sync status, merge/replace choice, backup and restore | ✔ done, 121 tests; run in a browser against the live project's public endpoints (reachable, CORS fine) but **no sign-in done** (that needs an email inbox) |
| Mac app | ◐ storage and bridge tested; Rust shell written, **not compiled** (`apps/mac/README.md`) |
| iOS app | ◐ engine, store, sync and app model tested (81 Swift tests); screens **type-checked only** (`ios/README.md`) |
| Setup, `.env`, other backends | [`07-setup-and-backends.md`](07-setup-and-backends.md) |

Same-account, several-devices behaviour was proved with simulated devices against a fake server and the real migration in Postgres. **No test has yet run against the live Supabase project**: that needs the migration applied and a real sign-in.

## 9. Using the sync package

```ts
const engine = new SyncEngine({
  store,                                   // a LocalStore: IndexedDB (web), SQLite (Mac). MemoryStore is the reference
  remote: new SupabaseRemote(supabase),    // the client from createClient(url, anonKey)
  onStatus: s => ui.showSync(s),           // 'idle' | 'syncing' | 'offline' | 'signed-out' | 'unavailable', plus pending/rejected counts
  onRemoteChange: c => app.refresh(c),     // entities another device changed: rebuild the Workspace from the store
});
await engine.record(workspace.setDone(id, true, now));   // after EVERY Workspace mutation: saves locally + queues upload
const stop = engine.start();                              // realtime + first sync
await engine.adoptCloud('merge');                         // first sign-in on a device that already has data
await engine.resume();                                    // after the user signs in again
```

**What the tests prove** (`packages/sync/test`): offline edits survive and upload later with backoff (2 s, 5 s, 15 s, 60 s, 5 min); an edit made while an upload or a pull is in flight is never lost or overwritten; several offline edits to one row upload once; a refused row is set aside instead of blocking the queue; signed-out stops retrying until `resume()`; after 30 days offline the cursor resets; realtime events trigger one debounced pull; and **two devices converge through the real migration** running in Postgres, including a stale offline write losing to a newer one, deletes, nested-project progress, a rejected row and a skewed clock. The engine tests were also mutation-checked: breaking the ack guard, the poison-row handling, newest-wins merging or the 30-day reset each makes tests fail.

**What is not tested:** a live Supabase project, and real network behaviour such as a paused Free project (the adapter maps unknown failures to `unavailable`, which retries slowly and tells the user). The `SupabaseRemote` adapter is checked against a stub of supabase-js's query builder, not the library itself. The web, Mac (SQLite) and iOS stores each pass the same contract tests.

## 10. Open questions

1. Is email sign-in enough, or do you want Sign in with Apple from day one (needs a paid Apple developer account)?
2. Do you already have an Apple Developer account, or should the plan assume free provisioning on your own phone first?
3. Happy with the free plan's one-week pause, or would you rather self-host later?
