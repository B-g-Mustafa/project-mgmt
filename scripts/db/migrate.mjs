#!/usr/bin/env node
// Apply supabase/migrations/*.sql to the database named in .env.   Usage: npm run db:migrate
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { applyMigrations, parseEnv, resolveDatabaseUrl } from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
let env;
try { env = { ...parseEnv(readFileSync(join(root, '.env'), 'utf8')), ...process.env }; } catch { console.error('No .env file found. Copy .env.example to .env and fill it in.'); process.exit(1); }

let url; try { url = resolveDatabaseUrl(env); } catch (e) { console.error(e.message); process.exit(1); }
// TLS is verified by default. Supabase's pooler certificates are not always in Node's trust store; if verification fails,
// set DATABASE_SSL=no-verify in .env to encrypt WITHOUT verifying who you are talking to (weaker), or supply a CA.
const ssl = env.DATABASE_SSL === 'no-verify' ? { rejectUnauthorized: false } : env.DATABASE_SSL === 'off' ? false : true;
const client = new pg.Client({ connectionString: url, ssl });
try {
  await client.connect();
  const { applied, skipped } = await applyMigrations({ query: (sql, params) => client.query(sql, params), dir: join(root, 'supabase/migrations'), log: m => console.log(m) });
  console.log(`\nDone: ${applied.length} applied, ${skipped.length} already up to date.`);
} catch (e) {
  console.error(`\n${e.message}`);
  if (/self.signed|certificate|SSL/i.test(e.message)) console.error('\nThe TLS certificate could not be verified. Add DATABASE_SSL=no-verify to .env to proceed (encrypted but unverified), or provide the Supabase CA certificate.');
  if (/ENOTFOUND|ENETUNREACH|EHOSTUNREACH/.test(e.message)) console.error('\nThe direct database host is IPv6-only. Use the session pooler string for DATABASE_URL.');
  process.exitCode = 1;
} finally { await client.end().catch(() => {}); }
