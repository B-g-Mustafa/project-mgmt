# Supabase setup

Sync backend for Tally. Design and reasoning: [`docs/06-sync-and-ios.md`](../docs/06-sync-and-ios.md).

## One-time setup (needs your Supabase account)

The step-by-step guide, including every dashboard setting, is [`docs/07-setup-and-backends.md`](../docs/07-setup-and-backends.md). In short:

1. Create a project at [supabase.com](https://supabase.com) (free plan is enough).
2. Put its URL and **publishable** key in the repository's `.env` (copy `.env.example`).
3. Apply the migration: paste [`migrations/0001_init.sql`](migrations/0001_init.sql) into the **SQL Editor**, or fill `SUPABASE_DB_PASSWORD` in `.env` and run `npm run db:migrate`.
4. **Authentication**: Email provider on; add your app's address under URL Configuration; edit the email template to include the 6-digit code.
5. `npm run sync:doctor` checks all of it from the outside.

## Rules

- The **publishable (anon) key is safe to ship**; row-level security protects the data. The database password is a secret: it lives only in `.env` as `SUPABASE_DB_PASSWORD`, which is not a `VITE_` variable and so never reaches an app.
- **Never** put the `service_role` key in an app, a repo or a chat.
- Do not edit tables in the dashboard in ways that drop RLS. The tests in `packages/core/test/supabase.test.ts` apply this migration to a real Postgres engine and check isolation, last-writer-wins and privileges: rerun them after any SQL change (`npm test`).

## Free plan notes

- A Free project **pauses after about a week of low activity**. Restore it from the dashboard; nothing is lost.
- There are **no automatic backups on Free**. Use the apps' JSON export, or `supabase db dump` from the CLI.
- Purge old tombstones now and then (see the bottom of the migration).
