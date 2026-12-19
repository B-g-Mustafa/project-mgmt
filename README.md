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
- [Create a project with an AI](#create-a-project-with-an-ai)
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

**2. Create the tables** (the *migrations* in `supabase/migrations/`: they create the `projects` and `tasks` tables, the "newest edit wins" rule, per-user security and project priority). Apply **all** of them. Use either:

- **SQL Editor:** paste each file from `supabase/migrations/` into the Supabase dashboard's SQL Editor, in order (`0001_init.sql`, then `0002_project_priority.sql`), and click Run; or
- **Command line:** set `SUPABASE_DB_PASSWORD=` in `.env` (Project Settings → Database) and run `npm run db:migrate`.

**3. Set up sign-in** (Supabase dashboard → Authentication):

- **Google** is the main way to log in (setup below). **Email** provider: leave it **on** so people can also create an email + password account; no email is sent for that unless you keep *Confirm email* on.
- **URL Configuration**: Site URL `http://localhost:5173` (or wherever you host the web app). Under **Redirect URLs** add that address too, plus `pace://auth-callback` for the Mac app (confirmation emails return to the app through it) and `http://localhost:*` (Google sign-in on the Mac).
- **Email Templates**: add `{{ .Token }}` to the *Magic Link* template so emails contain the 6-digit code.
- **Google (optional)**: create an OAuth client in the [Google Cloud console](https://console.cloud.google.com/apis/credentials) (type *Web application*) and add `https://<your-ref>.supabase.co/auth/v1/callback` as an authorised redirect URI. Then in Supabase go to Authentication → Sign In / Providers → Google, enable it and paste the client ID and secret. The "Continue with Google" button works as soon as the provider is enabled. For the **Mac app** also add `http://localhost:*` to Redirect URLs: the app opens Google in your browser and receives the answer on a one-time local address. For the **iPhone app** add `pace://auth-callback` to Redirect URLs.

**Accounts and privacy.** Each person signs up (Google, email + password, or emailed code) and gets their own private data. It is one shared Postgres database, not one database per user: every row carries its owner, and database rules (row-level security) make it impossible to read or change anyone else's rows. Details and the checks that prove it: [`docs/06-sync-and-ios.md`](docs/06-sync-and-ios.md).

**4. Check it.**

```bash
npm run sync:doctor
```

It confirms the project is reachable, email sign-in is on, both tables exist and are closed to signed-out visitors, and tells you what to fix if not.

**5. Log in.** Restart the web app. The bottom of the sidebar shows an amber **Not synced** warning with a **Log in** button until you are signed in; click it to **continue with Google**, or choose *Use email and password instead*. When everything is uploaded it turns into a green tick (**Synced**). If you are offline, or changes are waiting, it warns again and says how many.

| Sign-in method | Web | Mac | iPhone |
|---|---|---|---|
| Continue with Google | yes | yes, **written but untested** (opens your browser) | yes, **written but untested** (system sign-in sheet) |
| Email + password (create account, log in) | yes | yes | yes |
| Emailed one-time code | not offered | not offered | not offered |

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

**Email confirmation links open the app.** The Mac app registers the `pace://` link type, and macOS only does that for the built app installed in **/Applications** (not under `npm run dev`). So: build, drag `Pace.app` into Applications, run it from there, and make sure `pace://auth-callback` is in Supabase's Redirect URLs (above). Create an account, click the link in the email, and the app comes to the front already signed in.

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

In Xcode: select your iPhone or a simulator, set your team under *Signing & Capabilities*, press Run. Sign in with the same Google account or email and password you use on the web app; your projects appear. Projects are created in the web or Mac app; the phone is for tracking, ticking tasks and quick-adding.

Without XcodeGen, the manual steps are in [`ios/README.md`](ios/README.md).

> **Status:** the engine, storage, sync and app logic have 97 passing tests. The screens were type-checked but never run, and the Xcode project spec has not been run. Expect small fixes.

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

## Create a project with an AI

Any chatbot can write a project for you in Pace's JSON format.

1. Copy the prompt below into ChatGPT, Claude, Gemini or similar, and replace the last line with a description of your project (goal, deadline, who is involved, what is already done).
2. Save the reply as `my-project.json` (or copy it). If the chatbot wraps it in a code block, that is fine: copy only what is inside.
3. In Pace press **⌘⇧I** (or **Import JSON**) and drop the file or paste the text. Pace shows a preview with any problems before anything is added, and nothing is changed if the file is invalid.

````text
You are helping me plan a project. Reply with ONE JSON document and nothing else:
no explanation, no markdown.

FORMAT
{
  "schemaVersion": 1,
  "project": {
    "name": "required, max 120 characters",
    "shortDescription": "one line, max 200 characters",
    "longDescription": "optional: a few short paragraphs, max 20000 characters",
    "status": "active",
    "priority": "none" | "low" | "medium" | "high",
    "dueDate": "YYYY-MM-DD (optional)",
    "tasks": [ TASK, ... ],
    "subprojects": [ PROJECT, ... ]
  }
}
TASK = {
  "title": "required, max 200 characters",
  "shortDescription": "optional, max 200 characters",
  "description": "optional, 2 to 4 sentences, max 10000 characters",
  "priority": "none" | "low" | "medium" | "high",
  "dueDate": "YYYY-MM-DD (optional)",
  "tags": ["short", "words"],
  "done": true | false,
  "subtasks": [ TASK, ... ]
}
PROJECT inside "subprojects" has the same fields as "project" and may contain its
own "subprojects".

RULES
- Valid JSON only: double quotes, no comments, no trailing commas.
- Use only the fields above.
- Only the smallest tasks (the ones with no subtasks) get ticked, so make them
  concrete actions that can be finished in one sitting. Group them under parent
  tasks, and nest as deep as the work really goes.
- Never put "done" on a task that has subtasks. Set "done": true only for work I
  tell you is already finished; leave it out otherwise.
- Use "subprojects" for separate workstreams (for example Engineering and
  Marketing) that deserve their own progress. Tasks directly under "project" are
  the shared work that belongs to no single workstream (setup, decisions, final
  checks): keep them few.
- Give the project and each subproject a "priority" only when some matter more
  than others (it shows as ! low, !! medium, !!! high).
- Include a dueDate only when I give a deadline or one clearly follows from it.
  Dates must be real and in order.
- Aim for 3 to 7 top-level tasks per project and 20 to 60 small tasks in total,
  unless I ask for more or less.

MY PROJECT
<describe your project here>
````

The result should look like this (this exact example imports cleanly, and `npm test` checks that it stays valid):

<!-- llm-example-start -->
```json
{
  "schemaVersion": 1,
  "project": {
    "name": "Plan a team offsite",
    "shortDescription": "Two days, 12 people, end of June.",
    "dueDate": "2027-06-25",
    "tasks": [
      {
        "title": "Venue and travel",
        "priority": "high",
        "subtasks": [
          { "title": "Shortlist three venues", "dueDate": "2027-04-10", "done": true },
          { "title": "Book the venue", "dueDate": "2027-04-30" },
          { "title": "Collect travel details", "subtasks": [
            { "title": "Send the travel form" },
            { "title": "Book trains for the Berlin group" }
          ] }
        ]
      },
      { "title": "Agenda", "subtasks": [
        { "title": "Draft the two-day schedule", "tags": ["planning"] },
        { "title": "Pick one facilitated session" }
      ] }
    ]
  }
}
```
<!-- llm-example-end -->

**Sample files you can import right now:** [`schema/examples/product-launch.json`](schema/examples/product-launch.json) (a project with subprojects, nested tasks, priorities, tags and due dates), [`schema/sample-project.json`](schema/sample-project.json) (a larger one, also available as **Try a sample** on the home screen) and [`schema/fixtures/minimal.json`](schema/fixtures/minimal.json) (the smallest valid file). The full format is described in [`docs/03-data-model-and-json.md`](docs/03-data-model-and-json.md) and [`schema/project.schema.json`](schema/project.schema.json).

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
| `npm test` | 426 TypeScript tests |
| `npm run typecheck` | Type-check every package |
| `npm run ios:test` | 97 Swift tests (command line tools are enough) |
| `npm run sync:doctor` | Check your Supabase project from the outside |
| `npm run db:migrate` | Apply `supabase/migrations/*.sql` using `DATABASE_URL` |
| `npm run ios:config` | Generate the iPhone app's settings from `.env` |
| `npm run icons` | Regenerate every app icon from the logo in `design/brand/` (macOS) |

## Further reading

[Research](docs/01-research.md) · [Product spec](docs/02-product-spec.md) · [Data model and JSON format](docs/03-data-model-and-json.md) · [Architecture](docs/04-architecture.md) · [Design system](docs/05-design-system.md) · [Sync and iOS design](docs/06-sync-and-ios.md) · [Setup and backends](docs/07-setup-and-backends.md)
