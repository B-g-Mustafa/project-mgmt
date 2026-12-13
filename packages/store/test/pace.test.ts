import { Workspace } from '@pace/core';
import { MemoryStore } from '@pace/sync';
import { describe, expect, it, vi } from 'vitest';
import { Pace, ValidationError } from '../src';

const T0 = Date.parse('2026-12-10T10:00:00.000Z');
async function make(o: { store?: MemoryStore; record?: (m: never) => Promise<void> } = {}) {
  let n = 0, id = 0;
  const store = o.store ?? new MemoryStore();
  const pace = await Pace.open({ store, now: () => new Date(T0 + ++n * 1000).toISOString(), newId: () => `id${String(++id).padStart(3, '0')}`, coalesceMs: 60_000, ...(o.record ? { record: o.record as never } : {}) });
  return { pace, store };
}
const titles = (t: Pace, project: string, parent: string | null = null): string[] => (parent ? t.workspace.childTasks(parent) : t.workspace.rootTasks(project)).map(x => x.title);
const tree = (t: Pace, project: string): unknown => { const walk = (ts: ReturnType<Workspace['rootTasks']>): unknown[] => ts.map(x => { const k = t.workspace.childTasks(x.id); return k.length ? { [x.title]: walk(k) } : x.title; }); return walk(t.workspace.rootTasks(project)); };
const counts = (t: Pace, p: string) => t.workspace.projectCounts(p);

describe('projects', () => {
  it('creates, validates, nests and counts', async () => {
    const { pace } = await make();
    const a = pace.createProject({ name: 'A' });
    const b = pace.createProject({ name: 'B', parentId: a.id, color: '#257de0', priority: 0, dueDate: '2027-01-01' });
    expect(pace.projectList().map(x => [x.project.name, x.depth])).toEqual([['A', 0], ['B', 1]]);
    expect(pace.projectPath(b.id).map(p => p.name)).toEqual(['A', 'B']);
    expect(() => pace.createProject({ name: '  ' })).toThrow(ValidationError);
    expect(() => pace.createProject({ name: 'x'.repeat(121) })).toThrow(/too long/);
    expect(() => pace.createProject({ name: 'ok', color: 'blue' })).toThrow(/Colour/);
    expect(() => pace.createProject({ name: 'ok', dueDate: '31/12/2027' })).toThrow(/Dates/);
    expect(pace.projectList()).toHaveLength(2);                                  // failed commands changed nothing
  });

  it('sibling projects keep creation order', async () => {
    const { pace } = await make();
    for (const n of ['one', 'two', 'three']) pace.createProject({ name: n });
    expect(pace.projectList().map(x => x.project.name)).toEqual(['one', 'two', 'three']);
  });

  it('edits and deletes (with subprojects and tasks), all undoable', async () => {
    const { pace } = await make();
    const a = pace.createProject({ name: 'A' }); const b = pace.createProject({ name: 'B', parentId: a.id });
    pace.addTask({ projectId: b.id, title: 'x' });
    pace.updateProject(a.id, { name: 'A2' });
    expect(pace.workspace.getProject(a.id)!.name).toBe('A2');
    pace.deleteProject(a.id);
    expect(pace.projectList()).toEqual([]);
    pace.undo();
    expect(pace.projectList().map(x => x.project.name)).toEqual(['A2', 'B']);
    expect(counts(pace, a.id)).toEqual({ done: 0, total: 1 });
    expect(pace.workspace.verify()).toEqual([]);
  });
});

describe('tasks', () => {
  async function seeded() {
    const m = await make(); const p = m.pace.createProject({ name: 'P' });
    const ids: Record<string, string> = {};
    for (const n of ['a', 'b', 'c']) ids[n] = m.pace.addTask({ projectId: p.id, title: n }).id;
    return { ...m, p, ids };
  }

  it('adds at the end, first, and after a given sibling', async () => {
    const { pace, p, ids } = await seeded();
    pace.addTask({ projectId: p.id, title: 'first', afterId: null });
    pace.addTask({ projectId: p.id, title: 'after-a', afterId: ids.a });
    pace.addTask({ projectId: p.id, title: 'last' });
    expect(titles(pace, p.id)).toEqual(['first', 'a', 'after-a', 'b', 'c', 'last']);
  });

  it('validates titles and limits', async () => {
    const { pace, p } = await seeded();
    expect(() => pace.addTask({ projectId: p.id, title: '' })).toThrow(/empty/);
    expect(() => pace.addTask({ projectId: p.id, title: 'x'.repeat(201) })).toThrow(/too long/);
    expect(() => pace.updateTask(pace.workspace.rootTasks(p.id)[0]!.id, { title: '  ' })).toThrow(ValidationError);
    expect(() => pace.updateTask(pace.workspace.rootTasks(p.id)[0]!.id, { tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).toThrow(/tags/);
    expect(titles(pace, p.id)).toEqual(['a', 'b', 'c']);
  });

  it('indent / outdent / move build and reshape the tree', async () => {
    const { pace, p, ids } = await seeded();
    expect(pace.indent(ids.a!)).toBe(false);                                // nothing above it
    expect(pace.indent(ids.b!)).toBe(true);                                 // b under a
    expect(pace.indent(ids.c!)).toBe(true);                                 // c under a, after b
    expect(tree(pace, p.id)).toEqual([{ a: ['b', 'c'] }]);
    expect(pace.move(ids.c!, -1)).toBe(true);
    expect(tree(pace, p.id)).toEqual([{ a: ['c', 'b'] }]);
    expect(pace.move(ids.c!, -1)).toBe(false);
    expect(pace.outdent(ids.b!)).toBe(true);                                // b becomes a sibling right after a
    expect(tree(pace, p.id)).toEqual([{ a: ['c'] }, 'b']);
    expect(pace.outdent(ids.b!)).toBe(false);                               // already top level
    expect(pace.outdent(ids.c!, ids.a!)).toBe(false);                       // cannot leave the zoomed-in task
    expect(pace.workspace.verify()).toEqual([]);
  });

  it('outdent puts the task directly after its parent, ahead of the parent’s later siblings', async () => {
    const { pace, p, ids } = await seeded();
    pace.indent(ids.b!);                                                    // a > b ; c
    pace.outdent(ids.b!);
    expect(titles(pace, p.id)).toEqual(['a', 'b', 'c']);
  });

  it('ticking rolls progress up; ticking a group ticks all and toggling again reopens', async () => {
    const { pace, p, ids } = await seeded();
    pace.indent(ids.b!); pace.indent(ids.c!);                              // a > b, c
    expect(counts(pace, p.id)).toEqual({ done: 0, total: 2 });
    expect(pace.toggle(ids.b!)).toEqual({ changed: 1, reopened: false });
    expect(counts(pace, p.id)).toEqual({ done: 1, total: 2 });
    expect(pace.toggle(ids.a!)).toEqual({ changed: 1, reopened: false });   // only c was open
    expect(pace.workspace.isComplete(ids.a!)).toBe(true);
    expect(pace.toggle(ids.a!)).toEqual({ changed: 2, reopened: true });
    expect(counts(pace, p.id)).toEqual({ done: 0, total: 2 });
  });

  it('adding a subtask to a done task reopens it', async () => {
    const { pace, p, ids } = await seeded();
    pace.toggle(ids.a!);
    pace.addTask({ projectId: p.id, parentId: ids.a, title: 'follow-up' });
    expect(pace.workspace.isComplete(ids.a!)).toBe(false);
    expect(counts(pace, p.id)).toEqual({ done: 0, total: 3 });
  });

  it('refuses nesting deeper than 64 levels and leaves the tree untouched', async () => {
    const { pace, p } = await seeded();
    let parent: string | null = null;
    for (let i = 0; i < 64; i++) parent = pace.addTask({ projectId: p.id, parentId: parent, title: `d${i}` }).id;
    expect(() => pace.addTask({ projectId: p.id, parentId: parent, title: 'too deep' })).toThrow(/64 levels/);
    expect(pace.workspace.getTask(parent!)).toBeTruthy();
    expect(pace.workspace.verify()).toEqual([]);
  });

  it('collapse is saved but is not an undo step', async () => {
    const { pace, store, p, ids } = await seeded();
    pace.indent(ids.b!);
    const label = pace.undoLabel();
    pace.setCollapsed(ids.a!, true);
    await pace.flush();
    expect(pace.undoLabel()).toBe(label);
    expect((await store.getTasks([ids.a!]))[0]!.collapsed).toBe(true);
    expect(pace.workspace.getTask(ids.a!)!.collapsed).toBe(true);
    void p;
  });
});

describe('undo and redo', () => {
  it('walks back and forward through every kind of edit', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'P' });
    const a = pace.addTask({ projectId: p.id, title: 'a' }), b = pace.addTask({ projectId: p.id, title: 'b' });
    pace.indent(b.id);
    pace.toggle(b.id);
    pace.updateTask(a.id, { title: 'A!' });
    pace.deleteTask(a.id);
    expect(titles(pace, p.id)).toEqual([]);
    const states: unknown[] = [];
    while (pace.canUndo()) { pace.undo(); states.push(tree(pace, p.id)); expect(pace.workspace.verify()).toEqual([]); }
    expect(states[0]).toEqual([{ 'A!': ['b'] }]);                            // after undoing the delete
    expect(states.at(-1)).toEqual([]);                                       // everything undone, even the project's tasks
    while (pace.canRedo()) { pace.redo(); expect(pace.workspace.verify()).toEqual([]); }
    expect(titles(pace, p.id)).toEqual([]);
    pace.undo();
    expect(counts(pace, p.id)).toEqual({ done: 1, total: 1 });              // b is still ticked after delete→undo
  });

  it('a new edit clears the redo stack', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'P' });
    pace.addTask({ projectId: p.id, title: 'a' });
    pace.undo();
    expect(pace.canRedo()).toBe(true);
    pace.addTask({ projectId: p.id, title: 'b' });
    expect(pace.canRedo()).toBe(false);
    expect(pace.redo()).toBeNull();
  });

  it('undoing a group tick restores each leaf’s previous state', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'P' });
    const a = pace.addTask({ projectId: p.id, title: 'a' });
    const x = pace.addTask({ projectId: p.id, parentId: a.id, title: 'x' }), y = pace.addTask({ projectId: p.id, parentId: a.id, title: 'y' });
    pace.toggle(x.id);
    pace.toggle(a.id);                                                      // ticks y only
    pace.undo();
    expect(counts(pace, p.id)).toEqual({ done: 1, total: 2 });
    expect(pace.workspace.getTask(x.id)!.done).toBe(true);
    expect(pace.workspace.getTask(y.id)!.done).toBe(false);
  });

  it('merges rapid edits with the same key into one step but keeps the ORIGINAL value for undo', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'P' });
    const a = pace.addTask({ projectId: p.id, title: 'original' });
    pace.updateTask(a.id, { title: 'o' }, 'title'); pace.updateTask(a.id, { title: 'on' }, 'title'); pace.updateTask(a.id, { title: 'final' }, 'title');
    pace.undo();
    expect(pace.workspace.getTask(a.id)!.title).toBe('original');
    pace.redo();
    expect(pace.workspace.getTask(a.id)!.title).toBe('final');
  });

  it('undo is saved as a normal newer edit so other devices receive it', async () => {
    const { pace, store } = await make();
    const p = pace.createProject({ name: 'P' });
    const a = pace.addTask({ projectId: p.id, title: 'a' });
    await pace.flush();
    const created = (await store.getTasks([a.id]))[0]!.updatedAt;
    pace.undo();
    await pace.flush();
    const tomb = (await store.getTasks([a.id]))[0]!;
    expect(tomb.deletedAt).not.toBeNull();
    expect(tomb.updatedAt > created).toBe(true);
    pace.redo();
    await pace.flush();
    const back = (await store.getTasks([a.id]))[0]!;
    expect(back.deletedAt).toBeNull();
    expect(back.updatedAt > tomb.updatedAt).toBe(true);
  });
});

describe('import and export', () => {
  const file = JSON.stringify({ schemaVersion: 1, project: { name: 'Imported', tasks: [{ title: 'a', subtasks: [{ title: 'b', done: true }, { title: 'c' }] }], subprojects: [{ name: 'Sub', tasks: [{ title: 'd' }] }] } });

  it('imports as one undoable step and reports problems without changing anything', async () => {
    const { pace } = await make();
    pace.createProject({ name: 'Existing' });
    const bad = pace.importJson('{"schemaVersion":1,"project":{"tasks":[]}}');
    expect(bad.ok).toBe(false);
    expect(pace.projectList()).toHaveLength(1);
    const ok = pace.importJson(file);
    expect(ok.ok).toBe(true);
    expect(pace.projectList().map(x => [x.project.name, x.depth])).toEqual([['Existing', 0], ['Imported', 0], ['Sub', 1]]);
    expect(counts(pace, ok.rootProjectIds[0]!)).toEqual({ done: 1, total: 3 });
    pace.undo();
    expect(pace.projectList().map(x => x.project.name)).toEqual(['Existing']);
    pace.redo();
    expect(pace.projectList()).toHaveLength(3);
  });

  it('can import under an existing project', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'Parent' });
    const r = pace.importJson(file, { parentProjectId: p.id });
    expect(pace.workspace.getProject(r.rootProjectIds[0]!)!.parentId).toBe(p.id);
    expect(pace.projectPath(r.rootProjectIds[0]!).map(x => x.name)).toEqual(['Parent', 'Imported']);
  });

  it('export then import reproduces the project', async () => {
    const { pace } = await make();
    const r = pace.importJson(file);
    const text = pace.exportProject(r.rootProjectIds[0]!);
    const { pace: other } = await make();
    const r2 = other.importJson(text);
    expect(r2.ok).toBe(true);
    expect(other.projectList().map(x => x.project.name)).toEqual(['Imported', 'Sub']);
    expect(counts(other, r2.rootProjectIds[0]!)).toEqual({ done: 1, total: 3 });
  });
});

describe('persistence', () => {
  it('saves in the background and a fresh Pace over the same store sees the same data', async () => {
    const { pace, store } = await make();
    const p = pace.createProject({ name: 'P' });
    const a = pace.addTask({ projectId: p.id, title: 'a' }); pace.addTask({ projectId: p.id, parentId: a.id, title: 'a1' });
    pace.toggle(a.id);
    await pace.flush();
    expect(await store.outboxSize()).toBe(3);                                // project + 2 tasks, latest version each
    const again = await Pace.open({ store });
    expect(counts(again, p.id)).toEqual({ done: 1, total: 1 });
    expect(again.workspace.getTask(a.id)!.title).toBe('a');
  });

  it('a save that fails is reported but does not stop later saves or the UI model', async () => {
    const store = new MemoryStore();
    const onPersistError = vi.fn();
    let fail = true;
    const pace = await Pace.open({ store, onPersistError, record: async m => { if (fail) throw new Error('disk full'); await store.commit(m.projects, m.tasks); } });
    const p = pace.createProject({ name: 'P' });
    await pace.flush();
    expect(onPersistError).toHaveBeenCalledTimes(1);
    expect(pace.workspace.getProject(p.id)).toBeTruthy();                    // memory still has it
    fail = false;
    pace.addTask({ projectId: p.id, title: 'later' });
    await pace.flush();
    expect((await store.loadAll()).tasks).toHaveLength(1);
  });

  it('uses a custom record function (e.g. the sync engine) instead of writing to the store directly', async () => {
    const seen: number[] = [];
    const { pace } = await make({ record: async (m: { tasks: unknown[]; projects: unknown[] }) => { seen.push(m.projects.length + m.tasks.length); } });
    const p = pace.createProject({ name: 'P' });
    pace.addTask({ projectId: p.id, title: 'a' });
    await pace.flush();
    expect(seen).toEqual([1, 1]);
  });

  it('notifies subscribers on every change and on reload', async () => {
    const { pace, store } = await make();
    const fn = vi.fn();
    const off = pace.subscribe(fn);
    const v = pace.getVersion();
    const p = pace.createProject({ name: 'P' });
    pace.addTask({ projectId: p.id, title: 'a' });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(pace.getVersion()).toBe(v + 2);
    await store.applyRemote([], [{ ...pace.workspace.rootTasks(p.id)[0]!, id: 'remote', title: 'from elsewhere' }]);
    await pace.reload();
    expect(pace.workspace.getTask('remote')!.title).toBe('from elsewhere');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(pace.canUndo()).toBe(false);                                      // history cleared after a reload
    off(); pace.createProject({ name: 'Q' });
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('moving things (drag and drop, reparenting)', () => {
  async function seeded() {
    const m = await make(); const p = m.pace.createProject({ name: 'P' });
    const t = (title: string, parentId: string | null = null) => m.pace.addTask({ projectId: p.id, parentId, title }).id;
    const a = t('a'), b = t('b'), c = t('c'), a1 = t('a1', a);
    return { ...m, p, a, b, c, a1 };
  }

  it('moves a task to first, last, after a sibling, and into another task', async () => {
    const { pace, p, a, b, c } = await seeded();
    expect(pace.moveTaskTo(c, { parentId: null, afterId: null })).toBe(true);
    expect(titles(pace, p.id)).toEqual(['c', 'a', 'b']);
    expect(pace.moveTaskTo(c, { parentId: null })).toBe(true);
    expect(titles(pace, p.id)).toEqual(['a', 'b', 'c']);
    expect(pace.moveTaskTo(c, { parentId: null, afterId: a })).toBe(true);
    expect(titles(pace, p.id)).toEqual(['a', 'c', 'b']);
    expect(pace.moveTaskTo(b, { parentId: a })).toBe(true);
    expect(tree(pace, p.id)).toEqual([{ a: ['a1', 'b'] }, 'c']);
    expect(pace.workspace.verify()).toEqual([]);
  });

  it('reports no change when the task would stay where it is, and records no history', async () => {
    const { pace, p, a, b } = await seeded();
    const label = pace.undoLabel();
    expect(pace.moveTaskTo(b, { parentId: null, afterId: a })).toBe(false);   // already right after a
    expect(pace.moveTaskTo(a, { parentId: null, afterId: null })).toBe(false); // already first
    expect(pace.undoLabel()).toBe(label);
    expect(titles(pace, p.id)).toEqual(['a', 'b', 'c']);
  });

  it('refuses to drop a task inside itself or its descendants, and into a stale position', async () => {
    const { pace, p, a, a1 } = await seeded();
    expect(() => pace.moveTaskTo(a, { parentId: a1 })).toThrow(/own subtree/);
    expect(() => pace.moveTaskTo(a, { parentId: null, afterId: 'ghost' })).toThrow(ValidationError);
    expect(tree(pace, p.id)).toEqual([{ a: ['a1'] }, 'b', 'c']);
  });

  it('a move is one undo step and moves progress with the task', async () => {
    const { pace, p, a, b, a1 } = await seeded();
    pace.toggle(b);
    pace.moveTaskTo(b, { parentId: a });
    expect(counts(pace, p.id)).toEqual({ done: 1, total: 3 });
    expect(pace.workspace.taskCounts(a)).toEqual({ done: 1, total: 2 });
    pace.undo();
    expect(pace.workspace.taskCounts(a)).toEqual({ done: 0, total: 1 });
    void a1;
  });

  it('moves projects between parents, as the last child, with roll-up following', async () => {
    const { pace } = await make();
    const x = pace.createProject({ name: 'X' }), y = pace.createProject({ name: 'Y' }), z = pace.createProject({ name: 'Z', parentId: y.id });
    pace.addTask({ projectId: z.id, title: 't' });
    expect(pace.moveProject(z.id, x.id)).toBe(true);
    expect(pace.projectList().map(e => [e.project.name, e.depth])).toEqual([['X', 0], ['Z', 1], ['Y', 0]]);
    expect(counts(pace, x.id)).toEqual({ done: 0, total: 1 });
    expect(counts(pace, y.id)).toEqual({ done: 0, total: 0 });
    expect(pace.moveProject(z.id, x.id)).toBe(false);
    expect(() => pace.moveProject(x.id, z.id)).toThrow(/own subtree/);
    expect(pace.moveProject(z.id, null)).toBe(true);
    expect(pace.projectList().map(e => e.project.name)).toEqual(['X', 'Y', 'Z']);
    pace.undo();
    expect(pace.projectList().map(e => [e.project.name, e.depth])).toEqual([['X', 0], ['Z', 1], ['Y', 0]]);
    expect(pace.workspace.verify()).toEqual([]);
  });
});

describe('project status', () => {
  it('can be paused, archived and reactivated, validated, and undone', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'P' });
    expect(pace.workspace.getProject(p.id)!.status).toBe('active');
    pace.updateProject(p.id, { status: 'paused' });
    pace.updateProject(p.id, { status: 'archived' });
    expect(pace.workspace.getProject(p.id)!.status).toBe('archived');
    expect(() => pace.updateProject(p.id, { status: 'done' as never })).toThrow(/Status must be/);
    pace.undo();
    expect(pace.workspace.getProject(p.id)!.status).toBe('paused');
    pace.updateProject(p.id, { status: 'active' });
    expect(pace.workspace.getProject(p.id)!.status).toBe('active');
  });

  it('archiving keeps the tasks and their progress', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'P' }); const t = pace.addTask({ projectId: p.id, title: 'a' }); pace.toggle(t.id);
    pace.updateProject(p.id, { status: 'archived' });
    expect(counts(pace, p.id)).toEqual({ done: 1, total: 1 });
  });
});

describe('sibling ordering-key collisions (two devices inserted at the same spot while offline)', () => {
  const NOW = '2026-12-01T00:00:00.000Z';
  const ent = (id: string, parentId: string | null = null, position = 'a0') => ({ id, projectId: 'p', parentId, position, title: id, shortDescription: '', description: '', done: false, completedAt: null, dueDate: null, priority: 0 as const, tags: [], collapsed: false, createdAt: NOW, updatedAt: NOW, deletedAt: null });
  /** a, b, c, d all share the key "a0"; ids break the tie, so they display in this order */
  async function tied() {
    const store = new MemoryStore();
    await store.applyRemote([{ id: 'p', parentId: null, position: 'a0', name: 'P', shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0, dueDate: null, createdAt: NOW, updatedAt: NOW, deletedAt: null }], ['a', 'b', 'c', 'd'].map(i => ent(i)));
    const m = await make({ store });
    return { ...m, store };
  }
  const positions = (t: Pace) => t.workspace.rootTasks('p').map(x => x.position);
  const distinct = (t: Pace) => new Set(positions(t)).size === positions(t).length;

  it('inserting between tied siblings works and keeps their order', async () => {
    const { pace } = await tied();
    expect(titles(pace, 'p')).toEqual(['a', 'b', 'c', 'd']);
    const mid = pace.workspace.rootTasks('p')[1]!;
    pace.addTask({ projectId: 'p', afterId: mid.id, title: 'new' });
    expect(titles(pace, 'p')).toEqual(['a', 'b', 'new', 'c', 'd']);
    expect(distinct(pace)).toBe(true);
    expect(pace.workspace.verify()).toEqual([]);
  });

  it('move, outdent and drag-style moves work among tied siblings', async () => {
    const { pace } = await tied();
    const id = (t: string) => pace.workspace.allTasks().find(x => x.title === t)!.id;
    expect(pace.move(id('c'), -1)).toBe(true);
    expect(titles(pace, 'p')).toEqual(['a', 'c', 'b', 'd']);
    expect(pace.moveTaskTo(id('d'), { parentId: null, afterId: id('a') })).toBe(true);
    expect(titles(pace, 'p')).toEqual(['a', 'd', 'c', 'b']);
    pace.indent(id('c')); pace.indent(id('b'));                                     // d > c, b
    expect(pace.outdent(id('b'))).toBe(true);
    expect(pace.workspace.verify()).toEqual([]);
  });

  it('inserting at the top between nothing and a tied sibling needs no re-keying surprises', async () => {
    const { pace } = await tied();
    pace.addTask({ projectId: 'p', afterId: null, title: 'first' });
    expect(titles(pace, 'p')).toEqual(['first', 'a', 'b', 'c', 'd']);
  });

  it('the re-key is saved, is not an undo step, and undo only removes the new task', async () => {
    const { pace, store } = await tied();
    pace.addTask({ projectId: 'p', afterId: pace.workspace.rootTasks('p')[0]!.id, title: 'new' });
    await pace.flush();
    expect(pace.undoLabel()).toBe('Add task');
    expect(new Set((await store.loadAll()).tasks.filter(t => !t.deletedAt).map(t => t.position)).size).toBe(5);
    pace.undo();
    expect(titles(pace, 'p')).toEqual(['a', 'b', 'c', 'd']);
    expect(pace.canUndo()).toBe(false);                                              // nothing else to undo: the re-key left no history
    expect(pace.workspace.verify()).toEqual([]);
  });

  it('untied siblings are never touched', async () => {
    const { pace, store } = await make().then(m => ({ ...m, store: m.store }));
    const p = pace.createProject({ name: 'P' });
    const a = pace.addTask({ projectId: p.id, title: 'a' }); pace.addTask({ projectId: p.id, title: 'b' });
    await pace.flush();
    const before = (await store.getTasks([a.id]))[0]!.updatedAt;
    pace.addTask({ projectId: p.id, afterId: a.id, title: 'between' });
    await pace.flush();
    expect((await store.getTasks([a.id]))[0]!.updatedAt).toBe(before);
  });

  it('random commands over a fully tied list never throw anything but a validation error', async () => {
    const fc = await import('fast-check');
    await fc.assert(fc.asyncProperty(fc.array(fc.record({ k: fc.constantFrom('add', 'move', 'indent', 'outdent', 'moveTo', 'toggle', 'undo'), a: fc.nat(30), b: fc.nat(30), dir: fc.boolean() }), { minLength: 1, maxLength: 40 }), async ops => {
      const { pace } = await tied();
      for (const o of ops) {
        const ts = pace.workspace.allTasks();
        const pick = (n: number) => ts[n % ts.length]!;
        try {
          if (o.k === 'add') pace.addTask({ projectId: 'p', parentId: o.dir ? pick(o.b).id : null, afterId: o.a % 3 === 0 ? null : pick(o.a).id === pick(o.b).id ? undefined : undefined, title: 'n' });
          else if (o.k === 'move') pace.move(pick(o.a).id, o.dir ? -1 : 1);
          else if (o.k === 'indent') pace.indent(pick(o.a).id);
          else if (o.k === 'outdent') pace.outdent(pick(o.a).id);
          else if (o.k === 'moveTo') { const t = pick(o.b); pace.moveTaskTo(pick(o.a).id, { parentId: o.dir ? t.id : t.parentId }); }
          else if (o.k === 'toggle') pace.toggle(pick(o.a).id);
          else pace.undo();
        } catch (e) { if (!(e instanceof ValidationError) && !/own subtree|levels deep|not found|unknown/.test((e as Error).message)) throw e; }
        expect(pace.workspace.verify()).toEqual([]);
      }
    }), { numRuns: 60 });
  });
});

describe('a failed save is kept and retried, never dropped', () => {
  it('keeps unsaved edits in order, reports once per streak, and writes everything when the store recovers', async () => {
    const store = new MemoryStore(); const errors: string[] = [];
    let broken = true; const saved: string[] = [];
    const pace = await Pace.open({ store, retryMs: 20, onPersistError: e => errors.push((e as Error).message), record: async m => { if (broken) throw new Error('disk full'); saved.push(...m.projects.map(p => 'p:' + p.name), ...m.tasks.map(t => 't:' + t.title)); await store.commit(m.projects, m.tasks); } });
    const p = pace.createProject({ name: 'P' });
    pace.addTask({ projectId: p.id, title: 'one' }); pace.addTask({ projectId: p.id, title: 'two' });
    await pace.flush();
    expect(pace.hasUnsaved()).toBe(true);
    expect(errors).toEqual(['disk full']);                               // once, not once per edit or per retry
    await new Promise(r => setTimeout(r, 70));                           // several retries, all failing
    expect(errors).toHaveLength(1);
    broken = false;
    await new Promise(r => setTimeout(r, 60)); await pace.flush();
    expect(pace.hasUnsaved()).toBe(false);
    expect(saved).toEqual(['p:P', 't:one', 't:two']);                    // nothing lost, original order
    expect((await store.loadAll()).tasks.map(t => t.title).sort()).toEqual(['one', 'two']);
  });

  it('a later edit also flushes the earlier unsaved ones first, and a new failure streak reports again', async () => {
    const store = new MemoryStore(); const errors: string[] = []; let broken = true;
    const pace = await Pace.open({ store, retryMs: 10_000, onPersistError: e => errors.push((e as Error).message), record: async m => { if (broken) throw new Error('boom'); await store.commit(m.projects, m.tasks); } });
    pace.createProject({ name: 'A' }); await pace.flush();
    broken = false;
    pace.createProject({ name: 'B' }); await pace.flush();             // this drain writes A then B
    expect((await store.loadAll()).projects.map(p => p.name).sort()).toEqual(['A', 'B']);
    broken = true; pace.createProject({ name: 'C' }); await pace.flush();
    expect(errors).toEqual(['boom', 'boom']);
  });

  it('onSaved fires only for edits that really reached the store', async () => {
    const store = new MemoryStore(); let saved = 0, broken = true;
    const pace = await Pace.open({ store, retryMs: 10_000, onSaved: () => { saved++; }, record: async m => { if (broken) throw new Error('x'); await store.commit(m.projects, m.tasks); } });
    pace.createProject({ name: 'A' }); await pace.flush();
    expect(saved).toBe(0);
    broken = false; pace.createProject({ name: 'B' }); await pace.flush();
    expect(saved).toBe(2);
  });
});

describe('backup of everything', () => {
  it('exports every project including nested, paused and archived ones, and restores into a fresh app', async () => {
    const { pace } = await make();
    const a = pace.createProject({ name: 'A', shortDescription: 'first' }); const b = pace.createProject({ name: 'B', parentId: a.id });
    const c = pace.createProject({ name: 'C' });
    const g = pace.addTask({ projectId: a.id, title: 'group', tags: ['x'], priority: 2, dueDate: '2027-01-01', description: 'details' });
    const leaf = pace.addTask({ projectId: a.id, parentId: g.id, title: 'leaf' }); pace.toggle(leaf.id);
    pace.addTask({ projectId: b.id, title: 'in B' });
    pace.updateProject(c.id, { status: 'archived' });
    const file = pace.exportAll();
    const { pace: fresh } = await make();
    const r = fresh.importJson(file);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([]);
    expect(fresh.projectList().map(x => [x.project.name, x.depth, x.project.status])).toEqual([['A', 0, 'active'], ['B', 1, 'active'], ['C', 0, 'archived']]);
    expect(fresh.workspace.projectCounts(fresh.projectList()[0]!.project.id)).toEqual({ done: 1, total: 2 });
    const task = fresh.workspace.allTasks().find(t => t.title === 'group')!;
    expect(task).toMatchObject({ tags: ['x'], priority: 2, dueDate: '2027-01-01', description: 'details' });
    expect(fresh.exportAll().replace(/"(id|createdAt|completedAt)": "[^"]*",?\s*/g, '')).toBe(file.replace(/"(id|createdAt|completedAt)": "[^"]*",?\s*/g, ''));   // identical apart from ids and times
  });

  it('refuses to make an empty backup that could not be imported', async () => {
    const { pace } = await make();
    expect(() => pace.exportAll()).toThrow(/nothing to back up/);
  });
});

describe('project priority', () => {
  it('is set when creating or editing a project, validated, and undoable', async () => {
    const { pace } = await make();
    const p = pace.createProject({ name: 'Urgent one', priority: 3 });
    expect(pace.workspace.getProject(p.id)!.priority).toBe(3);
    pace.updateProject(p.id, { priority: 1 });
    expect(pace.workspace.getProject(p.id)!.priority).toBe(1);
    expect(() => pace.updateProject(p.id, { priority: 4 as never })).toThrow(/Priority/);
    expect(() => pace.createProject({ name: 'x', priority: -1 as never })).toThrow(/Priority/);
    pace.undo();
    expect(pace.workspace.getProject(p.id)!.priority).toBe(3);
  });
});
