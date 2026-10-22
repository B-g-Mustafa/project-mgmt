import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUlidFactory, parseProjectFile, Workspace, type Task } from '../src';

export const SCHEMA_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../schema');
export const readSchemaFile = (rel: string): string => readFileSync(join(SCHEMA_DIR, rel), 'utf8');
export const NOW = '2026-11-02T09:00:00.000Z';

/** Deterministic ids for tests. */
export const seqId = (prefix = 'id') => { let n = 0; return () => `${prefix}${String(++n).padStart(4, '0')}`; };

export function load(rel: string, now = NOW): { ws: Workspace; rootIds: string[] } {
  const r = parseProjectFile(readSchemaFile(rel), { now, newId: seqId() });
  if (!r.ok) throw new Error(`${rel}: ${JSON.stringify(r.errors)}`);
  return { ws: Workspace.from(r.data!.projects, r.data!.tasks), rootIds: r.rootProjectIds };
}
export const byTitle = (ws: Workspace, title: string): Task => {
  const hits = ws.allTasks().filter(t => t.title === title);
  if (hits.length !== 1) throw new Error(`expected exactly one task titled "${title}", found ${hits.length}`);
  return hits[0]!;
};
export const ulids = createUlidFactory;
