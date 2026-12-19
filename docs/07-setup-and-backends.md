# 07 · Setup, `.env`, and using another backend

Everything that differs between one Supabase project (or one database) and another lives in a single **`.env`** file at the repository root. It is git-ignored; [`.env.example`](../.env.example) lists every setting.

## 1. The settings

| Variable | Needed by | What it is | Secret? |
|---|---|---|---|
| `VITE_SYNC_PROVIDER` | web, Mac | Which backend. Empty or `supabase` today | no |
| `VITE_SUPABASE_URL` | web, Mac, iOS | `https://<ref>.supabase.co` | no |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | web, Mac, iOS | The publishable (formerly "anon") key. Row-level security protects the data, so this is safe in an app | no |
| `SUPABASE_PROJECT_REF`, `SUPABASE_JWKS_URL` | reference only | Handy to keep with the rest | no |
| `SUPABASE_DB_PASSWORD` | `npm run db:migrate` only | The database password | **yes** |
| `DATABASE_URL` | `npm run db:migrate` only | Postgres connection string; may contain `[YOUR-DATABASE-PASSWORD]`, which is replaced (URL-encoded) with the password above | contains the password once filled |
| `DATABASE_SSL` | `db:migrate` | Empty = verify the server's certificate. `no-verify` = encrypt without verifying (weaker), only if verification fails | no |

Only variables that start with `VITE_` are ever compiled into an app. The database password is deliberately not one of them. **Never** put the `service_role` key anywhere in this project.

If nothing is set, the web app is simply local-only. If something is half set, the Account dialog says exactly what is wrong.

## 2. Connect a Supabase project

1. Create the project (free plan is enough) and copy its URL and publishable key into `.env`.
2. **Create the tables.** Any one of:
   - paste [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql) into the dashboard's **SQL Editor** and run it;
   - put your database password in `.env` (`SUPABASE_DB_PASSWORD=`) and run `npm run db:migrate`. It applies each migration file once, in a transaction together with its bookkeeping row, and refuses to continue if an already-applied file was edited. Use the **session pooler** connection string (the direct host is IPv6-only);
   - connect Supabase's own tool server to your Claude session and ask it to apply the migration.
3. **Dashboard → Authentication**
   - **Sign In / Providers → Email**: enabled. Keep **Confirm email** on.
   - **URL Configuration**: set the **Site URL** to where the web app runs (for local development `http://localhost:5173`) and add the same address under **Redirect URLs**. The Mac and iPhone apps sign in with the code only.
   - **Email Templates → Magic Link** (and **Confirm signup**): the default email contains only a link. The apps ask for a 6-digit code, so add `{{ .Token }}` to the template, for example `Your Pace code is {{ .Token }}`. The link keeps working in the web app.
   - The built-in email sender is **heavily rate-limited** (a handful of emails an hour). It is fine for trying things out; for real use set up your own SMTP under Project Settings → Authentication.
4. `npm run sync:doctor`. It uses only the public key and checks that the project answers, email sign-in is on, new users are allowed, both tables exist and are closed to signed-out visitors.
5. Start the web app (`npm run dev -w @pace/web`), open **Account & sync** and sign in.

### Sign-in methods

| Method | Supabase setting | Notes |
|---|---|---|
| Email + password | Authentication → Sign In / Providers → Email (on). Keep **Confirm email** on | With confirmation on, "Create account" says to open the link we emailed, then log in. Supabase enforces its own password rules (Authentication → Password security); the app also asks for 8+ characters |
| Emailed code | Same provider; add `{{ .Token }}` to the *Magic Link* template | |
| Google (the main method) | Authentication → Sign In / Providers → Google: enable, paste the client ID and secret from a Google Cloud OAuth client of type *Web application* | In Google Cloud add `https://<ref>.supabase.co/auth/v1/callback` as an authorised redirect URI. In Supabase add your app's address (for example `http://localhost:5173`) under URL Configuration → Redirect URLs. If the provider is not enabled the app shows "Google sign-in is not enabled for this project" |

**Mac app and email confirmation links.** The confirmation email is sent by Supabase, so the link must lead somewhere that can reach the Mac app. Pace uses a custom link type, `pace://auth-callback`, which macOS hands to the installed app (launching it if it is closed). That is more reliable than a local web server, which would only work while the app happened to be running at the moment you clicked. The sign-up asks Supabase to send the link there (`emailRedirectTo`), the link comes back as `pace://auth-callback?code=…`, and the app trades the code for a session. Requirements: (1) add `pace://auth-callback` to Authentication → URL Configuration → Redirect URLs, otherwise Supabase falls back to the Site URL and opens the web app, which is what "the link opens a web app" means; (2) run the built app from **/Applications**, because macOS registers the link type only for an installed bundle, so it does nothing under `tauri dev`; (3) click the link on the same Mac where you signed up, since the code can only be redeemed by the app that asked for it. If you click it somewhere else, the email is still confirmed: just log in with your password.

If you created an account before this was set up, its link opened the web app instead. Clicking the link still confirms the address on Supabase's side, so try logging in with your email and password; if it says "Confirm your email first", create the account again or confirm it in the Supabase dashboard (Authentication → Users).

**Mac app and Google.** The Mac window has no web address for Google to return to, so the app starts a one-time server on `http://localhost:53682` to `53686` (the plugin picks the first free port), opens Google's page in your normal browser, and receives the answer there. Add `http://localhost:*` to Supabase's Redirect URLs. This part is written but has not been run; the first time you use it, check that your browser reaches "You are signed in to Pace" and that the app then shows Synced.

**iPhone app.** It offers Google and email + password on its first screen. Google uses the system's sign-in sheet; add `pace://auth-callback` to Supabase's Redirect URLs for it to work. It is written and unit-tested (including the PKCE hash against the RFC's test vector) but has not been run on a device.

The emailed one-time code still exists in the code but the web and Mac apps no longer offer it.

## 3. Using a different Supabase project

Change the two `VITE_SUPABASE_*` values in `.env`, apply the migration to the new project, run `npm run sync:doctor`, restart the dev server. For iOS also run `npm run ios:config` and rebuild; for the Mac app rebuild (settings are compiled in). A device that signs in to a different account first removes the previous account's data, so accounts never mix.

## 4. Using a different database or service

The apps talk to the backend through two small interfaces, so another backend is an adapter, not a rewrite.

**Web and Mac (TypeScript).**
1. Implement `SyncRemote` (push and pull rows, optional realtime) and `AuthProvider` (sign-in) from `@pace/sync`, as `SupabaseRemote` and `SupabaseAuth` do.
2. Add an entry to `PROVIDERS` in `apps/web/src/sync/backends.ts` with its `id`, the env variables it `required`, and a `create(env)` that returns `{ remote, auth }`.
3. Set `VITE_SYNC_PROVIDER=<id>` and its variables in `.env`.

The engine, stores, screens and tests do not change. The row shapes to store are in `packages/core/src/rows.ts`; the rules the server must enforce (owner-only access, newest write wins, soft deletes, `server_updated_at` set by the server) are the contents of the Supabase migration, which is the reference.

For the **Mac** app also add the new backend's origin to `connect-src` in `apps/mac/src-tauri/tauri.conf.json`, or the window will block it.

**iPhone.** Implement `SyncRemote` and a sign-in client in `ios/PaceKit/Sources/PaceSync`, and construct them in `AppModel(config:)`.

**Just Postgres** (no Supabase): the migration needs Supabase's `auth.users` and `auth.uid()`. Any Postgres with those two (or equivalents that map your login system's user to `auth.uid()`) can run it unchanged.

## 5. Commands

| Command | Does |
|---|---|
| `npm run sync:doctor` | Checks the configured Supabase project from the outside (no password needed) |
| `npm run db:migrate` | Applies `supabase/migrations/*.sql` to `DATABASE_URL` |
| `npm run ios:config` | Writes `ios/Config/Pace.xcconfig` from `.env` |
| `npm run ios:test` | Builds and runs the Swift tests |
| `npm test`, `npm run typecheck` | All TypeScript tests and type checks |

## 6. If something does not work

| Symptom | Likely cause |
|---|---|
| Doctor: "table projects does not exist yet" | The migration has not been applied |
| Tasks reach Supabase but projects do not (the `projects` table stays empty), or the phone shows no projects | The database is missing a migration, usually `0002_project_priority.sql`: check that the `projects` table has **15** columns, not 14. Apply every file in `supabase/migrations` (SQL editor, or `npm run db:migrate`), then in the app open **Account & sync** and press **Retry the N refused** (older versions of the app set those rows aside instead of waiting). Current versions keep the rows queued and say "The database is out of date" |
| "Too many sign-in emails were requested" | Supabase's built-in email limit; wait, or set up your own SMTP |
| The email has a link but no code | Add `{{ .Token }}` to the email template |
| The link in the email opens the wrong page | Site URL / Redirect URLs not set to your app's address |
| "Sync problem" and nothing uploads | Free project paused (restore it in the dashboard), or the session expired (sign in again) |
| `db:migrate`: "certificate" error | Set `DATABASE_SSL=no-verify` knowingly, or provide the CA |
| `db:migrate`: "ENOTFOUND" for `db.<ref>.supabase.co` | Use the session pooler string; the direct host is IPv6-only |
