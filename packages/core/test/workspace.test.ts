import { describe, expect, it } from 'vitest';
import { positionBetween, type Project, type Task, Workspace } from '../src';
import { byTitle, load, NOW, SCHEMA_DIR } from './helpers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LATER = '2026-12-19T12:00:00.000Z';
const counts = (ws: Workspace, id: string) => { const c = ws.taskCounts(id); return [c.done, c.total]; };
const mkTask = (id: string, projectId: string, parentId: string | null, position: string, extra: Partial<Task> = {}): Task => ({
  id, projectId, parentId, position, title: id, shortDescription: '', description: '', done: false, completedAt: null,
  dueDate: null, priority: 0, tags: [], collapsed: false, createdAt: NOW, updatedAt: NOW, deletedAt: null, ...extra,
});
const mkProject = (id: string, parentId: string | null, position: string): Project => ({
  id, parentId, position, name: id, shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0,
  dueDate: null, createdAt: NOW, updatedAt: NOW, deletedAt: null,
});

describe('engine conformance (schema/fixtures/engine-cases.json)', () => {
  const spec = JSON.parse(readFileSync(join(SCHEMA_DIR, 'fixtures/engine-cases.json'), 'utf8'));
  const check = (ws: Workspace, rootId: string, expected: Record<string, [number, number]>) => {
    for (const [key, [d, t]] of Object.entries(expected)) {
      const c = key === 'project' ? ws.projectCounts(rootId) : ws.taskCounts(byTitle(ws, key).id);
      expect([key, c.done, c.total]).toEqual([key, d, t]);
    }
  };
  it('reproduces every expected count, step by step', () => {
    const { ws, rootIds } = load('sample-project.json');
    check(ws, rootIds[0]!, spec.initial);
    for (const step of spec.steps) {
      ws.toggle(byTitle(ws, step.title).id, LATER);
      check(ws, rootIds[0]!, step.expect);
      expect(ws.verify()).toEqual([]);
    }
  });
});

describe('Workspace progress', () => {
  it('rolls up the sample: 13 of 30', () => {
    const { ws, rootIds } = load('sample-project.json');
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 13, total: 30 });
    expect(ws.verify()).toEqual([]);
  });

  it('ticking a leaf updates every ancestor and the project', () => {
    const { ws, rootIds } = load('sample-project.json');
    const m = ws.setDone(byTitle(ws, 'Hero component').id, true, LATER);
    expect(counts(ws, byTitle(ws, 'Build').id)).toEqual([4, 10]);
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 14, total: 30 });
    expect(m.tasks).toHaveLength(1);
    expect(m.tasks[0]!.completedAt).toBe(LATER);
  });

  it('refuses to set done on a branch', () => {
    const { ws } = load('sample-project.json');
    expect(() => ws.setDone(byTitle(ws, 'Frontend').id, true, LATER)).toThrow(/derived/);
  });

  it('toggling a complete branch reopens all its leaves; undoing the toggle restores the counts', () => {
    const { ws, rootIds } = load('sample-project.json');
    const id = byTitle(ws, 'Audit current site').id; // 3/3 done
    expect(ws.isComplete(id)).toBe(true);
    const m = ws.toggle(id, LATER);
    expect(m.tasks).toHaveLength(3);
    expect(counts(ws, id)).toEqual([0, 3]);
    ws.toggle(id, LATER);
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 13, total: 30 });
  });

  it('adding a subtask to a done leaf turns it into a branch and reopens it', () => {
    const { ws, rootIds } = load('sample-project.json');
    const leaf = byTitle(ws, 'Sitemap');
    const m = ws.addTask(mkTask('new1', leaf.projectId, leaf.id, 'a0'), LATER);
    expect(m.reopened).toEqual([leaf.id]);
    expect(counts(ws, leaf.id)).toEqual([0, 1]);
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 12, total: 30 }); // Sitemap's tick replaced by the open child
    expect(ws.getTask(leaf.id)!.done).toBe(false);
    expect(ws.verify()).toEqual([]);
  });

  it('removing the last child turns the parent back into an open leaf', () => {
    const { ws, rootIds } = load('sample-project.json');
    const leaf = byTitle(ws, 'Sitemap');
    ws.addTask(mkTask('new1', leaf.projectId, leaf.id, 'a0'), LATER);
    const m = ws.removeTask('new1', LATER);
    expect(m.tasks[0]!.deletedAt).toBe(LATER);
    expect(counts(ws, leaf.id)).toEqual([0, 1]);
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 12, total: 30 });
    expect(ws.verify()).toEqual([]);
  });

  it('removing a subtree drops its totals from every ancestor and returns tombstones', () => {
    const { ws, rootIds } = load('sample-project.json');
    const m = ws.removeTask(byTitle(ws, 'Frontend').id, LATER);
    expect(m.tasks).toHaveLength(7); // Frontend, Layout shell, Homepage, Hero component, Feature grid component, Pricing page, Blog
    expect(m.tasks.every(t => t.deletedAt === LATER)).toBe(true);
    expect(counts(ws, byTitle(ws, 'Build').id)).toEqual([2, 5]);
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 12, total: 25 });
    expect(ws.verify()).toEqual([]);
  });

  it('moving a done subtree under an open branch updates both chains', () => {
    const { ws, rootIds } = load('sample-project.json');
    const audit = byTitle(ws, 'Audit current site');
    ws.moveTask(audit.id, { parentId: byTitle(ws, 'Launch').id, position: positionBetween(null, null) }, LATER);
    expect(counts(ws, byTitle(ws, 'Launch').id)).toEqual([3, 7]);
    expect(counts(ws, byTitle(ws, 'Research & discovery').id)).toEqual([3, 4]);
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 13, total: 30 });
    expect(ws.verify()).toEqual([]);
  });

  it('refuses to move a task into its own subtree', () => {
    const { ws } = load('sample-project.json');
    expect(() => ws.moveTask(byTitle(ws, 'Build').id, { parentId: byTitle(ws, 'Frontend').id, position: 'a0' }, LATER)).toThrow(/own subtree/);
  });

  it('an empty project has no progress (0/0), not NaN', () => {
    const ws = Workspace.from([mkProject('p', null, 'a0')], []);
    expect(ws.projectCounts('p')).toEqual({ done: 0, total: 0 });
  });

  it('rejects dangling parents', () => {
    expect(() => Workspace.from([mkProject('p', null, 'a0')], [mkTask('t', 'p', 'ghost', 'a0')])).toThrow(/missing parent/);
    expect(() => Workspace.from([mkProject('p', 'ghost', 'a0')], [])).toThrow(/missing parent/);
  });

  it('ignores tombstones when loading', () => {
    const ws = Workspace.from([mkProject('p', null, 'a0')], [mkTask('t', 'p', null, 'a0'), mkTask('gone', 'p', null, 'a1', { deletedAt: LATER })]);
    expect(ws.projectCounts('p').total).toBe(1);
  });

  it('keeps siblings in position order', () => {
    const ws = Workspace.from([mkProject('p', null, 'a0')], [mkTask('b', 'p', null, 'a1'), mkTask('a', 'p', null, 'a0'), mkTask('c', 'p', null, 'a2')]);
    expect(ws.rootTasks('p').map(t => t.id)).toEqual(['a', 'b', 'c']);
    ws.moveTask('c', { parentId: null, position: positionBetween(null, 'a0') }, LATER);
    expect(ws.rootTasks('p').map(t => t.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('nested projects', () => {
  it('rolls up through three levels and supports move/remove of projects', () => {
    const { ws, rootIds } = load('fixtures/nested-projects.json');
    const q1 = rootIds[0]!;
    const byName = (n: string) => ws.allProjects().find(p => p.name === n)!;
    expect(ws.ownCounts(q1)).toEqual({ done: 1, total: 1 });
    expect(ws.projectCounts(byName('Website').id)).toEqual({ done: 1, total: 3 });
    expect(ws.projectCounts(byName('Slides').id)).toEqual({ done: 1, total: 2 });
    expect(ws.projectCounts(byName('Talk').id)).toEqual({ done: 1, total: 2 });
    expect(ws.projectCounts(q1)).toEqual({ done: 3, total: 6 });

    ws.setDone(byTitle(ws, 'Draft').id, true, LATER);
    expect(ws.projectCounts(byName('Talk').id)).toEqual({ done: 2, total: 2 });
    expect(ws.projectCounts(q1)).toEqual({ done: 4, total: 6 });

    ws.moveProject(byName('Slides').id, { parentId: null, position: 'zz' }, LATER);
    expect(ws.projectCounts(byName('Talk').id)).toEqual({ done: 0, total: 0 });
    expect(ws.projectCounts(q1)).toEqual({ done: 2, total: 4 });
    expect(ws.verify()).toEqual([]);

    const m = ws.removeProject(byName('Website').id, LATER);
    expect(m.projects).toHaveLength(1);
    expect(m.tasks.every(t => t.deletedAt === LATER)).toBe(true);
    expect(ws.projectCounts(q1)).toEqual({ done: 1, total: 1 });
    expect(ws.verify()).toEqual([]);
  });

  it('refuses to move a project into its own subtree', () => {
    const { ws, rootIds } = load('fixtures/nested-projects.json');
    const talk = ws.allProjects().find(p => p.name === 'Talk')!;
    expect(() => ws.moveProject(rootIds[0]!, { parentId: talk.id, position: 'a0' }, LATER)).toThrow(/own subtree/);
  });

  it('moving a task to another project transfers its counts', () => {
    const { ws, rootIds } = load('fixtures/nested-projects.json');
    const website = ws.allProjects().find(p => p.name === 'Website')!;
    const slides = ws.allProjects().find(p => p.name === 'Slides')!;
    ws.moveTask(byTitle(ws, 'Design').id, { parentId: null, position: 'a0', projectId: slides.id }, LATER);
    expect(ws.projectCounts(website.id)).toEqual({ done: 0, total: 1 });
    expect(ws.projectCounts(slides.id)).toEqual({ done: 2, total: 4 });
    expect(ws.projectCounts(rootIds[0]!)).toEqual({ done: 3, total: 6 });
    expect(ws.getTask(byTitle(ws, 'Wireframes').id)!.projectId).toBe(slides.id);
    expect(ws.verify()).toEqual([]);
  });
});

