# Tally for Mac

The same web app, in a native macOS window (Tauri 2), with the data in one SQLite file instead of the browser's IndexedDB.

## Status: written and tested in parts, **not yet compiled**

This was written on a machine without Rust or full Xcode, so what is and is not verified is spelled out:

| Part | Verified how |
|---|---|
| SQLite storage logic (`packages/store/src/sql-store.ts`) | Shared store contract tests and sync tests, against **real SQLite** (Node's built-in engine) |
| Web side of the bridge (`apps/web/src/native.ts`: driver, save panel, menu events) | Unit tests with a fake Rust side that answers the same two commands with the same JSON shapes |
| `tauri.conf.json`, `Cargo.toml`, plugin names | Parsed by the Tauri CLI (`npx tauri info`) without errors |
| **Rust** (`src-tauri/src/lib.rs`: `db_select`, `db_batch`, menu) | **Not compiled. Written to the documented Tauri 2 and rusqlite APIs; expect to fix small compile errors on the first build** |
| The running app, signing, the `.dmg` | **Not done** |

## Build it

You need a Mac with [Rust](https://rustup.rs/) and the Xcode command line tools.

```bash
npm install                 # once, at the repository root
cd apps/mac
npm run dev                 # opens the app with live reload (starts the web dev server on :5173 for you)
npm run build               # produces src-tauri/target/release/bundle/macos/Tally.app and a .dmg
```

Where the data lives: `~/Library/Application Support/app.tally.desktop/tally.db` (plus `-wal` and `-shm` files while the app runs). Copy that file to back it up, or use **File → Back Up Everything…** for a portable JSON file.

## How it fits together

```
React UI (apps/web, unchanged)
   │  isNative()? yes → SqlLocalStore over TauriSqlDriver
   ▼
invoke('db_select' | 'db_batch')  ──►  src-tauri/src/lib.rs (rusqlite)  ──►  tally.db
                                         db_batch = ONE transaction, so an edit and its upload-queue entry are saved together or not at all
native menu bar  ──►  'menu' event  ──►  runMenuCommand (apps/web/src/actions.ts)
save panel       ──►  tauri-plugin-dialog + tauri-plugin-fs
```

Why custom commands instead of `tauri-plugin-sql`: that plugin uses a connection pool, so `BEGIN` and `COMMIT` sent as separate calls can land on different connections, which silently breaks "saved and queued in one transaction". `db_batch` takes every statement in one call.

## Using a different sync backend

Sync settings come from the repository's `.env` at **build time** (`VITE_*` values are compiled into the bundle). The window's content-security policy (`tauri.conf.json` → `app.security.csp`) only allows `https://*.supabase.co` and `wss://*.supabase.co`. If you point the app at another backend, add its origin to `connect-src`, or sign-in and sync will be blocked.

## Known gaps

- Signing and notarisation (needs an Apple Developer account) are not set up, so a built app will show Gatekeeper's "unidentified developer" warning.
- No keyboard accelerators in the native menu on purpose (the web app handles its own shortcuts; duplicates would fire twice). Undo and Redo are not in the Edit menu for the same reason.
- No `.json` file association yet.
