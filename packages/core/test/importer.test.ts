import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { KNOWN_KEYS, LIMITS, parseProjectFile } from '../src';
import { NOW, readSchemaFile, seqId } from './helpers';

interface Entry {
  file: string; valid: boolean; schema: boolean | null;
  errors?: string[]; warnings?: string[]; stats?: Record<string, number>;
}
const manifest: Entry[] = JSON.parse(readSchemaFile('fixtures/manifest.json'));
const schema = JSON.parse(readSchemaFile('project.schema.json'));
const ajv = new (Ajv2020 as unknown as typeof import('ajv/dist/2020.js').default)({ allErrors: true, strict: true, strictRequired: false });
(addFormats as unknown as (a: unknown) => void)(ajv);
const validateSchema = ajv.compile(schema);
const parse = (rel: string) => parseProjectFile(readSchemaFile(rel), { now: NOW, newId: seqId() });

describe('fixtures (schema/fixtures/manifest.json)', () => {
  it('has fixtures', () => expect(manifest.length).toBeGreaterThan(15));
  for (const e of manifest) {
    it(`${e.file}: ${e.valid ? 'imports' : 'is rejected'}`, () => {
      const r = parse(`fixtures/${e.file}`);
      expect(r.ok, JSON.stringify(r.errors)).toBe(e.valid);
      if (e.errors) for (const p of e.errors) expect(r.errors.map(x => x.path), `expected error at ${p}`).toContain(p);
      if (e.warnings) for (const p of e.warnings) expect(r.warnings.map(x => x.path), `expected warning at ${p}`).toContain(p);
      if (e.valid && !e.warnings) expect(r.warnings).toEqual([]);
      if (e.stats) expect(r.stats).toMatchObject(e.stats);
      expect(r.data === null).toBe(!e.valid);
    });
    if (e.schema !== null) {
      it(`${e.file}: JSON Schema ${e.schema ? 'accepts' : 'rejects'} it`, () => {
        expect(validateSchema(JSON.parse(readSchemaFile(`fixtures/${e.file}`)))).toBe(e.schema);
      });
    }
  }
});

describe('sample project', () => {
  it('validates against the JSON Schema and imports with no warnings', () => {
    expect(validateSchema(JSON.parse(readSchemaFile('sample-project.json')))).toBe(true);
    const r = parse('sample-project.json');
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([]);
    expect(r.stats).toMatchObject({ projects: 1, tasks: 42, leaves: 30, taskDepth: 4 });
  });
});

describe('importer behaviour', () => {
  const file = (project: unknown) => JSON.stringify({ schemaVersion: 1, project });
  const run = (project: unknown, o = {}) => parseProjectFile(file(project), { now: NOW, newId: seqId(), ...o });

  it('keeps the known-key lists in sync with the JSON Schema', () => {
    expect([...KNOWN_KEYS.file].sort()).toEqual(Object.keys(schema.properties).sort());
    expect([...KNOWN_KEYS.project].sort()).toEqual(Object.keys(schema.$defs.project.properties).sort());
    expect([...KNOWN_KEYS.task].sort()).toEqual(Object.keys(schema.$defs.task.properties).sort());
  });

  it('preserves outline order with ascending positions', () => {
    const r = run({ name: 'P', tasks: [{ title: 'c' }, { title: 'a' }, { title: 'b' }] });
    const roots = r.data!.tasks.filter(t => t.parentId === null).sort((x, y) => (x.position < y.position ? -1 : 1));
    expect(roots.map(t => t.title)).toEqual(['c', 'a', 'b']);
  });

  it('fills defaults: done leaf gets completedAt = now, missing createdAt = now', () => {
    const r = run({ name: 'P', tasks: [{ title: 'a', done: true }] });
    expect(r.data!.tasks[0]).toMatchObject({ done: true, completedAt: NOW, createdAt: NOW, priority: 0, tags: [] });
  });

  it('normalises timestamps and maps priority names', () => {
    const r = run({ name: 'P', tasks: [{ title: 'a', priority: 'high', createdAt: '2026-12-18T10:00:00+02:00', tags: ['x', 'x', 'y'] }] });
    expect(r.data!.tasks[0]).toMatchObject({ priority: 3, createdAt: '2026-12-18T08:00:00.000Z', tags: ['x', 'y'] });
  });

  it('treats an empty subtasks array as a leaf', () => {
    const r = run({ name: 'P', tasks: [{ title: 'a', done: true, subtasks: [] }] });
    expect(r.warnings).toEqual([]);
    expect(r.data!.tasks[0]!.done).toBe(true);
  });

  it('imports under an existing parent project', () => {
    const r = run({ name: 'P' }, { parentProjectId: 'parent', afterPosition: 'a5' });
    expect(r.data!.projects[0]).toMatchObject({ parentId: 'parent' });
    expect(r.data!.projects[0]!.position > 'a5').toBe(true);
    expect(r.rootProjectIds).toHaveLength(1);
  });

  it('accepts several projects in one file', () => {
    const r = parseProjectFile(JSON.stringify({ schemaVersion: 1, projects: [{ name: 'A' }, { name: 'B' }] }), { now: NOW });
    expect(r.rootProjectIds).toHaveLength(2);
  });

  it('reports every problem at once, with JSON-pointer paths', () => {
    const r = run({ name: '', tasks: [{ title: '' }, { title: 'x', dueDate: 'soon' }, 5] });
    expect(r.errors.map(e => e.path)).toEqual(expect.arrayContaining(['/project/name', '/project/tasks/0/title', '/project/tasks/1/dueDate', '/project/tasks/2']));
  });

  it('enforces the task limit without hanging', () => {
    const tasks = Array.from({ length: LIMITS.maxTasks + 5 }, (_, i) => ({ title: `t${i}` }));
    const r = run({ name: 'Big', tasks });
    expect(r.ok).toBe(false);
    expect(r.errors[0]!.message).toMatch(/20,000/);
  });

  it('handles 20,000 tasks quickly and 60-deep nesting without recursion', () => {
    const t0 = Date.now();
    const tasks = Array.from({ length: LIMITS.maxTasks }, (_, i) => ({ title: `t${i}` }));
    expect(run({ name: 'Big', tasks }).ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(3000);
    let t: Record<string, unknown> = { title: 'leaf' };
    for (let i = 0; i < 60; i++) t = { title: `n${i}`, subtasks: [t] };
    expect(run({ name: 'Deep', tasks: [t] }).ok).toBe(true);
  });

  it('rejects files over the size limit', () => {
    const r = parseProjectFile(' '.repeat(LIMITS.maxChars + 1));
    expect(r.errors[0]!.path).toBe('(file)');
  });

  it('never treats a malicious key as a prototype write', () => {
    const r = parseProjectFile('{"schemaVersion":1,"project":{"name":"x","__proto__":{"polluted":true},"tasks":[{"title":"a","constructor":1}]}}', { now: NOW });
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
