import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { fromProjectRow, fromTaskRow, toProjectRow, toTaskRow, type Project, type Task } from '../src';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');
const migration = ['0001_init.sql', '0002_project_priority.sql'].map(f => readFileSync(join(migrationsDir, f), 'utf8')).join('\n');
const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

let db: PGlite;
const as = async (user: string | null) => {
  await db.exec('reset role');
  if (user === null) { await db.exec('set role anon'); return; }
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user]);
  await db.exec('set role authenticated');
};
async function insert(table: 'projects' | 'tasks', input: object, onConflict = false) {
  const row = input as Record<string, unknown>;
  const keys = Object.keys(row);
  const sql = `insert into public.${table} (${keys.join(',')}) values (${keys.map((_, i) => `$${i + 1}`).join(',')})` +
    (onConflict ? ` on conflict (id) do update set ${keys.filter(k => k !== 'id').map(k => `${k} = excluded.${k}`).join(',')}` : '');
  return db.query(sql, keys.map(k => row[k]));
}
const rows = async (table: string) => (await db.query<{ r: Record<string, unknown> }>(`select to_jsonb(t) as r from public.${table} t order by id`)).rows.map(x => x.r);

const project: Project = { id: 'P1', parentId: null, position: 'a0', name: 'Website', shortDescription: 's', longDescription: 'l', status: 'active', color: '#257de0', priority: 0, dueDate: '2027-03-31', createdAt: '2026-11-02T09:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', deletedAt: null };
const task: Task = { id: 'T1', projectId: 'P1', parentId: null, position: 'a0', title: 'Hero', shortDescription: '', description: 'd', done: true, completedAt: '2026-12-03T10:00:00.000Z', dueDate: '2026-12-20', priority: 3, tags: ['ui', 'web'], collapsed: false, createdAt: '2026-11-02T09:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z', deletedAt: null };

beforeAll(async () => {
  db = new PGlite();
  // Minimal stand-in for what Supabase provides.
  await db.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    create publication supabase_realtime;
    insert into auth.users values ('${A}'), ('${B}');`);
  await db.exec(migration);
});

describe('supabase/migrations/0001_init.sql', () => {
  it('stores rows produced by the core mappers and returns them identically', async () => {
    await as(A);
    await insert('projects', toProjectRow(project));
    await insert('tasks', toTaskRow(task));
    const [p] = await rows('projects'); const [t] = await rows('tasks');
    expect(fromProjectRow(p as never)).toEqual(project);
    expect(fromTaskRow(t as never)).toEqual(task);
    expect(p!.owner_id).toBe(A); // default auth.uid()
  });

  it('row level security: another user sees nothing and cannot write to or take over rows', async () => {
    await as(B);
    expect(await rows('tasks')).toHaveLength(0);
    expect(await rows('projects')).toHaveLength(0);
    await expect(insert('tasks', { ...toTaskRow(task), id: 'T2', owner_id: A })).rejects.toThrow(/row-level security/);
    const upd = await db.query(`update public.tasks set title = 'hacked' where id = 'T1'`);
    expect(upd.affectedRows).toBe(0);
    await as(A);
    expect((await rows('tasks'))[0]!.title).toBe('Hero');
  });

  it('anon has no access; nobody can hard-delete', async () => {
    await as(null);
    await expect(rows('tasks')).rejects.toThrow(/permission denied/);
    await as(A);
    await expect(db.query(`delete from public.tasks where id = 'T1'`)).rejects.toThrow(/permission denied/);
  });

  it('last writer wins: newer applies, older and equal are skipped, and re-sending is idempotent', async () => {
    await as(A);
    const before = (await rows('tasks'))[0]!;
    const newer = { ...toTaskRow(task), title: 'Newer', client_updated_at: '2026-12-04T10:00:00.000Z' };
    await insert('tasks', newer, true);
    let cur = (await rows('tasks'))[0]!;
    expect(cur.title).toBe('Newer');
    expect(new Date(cur.server_updated_at as string) > new Date(before.server_updated_at as string)).toBe(true);

    await insert('tasks', { ...toTaskRow(task), title: 'Stale', client_updated_at: '2026-12-02T10:00:00.000Z' }, true);
    expect((await rows('tasks'))[0]!.title).toBe('Newer');
    await insert('tasks', { ...newer, title: 'Tie' }, true);
    cur = (await rows('tasks'))[0]!;
    expect(cur.title).toBe('Newer');
    const stamp = cur.server_updated_at;
    await insert('tasks', newer, true);
    expect((await rows('tasks'))[0]!.server_updated_at).toBe(stamp); // skipped writes do not move the pull cursor
  });

  it('clamps a far-future client clock so one bad device cannot win every conflict', async () => {
    await as(A);
    await insert('tasks', { ...toTaskRow(task), id: 'skewed', client_updated_at: '2099-01-01T00:00:00.000Z' });
    const r = (await db.query<{ ok: boolean }>(`select client_updated_at < now() + interval '10 minutes' as ok from public.tasks where id = 'skewed'`)).rows[0]!;
    expect(r.ok).toBe(true);
  });

  it('soft deletes propagate as updates and are filtered by clients', async () => {
    await as(A);
    await insert('tasks', { ...toTaskRow(task), client_updated_at: '2026-12-05T10:00:00.000Z', deleted_at: '2026-12-05T10:00:00.000Z' }, true);
    const t = fromTaskRow((await rows('tasks'))[0] as never);
    expect(t.deletedAt).toBe('2026-12-05T10:00:00.000Z');
  });

  it('owner_id cannot be changed', async () => {
    await as(A);
    await expect(db.query(`update public.tasks set owner_id = '${B}', client_updated_at = now() + interval '1 day' where id = 'T1'`)).rejects.toThrow();
  });

  it('enforces column constraints', async () => {
    await as(A);
    await expect(insert('tasks', { ...toTaskRow(task), id: 'T9', priority: 5 })).rejects.toThrow(/check/);
    await expect(insert('tasks', { ...toTaskRow(task), id: 'T9', title: '' })).rejects.toThrow(/check/);
    await expect(insert('projects', { ...toProjectRow(project), id: 'P9', status: 'weird' })).rejects.toThrow(/check/);
    await expect(insert('projects', { ...toProjectRow(project), id: 'P9', color: 'blue' })).rejects.toThrow(/check/);
  });

  it('accepts a child before its parent (offline batches arrive in any order)', async () => {
    await as(A);
    await insert('tasks', { ...toTaskRow(task), id: 'child', parent_id: 'parent-not-yet-synced' });
    await insert('tasks', { ...toTaskRow(task), id: 'parent-not-yet-synced', parent_id: null });
    expect((await rows('tasks')).map(r => r.id)).toEqual(expect.arrayContaining(['child', 'parent-not-yet-synced']));
  });
});
