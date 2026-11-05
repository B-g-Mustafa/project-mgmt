import { describe, expect, it } from 'vitest';
import { exportProjects, parseProjectFile, Workspace } from '../src';

/** 10,000 tasks: 50 sections x 4 groups x 50 leaves, three levels deep. The spec budgets: open < 300 ms, tick < 16 ms. */
function bigFile(): string {
  const sections = Array.from({ length: 50 }, (_, s) => ({
    title: `Section ${s}`,
    subtasks: Array.from({ length: 4 }, (_, g) => ({ title: `Group ${s}.${g}`, subtasks: Array.from({ length: 50 }, (_, l) => ({ title: `Task ${s}.${g}.${l}`, done: l % 3 === 0 })) })),
  }));
  return JSON.stringify({ schemaVersion: 1, project: { name: 'Big', tasks: sections } });
}
const ms = (fn: () => void): number => { const t = performance.now(); fn(); return performance.now() - t; };

describe('performance at 10,000 tasks (budgets are generous so slow CI machines do not flake)', () => {
  const text = bigFile();
  let r = parseProjectFile(text);
  it('imports 10k+ tasks', () => {
    const t = ms(() => { r = parseProjectFile(text); });
    expect(r.ok).toBe(true);
    expect(r.stats.tasks).toBe(50 + 200 + 10_000);
    expect(t).toBeLessThan(1500);
    console.info(`import ${r.stats.tasks} tasks: ${t.toFixed(0)} ms`);
  });

  it('builds the workspace (the "open" cost) well under the 300 ms budget', () => {
    let ws!: Workspace;
    const t = ms(() => { ws = Workspace.from(r.data!.projects, r.data!.tasks); });
    expect(ws.projectCounts(r.rootProjectIds[0]!).total).toBe(10_000);
    expect(t).toBeLessThan(300);
    console.info(`Workspace.from: ${t.toFixed(0)} ms`);
  });

  it('a tick costs microseconds, independent of project size, and counters stay exact', () => {
    const ws = Workspace.from(r.data!.projects, r.data!.tasks);
    const leaves = ws.allTasks().filter(t => !ws.isBranch(t.id));
    const N = 2000;
    const t = ms(() => { for (let i = 0; i < N; i++) { const l = leaves[(i * 7919) % leaves.length]!; ws.setDone(l.id, !l.done, '2026-12-19T00:00:00.000Z'); l.done = !l.done; } });
    const per = t / N;
    expect(per).toBeLessThan(2);                       // budget is 16 ms; we are far inside it
    expect(ws.verify()).toEqual([]);
    console.info(`tick: ${(per * 1000).toFixed(1)} µs each`);
  });

  it('a group tick over 200 leaves, a move and a delete stay fast', () => {
    const ws = Workspace.from(r.data!.projects, r.data!.tasks);
    const sec = ws.rootTasks(r.rootProjectIds[0]!)[0]!;
    expect(ms(() => ws.toggle(sec.id, '2026-12-19T00:00:00.000Z'))).toBeLessThan(50);
    const [a, b] = ws.rootTasks(r.rootProjectIds[0]!).slice(1, 3);
    expect(ms(() => ws.moveTask(a!.id, { parentId: b!.id, position: 'a0' }, '2026-12-19T00:00:00.000Z'))).toBeLessThan(50);
    expect(ms(() => ws.removeTask(b!.id, '2026-12-19T00:00:00.000Z'))).toBeLessThan(50);
    expect(ws.verify()).toEqual([]);
  });

  it('exports 10k tasks and the file imports again', () => {
    const ws = Workspace.from(r.data!.projects, r.data!.tasks);
    let out = '';
    const t = ms(() => { out = JSON.stringify(exportProjects(ws, r.rootProjectIds)); });
    expect(t).toBeLessThan(1500);
    expect(parseProjectFile(out).stats.leaves).toBe(10_000);
    console.info(`export: ${t.toFixed(0)} ms, ${(out.length / 1e6).toFixed(1)} MB`);
  });
});
