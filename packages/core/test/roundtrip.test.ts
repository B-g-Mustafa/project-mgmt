import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { exportProjects, parseProjectFile, Workspace, type ProjectFile } from '../src';
import { load, NOW, readSchemaFile, seqId } from './helpers';

const ajv = new (Ajv2020 as unknown as typeof import('ajv/dist/2020.js').default)({ allErrors: true, strict: true, strictRequired: false });
(addFormats as unknown as (a: unknown) => void)(ajv);
const validate = ajv.compile(JSON.parse(readSchemaFile('project.schema.json')));

/** Strip ids so two trees can be compared structurally. */
const strip = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(strip)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'id').map(([k, x]) => [k, strip(x)]))
      : v;

describe('export → import round trip', () => {
  for (const rel of ['sample-project.json', 'fixtures/nested-projects.json', 'fixtures/minimal.json']) {
    it(`${rel} survives unchanged (ids aside)`, () => {
      const { ws, rootIds } = load(rel);
      const exported = exportProjects(ws, rootIds);
      expect(validate(exported), JSON.stringify(validate.errors)).toBe(true);

      const again = parseProjectFile(JSON.stringify(exported), { now: NOW, newId: seqId('x') });
      expect(again.ok).toBe(true);
      expect(again.warnings).toEqual([]);
      const ws2 = Workspace.from(again.data!.projects, again.data!.tasks);
      expect(strip(exportProjects(ws2, again.rootProjectIds))).toEqual(strip(exported));
      expect(ws2.projectCounts(again.rootProjectIds[0]!)).toEqual(ws.projectCounts(rootIds[0]!));
    });
  }

  it('parents omit done and completedAt (they are derived)', () => {
    const { ws, rootIds } = load('sample-project.json');
    const file = exportProjects(ws, rootIds) as ProjectFile;
    const first = (file.project!.tasks as Array<Record<string, unknown>>)[0]!;
    expect(first).not.toHaveProperty('done');
    expect(first).not.toHaveProperty('completedAt');
    expect(first).toHaveProperty('subtasks');
  });

  it('exports several projects as a projects array', () => {
    const r = parseProjectFile(JSON.stringify({ schemaVersion: 1, projects: [{ name: 'A' }, { name: 'B' }] }), { now: NOW, newId: seqId() });
    const ws = Workspace.from(r.data!.projects, r.data!.tasks);
    const file = exportProjects(ws, r.rootProjectIds);
    expect(file.projects).toHaveLength(2);
    expect(validate(file)).toBe(true);
  });

  const chain = (n: number) => {
    const projects = [{ id: 'p', parentId: null, position: 'a0', name: 'P', shortDescription: '', longDescription: '', status: 'active' as const, color: null, priority: 0 as const, dueDate: null, createdAt: NOW, updatedAt: NOW, deletedAt: null }];
    const ts = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, projectId: 'p', parentId: i ? `t${i - 1}` : null, position: 'a0', title: `t${i}`, shortDescription: '', description: '', done: false, completedAt: null, dueDate: null, priority: 0 as const, tags: [], collapsed: false, createdAt: NOW, updatedAt: NOW, deletedAt: null }));
    return Workspace.from(projects, ts);
  };

  it('computes counts and walks a 5,000-deep chain iteratively (no stack overflow in the engine or exporter)', () => {
    const ws = chain(5000);
    expect(ws.projectCounts('p')).toEqual({ done: 0, total: 1 });
    ws.setDone('t4999', true, NOW);
    expect(ws.projectCounts('p')).toEqual({ done: 1, total: 1 });
    expect(ws.verify()).toEqual([]);
    expect(() => exportProjects(ws, ['p'])).not.toThrow();
  });

  it('the app cannot build nesting that would not re-import: depth is capped at 64', () => {
    const ws = chain(64);
    const exported = exportProjects(ws, ['p']);
    expect(parseProjectFile(JSON.stringify(exported), { now: NOW }).ok).toBe(true);
    const deeper = { ...ws.getTask('t63')!, id: 'x', parentId: 't63', title: 'x' };
    expect(() => ws.addTask(deeper, NOW)).toThrow(/64 levels/);
    expect(() => ws.moveTask('t0', { parentId: null, position: 'a0' }, NOW)).not.toThrow();
  });
});
