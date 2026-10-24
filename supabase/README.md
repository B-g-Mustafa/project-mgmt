# Supabase setup

Sync backend for Tally. Design and reasoning: [`docs/06-sync-and-ios.md`](../docs/06-sync-and-ios.md).

## One-time setup (needs your Supabase account)

1. Create a project at [supabase.com](https://supabase.com) (free plan is enough).
2. Open **SQL Editor**, paste [`migrations/0001_init.sql`](migrations/0001_init.sql) and run it.
   Or with the CLI: `supabase link --project-ref <ref>` then `supabase db push`.
3. **Authentication → Providers**: enable **Email**. (Apple can be added later for iOS.)
4. **Project settings → API**: copy the **Project URL** and the **anon public** key into the apps' configuration.

## Rules

- The **anon key is safe to ship**; row-level security protects the data.
- **Never** put the `service_role` key in an app, a repo or a chat.
- Do not edit tables in the dashboard in ways that drop RLS. The tests in `packages/core/test/supabase.test.ts` apply this migration to a real Postgres engine and check isolation, last-writer-wins and privileges: rerun them after any SQL change (`npm test`).

## Free plan notes

- A Free project **pauses after about a week of low activity**. Restore it from the dashboard; nothing is lost.
- There are **no automatic backups on Free**. Use the apps' JSON export, or `supabase db dump` from the CLI.
- Purge old tombstones now and then (see the bottom of the migration).
