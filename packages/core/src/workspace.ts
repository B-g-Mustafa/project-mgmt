import { LIMITS } from './limits';
import { compareByPosition } from './order';
import type { Counts, Mutation, Project, ProjectPatch, Task, TaskPatch } from './types';

export class IntegrityError extends Error {
  constructor(message: string) { super(message); this.name = 'IntegrityError'; }
}

const ROOT = ''; // key for "top-level projects"
const cloneTask = (t: Task): Task => ({ ...t, tags: [...t.tags] });
const cloneProject = (p: Project): Project => ({ ...p, priority: (p.priority ?? 0) as Project['priority'] });   // data saved before projects had a priority has none
const empty = (): Mutation => ({ tasks: [], projects: [], reopened: [] });

/** Insert id keeping `list` sorted by position. */
function insertSorted(list: string[], id: string, byId: Map<string, { position: string; id: string }>): void {
  const item = byId.get(id)!;
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compareByPosition(byId.get(list[mid]!)!, item) < 0) lo = mid + 1; else hi = mid;
  }
  list.splice(lo, 0, id);
}

/**
 * In-memory tree of projects and tasks with progress counters.
 *
 * Counters (`total` = tickable leaves, `done` = ticked leaves) are derived, never persisted.
 * Ticking, inserting, removing and moving update them incrementally in O(depth), not O(size).
 * A project's counts include its subprojects. `verify()` recomputes from scratch to prove it.
 */
export class Workspace {
  private projects = new Map<string, Project>();
  private tasks = new Map<string, Task>();
  private taskKids = new Map<string, string[]>();
  private projectRoots = new Map<string, string[]>();
  private projectKids = new Map<string, string[]>();
  private tc = new Map<string, Counts>();
  private pc = new Map<string, Counts>();

  static from(projects: readonly Project[], tasks: readonly Task[]): Workspace {
    const ws = new Workspace();
    for (const p of projects) if (!p.deletedAt) ws.projects.set(p.id, cloneProject(p));
    for (const t of tasks) if (!t.deletedAt) ws.tasks.set(t.id, cloneTask(t));
    for (const p of ws.projects.values()) {
      if (p.parentId !== null && !ws.projects.has(p.parentId)) throw new IntegrityError(`project ${p.id}: missing parent ${p.parentId}`);
      push(ws.projectKids, p.parentId ?? ROOT, p.id);
    }
    for (const t of ws.tasks.values()) {
      if (!ws.projects.has(t.projectId)) throw new IntegrityError(`task ${t.id}: missing project ${t.projectId}`);
      if (t.parentId === null) push(ws.projectRoots, t.projectId, t.id);
      else {
        const par = ws.tasks.get(t.parentId);
        if (!par) throw new IntegrityError(`task ${t.id}: missing parent ${t.parentId}`);
        if (par.projectId !== t.projectId) throw new IntegrityError(`task ${t.id}: parent is in another project`);
        push(ws.taskKids, t.parentId, t.id);
      }
    }
    for (const list of ws.projectKids.values()) list.sort((a, b) => compareByPosition(ws.projects.get(a)!, ws.projects.get(b)!));
    for (const list of ws.projectRoots.values()) list.sort((a, b) => compareByPosition(ws.tasks.get(a)!, ws.tasks.get(b)!));
    for (const list of ws.taskKids.values()) list.sort((a, b) => compareByPosition(ws.tasks.get(a)!, ws.tasks.get(b)!));
    ws.recompute();
    return ws;
  }

  // ───────────── reads ─────────────
  getTask(id: string): Task | undefined { const t = this.tasks.get(id); return t && cloneTask(t); }
  getProject(id: string): Project | undefined { const p = this.projects.get(id); return p && cloneProject(p); }
  allTasks(): Task[] { return [...this.tasks.values()].map(cloneTask); }
  allProjects(): Project[] { return [...this.projects.values()].map(cloneProject); }
  rootTasks(projectId: string): Task[] { return (this.projectRoots.get(projectId) ?? []).map(id => cloneTask(this.tasks.get(id)!)); }
  childTasks(taskId: string): Task[] { return (this.taskKids.get(taskId) ?? []).map(id => cloneTask(this.tasks.get(id)!)); }
  /** parentId null = top-level projects */
  subprojects(parentId: string | null): Project[] { return (this.projectKids.get(parentId ?? ROOT) ?? []).map(id => cloneProject(this.projects.get(id)!)); }
  isBranch(taskId: string): boolean { return (this.taskKids.get(taskId)?.length ?? 0) > 0; }
  taskCounts(id: string): Counts { return { ...this.must(this.tc, id, 'task') }; }
  /** Includes all subprojects. */
  projectCounts(id: string): Counts { return { ...this.must(this.pc, id, 'project') }; }
  /** Only this project's own tasks, excluding subprojects. */
  ownCounts(projectId: string): Counts {
    const c = { total: 0, done: 0 };
    for (const id of this.projectRoots.get(projectId) ?? []) { const t = this.tc.get(id)!; c.total += t.total; c.done += t.done; }
    return c;
  }
  isComplete(taskId: string): boolean { const c = this.must(this.tc, taskId, 'task'); return c.total > 0 && c.done === c.total; }
  /** Task ids from a task up to its top-level ancestor (excluding the task itself). */
  ancestors(taskId: string): Task[] {
    const out: Task[] = [];
    for (let t = this.tasks.get(taskId); t && t.parentId; t = this.tasks.get(t.parentId)) out.push(cloneTask(this.tasks.get(t.parentId)!));
    return out;
  }
  /** Leaves under a task (or the task itself if it is a leaf), in outline order. Iterative. */
  leavesOf(taskId: string): Task[] {
    const out: Task[] = [];
    const stack = [taskId];
    while (stack.length) {
      const id = stack.pop()!;
      const kids = this.taskKids.get(id);
      if (kids?.length) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
      else out.push(cloneTask(this.tasks.get(id)!));
    }
    return out;
  }

  // ───────────── progress changes ─────────────
  /** Set a leaf's done state. Throws for a task that has subtasks (use toggle). */
  setDone(id: string, done: boolean, now: string): Mutation {
    const t = this.mustTask(id);
    if (this.isBranch(id)) throw new Error(`setDone: "${t.title}" has subtasks; its state is derived`);
    const m = empty();
    if (t.done === done) return m;
    t.done = done; t.completedAt = done ? now : null; t.updatedAt = now;
    this.tc.get(id)!.done = done ? 1 : 0;
    this.bumpFrom(t.parentId, t.projectId, 0, done ? 1 : -1);
    m.tasks.push(cloneTask(t));
    return m;
  }

  /** Leaf: flip it. Branch: tick every leaf under it, or, if already complete, reopen them all. */
  toggle(id: string, now: string): Mutation {
    if (!this.isBranch(id)) return this.setDone(id, !this.mustTask(id).done, now);
    const complete = this.isComplete(id);
    const m = empty();
    for (const leaf of this.leavesOf(id)) if (leaf.done === complete) m.tasks.push(...this.setDone(leaf.id, !complete, now).tasks);
    return m;
  }

  // ───────────── structure: tasks ─────────────
  /** Add a new leaf task. If its parent was a leaf it becomes a branch (and reopens if it was done). */
  addTask(task: Task, now: string): Mutation {
    if (this.tasks.has(task.id)) throw new Error(`addTask: duplicate id ${task.id}`);
    if (!this.projects.has(task.projectId)) throw new Error(`addTask: unknown project ${task.projectId}`);
    if (task.parentId !== null) {
      const par = this.tasks.get(task.parentId);
      if (!par) throw new Error(`addTask: unknown parent ${task.parentId}`);
      if (par.projectId !== task.projectId) throw new Error('addTask: parent is in another project');
    }
    this.assertTaskDepth(task.parentId, 1);
    const t = cloneTask(task);
    t.deletedAt = null;
    if (t.done && !t.completedAt) t.completedAt = now;
    if (!t.done) t.completedAt = null;
    this.tasks.set(t.id, t);
    this.tc.set(t.id, { total: 1, done: t.done ? 1 : 0 });
    const m = empty();
    this.attach(t, { total: 1, done: t.done ? 1 : 0 }, now, m);
    m.tasks.push(cloneTask(t));
    return m;
  }

  /** Remove a task and its whole subtree. Returns tombstones. */
  removeTask(id: string, now: string): Mutation {
    const root = this.mustTask(id);
    const m = empty();
    const sub = { ...this.tc.get(id)! };
    this.detach(root, sub, now, m);
    for (const tid of this.subtreeIds(id)) {
      const t = this.tasks.get(tid)!;
      m.tasks.push({ ...cloneTask(t), deletedAt: now, updatedAt: now });
      this.tasks.delete(tid); this.tc.delete(tid); this.taskKids.delete(tid);
    }
    return m;
  }

  /** Move a task (with its subtree) under `parentId` (null = top level of `projectId`). */
  moveTask(id: string, to: { parentId: string | null; position: string; projectId?: string }, now: string): Mutation {
    const root = this.mustTask(id);
    let projectId = to.projectId ?? root.projectId;
    if (to.parentId !== null) {
      const par = this.mustTask(to.parentId);
      projectId = par.projectId;
      for (let a: Task | undefined = par; a; a = a.parentId ? this.tasks.get(a.parentId) : undefined)
        if (a.id === id) throw new Error('moveTask: cannot move a task into its own subtree');
    } else if (!this.projects.has(projectId)) throw new Error(`moveTask: unknown project ${projectId}`);

    this.assertTaskDepth(to.parentId, this.subtreeHeight(id));
    const m = empty();
    const sub = { ...this.tc.get(id)! };
    const crossProject = projectId !== root.projectId;
    this.detach(root, sub, now, m);
    root.parentId = to.parentId; root.position = to.position; root.updatedAt = now;
    const ids = this.subtreeIds(id);
    if (crossProject) for (const tid of ids) { const t = this.tasks.get(tid)!; t.projectId = projectId; t.updatedAt = now; }
    this.attach(root, sub, now, m);
    for (const tid of crossProject ? ids : [id]) m.tasks.push(cloneTask(this.tasks.get(tid)!));
    return m;
  }

  updateTask(id: string, patch: TaskPatch, now: string): Mutation {
    const t = this.mustTask(id);
    Object.assign(t, patch, patch.tags ? { tags: [...patch.tags] } : {});
    t.updatedAt = now;
    return { tasks: [cloneTask(t)], projects: [], reopened: [] };
  }

  // ───────────── structure: projects ─────────────
  addProject(project: Project): Mutation {
    if (this.projects.has(project.id)) throw new Error(`addProject: duplicate id ${project.id}`);
    if (project.parentId !== null && !this.projects.has(project.parentId)) throw new Error(`addProject: unknown parent ${project.parentId}`);
    this.assertProjectDepth(project.parentId, 1);
    const p = cloneProject(project); p.deletedAt = null;
    this.projects.set(p.id, p);
    this.pc.set(p.id, { total: 0, done: 0 });
    insertSorted(arr(this.projectKids, p.parentId ?? ROOT), p.id, this.projects);
    return { tasks: [], projects: [cloneProject(p)], reopened: [] };
  }

  /** Remove a project, its subprojects and all their tasks. Returns tombstones. */
  removeProject(id: string, now: string): Mutation {
    const p = this.mustProject(id);
    const sub = { ...this.pc.get(id)! };
    remove(this.projectKids.get(p.parentId ?? ROOT), id);
    this.bumpProjects(p.parentId, -sub.total, -sub.done);
    const m = empty();
    for (const pid of this.projectSubtreeIds(id)) {
      for (const tid of [...this.tasks.values()].filter(t => t.projectId === pid).map(t => t.id)) {
        m.tasks.push({ ...cloneTask(this.tasks.get(tid)!), deletedAt: now, updatedAt: now });
        this.tasks.delete(tid); this.tc.delete(tid); this.taskKids.delete(tid);
      }
      const q = this.projects.get(pid)!;
      m.projects.push({ ...cloneProject(q), deletedAt: now, updatedAt: now });
      this.projects.delete(pid); this.pc.delete(pid); this.projectKids.delete(pid); this.projectRoots.delete(pid);
    }
    return m;
  }

  moveProject(id: string, to: { parentId: string | null; position: string }, now: string): Mutation {
    const p = this.mustProject(id);
    if (to.parentId !== null) {
      this.mustProject(to.parentId);
      for (let a = this.projects.get(to.parentId); a; a = a.parentId ? this.projects.get(a.parentId) : undefined)
        if (a.id === id) throw new Error('moveProject: cannot move a project into its own subtree');
    }
    this.assertProjectDepth(to.parentId, this.projectSubtreeHeight(id));
    const sub = { ...this.pc.get(id)! };
    remove(this.projectKids.get(p.parentId ?? ROOT), id);
    this.bumpProjects(p.parentId, -sub.total, -sub.done);
    p.parentId = to.parentId; p.position = to.position; p.updatedAt = now;
    insertSorted(arr(this.projectKids, p.parentId ?? ROOT), id, this.projects);
    this.bumpProjects(p.parentId, sub.total, sub.done);
    return { tasks: [], projects: [cloneProject(p)], reopened: [] };
  }

  updateProject(id: string, patch: ProjectPatch, now: string): Mutation {
    const p = this.mustProject(id);
    Object.assign(p, patch);
    p.updatedAt = now;
    return { tasks: [], projects: [cloneProject(p)], reopened: [] };
  }

  // ───────────── integrity ─────────────
  /** Recompute every counter from scratch (iterative; throws on cycles or unreachable nodes). */
  recompute(): void {
    const { tc, pc } = this.computeCounts();
    this.tc = tc; this.pc = pc;
  }
  /** Compare incremental counters with a fresh recompute. Empty array = consistent. */
  verify(): string[] {
    const { tc, pc } = this.computeCounts();
    const bad: string[] = [];
    for (const [id, c] of tc) { const x = this.tc.get(id); if (!x || x.total !== c.total || x.done !== c.done) bad.push(`task ${id}: have ${x ? `${x.done}/${x.total}` : 'none'}, want ${c.done}/${c.total}`); }
    for (const [id, c] of pc) { const x = this.pc.get(id); if (!x || x.total !== c.total || x.done !== c.done) bad.push(`project ${id}: have ${x ? `${x.done}/${x.total}` : 'none'}, want ${c.done}/${c.total}`); }
    if (this.tc.size !== tc.size) bad.push(`task counter count ${this.tc.size} != ${tc.size}`);
    if (this.pc.size !== pc.size) bad.push(`project counter count ${this.pc.size} != ${pc.size}`);
    for (const [tid, kids] of this.taskKids) if (kids.length === 0 && this.tasks.has(tid)) { /* empty lists are fine */ }
    return bad;
  }
  snapshot(): { projects: Project[]; tasks: Task[] } { return { projects: this.allProjects(), tasks: this.allTasks() }; }

  // ───────────── internals ─────────────
  private computeCounts(): { tc: Map<string, Counts>; pc: Map<string, Counts> } {
    const tc = new Map<string, Counts>();
    const order: string[] = [];
    const stack: string[] = [];
    for (const roots of this.projectRoots.values()) stack.push(...roots);
    while (stack.length) {
      const id = stack.pop()!;
      order.push(id);
      const kids = this.taskKids.get(id);
      if (kids) stack.push(...kids);
    }
    if (order.length !== this.tasks.size) throw new IntegrityError('tasks form a cycle or are unreachable from a project');
    for (let i = order.length - 1; i >= 0; i--) {
      const id = order[i]!;
      const kids = this.taskKids.get(id);
      if (!kids?.length) tc.set(id, { total: 1, done: this.tasks.get(id)!.done ? 1 : 0 });
      else { const c = { total: 0, done: 0 }; for (const k of kids) { const kc = tc.get(k)!; c.total += kc.total; c.done += kc.done; } tc.set(id, c); }
    }
    const pc = new Map<string, Counts>();
    const porder: string[] = [];
    const pstack = [...(this.projectKids.get(ROOT) ?? [])];
    while (pstack.length) { const id = pstack.pop()!; porder.push(id); const k = this.projectKids.get(id); if (k) pstack.push(...k); }
    if (porder.length !== this.projects.size) throw new IntegrityError('projects form a cycle or are unreachable');
    for (let i = porder.length - 1; i >= 0; i--) {
      const id = porder[i]!;
      const c = { total: 0, done: 0 };
      for (const r of this.projectRoots.get(id) ?? []) { const x = tc.get(r)!; c.total += x.total; c.done += x.done; }
      for (const s of this.projectKids.get(id) ?? []) { const x = pc.get(s)!; c.total += x.total; c.done += x.done; }
      pc.set(id, c);
    }
    return { tc, pc };
  }

  /** Add a delta to a task and all its ancestors, then to the project chain. */
  private bumpFrom(taskId: string | null, projectId: string, dt: number, dd: number): void {
    if (dt === 0 && dd === 0) return;
    for (let id = taskId; id; id = this.tasks.get(id)!.parentId) { const c = this.tc.get(id)!; c.total += dt; c.done += dd; }
    this.bumpProjects(projectId, dt, dd);
  }
  private bumpProjects(projectId: string | null, dt: number, dd: number): void {
    if (dt === 0 && dd === 0) return;
    for (let id = projectId; id; id = this.projects.get(id)!.parentId) { const c = this.pc.get(id)!; c.total += dt; c.done += dd; }
  }

  /** `root` is already in `tasks` with its new parentId/projectId/position; link it into its sibling list and update counters. */
  private attach(root: Task, sub: Counts, now: string, m: Mutation): void {
    if (root.parentId === null) {
      insertSorted(arr(this.projectRoots, root.projectId), root.id, this.tasks);
      this.bumpFrom(null, root.projectId, sub.total, sub.done);
      return;
    }
    const par = this.tasks.get(root.parentId)!;
    const list = arr(this.taskKids, par.id);
    let dt = sub.total, dd = sub.done;
    if (list.length === 0) {                      // parent was a leaf: its own tick is replaced by its child's state
      const old = this.tc.get(par.id)!;
      dt -= old.total; dd -= old.done;
      if (par.done) m.reopened.push(par.id);
      par.done = false; par.completedAt = null; par.updatedAt = now;
      m.tasks.push(cloneTask(par));
    }
    insertSorted(list, root.id, this.tasks);
    this.bumpFrom(par.id, par.projectId, dt, dd);
  }

  /** Unlink `root` from its sibling list and update counters. Must run before parentId/projectId change. */
  private detach(root: Task, sub: Counts, _now: string, _m: Mutation): void {
    if (root.parentId === null) {
      remove(this.projectRoots.get(root.projectId), root.id);
      this.bumpFrom(null, root.projectId, -sub.total, -sub.done);
      return;
    }
    const par = this.tasks.get(root.parentId)!;
    const list = this.taskKids.get(par.id)!;
    remove(list, root.id);
    if (list.length === 0) {                      // parent lost its last child: it is a leaf again, not done
      const old = this.tc.get(par.id)!;
      this.bumpFrom(par.id, par.projectId, 1 - old.total, 0 - old.done);
    } else this.bumpFrom(par.id, par.projectId, -sub.total, -sub.done);
  }

  /** Depth of a task: top-level = 1. */
  private taskDepth(id: string): number { let d = 0; for (let t = this.tasks.get(id); t; t = t.parentId ? this.tasks.get(t.parentId) : undefined) d++; return d; }
  private subtreeHeight(id: string): number {
    let max = 1; const stack: Array<[string, number]> = [[id, 1]];
    while (stack.length) { const [x, h] = stack.pop()!; if (h > max) max = h; for (const k of this.taskKids.get(x) ?? []) stack.push([k, h + 1]); }
    return max;
  }
  private projectSubtreeHeight(id: string): number {
    let max = 1; const stack: Array<[string, number]> = [[id, 1]];
    while (stack.length) { const [x, h] = stack.pop()!; if (h > max) max = h; for (const k of this.projectKids.get(x) ?? []) stack.push([k, h + 1]); }
    return max;
  }
  /** `height` = levels in the subtree being attached under `parentId`. */
  private assertTaskDepth(parentId: string | null, height: number): void {
    const depth = (parentId ? this.taskDepth(parentId) : 0) + height;
    if (depth > LIMITS.taskDepthError) throw new Error(`tasks can be nested at most ${LIMITS.taskDepthError} levels deep`);
  }
  private assertProjectDepth(parentId: string | null, height: number): void {
    let d = 0; for (let p = parentId ? this.projects.get(parentId) : undefined; p; p = p.parentId ? this.projects.get(p.parentId) : undefined) d++;
    if (d + height > LIMITS.projectDepthError) throw new Error(`projects can be nested at most ${LIMITS.projectDepthError} levels deep`);
  }
  private subtreeIds(id: string): string[] {
    const out: string[] = [];
    const stack = [id];
    while (stack.length) { const x = stack.pop()!; out.push(x); const k = this.taskKids.get(x); if (k) stack.push(...k); }
    return out;
  }
  private projectSubtreeIds(id: string): string[] {
    const out: string[] = [];
    const stack = [id];
    while (stack.length) { const x = stack.pop()!; out.push(x); const k = this.projectKids.get(x); if (k) stack.push(...k); }
    return out;
  }
  private mustTask(id: string): Task { const t = this.tasks.get(id); if (!t) throw new Error(`unknown task ${id}`); return t; }
  private mustProject(id: string): Project { const p = this.projects.get(id); if (!p) throw new Error(`unknown project ${id}`); return p; }
  private must<V>(map: Map<string, V>, id: string, what: string): V { const v = map.get(id); if (!v) throw new Error(`unknown ${what} ${id}`); return v; }
}

function push(map: Map<string, string[]>, key: string, id: string): void { (map.get(key) ?? map.set(key, []).get(key)!).push(id); }
function arr(map: Map<string, string[]>, key: string): string[] { return map.get(key) ?? map.set(key, []).get(key)!; }
function remove(list: string[] | undefined, id: string): void { if (!list) return; const i = list.indexOf(id); if (i >= 0) list.splice(i, 1); }
