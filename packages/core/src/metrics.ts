import { addDays, dayDiff } from './dates';
import type { Project, Task } from './types';
import type { Workspace } from './workspace';

/** A top-level child of the project being viewed: one of its subprojects or one of its own root tasks. */
export interface Section { kind: 'project' | 'task'; id: string; title: string; done: number; total: number }

export function sections(ws: Workspace, projectId: string): Section[] {
  const subs = ws.subprojects(projectId).map<Section>(p => ({ kind: 'project', id: p.id, title: p.name, ...pick(ws.projectCounts(p.id)) }));
  const own = ws.rootTasks(projectId).map<Section>(t => ({ kind: 'task', id: t.id, title: t.title, ...pick(ws.taskCounts(t.id)) }));
  return [...subs, ...own];
}
const pick = (c: { done: number; total: number }) => ({ done: c.done, total: c.total });

interface LeafRef { task: Task; section: Section }

/** Leaves of a project and all its subprojects in outline order, each tagged with its top-level section. */
function leavesWithSection(ws: Workspace, projectId: string): LeafRef[] {
  const out: LeafRef[] = [];
  for (const sec of sections(ws, projectId)) {
    if (sec.kind === 'task') { for (const t of ws.leavesOf(sec.id)) out.push({ task: t, section: sec }); continue; }
    const pstack = [sec.id];
    const order: string[] = [];
    while (pstack.length) { const id = pstack.pop()!; order.push(id); const s = ws.subprojects(id); for (let i = s.length - 1; i >= 0; i--) pstack.push(s[i]!.id); }
    for (const pid of order) for (const r of ws.rootTasks(pid)) for (const t of ws.leavesOf(r.id)) out.push({ task: t, section: sec });
  }
  return out;
}

/** Open tasks (leaf or branch) with a due date, across the project and its subprojects. */
function openDated(ws: Workspace, projectId: string): Task[] {
  const out: Task[] = [];
  const pstack = [projectId];
  while (pstack.length) {
    const pid = pstack.pop()!;
    for (const s of ws.subprojects(pid)) pstack.push(s.id);
    const tstack = ws.rootTasks(pid).map(t => t.id);
    while (tstack.length) {
      const id = tstack.pop()!;
      const t = ws.getTask(id)!;
      if (t.dueDate && !ws.isComplete(id)) out.push(t);
      for (const k of ws.childTasks(id)) tstack.push(k.id);
    }
  }
  return out;
}

export interface Metrics {
  done: number; total: number; remaining: number;
  overdue: Task[]; dueSoon: Task[];
  upNext: Array<{ task: Task; section: Section }>;
  recent: Array<{ task: Task; section: Section }>;
  /** leaves completed in the 28 days up to and including `today` */
  completedLast28: number;
}

export function metrics(ws: Workspace, projectId: string, today: string): Metrics {
  const c = ws.projectCounts(projectId);
  const leaves = leavesWithSection(ws, projectId);
  const dated = openDated(ws, projectId);
  const overdue = dated.filter(t => dayDiff(today, t.dueDate!) < 0);
  const dueSoon = dated.filter(t => { const n = dayDiff(today, t.dueDate!); return n >= 0 && n <= 7; });
  const seen = new Set<string>();
  const upNext: Metrics['upNext'] = [];
  for (const l of leaves) if (!l.task.done && !seen.has(l.section.id)) { seen.add(l.section.id); upNext.push(l); }
  // overdue first, otherwise outline order (Array.sort is stable)
  upNext.sort((a, b) => Number(isOverdue(b.task, today)) - Number(isOverdue(a.task, today)));
  const completed = leaves.filter(l => l.task.done && l.task.completedAt);
  const recent = [...completed].sort((a, b) => (b.task.completedAt! < a.task.completedAt! ? -1 : b.task.completedAt! > a.task.completedAt! ? 1 : 0)).slice(0, 5);
  const completedLast28 = completed.filter(l => { const d = dayDiff(l.task.completedAt!, today); return d >= 0 && d <= 28; }).length;
  return { done: c.done, total: c.total, remaining: c.total - c.done, overdue, dueSoon, upNext, recent, completedLast28 };
}
const isOverdue = (t: Task, today: string) => !!t.dueDate && dayDiff(today, t.dueDate) < 0;

export interface Burnup { start: string; days: number; scope: number[]; done: number[] }

/**
 * Daily cumulative scope (leaves created) and done (leaves completed) from the project's creation to `today`.
 * `opts.days` shows only the last N days; the values are still absolute (not re-based), so the lines keep their true height.
 */
export function burnup(ws: Workspace, projectId: string, today: string, opts: { days?: number } = {}): Burnup {
  const full = burnupAll(ws, projectId, today);
  const n = opts.days === undefined ? full.days : Math.max(1, Math.min(opts.days, full.days));
  if (n >= full.days) return full;
  const off = full.days - n;
  return { start: addDays(full.start, off), days: n, scope: full.scope.slice(off), done: full.done.slice(off) };
}

function burnupAll(ws: Workspace, projectId: string, today: string): Burnup {
  const p = ws.getProject(projectId) as Project;
  const start = p.createdAt.slice(0, 10);
  const days = Math.max(0, dayDiff(start, today));
  const scope = new Array<number>(days + 1).fill(0);
  const done = new Array<number>(days + 1).fill(0);
  for (const { task } of leavesWithSection(ws, projectId)) {
    const c = Math.min(days, Math.max(0, dayDiff(start, task.createdAt)));
    for (let i = c; i <= days; i++) scope[i]!++;
    if (task.done && task.completedAt) {
      const d = Math.min(days, Math.max(c, dayDiff(start, task.completedAt)));
      for (let i = d; i <= days; i++) done[i]!++;
    }
  }
  return { start, days, scope, done };
}

/** Estimated finish date at the last-4-weeks pace, or null when there is not enough history. */
export function paceEstimate(m: Metrics, historyDays: number, today: string): { perWeek: number; finish: string } | null {
  const perWeek = m.completedLast28 / 4;
  if (historyDays < 14 || perWeek <= 0 || m.remaining <= 0) return null;
  return { perWeek, finish: addDays(today, Math.ceil((m.remaining / perWeek) * 7)) };
}
