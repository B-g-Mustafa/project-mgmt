#!/usr/bin/env node
// Check that the configured Supabase project is reachable and set up for Tally.   Usage: npm run sync:doctor
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagnose, parseEnv } from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
let env = { ...process.env };
try { env = { ...parseEnv(readFileSync(join(root, '.env'), 'utf8')), ...process.env }; } catch { console.error('No .env file found (using the process environment only).\n'); }
const checks = await diagnose({ url: env.VITE_SUPABASE_URL, key: env.VITE_SUPABASE_PUBLISHABLE_KEY });
const icon = { ok: '✔', warn: '!', fail: '✖' };
for (const c of checks) { console.log(`${icon[c.status]} ${c.name}: ${c.detail}`); if (c.hint) console.log(`    → ${c.hint}`); }
const bad = checks.filter(c => c.status === 'fail').length, warn = checks.filter(c => c.status === 'warn').length;
console.log(`\n${bad ? `${bad} problem(s) to fix` : warn ? 'Works, with warnings' : 'All good'}.`);
process.exitCode = bad ? 1 : 0;
