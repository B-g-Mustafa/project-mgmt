-- Tally sync schema (Supabase / Postgres).
-- Apply with the Supabase SQL editor or `supabase db push`. See docs/06-sync-and-ios.md.
--
-- Model: each device keeps a full local copy (local-first) and syncs rows with this database.
--   * One row per project / task, ids are client-generated ULIDs (text), so devices can create rows offline.
--   * Deletes are soft (deleted_at) so they propagate to other devices.
--   * Conflicts: the row with the newer client_updated_at wins, whole row. Enforced HERE by a trigger, so a stale
--     offline device can never overwrite newer data, whatever the client does.
--   * Progress is never stored; clients derive it from the tasks.
--   * Every row belongs to one user (owner_id); row level security restricts all access to that user.

-- ───────────── tables ─────────────
create table public.projects (
  id                 text primary key,
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  parent_id          text,                                   -- null = top-level project (nesting)
  position           text not null,                          -- fractional-index key among siblings
  name               text not null check (char_length(name) between 1 and 120),
  short_description  text not null default '' check (char_length(short_description) <= 200),
  long_description   text not null default '' check (char_length(long_description) <= 20000),
  status             text not null default 'active' check (status in ('active', 'paused', 'archived')),
  color              text check (color ~ '^#[0-9a-fA-F]{6}$'),
  due_date           date,
  created_at         timestamptz not null default now(),
  client_updated_at  timestamptz not null,                   -- set by the device; drives conflict resolution
  server_updated_at  timestamptz not null default clock_timestamp(), -- set by trigger; drives pull cursors
  deleted_at         timestamptz
);

create table public.tasks (
  id                 text primary key,
  owner_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  project_id         text not null,
  parent_id          text,                                   -- null = top-level task of the project
  position           text not null,
  title              text not null check (char_length(title) between 1 and 200),
  short_description  text not null default '' check (char_length(short_description) <= 200),
  description        text not null default '' check (char_length(description) <= 10000),
  done               boolean not null default false,         -- authoritative for leaves only
  completed_at       timestamptz,
  due_date           date,
  priority           smallint not null default 0 check (priority between 0 and 3),
  tags               text[] not null default '{}' check (cardinality(tags) <= 20),
  collapsed          boolean not null default false,
  created_at         timestamptz not null default now(),
  client_updated_at  timestamptz not null,
  server_updated_at  timestamptz not null default clock_timestamp(),
  deleted_at         timestamptz
);
-- No foreign keys on parent_id / project_id on purpose: a device may push a child before its parent (offline batches).
-- Clients validate the tree on load (Workspace.from); rows are only ever visible to their owner.

create index projects_pull on public.projects (owner_id, server_updated_at);
create index tasks_pull    on public.tasks    (owner_id, server_updated_at);
create index tasks_project on public.tasks    (owner_id, project_id);

-- ───────────── conflict rule + timestamps ─────────────
create or replace function public.tally_before_write() returns trigger
language plpgsql as $$
begin
  -- A device with a wrong clock must not win every conflict forever: never accept a time more than 5 minutes ahead.
  new.client_updated_at := least(new.client_updated_at, clock_timestamp() + interval '5 minutes');
  if tg_op = 'UPDATE' then
    if new.owner_id is distinct from old.owner_id then
      raise exception 'owner_id is immutable';
    end if;
    -- Last writer wins: a write that is not newer than what we hold is silently skipped.
    -- (Re-sending the same row is therefore idempotent.)
    if new.client_updated_at <= old.client_updated_at then
      return null;
    end if;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger projects_before_write before insert or update on public.projects
  for each row execute function public.tally_before_write();
create trigger tasks_before_write before insert or update on public.tasks
  for each row execute function public.tally_before_write();

-- ───────────── row level security ─────────────
alter table public.projects enable row level security;
alter table public.tasks    enable row level security;

create policy projects_owner on public.projects for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy tasks_owner on public.tasks for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- Least privilege: signed-in users can read, insert and update (soft delete = update). No hard deletes, nothing for anon.
revoke all on public.projects, public.tasks from anon;
grant select, insert, update on public.projects, public.tasks to authenticated;

-- ───────────── realtime (so other devices learn about changes immediately) ─────────────
-- Realtime applies the RLS policies above, so a client only receives its own rows.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.projects, public.tasks;
  end if;
end $$;

-- ───────────── housekeeping ─────────────
-- Tombstones can be purged once every device has had time to sync (the app does a full resync after 30 days offline):
--   delete from public.tasks    where deleted_at < now() - interval '90 days';
--   delete from public.projects where deleted_at < now() - interval '90 days';
-- Run that from a scheduled job (pg_cron) with the service role. Never ship the service_role key in an app.
