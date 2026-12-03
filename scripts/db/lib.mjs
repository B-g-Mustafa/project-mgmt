// Shared by `npm run db:migrate` and `npm run sync:doctor`. Pure functions: the command-line wrappers do the I/O.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Parse a .env file (KEY=value lines; # comments; optional quotes). No variable expansion. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

/** DATABASE_URL with [YOUR-DATABASE-PASSWORD] replaced by SUPABASE_DB_PASSWORD (URL-encoded, so symbols are safe). */
export function resolveDatabaseUrl(env) {
  const url = (env.DATABASE_URL ?? '').trim();
  if (!url) throw new Error('DATABASE_URL is not set in .env');
  if (!url.includes('[YOUR-DATABASE-PASSWORD]')) return url;
  const pw = env.SUPABASE_DB_PASSWORD ?? '';
  if (!pw) throw new Error('SUPABASE_DB_PASSWORD is empty in .env. Add your database password (Supabase dashboard → Project settings → Database).');
  return url.replace('[YOUR-DATABASE-PASSWORD]', encodeURIComponent(pw));
}

const sha = text => createHash('sha256').update(text).digest('hex');

/**
 * Apply every `*.sql` file in `dir`, in filename order, once. `query(sql, params?)` runs SQL and resolves to `{ rows }`.
 * Each file runs in its own transaction together with its bookkeeping row, so a failure leaves nothing half applied and
 * stops the run. A file that was changed after it was applied is an error (write a new migration instead).
 * Returns { applied: [names], skipped: [names] }.
 */
export async function applyMigrations({ query, dir, log = () => {} }) {
  await query(`create table if not exists public.tally_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
  const done = new Map((await query('select name, checksum from public.tally_migrations')).rows.map(r => [r.name, r.checksum]));
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const applied = [], skipped = [];
  for (const name of files) {
    const sql = readFileSync(join(dir, name), 'utf8'), sum = sha(sql);
    if (done.has(name)) {
      if (done.get(name) !== sum) throw new Error(`Migration ${name} was changed after it was applied. Do not edit applied migrations; add a new file instead.`);
      skipped.push(name); log(`skip   ${name} (already applied)`); continue;
    }
    log(`apply  ${name}`);
    await query('begin');
    try {
      await query(sql);
      await query('insert into public.tally_migrations (name, checksum) values ($1, $2)', [name, sum]);
      await query('commit');
    } catch (e) {
      await query('rollback').catch(() => {});
      throw new Error(`Migration ${name} failed and was rolled back: ${e.message}`);
    }
    applied.push(name);
  }
  return { applied, skipped };
}

/**
 * Check a Supabase project from the outside, using only the public URL and publishable key (no database password).
 * `fetchFn` is injected for tests. Returns [{ name, status: 'ok'|'warn'|'fail', detail, hint? }].
 */
export async function diagnose({ url, key, fetchFn = fetch }) {
  const out = [], add = (name, status, detail, hint) => out.push({ name, status, detail, ...(hint ? { hint } : {}) });
  if (!url || !key) { add('configuration', 'fail', 'VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY is missing from .env', 'Copy .env.example to .env and fill them in.'); return out; }
  const base = url.replace(/\/$/, ''), headers = { apikey: key };
  const get = async path => { const r = await fetchFn(`${base}${path}`, { headers }); let body = null; try { body = await r.json(); } catch { /* not JSON */ } return { status: r.status, body }; };

  let settings;
  try { settings = await get('/auth/v1/settings'); }
  catch (e) { add('reachable', 'fail', `Could not reach ${base} (${e.message})`, 'Check the URL and your network connection.'); return out; }
  if (settings.status !== 200) { add('reachable', 'fail', `The auth service answered HTTP ${settings.status}`, settings.status === 401 || settings.status === 403 ? 'The publishable key looks wrong.' : 'The project may be paused: open the Supabase dashboard and restore it.'); return out; }
  add('reachable', 'ok', `${base} answers and the key is accepted`);

  const s = settings.body ?? {};
  if (s.external?.email === false) add('email sign-in', 'fail', 'The Email provider is disabled', 'Dashboard → Authentication → Providers → enable Email.');
  else add('email sign-in', 'ok', 'Email provider is enabled');
  if (s.disable_signup === true) add('new users', 'warn', 'Sign-ups are disabled, so only existing users can sign in', 'Dashboard → Authentication → Sign In / Providers → allow new users, or create your user by hand.');
  else add('new users', 'ok', 'New users can sign up with their email');
  if (s.mailer_autoconfirm === true) add('email confirmation', 'warn', 'Email confirmation is off: anyone who knows an address can sign in as it', 'Dashboard → Authentication → Providers → Email → turn "Confirm email" on.');

  for (const table of ['projects', 'tasks']) {
    let r;
    try { r = await get(`/rest/v1/${table}?select=id&limit=1`); } catch (e) { add(`table ${table}`, 'fail', e.message); continue; }
    const code = r.body?.code, msg = String(r.body?.message ?? '');
    if (r.status === 404 || code === 'PGRST205' || code === '42P01' || /could not find the table/i.test(msg)) add(`table ${table}`, 'fail', 'does not exist yet', 'Run the migration: npm run db:migrate (needs SUPABASE_DB_PASSWORD in .env), or paste supabase/migrations/0001_init.sql into the dashboard SQL editor.');
    else if (r.status === 401 || r.status === 403 || code === '42501') add(`table ${table}`, 'ok', 'exists and is closed to signed-out visitors (as intended)');
    else if (r.status === 200 && Array.isArray(r.body) && r.body.length > 0) add(`table ${table}`, 'fail', 'is readable WITHOUT signing in: row-level security is not protecting it', 'Re-run supabase/migrations/0001_init.sql, which enables RLS and revokes anonymous access.');
    else if (r.status === 200) add(`table ${table}`, 'warn', 'is reachable by signed-out visitors but returned no rows (RLS may be filtering)', 'Make sure the migration was applied: it revokes anonymous access entirely.');
    else add(`table ${table}`, 'warn', `unexpected answer: HTTP ${r.status} ${msg}`);
  }
  return out;
}
