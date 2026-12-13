import { describe, expect, it } from 'vitest';
import { exportProjects, fromProjectRow, parseProjectFile, toProjectRow, Workspace } from '../src';

const file = (priority?: unknown) => JSON.stringify({ schemaVersion: 1, project: { name: 'P', ...(priority === undefined ? {} : { priority }), subprojects: [{ name: 'Sub', priority: 'low' }], tasks: [{ title: 't' }] } });

describe('project priority', () => {
  it('imports none, low, medium and high; a subproject has its own', () => {
    for (const [name, n] of [['none', 0], ['low', 1], ['medium', 2], ['high', 3]] as const) {
      const r = parseProjectFile(file(name));
      expect(r.errors).toEqual([]);
      expect(r.data!.projects.map(p => p.priority)).toEqual([n, 1]);
    }
    expect(parseProjectFile(file()).data!.projects[0]!.priority).toBe(0);          // absent means none
  });

  it('refuses anything else, with the path', () => {
    const r = parseProjectFile(file('urgent'));
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatchObject({ path: '/project/priority' });
  });

  it('survives export and import, and "none" is simply left out of the file', () => {
    const a = parseProjectFile(file('high')).data!;
    const ws = Workspace.from(a.projects, a.tasks);
    const out = JSON.stringify(exportProjects(ws, [a.projects[0]!.id]));
    const back = parseProjectFile(out).data!;
    expect(back.projects.map(p => p.priority)).toEqual([3, 1]);
    const none = parseProjectFile(file()).data!;
    expect(JSON.stringify(exportProjects(Workspace.from(none.projects, none.tasks), [none.projects[0]!.id]))).not.toMatch(/"priority":"none"/);
  });

  it('is part of the synced row, and a row from before the field existed reads as none', () => {
    const p = parseProjectFile(file('medium')).data!.projects[0]!;
    expect(toProjectRow(p).priority).toBe(2);
    expect(fromProjectRow(toProjectRow(p)).priority).toBe(2);
    const old = { ...toProjectRow(p) } as Record<string, unknown>; delete old.priority;
    expect(fromProjectRow(old as never).priority).toBe(0);
  });

  it('a project saved before the field existed loads as priority none', () => {
    const p = { ...parseProjectFile(file()).data!.projects[0]! } as Record<string, unknown>; delete p.priority;
    expect(Workspace.from([p as never], []).getProject(p.id as string)!.priority).toBe(0);
  });
});
