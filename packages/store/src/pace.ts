import {
  exportProjects, newId as defaultNewId, parseProjectFile, positionBetween, positionsBetween, Workspace,
  type ImportResult, type Mutation, type Project, type ProjectPatch, type Task, type TaskPatch,
} from '@pace/core';
import type { LocalStore } from '@pace/sync';

export class ValidationError extends Error { constructor(message: string) { super(message); this.name = 'ValidationError'; } }

export interface PaceOptions {
  store: LocalStore;
  /** How edits are saved. Defaults to `store.commit`. Pass `syncEngine.record` to also queue them for upload (it calls commit itself). */
  record?: (m: Mutation) => Promise<void>;
  now?: () => string;
  newId?: () => string;
  onPersistError?: (e: unknown) => void;
  /** how long to wait before retrying a save that failed (default 3000 ms) */
  retryMs?: number;
  /** called after an edit has been written to the store (the sync controller uses it to schedule an upload) */
  onSaved?: () => void;
  /** consecutive edits with the same coalesce key within this many ms merge into one undo step */
  coalesceMs?: number;
}

interface Snapshot { projects: Map<string, Project | null>; tasks: Map<string, Task | null> }
interface Entry { label: string; before: Snapshot; after: Snapshot; key?: string; at: number }
const emptySnap = (): Snapshot => ({ projects: new Map(), tasks: new Map() });

/**
 * The app's model. Owns the Workspace (the in-memory tree with progress counters), saves every change to the
 * LocalStore in the background, and keeps an undo/redo history. UIs subscribe and re-render when `getVersion()` changes.
 *
 * Undo and redo are ordinary forward edits (entities are restored with a fresh `updatedAt`), so they sync like any other change.
 * All text limits match the database, so a UI can never create a row the server would refuse.
 */
export class Pace {
  private ws: Workspace;
  private readonly known = { projects: new Map<string, Project>(), tasks: new Map<string, Task>() };   // every entity incl. tombstones
  private version = 0;
  private readonly subs = new Set<() => void>();
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  private queue: Promise<void> = Promise.resolve();
  /** edits not yet written to the store, oldest first. Kept (and retried) if a save fails, so a hiccup never loses work. */
  private unsaved: Mutation[] = [];
  private failing = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly o: Required<Pick<PaceOptions, 'now' | 'newId' | 'coalesceMs'>> & PaceOptions;

  private constructor(o: PaceOptions, ws: Workspace) {
    this.o = { now: () => new Date().toISOString(), newId: defaultNewId, coalesceMs: 1500, ...o };
    this.ws = ws;
  }

  static async open(o: PaceOptions): Promise<Pace> {
    const t = new Pace(o, Workspace.from([], []));
    await t.reload(false);
    return t;
  }

  // ───────────── subscription ─────────────
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  getVersion = (): number => this.version;
  private bump() { this.version++; for (const f of this.subs) f(); }
  /** Resolves when everything edited so far has been saved. */
  flush(): Promise<void> { return this.queue; }
  /** The live tree. Treat as read-only: change it through Pace's commands so history and saving stay correct. */
  get workspace(): Workspace { return this.ws; }

  /** Re-read everything from the store (e.g. after a sync pull changed it). Clears undo history, which could now be stale. */
  async reload(clearHistory = true): Promise<void> {
    const all = await this.o.store.loadAll();
    this.known.projects = new Map(all.projects.map(p => [p.id, p]));
    this.known.tasks = new Map(all.tasks.map(t => [t.id, t]));
    this.ws = Workspace.from(all.projects, all.tasks);
    if (clearHistory) { this.undoStack = []; this.redoStack = []; }
    this.bump();
  }

  // ───────────── reads ─────────────
  /** All live projects in tree order, with their depth (parents before children). */
  projectList(): Array<{ project: Project; depth: number }> {
    const out: Array<{ project: Project; depth: number }> = [];
    const walk = (parent: string | null, depth: number) => { for (const p of this.ws.subprojects(parent)) { out.push({ project: p, depth }); walk(p.id, depth + 1); } };
    walk(null, 0);
    return out;
  }
  projectPath(id: string): Project[] {
    const out: Project[] = [];
    for (let p = this.ws.getProject(id); p; p = p.parentId ? this.ws.getProject(p.parentId) : undefined) out.unshift(p);
    return out;
  }
  ownerOf(taskId: string): Project | undefined { const t = this.ws.getTask(taskId); return t && this.ws.getProject(t.projectId); }

  exportProject(id: string): string { return JSON.stringify(exportProjects(this.ws, [id]), null, 2); }
  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }
  undoLabel(): string | null { return this.undoStack.at(-1)?.label ?? null; }
  redoLabel(): string | null { return this.redoStack.at(-1)?.label ?? null; }

  // ───────────── project commands ─────────────
  createProject(o: { name: string; shortDescription?: string; longDescription?: string; color?: string | null; priority?: Project['priority']; dueDate?: string | null; parentId?: string | null }): Project {
    const now = this.o.now();
    const parentId = o.parentId ?? null;
    const sibs = this.ws.subprojects(parentId);
    const p: Project = {
      id: this.o.newId(), parentId, position: positionBetween(sibs.at(-1)?.position ?? null, null),
      name: this.text(o.name, 120, 'Project name', true), shortDescription: this.text(o.shortDescription ?? '', 200, 'Short description'),
      longDescription: this.text(o.longDescription ?? '', 20000, 'Long description'), status: 'active', color: this.color(o.color ?? null), priority: this.priority(o.priority ?? 0),
      dueDate: this.date(o.dueDate ?? null), createdAt: now, updatedAt: now, deletedAt: null,
    };
    this.commit('New project', ws => ws.addProject(p));
    return p;
  }
  updateProject(id: string, patch: ProjectPatch, coalesce?: string): void {
    const clean: ProjectPatch = { ...patch };
    if (patch.status !== undefined && !['active', 'paused', 'archived'].includes(patch.status)) throw new ValidationError('Status must be active, paused or archived');
    if (patch.name !== undefined) clean.name = this.text(patch.name, 120, 'Project name', true);
    if (patch.shortDescription !== undefined) clean.shortDescription = this.text(patch.shortDescription, 200, 'Short description');
    if (patch.longDescription !== undefined) clean.longDescription = this.text(patch.longDescription, 20000, 'Long description');
    if (patch.color !== undefined) clean.color = this.color(patch.color);
    if (patch.priority !== undefined) clean.priority = this.priority(patch.priority);
    if (patch.dueDate !== undefined) clean.dueDate = this.date(patch.dueDate);
    this.commit('Edit project', ws => ws.updateProject(id, clean, this.o.now()), coalesce && `${coalesce}:${id}`);
  }
  /** Move a project under another project (null = top level), as its last child. */
  moveProject(id: string, parentId: string | null): boolean {
    const p = this.ws.getProject(id); if (!p || p.parentId === parentId) return false;
    const sibs = this.ws.subprojects(parentId).filter(x => x.id !== id);
    this.commit('Move project', ws => ws.moveProject(id, { parentId, position: positionBetween(sibs.at(-1)?.position ?? null, null) }, this.o.now()));
    return true;
  }
  deleteProject(id: string): void { this.commit('Delete project', ws => ws.removeProject(id, this.o.now())); }

  // ───────────── task commands ─────────────
  /** Add a task as a child of `parentId` (null = top level) right after sibling `afterId` (null = first; undefined = last). */
  addTask(o: { projectId: string; parentId?: string | null; afterId?: string | null; title: string } & TaskPatch): Task {
    const now = this.o.now();
    const parentId = o.parentId ?? null;
    const sibs = this.tidy(parentId ? this.ws.childTasks(parentId) : this.ws.rootTasks(o.projectId));
    const i = o.afterId === undefined ? sibs.length - 1 : o.afterId === null ? -1 : sibs.findIndex(s => s.id === o.afterId);
    const t: Task = {
      id: this.o.newId(), projectId: o.projectId, parentId, position: positionBetween(sibs[i]?.position ?? null, sibs[i + 1]?.position ?? null),
      title: this.text(o.title, 200, 'Title', true), shortDescription: this.text(o.shortDescription ?? '', 200, 'Short description'),
      description: this.text(o.description ?? '', 10000, 'Description'), done: false, completedAt: null, dueDate: this.date(o.dueDate ?? null),
      priority: o.priority ?? 0, tags: this.tags(o.tags ?? []), collapsed: false, createdAt: now, updatedAt: now, deletedAt: null,
    };
    this.commit('Add task', ws => ws.addTask(t, now));
    return t;
  }
  updateTask(id: string, patch: TaskPatch, coalesce?: string): void {
    const clean: TaskPatch = { ...patch };
    if (patch.title !== undefined) clean.title = this.text(patch.title, 200, 'Title', true);
    if (patch.shortDescription !== undefined) clean.shortDescription = this.text(patch.shortDescription, 200, 'Short description');
    if (patch.description !== undefined) clean.description = this.text(patch.description, 10000, 'Description');
    if (patch.dueDate !== undefined) clean.dueDate = this.date(patch.dueDate);
    if (patch.tags !== undefined) clean.tags = this.tags(patch.tags);
    this.commit('Edit task', ws => ws.updateTask(id, clean, this.o.now()), coalesce && `${coalesce}:${id}`);
  }
  /** Tick a leaf, or tick / reopen a whole branch. Returns how many leaves changed and whether it was a reopen. */
  toggle(id: string): { changed: number; reopened: boolean } {
    const wasComplete = this.ws.isBranch(id) && this.ws.isComplete(id);
    const wasDone = !this.ws.isBranch(id) && !!this.ws.getTask(id)?.done;
    const m = this.commit(wasComplete ? 'Reopen tasks' : 'Tick tasks', ws => ws.toggle(id, this.o.now()));
    return { changed: m.tasks.length, reopened: wasComplete || wasDone };
  }
  /** Make the task the last child of the sibling above it. */
  indent(id: string): boolean {
    const t = this.ws.getTask(id); if (!t) return false;
    const sibs = this.siblings(t); const i = sibs.findIndex(s => s.id === id);
    if (i <= 0) return false;
    const newParent = sibs[i - 1]!;
    const kids = this.ws.childTasks(newParent.id);
    this.commit('Indent', ws => ws.moveTask(id, { parentId: newParent.id, position: positionBetween(kids.at(-1)?.position ?? null, null) }, this.o.now()));
    return true;
  }
  /** Make the task a sibling right after its parent. `limitId` (the zoomed-in task) cannot be left. */
  outdent(id: string, limitId: string | null = null): boolean {
    const t = this.ws.getTask(id); if (!t || !t.parentId || t.parentId === limitId) return false;
    const parent = this.ws.getTask(t.parentId)!;
    const uncles = this.tidy(this.siblings(parent)); const j = uncles.findIndex(s => s.id === parent.id);
    this.commit('Outdent', ws => ws.moveTask(id, { parentId: parent.parentId, position: positionBetween(uncles[j]!.position, uncles[j + 1]?.position ?? null) }, this.o.now()));
    return true;
  }
  /** Swap with the previous (-1) or next (+1) sibling. */
  move(id: string, dir: -1 | 1): boolean {
    const t = this.ws.getTask(id); if (!t) return false;
    const sibs = this.tidy(this.siblings(t)); const i = sibs.findIndex(s => s.id === id); const j = i + dir;
    if (i < 0 || j < 0 || j >= sibs.length) return false;
    const position = dir < 0 ? positionBetween(sibs[j - 1]?.position ?? null, sibs[j]!.position) : positionBetween(sibs[j]!.position, sibs[j + 1]?.position ?? null);
    this.commit('Move', ws => ws.moveTask(id, { parentId: t.parentId, position }, this.o.now()));
    return true;
  }
  /**
   * Move a task anywhere in its project (drag and drop uses this).
   * `afterId`: null = first child, undefined = last child, otherwise right after that sibling.
   * Returns false when the task would end up exactly where it already is.
   */
  moveTaskTo(id: string, to: { parentId: string | null; afterId?: string | null }): boolean {
    const t = this.ws.getTask(id); if (!t) return false;
    const sibs = this.tidy(to.parentId ? this.ws.childTasks(to.parentId) : this.ws.rootTasks(t.projectId)).filter(s => s.id !== id);
    const i = to.afterId === undefined ? sibs.length - 1 : to.afterId === null ? -1 : sibs.findIndex(s => s.id === to.afterId);
    if (to.afterId && i < 0) throw new ValidationError('That drop position is no longer valid');
    const before = (t.parentId === to.parentId ? this.siblings(t) : []).map(s => s.id);
    const order = sibs.map(s => s.id); order.splice(i + 1, 0, id);
    if (before.length && before.join() === order.join()) return false;
    const position = positionBetween(sibs[i]?.position ?? null, sibs[i + 1]?.position ?? null);
    this.commit('Move', ws => ws.moveTask(id, { parentId: to.parentId, position }, this.o.now()));
    return true;
  }

  /** Delete a task and everything under it. Returns how many tasks were INSIDE it (0 for a plain task). */
  deleteTask(id: string): number {
    let inside = -1;
    for (const stack = [id]; stack.length;) { const x = stack.pop()!; inside++; for (const k of this.ws.childTasks(x)) stack.push(k.id); }
    this.commit('Delete task', ws => ws.removeTask(id, this.o.now()));
    return inside;
  }
  /** UI state that is saved with the task. Not an undo step. */
  setCollapsed(id: string, collapsed: boolean): void {
    if (this.ws.getTask(id)?.collapsed === collapsed) return;
    const m = this.ws.updateTask(id, { collapsed }, this.o.now());
    this.absorb(m, 'Collapse', undefined, false);
  }

  // ───────────── import ─────────────
  /** Validate and, if valid, add the file's projects as ONE undoable step. Returns the validation result either way. */
  importJson(text: string, o: { parentProjectId?: string | null } = {}): ImportResult {
    const sibs = this.ws.subprojects(o.parentProjectId ?? null);
    const r = parseProjectFile(text, { newId: this.o.newId, now: this.o.now(), parentProjectId: o.parentProjectId ?? null, afterPosition: sibs.at(-1)?.position ?? null });
    if (!r.ok || !r.data) return r;
    const live = this.ws.snapshot();
    const next = Workspace.from([...live.projects, ...r.data.projects], [...live.tasks, ...r.data.tasks]);
    this.ws = next;
    this.absorb({ projects: r.data.projects, tasks: r.data.tasks, reopened: [] }, 'Import', undefined, true);
    return r;
  }

  // ───────────── history ─────────────
  undo(): string | null {
    const e = this.undoStack.pop(); if (!e) return null;
    this.restore(e.before);
    this.redoStack.push(e);
    return e.label;
  }
  redo(): string | null {
    const e = this.redoStack.pop(); if (!e) return null;
    this.restore(e.after);
    this.undoStack.push(e);
    return e.label;
  }

  // ───────────── internals ─────────────
  private siblings(t: Task): Task[] { return t.parentId ? this.ws.childTasks(t.parentId) : this.ws.rootTasks(t.projectId); }

  /**
   * Two devices that insert at the same spot while offline compute the same ordering key, and no key exists "between"
   * two equal keys. If any siblings share a key, give every sibling a fresh evenly spaced key (same order) first.
   * Saved and synced like any edit, but it is not an undo step: it changes no order and no content.
   */
  private tidy(sibs: Task[]): Task[] {
    if (!sibs.some((s, i) => i > 0 && s.position === sibs[i - 1]!.position)) return sibs;
    const keys = positionsBetween(null, null, sibs.length), now = this.o.now();
    const merged: Mutation = { projects: [], tasks: [], reopened: [] };
    sibs.forEach((s, i) => { const m = this.ws.moveTask(s.id, { parentId: s.parentId, position: keys[i]! }, now); merged.tasks.push(...m.tasks); });
    this.absorb(merged, 'Re-key siblings', undefined, false);
    const first = sibs[0]!;
    return first.parentId ? this.ws.childTasks(first.parentId) : this.ws.rootTasks(first.projectId);
  }

  private commit(label: string, fn: (ws: Workspace) => Mutation, key?: string): Mutation {
    const m = fn(this.ws);                  // throws before anything changes if the command is illegal
    this.absorb(m, label, key, true);
    return m;
  }

  /** Record a mutation: update the known entities, history, and persistence. */
  private absorb(m: Mutation, label: string, key: string | undefined, history: boolean): void {
    const before = emptySnap(), after = emptySnap();
    for (const p of m.projects) { if (!before.projects.has(p.id)) before.projects.set(p.id, liveOrNull(this.known.projects.get(p.id))); after.projects.set(p.id, p.deletedAt ? null : p); this.known.projects.set(p.id, p); }
    for (const t of m.tasks) { if (!before.tasks.has(t.id)) before.tasks.set(t.id, liveOrNull(this.known.tasks.get(t.id))); after.tasks.set(t.id, t.deletedAt ? null : t); this.known.tasks.set(t.id, t); }
    if (history) {
      const at = Date.now(), last = this.undoStack.at(-1);
      if (key && last?.key === key && at - last.at < this.o.coalesceMs && this.redoStack.length === 0) { last.after = after; last.at = at; }   // keep the ORIGINAL before-state
      else { this.undoStack.push({ label, before, after, key, at }); if (this.undoStack.length > 200) this.undoStack.shift(); }
      this.redoStack = [];
    }
    this.persist(m);
    this.bump();
  }

  /** Put the given states back (null = did not exist / delete it), as a new forward edit. */
  private restore(snap: Snapshot): void {
    const now = this.o.now();
    const projects: Project[] = [], tasks: Task[] = [];
    for (const [id, target] of snap.projects) {
      const cur = this.known.projects.get(id);
      const next = target ? { ...target, updatedAt: now, deletedAt: null } : cur && !cur.deletedAt ? { ...cur, updatedAt: now, deletedAt: now } : null;
      if (next) { projects.push(next); this.known.projects.set(id, next); }
    }
    for (const [id, target] of snap.tasks) {
      const cur = this.known.tasks.get(id);
      const next = target ? { ...target, tags: [...target.tags], updatedAt: now, deletedAt: null } : cur && !cur.deletedAt ? { ...cur, updatedAt: now, deletedAt: now } : null;
      if (next) { tasks.push(next); this.known.tasks.set(id, next); }
    }
    this.ws = Workspace.from([...this.known.projects.values()], [...this.known.tasks.values()]);
    this.persist({ projects, tasks, reopened: [] });
    this.bump();
  }

  private persist(m: Mutation): void {
    if (!m.projects.length && !m.tasks.length) return;
    this.unsaved.push(m);
    this.drain();
  }

  /** Write unsaved edits in order. On failure stop, keep them, tell the app once, and try again shortly. */
  private drain(): void {
    this.queue = this.queue.then(async () => {
      const record = this.o.record ?? (async (x: Mutation) => { await this.o.store.commit(x.projects, x.tasks); });
      while (this.unsaved.length) {
        try { await record(this.unsaved[0]!); }
        catch (e) {
          if (!this.failing) { this.failing = true; this.o.onPersistError?.(e); }   // once per streak, not every retry
          if (!this.retryTimer) this.retryTimer = setTimeout(() => { this.retryTimer = null; this.drain(); }, this.o.retryMs ?? 3000);
          return;
        }
        this.unsaved.shift(); this.failing = false;
        this.o.onSaved?.();
      }
    });
  }
  /** True while some edit is not yet safely written (the app asks the browser to warn before closing the tab). */
  hasUnsaved(): boolean { return this.unsaved.length > 0; }

  /** Everything, as one backup file: every top-level project with its subprojects and tasks, paused and archived included. */
  exportAll(): string {
    const ids = this.ws.subprojects(null).map(p => p.id);
    if (!ids.length) throw new ValidationError('There is nothing to back up yet');      // an empty file would not import again
    return JSON.stringify(exportProjects(this.ws, ids), null, 2);
  }

  private text(v: string, max: number, what: string, required = false): string {
    if (required && v.trim() === '') throw new ValidationError(`${what} can't be empty`);
    if (v.length > max) throw new ValidationError(`${what} is too long (${v.length} of ${max} characters)`);
    return v;
  }
  private date(v: string | null): string | null {
    if (v === null || v === '') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new ValidationError('Dates must look like 2027-03-31');
    return v;
  }
  private priority(v: number): Project['priority'] {
    if (!Number.isInteger(v) || v < 0 || v > 3) throw new ValidationError('Priority must be none, low, medium or high');
    return v as Project['priority'];
  }
  private color(v: string | null): string | null {
    if (v === null) return null;
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) throw new ValidationError('Colour must look like #2F5BEA');
    return v;
  }
  private tags(v: string[]): string[] {
    const t = [...new Set(v.map(x => x.trim()).filter(Boolean))];
    if (t.length > 20 || t.some(x => x.length > 40)) throw new ValidationError('At most 20 tags of up to 40 characters');
    return t;
  }
}

const liveOrNull = <T extends { deletedAt: string | null }>(x: T | undefined): T | null => (x && !x.deletedAt ? x : null);
