import { PGlite } from '@electric-sql/pglite';
import type { ProjectRow, TaskRow } from '@pace/core';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { SyncError, toSyncError, type SyncRemote } from '../src';
import { at, device, mkProject, mkTask, seedMutations } from './helpers';

/**
 * Two devices syncing through the REAL migration (supabase/migrations/0001_init.sql) running in an in-process
 * Postgres. This is the closest thing to production that runs without a Supabase account.
 */
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');
const migration = ['0001_init.sql', '0002_project_priority.sql'].map(f => readFileSync(join(migrationsDir, f), 'utf8')).join('\n');
const USER = '11111111-1111-1111-1111-111111111111';

let db: PGlite;
class PgRemote implements SyncRemote {
  private async up(table: string, rows: object[]) {
    for (const r of rows as Array<Record<string, unknown>>) {
      const keys = Object.keys(r);
      try {
        await db.query(`insert into public.${table} (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')}) on conflict (id) do update set ${keys.filter(k => k !== 'id').map(k => `${k} = excluded.${k}`).join(',')}`, keys.map(k => r[k]));
      } catch (e) { throw toSyncError(e, undefined); }
    }
  }
  private async sel<T>(table: string, since: string | null, limit: number): Promise<T[]> {
    const q = await db.query<{ r: T }>(`select to_jsonb(t) as r from public.${table} t ${since ? `where server_updated_at > $1::timestamptz` : ''} order by server_updated_at, id limit ${limit}`, since ? [since] : []);
    return q.rows.map(x => x.r);
  }
  pushProjects(rows: ProjectRow[]) { return this.up('projects', rows); }
  pushTasks(rows: TaskRow[]) { return this.up('tasks', rows); }
  pullProjects(since: string | null, limit: number) { return this.sel<ProjectRow>('projects', since, limit); }
  pullTasks(since: string | null, limit: number) { return this.sel<TaskRow>('tasks', since, limit); }
  subscribe() { return () => {}; }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    create publication supabase_realtime;
    insert into auth.users values ('${USER}');`);
  await db.exec(migration);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [USER]);
  await db.exec('set role authenticated');
});

describe('two devices through the real database', () => {
  const remote = new PgRemote();

  it('converge after edits on both, including the loser of a conflict', async () => {
    const a = device(remote), b = device(remote);
    for (const m of seedMutations().mutations) await a.engine.record(m);
    await a.engine.sync(); await b.engine.sync();
    expect((await b.workspace()).projectCounts('p1')).toEqual({ done: 0, total: 2 });

    // A ticks t1 offline at 10:15; B edits t1's title later at 10:40 and syncs first
    await a.edit(await a.workspace(), w => w.setDone('t1', true, at(15)));
    await b.edit(await b.workspace(), w => w.updateTask('t1', { title: 'renamed on B' }, at(40)));
    await b.engine.sync();
    await a.engine.sync();                       // A's older write is skipped by the trigger, then A pulls B's row
    await b.engine.sync();

    for (const d of [a, b]) {
      const t = (await d.workspace()).getTask('t1')!;
      expect(t.title).toBe('renamed on B');
      expect(t.done).toBe(false);                // whole-row last-writer-wins: A's tick lost (documented limitation)
    }
    // A ticks again, now newest
    await a.edit(await a.workspace(), w => w.setDone('t1', true, at(90)));
    await a.engine.sync(); await b.engine.sync();
    expect((await b.workspace()).projectCounts('p1')).toEqual({ done: 1, total: 2 });
    expect((await b.workspace()).getTask('t1')!.title).toBe('renamed on B');
  });

  it('propagates deletes and keeps nested project progress in step', async () => {
    const a = device(remote), b = device(remote);
    await a.engine.sync(); await b.engine.sync();
    // a subproject with tasks, created on A
    const ws = await a.workspace();
    await a.engine.record(ws.addProject(mkProject('sub', { parentId: 'p1', position: 'a1', updatedAt: at(100) })));
    await a.engine.record(ws.addTask(mkTask('s1', 'sub', null, { updatedAt: at(100) }), at(100)));
    await a.engine.record(ws.addTask(mkTask('s2', 'sub', null, { updatedAt: at(100), done: true, completedAt: at(100) }), at(100)));
    await a.engine.sync(); await b.engine.sync();
    expect((await b.workspace()).projectCounts('p1')).toEqual({ done: 2, total: 4 });   // t1 done + s2 done, of t1 t3 s1 s2
    expect((await b.workspace()).projectCounts('sub')).toEqual({ done: 1, total: 2 });

    await a.edit(await a.workspace(), w => w.removeProject('sub', at(120)));
    await a.engine.sync(); await b.engine.sync();
    expect((await b.workspace()).getProject('sub')).toBeUndefined();
    expect((await b.workspace()).projectCounts('p1')).toEqual({ done: 1, total: 2 });
  });

  it('a row the database rejects is set aside, and the rest still syncs', async () => {
    const a = device(remote);
    await a.engine.sync();
    const ws = await a.workspace();
    await a.engine.record(ws.updateTask('t3', { title: '' }, at(200)));             // violates the title check constraint
    await a.engine.record(ws.updateTask('t1', { title: 'fine' }, at(200)));
    await a.engine.sync();
    expect(a.engine.getStatus()).toMatchObject({ pending: 0, rejected: 1, state: 'idle' });
    const row = (await db.query<{ title: string }>(`select title from public.tasks where id = 't1'`)).rows[0]!;
    expect(row.title).toBe('fine');
  });

  it('a device with a clock a year ahead cannot win every conflict', async () => {
    const a = device(remote), b = device(remote);
    await a.engine.sync(); await b.engine.sync();
    const ts = new Date(Date.now() + 365 * 86_400_000).toISOString();
    await a.edit(await a.workspace(), w => w.updateTask('t1', { title: 'from the future' }, ts));
    await a.engine.sync();
    // the database stores at most "server time + 5 minutes", so the bad clock cannot pin the row forever
    const stored = (await db.query<{ t: string }>(`select client_updated_at::text as t from public.tasks where id = 't1'`)).rows[0]!.t;
    expect(Date.parse(stored.replace(' ', 'T').replace(/\+00$/, 'Z'))).toBeLessThan(Date.now() + 10 * 60_000);
  });

  it('SyncError kinds are what the engine expects', () => {
    expect(toSyncError({ code: '23514', message: 'check' }).kind).toBe('rejected');
    expect(toSyncError(new SyncError('auth', 'x')).kind).toBe('auth');
  });
});
