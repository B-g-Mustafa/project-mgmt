import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyMigrations, diagnose, parseEnv, resolveDatabaseUrl } from '../../../scripts/db/lib.mjs';

const REAL = join(dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');
const STUB = `create role anon nologin; create role authenticated nologin; create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$; create publication supabase_realtime;`;

/** The same `query(sql, params)` shape the `pg` client gives the command-line script. */
async function fresh() {
  const db = new PGlite(); await db.exec(STUB);
  const query = async (sql: string, params?: unknown[]) => (params ? db.query(sql, params) as Promise<{ rows: Array<Record<string, string>> }> : db.exec(sql).then(r => ({ rows: (r.at(-1)?.rows ?? []) as Array<Record<string, string>> })));
  return { db, query };
}
const dirWith = (files: Record<string, string>) => { const d = mkdtempSync(join(tmpdir(), 'mig-')); for (const [n, s] of Object.entries(files)) writeFileSync(join(d, n), s); return d; };
const tables = async (db: PGlite) => (await db.query<{ t: string }>(`select tablename as t from pg_tables where schemaname='public' order by 1`)).rows.map(r => r.t);

describe('.env parsing', () => {
  it('reads keys, ignores comments and blanks, keeps "=" inside values, strips quotes', () => {
    expect(parseEnv('# c\n\nA=1\nB = two words \nC="quoted value"\nD=eyJhbGciOi==\nE=\nnot a line\n  # indented comment\n')).toEqual({ A: '1', B: 'two words', C: 'quoted value', D: 'eyJhbGciOi==', E: '' });
  });
});

describe('resolveDatabaseUrl', () => {
  const tmpl = 'postgresql://postgres.ref:[YOUR-DATABASE-PASSWORD]@host.pooler.supabase.com:5432/postgres';
  it('fills in the password, URL-encoded so symbols cannot break the address', () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: tmpl, SUPABASE_DB_PASSWORD: 'p@ss/w:rd#1' })).toBe('postgresql://postgres.ref:p%40ss%2Fw%3Ard%231@host.pooler.supabase.com:5432/postgres');
  });
  it('uses a complete URL as it is, and explains what is missing otherwise', () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: 'postgresql://u:p@h/db' })).toBe('postgresql://u:p@h/db');
    expect(() => resolveDatabaseUrl({ DATABASE_URL: tmpl, SUPABASE_DB_PASSWORD: '' })).toThrow(/SUPABASE_DB_PASSWORD is empty/);
    expect(() => resolveDatabaseUrl({})).toThrow(/DATABASE_URL is not set/);
  });
});

describe('applyMigrations', () => {
  it('applies the real migration once; running it again changes nothing', async () => {
    const { db, query } = await fresh();
    const first = await applyMigrations({ query, dir: REAL });
    expect(first.applied).toEqual(['0001_init.sql', '0002_project_priority.sql']);
    expect(await tables(db)).toEqual(expect.arrayContaining(['projects', 'tasks', 'pace_migrations']));
    const second = await applyMigrations({ query, dir: REAL });
    expect(second).toEqual({ applied: [], skipped: ['0001_init.sql', '0002_project_priority.sql'] });
  });

  it('applies new files only, in filename order', async () => {
    const { db, query } = await fresh(); const log: string[] = [];
    const dir = dirWith({ '002_b.sql': 'create table b (id int);', '001_a.sql': 'create table a (id int);' });
    expect((await applyMigrations({ query, dir, log: m => log.push(m) })).applied).toEqual(['001_a.sql', '002_b.sql']);
    writeFileSync(join(dir, '003_c.sql'), 'create table c (id int);');
    expect(await applyMigrations({ query, dir })).toEqual({ applied: ['003_c.sql'], skipped: ['001_a.sql', '002_b.sql'] });
    expect(await tables(db)).toEqual(expect.arrayContaining(['a', 'b', 'c']));
    expect(log[0]).toBe('apply  001_a.sql');
  });

  it('a failing migration is rolled back completely, recorded nowhere, and stops the run', async () => {
    const { db, query } = await fresh();
    const dir = dirWith({ '001_ok.sql': 'create table ok (id int);', '002_bad.sql': 'create table half (id int); insert into missing_table values (1);', '003_never.sql': 'create table never (id int);' });
    await expect(applyMigrations({ query, dir })).rejects.toThrow(/002_bad\.sql failed and was rolled back/);
    const t = await tables(db);
    expect(t).toContain('ok'); expect(t).not.toContain('half'); expect(t).not.toContain('never');
    expect((await db.query<{ name: string }>('select name from public.pace_migrations')).rows.map(r => r.name)).toEqual(['001_ok.sql']);
  });

  it('if recording "applied" fails after the SQL ran, the SQL is rolled back too (never applied-but-unrecorded)', async () => {
    const { db, query } = await fresh();
    const flaky = async (sql: string, params?: unknown[]) => { if (sql.includes('insert into public.pace_migrations')) throw new Error('connection lost'); return query(sql, params); };
    const dir = dirWith({ '001_a.sql': 'create table a (id int);' });
    await expect(applyMigrations({ query: flaky, dir })).rejects.toThrow(/rolled back/);
    expect(await tables(db)).not.toContain('a');
    expect((await applyMigrations({ query, dir })).applied).toEqual(['001_a.sql']);              // a clean retry works
  });

  it('refuses to continue if an applied migration was edited afterwards', async () => {
    const { query } = await fresh();
    const dir = dirWith({ '001_a.sql': 'create table a (id int);' });
    await applyMigrations({ query, dir });
    writeFileSync(join(dir, '001_a.sql'), 'create table a (id int, extra int);');
    await expect(applyMigrations({ query, dir })).rejects.toThrow(/was changed after it was applied/);
  });
});

describe('diagnose (checks a project from the outside)', () => {
  const res = (status: number, body: unknown) => async () => ({ status, json: async () => body });
  const route = (m: Record<string, () => Promise<{ status: number; json(): Promise<unknown> }>>) => async (url: string) => { const k = Object.keys(m).find(p => url.includes(p)); if (!k) throw new Error('no route ' + url); return m[k]!(); };
  const ok = { external: { email: true }, disable_signup: false, mailer_autoconfirm: false };
  const find = (cs: Awaited<ReturnType<typeof diagnose>>, name: string) => cs.find(c => c.name === name)!;
  const denied = res(401, { code: '42501', message: 'permission denied for table projects' });

  it('everything fine: tables exist and are closed to signed-out visitors', async () => {
    const cs = await diagnose({ url: 'https://x.supabase.co', key: 'k', fetchFn: route({ '/auth/v1/settings': res(200, ok), '/rest/v1/projects': denied, '/rest/v1/tasks': denied }) });
    expect(cs.map(c => c.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
  });

  it('tables missing: tells you how to run the migration', async () => {
    const missing = res(404, { code: 'PGRST205', message: "Could not find the table 'public.projects' in the schema cache" });
    const cs = await diagnose({ url: 'https://x.supabase.co/', key: 'k', fetchFn: route({ '/auth/v1/settings': res(200, ok), '/rest/v1/': missing }) });
    expect(find(cs, 'table projects')).toMatchObject({ status: 'fail', hint: expect.stringContaining('db:migrate') });
  });

  it('flags a table anyone can read without signing in', async () => {
    const cs = await diagnose({ url: 'https://x.supabase.co', key: 'k', fetchFn: route({ '/auth/v1/settings': res(200, ok), '/rest/v1/projects': res(200, [{ id: 'a' }]), '/rest/v1/tasks': denied }) });
    expect(find(cs, 'table projects')).toMatchObject({ status: 'fail', detail: expect.stringContaining('WITHOUT signing in') });
  });

  it('flags disabled email sign-in, closed sign-ups and missing email confirmation', async () => {
    const cs = await diagnose({ url: 'https://x.supabase.co', key: 'k', fetchFn: route({ '/auth/v1/settings': res(200, { external: { email: false }, disable_signup: true, mailer_autoconfirm: true }), '/rest/v1/': denied }) });
    expect([find(cs, 'email sign-in').status, find(cs, 'new users').status, find(cs, 'email confirmation').status]).toEqual(['fail', 'warn', 'warn']);
  });

  it('wrong key, paused project, unreachable host and missing config each get their own explanation', async () => {
    expect(find(await diagnose({ url: 'https://x.supabase.co', key: 'bad', fetchFn: route({ '/auth/v1/settings': res(401, {}) }) }), 'reachable').hint).toMatch(/key looks wrong/);
    expect(find(await diagnose({ url: 'https://x.supabase.co', key: 'k', fetchFn: route({ '/auth/v1/settings': res(503, {}) }) }), 'reachable').hint).toMatch(/paused/);
    expect(find(await diagnose({ url: 'https://x.supabase.co', key: 'k', fetchFn: async () => { throw new Error('getaddrinfo ENOTFOUND'); } }), 'reachable').detail).toMatch(/ENOTFOUND/);
    expect(find(await diagnose({ url: '', key: '' }), 'configuration').status).toBe('fail');
  });
});
