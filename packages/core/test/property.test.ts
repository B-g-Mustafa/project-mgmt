import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { positionBetween, type Project, type Task, Workspace } from '../src';

const NOW = '2026-12-01T00:00:00.000Z';
const mkProject = (id: string, parentId: string | null): Project => ({ id, parentId, position: positionBetween(null, null), name: id, shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0, dueDate: null, createdAt: NOW, updatedAt: NOW, deletedAt: null });
const mkTask = (id: string, projectId: string, parentId: string | null, done: boolean): Task => ({ id, projectId, parentId, position: positionBetween(null, null), title: id, shortDescription: '', description: '', done, completedAt: done ? NOW : null, dueDate: null, priority: 0, tags: [], collapsed: false, createdAt: NOW, updatedAt: NOW, deletedAt: null });

type Op =
  | { k: 'add'; parent: number; done: boolean; pos: number }
  | { k: 'toggle'; t: number }
  | { k: 'remove'; t: number }
  | { k: 'move'; t: number; parent: number; pos: number }
  | { k: 'addProject'; parent: number }
  | { k: 'moveProject'; p: number; parent: number }
  | { k: 'removeProject'; p: number };

const op = fc.oneof(
  fc.record({ k: fc.constant('add' as const), parent: fc.nat(40), done: fc.boolean(), pos: fc.nat(5) }),
  fc.record({ k: fc.constant('toggle' as const), t: fc.nat(40) }),
  fc.record({ k: fc.constant('remove' as const), t: fc.nat(40) }),
  fc.record({ k: fc.constant('move' as const), t: fc.nat(40), parent: fc.nat(40), pos: fc.nat(5) }),
  fc.record({ k: fc.constant('addProject' as const), parent: fc.nat(6) }),
  fc.record({ k: fc.constant('moveProject' as const), p: fc.nat(6), parent: fc.nat(6) }),
  fc.record({ k: fc.constant('removeProject' as const), p: fc.nat(6) }),
);

describe('property: incremental counters always equal a full recompute', () => {
  it('holds across random sequences of add / toggle / remove / move on tasks and projects', () => {
    fc.assert(
      fc.property(fc.array(op, { minLength: 1, maxLength: 80 }), (ops: Op[]) => {
        const ws = Workspace.from([mkProject('p0', null)], [mkTask('seed', 'p0', null, false)]);
        let n = 0;
        for (const o of ops) {
          const tasks = ws.allTasks();
          const projects = ws.allProjects();
          if (!projects.length) break; // every project was removed: nothing left to act on
          const pickT = (i: number) => tasks[i % Math.max(tasks.length, 1)];
          const pickP = (i: number) => projects[i % Math.max(projects.length, 1)];
          try {
            switch (o.k) {
              case 'add': {
                const p = pickP(0)!;
                const parent = o.parent % 3 === 0 || !tasks.length ? null : pickT(o.parent)!;
                const project = parent ? parent.projectId : p.id;
                const siblings = parent ? ws.childTasks(parent.id) : ws.rootTasks(project);
                const before = siblings[Math.min(o.pos, siblings.length) - 1]?.position ?? null;
                const after = siblings[Math.min(o.pos, siblings.length)]?.position ?? null;
                const t = mkTask(`n${++n}`, project, parent?.id ?? null, o.done);
                // earlier random moves deliberately create tied keys; no key exists between equal keys, so append instead
                t.position = before !== null && after !== null && before >= after ? positionBetween(before, null) : positionBetween(before, after);
                ws.addTask(t, NOW);
                break;
              }
              case 'toggle': if (tasks.length) ws.toggle(pickT(o.t)!.id, NOW); break;
              case 'remove': if (tasks.length) ws.removeTask(pickT(o.t)!.id, NOW); break;
              case 'move': {
                if (!tasks.length) break;
                const t = pickT(o.t)!;
                const parent = o.parent % 4 === 0 ? null : pickT(o.parent)!;
                const projectId = parent ? parent.projectId : pickP(o.parent)!.id;
                ws.moveTask(t.id, { parentId: parent?.id ?? null, position: positionBetween(null, null), projectId }, NOW);
                break;
              }
              case 'addProject': ws.addProject(mkProject(`q${++n}`, o.parent % 2 === 0 ? null : pickP(o.parent)!.id)); break;
              case 'moveProject': ws.moveProject(pickP(o.p)!.id, { parentId: o.parent % 3 === 0 ? null : pickP(o.parent)!.id, position: positionBetween(null, null) }, NOW); break;
              case 'removeProject': if (projects.length > 1) ws.removeProject(pickP(o.p)!.id, NOW); break;
            }
          } catch (e) {
            // illegal moves (into own subtree) are expected to throw; anything else is a bug
            if (!/own subtree/.test((e as Error).message)) throw e;
          }
          expect(ws.verify()).toEqual([]);
        }
        // a snapshot reloaded from scratch must agree with the live workspace
        const snap = ws.snapshot();
        const fresh = Workspace.from(snap.projects, snap.tasks);
        for (const p of snap.projects) expect(fresh.projectCounts(p.id)).toEqual(ws.projectCounts(p.id));
        for (const t of snap.tasks) expect(fresh.taskCounts(t.id)).toEqual(ws.taskCounts(t.id));
      }),
      { numRuns: 300 },
    );
  });

  it('ticking is order-independent: any order of ticking all leaves ends at 100%', () => {
    fc.assert(fc.property(fc.shuffledSubarray([...Array(12).keys()], { minLength: 12, maxLength: 12 }), order => {
      const tasks: Task[] = [mkTask('r', 'p0', null, false)];
      for (let i = 0; i < 12; i++) tasks.push(mkTask(`l${i}`, 'p0', i < 6 ? 'r' : null, false));
      const ws = Workspace.from([mkProject('p0', null)], tasks);
      for (const i of order) ws.setDone(`l${i}`, true, NOW);
      expect(ws.projectCounts('p0')).toEqual({ done: 12, total: 12 });
      expect(ws.isComplete('r')).toBe(true);
    }));
  });
});
