-- Projects get a priority: 0 none, 1 low (!), 2 medium (!!), 3 high (!!!). Same scale as tasks.
-- Safe to run on a database that already holds data: existing projects become priority 0.
alter table public.projects
  add column if not exists priority smallint not null default 0 check (priority between 0 and 3);
