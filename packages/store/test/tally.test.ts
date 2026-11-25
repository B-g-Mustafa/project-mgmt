import { Workspace } from '@tally/core';
import { MemoryStore } from '@tally/sync';
import { describe, expect, it, vi } from 'vitest';
import { Tally, ValidationError } from '../src';

const T0 = Date.parse('2026-12-10T10:00:00.000Z');
async function make(o: { store?: MemoryStore; record?: (m: never) => Promise<void> } = {}) {
  let n = 0, id = 0;
  const store = o.store ?? new MemoryStore();
  const tally = await Tally.open({ store, now: () => new Date(T0 + ++n * 1000).toISOString(), newId: () => `id${String(++id).padStart(3, '0')}`, coalesceMs: 60_000, ...(o.record ? { record: o.record as never } : {}) });
  return { tally, store };
}
const titles = (t: Tally, project: string, parent: string | null = null): string[] => (parent ? t.workspace.childTasks(parent) : t.workspace.rootTasks(project)).map(x => x.title);
const tree = (t: Tally, project: string): unknown => { const walk = (ts: ReturnType<Workspace['rootTasks']>): unknown[] => ts.map(x => { const k = t.workspace.childTasks(x.id); return k.length ? { [x.title]: walk(k) } : x.title; }); return walk(t.workspace.rootTasks(project)); };
const counts = (t: Tally, p: string) => t.workspace.projectCounts(p);

describe('projects', () => {
  it('creates, validates, nests and counts', async () => {
    const { tally } = await make();
    const a = tally.createProject({ name: 'A' });
    const b = tally.createProject({ name: 'B', parentId: a.id, color: '#257de0', dueDate: '2027-01-01' });
    expect(tally.projectList().map(x => [x.project.name, x.depth])).toEqual([['A', 0], ['B', 1]]);
    expect(tally.projectPath(b.id).map(p => p.name)).toEqual(['A', 'B']);
    expect(() => tally.createProject({ name: '  ' })).toThrow(ValidationError);
    expect(() => tally.createProject({ name: 'x'.repeat(121) })).toThrow(/too long/);
    expect(() => tally.createProject({ name: 'ok', color: 'blue' })).toThrow(/Colour/);
    expect(() => tally.createProject({ name: 'ok', dueDate: '31/12/2027' })).toThrow(/Dates/);
    expect(tally.projectList()).toHaveLength(2);                                  // failed commands changed nothing
  });

  it('sibling projects keep creation order', async () => {
    const { tally } = await make();
    for (const n of ['one', 'two', 'three']) tally.createProject({ name: n });
    expect(tally.projectList().map(x => x.project.name)).toEqual(['one', 'two', 'three']);
  });

  it('edits and deletes (with subprojects and tasks), all undoable', async () => {
    const { tally } = await make();
    const a = tally.createProject({ name: 'A' }); const b = tally.createProject({ name: 'B', parentId: a.id });
    tally.addTask({ projectId: b.id, title: 'x' });
    tally.updateProject(a.id, { name: 'A2' });
    expect(tally.workspace.getProject(a.id)!.name).toBe('A2');
    tally.deleteProject(a.id);
    expect(tally.projectList()).toEqual([]);
    tally.undo();
    expect(tally.projectList().map(x => x.project.name)).toEqual(['A2', 'B']);
    expect(counts(tally, a.id)).toEqual({ done: 0, total: 1 });
    expect(tally.workspace.verify()).toEqual([]);
  });
});

describe('tasks', () => {
  async function seeded() {
    const m = await make(); const p = m.tally.createProject({ name: 'P' });
    const ids: Record<string, string> = {};
    for (const n of ['a', 'b', 'c']) ids[n] = m.tally.addTask({ projectId: p.id, title: n }).id;
    return { ...m, p, ids };
  }

  it('adds at the end, first, and after a given sibling', async () => {
    const { tally, p, ids } = await seeded();
    tally.addTask({ projectId: p.id, title: 'first', afterId: null });
    tally.addTask({ projectId: p.id, title: 'after-a', afterId: ids.a });
    tally.addTask({ projectId: p.id, title: 'last' });
    expect(titles(tally, p.id)).toEqual(['first', 'a', 'after-a', 'b', 'c', 'last']);
  });

  it('validates titles and limits', async () => {
    const { tally, p } = await seeded();
    expect(() => tally.addTask({ projectId: p.id, title: '' })).toThrow(/empty/);
    expect(() => tally.addTask({ projectId: p.id, title: 'x'.repeat(201) })).toThrow(/too long/);
    expect(() => tally.updateTask(tally.workspace.rootTasks(p.id)[0]!.id, { title: '  ' })).toThrow(ValidationError);
    expect(() => tally.updateTask(tally.workspace.rootTasks(p.id)[0]!.id, { tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).toThrow(/tags/);
    expect(titles(tally, p.id)).toEqual(['a', 'b', 'c']);
  });

  it('indent / outdent / move build and reshape the tree', async () => {
    const { tally, p, ids } = await seeded();
    expect(tally.indent(ids.a!)).toBe(false);                                // nothing above it
    expect(tally.indent(ids.b!)).toBe(true);                                 // b under a
    expect(tally.indent(ids.c!)).toBe(true);                                 // c under a, after b
    expect(tree(tally, p.id)).toEqual([{ a: ['b', 'c'] }]);
    expect(tally.move(ids.c!, -1)).toBe(true);
    expect(tree(tally, p.id)).toEqual([{ a: ['c', 'b'] }]);
    expect(tally.move(ids.c!, -1)).toBe(false);
    expect(tally.outdent(ids.b!)).toBe(true);                                // b becomes a sibling right after a
    expect(tree(tally, p.id)).toEqual([{ a: ['c'] }, 'b']);
    expect(tally.outdent(ids.b!)).toBe(false);                               // already top level
    expect(tally.outdent(ids.c!, ids.a!)).toBe(false);                       // cannot leave the zoomed-in task
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('outdent puts the task directly after its parent, ahead of the parent’s later siblings', async () => {
    const { tally, p, ids } = await seeded();
    tally.indent(ids.b!);                                                    // a > b ; c
    tally.outdent(ids.b!);
    expect(titles(tally, p.id)).toEqual(['a', 'b', 'c']);
  });

  it('ticking rolls progress up; ticking a group ticks all and toggling again reopens', async () => {
    const { tally, p, ids } = await seeded();
    tally.indent(ids.b!); tally.indent(ids.c!);                              // a > b, c
    expect(counts(tally, p.id)).toEqual({ done: 0, total: 2 });
    expect(tally.toggle(ids.b!)).toEqual({ changed: 1, reopened: false });
    expect(counts(tally, p.id)).toEqual({ done: 1, total: 2 });
    expect(tally.toggle(ids.a!)).toEqual({ changed: 1, reopened: false });   // only c was open
    expect(tally.workspace.isComplete(ids.a!)).toBe(true);
    expect(tally.toggle(ids.a!)).toEqual({ changed: 2, reopened: true });
    expect(counts(tally, p.id)).toEqual({ done: 0, total: 2 });
  });

  it('adding a subtask to a done task reopens it', async () => {
    const { tally, p, ids } = await seeded();
    tally.toggle(ids.a!);
    tally.addTask({ projectId: p.id, parentId: ids.a, title: 'follow-up' });
    expect(tally.workspace.isComplete(ids.a!)).toBe(false);
    expect(counts(tally, p.id)).toEqual({ done: 0, total: 3 });
  });

  it('refuses nesting deeper than 64 levels and leaves the tree untouched', async () => {
    const { tally, p } = await seeded();
    let parent: string | null = null;
    for (let i = 0; i < 64; i++) parent = tally.addTask({ projectId: p.id, parentId: parent, title: `d${i}` }).id;
    expect(() => tally.addTask({ projectId: p.id, parentId: parent, title: 'too deep' })).toThrow(/64 levels/);
    expect(tally.workspace.getTask(parent!)).toBeTruthy();
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('collapse is saved but is not an undo step', async () => {
    const { tally, store, p, ids } = await seeded();
    tally.indent(ids.b!);
    const label = tally.undoLabel();
    tally.setCollapsed(ids.a!, true);
    await tally.flush();
    expect(tally.undoLabel()).toBe(label);
    expect((await store.getTasks([ids.a!]))[0]!.collapsed).toBe(true);
    expect(tally.workspace.getTask(ids.a!)!.collapsed).toBe(true);
    void p;
  });
});

describe('undo and redo', () => {
  it('walks back and forward through every kind of edit', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'P' });
    const a = tally.addTask({ projectId: p.id, title: 'a' }), b = tally.addTask({ projectId: p.id, title: 'b' });
    tally.indent(b.id);
    tally.toggle(b.id);
    tally.updateTask(a.id, { title: 'A!' });
    tally.deleteTask(a.id);
    expect(titles(tally, p.id)).toEqual([]);
    const states: unknown[] = [];
    while (tally.canUndo()) { tally.undo(); states.push(tree(tally, p.id)); expect(tally.workspace.verify()).toEqual([]); }
    expect(states[0]).toEqual([{ 'A!': ['b'] }]);                            // after undoing the delete
    expect(states.at(-1)).toEqual([]);                                       // everything undone, even the project's tasks
    while (tally.canRedo()) { tally.redo(); expect(tally.workspace.verify()).toEqual([]); }
    expect(titles(tally, p.id)).toEqual([]);
    tally.undo();
    expect(counts(tally, p.id)).toEqual({ done: 1, total: 1 });              // b is still ticked after delete→undo
  });

  it('a new edit clears the redo stack', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'P' });
    tally.addTask({ projectId: p.id, title: 'a' });
    tally.undo();
    expect(tally.canRedo()).toBe(true);
    tally.addTask({ projectId: p.id, title: 'b' });
    expect(tally.canRedo()).toBe(false);
    expect(tally.redo()).toBeNull();
  });

  it('undoing a group tick restores each leaf’s previous state', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'P' });
    const a = tally.addTask({ projectId: p.id, title: 'a' });
    const x = tally.addTask({ projectId: p.id, parentId: a.id, title: 'x' }), y = tally.addTask({ projectId: p.id, parentId: a.id, title: 'y' });
    tally.toggle(x.id);
    tally.toggle(a.id);                                                      // ticks y only
    tally.undo();
    expect(counts(tally, p.id)).toEqual({ done: 1, total: 2 });
    expect(tally.workspace.getTask(x.id)!.done).toBe(true);
    expect(tally.workspace.getTask(y.id)!.done).toBe(false);
  });

  it('merges rapid edits with the same key into one step but keeps the ORIGINAL value for undo', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'P' });
    const a = tally.addTask({ projectId: p.id, title: 'original' });
    tally.updateTask(a.id, { title: 'o' }, 'title'); tally.updateTask(a.id, { title: 'on' }, 'title'); tally.updateTask(a.id, { title: 'final' }, 'title');
    tally.undo();
    expect(tally.workspace.getTask(a.id)!.title).toBe('original');
    tally.redo();
    expect(tally.workspace.getTask(a.id)!.title).toBe('final');
  });

  it('undo is saved as a normal newer edit so other devices receive it', async () => {
    const { tally, store } = await make();
    const p = tally.createProject({ name: 'P' });
    const a = tally.addTask({ projectId: p.id, title: 'a' });
    await tally.flush();
    const created = (await store.getTasks([a.id]))[0]!.updatedAt;
    tally.undo();
    await tally.flush();
    const tomb = (await store.getTasks([a.id]))[0]!;
    expect(tomb.deletedAt).not.toBeNull();
    expect(tomb.updatedAt > created).toBe(true);
    tally.redo();
    await tally.flush();
    const back = (await store.getTasks([a.id]))[0]!;
    expect(back.deletedAt).toBeNull();
    expect(back.updatedAt > tomb.updatedAt).toBe(true);
  });
});

describe('import and export', () => {
  const file = JSON.stringify({ schemaVersion: 1, project: { name: 'Imported', tasks: [{ title: 'a', subtasks: [{ title: 'b', done: true }, { title: 'c' }] }], subprojects: [{ name: 'Sub', tasks: [{ title: 'd' }] }] } });

  it('imports as one undoable step and reports problems without changing anything', async () => {
    const { tally } = await make();
    tally.createProject({ name: 'Existing' });
    const bad = tally.importJson('{"schemaVersion":1,"project":{"tasks":[]}}');
    expect(bad.ok).toBe(false);
    expect(tally.projectList()).toHaveLength(1);
    const ok = tally.importJson(file);
    expect(ok.ok).toBe(true);
    expect(tally.projectList().map(x => [x.project.name, x.depth])).toEqual([['Existing', 0], ['Imported', 0], ['Sub', 1]]);
    expect(counts(tally, ok.rootProjectIds[0]!)).toEqual({ done: 1, total: 3 });
    tally.undo();
    expect(tally.projectList().map(x => x.project.name)).toEqual(['Existing']);
    tally.redo();
    expect(tally.projectList()).toHaveLength(3);
  });

  it('can import under an existing project', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'Parent' });
    const r = tally.importJson(file, { parentProjectId: p.id });
    expect(tally.workspace.getProject(r.rootProjectIds[0]!)!.parentId).toBe(p.id);
    expect(tally.projectPath(r.rootProjectIds[0]!).map(x => x.name)).toEqual(['Parent', 'Imported']);
  });

  it('export then import reproduces the project', async () => {
    const { tally } = await make();
    const r = tally.importJson(file);
    const text = tally.exportProject(r.rootProjectIds[0]!);
    const { tally: other } = await make();
    const r2 = other.importJson(text);
    expect(r2.ok).toBe(true);
    expect(other.projectList().map(x => x.project.name)).toEqual(['Imported', 'Sub']);
    expect(counts(other, r2.rootProjectIds[0]!)).toEqual({ done: 1, total: 3 });
  });
});

describe('persistence', () => {
  it('saves in the background and a fresh Tally over the same store sees the same data', async () => {
    const { tally, store } = await make();
    const p = tally.createProject({ name: 'P' });
    const a = tally.addTask({ projectId: p.id, title: 'a' }); tally.addTask({ projectId: p.id, parentId: a.id, title: 'a1' });
    tally.toggle(a.id);
    await tally.flush();
    expect(await store.outboxSize()).toBe(3);                                // project + 2 tasks, latest version each
    const again = await Tally.open({ store });
    expect(counts(again, p.id)).toEqual({ done: 1, total: 1 });
    expect(again.workspace.getTask(a.id)!.title).toBe('a');
  });

  it('a save that fails is reported but does not stop later saves or the UI model', async () => {
    const store = new MemoryStore();
    const onPersistError = vi.fn();
    let fail = true;
    const tally = await Tally.open({ store, onPersistError, record: async m => { if (fail) throw new Error('disk full'); await store.commit(m.projects, m.tasks); } });
    const p = tally.createProject({ name: 'P' });
    await tally.flush();
    expect(onPersistError).toHaveBeenCalledTimes(1);
    expect(tally.workspace.getProject(p.id)).toBeTruthy();                    // memory still has it
    fail = false;
    tally.addTask({ projectId: p.id, title: 'later' });
    await tally.flush();
    expect((await store.loadAll()).tasks).toHaveLength(1);
  });

  it('uses a custom record function (e.g. the sync engine) instead of writing to the store directly', async () => {
    const seen: number[] = [];
    const { tally } = await make({ record: async (m: { tasks: unknown[]; projects: unknown[] }) => { seen.push(m.projects.length + m.tasks.length); } });
    const p = tally.createProject({ name: 'P' });
    tally.addTask({ projectId: p.id, title: 'a' });
    await tally.flush();
    expect(seen).toEqual([1, 1]);
  });

  it('notifies subscribers on every change and on reload', async () => {
    const { tally, store } = await make();
    const fn = vi.fn();
    const off = tally.subscribe(fn);
    const v = tally.getVersion();
    const p = tally.createProject({ name: 'P' });
    tally.addTask({ projectId: p.id, title: 'a' });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(tally.getVersion()).toBe(v + 2);
    await store.applyRemote([], [{ ...tally.workspace.rootTasks(p.id)[0]!, id: 'remote', title: 'from elsewhere' }]);
    await tally.reload();
    expect(tally.workspace.getTask('remote')!.title).toBe('from elsewhere');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(tally.canUndo()).toBe(false);                                      // history cleared after a reload
    off(); tally.createProject({ name: 'Q' });
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('moving things (drag and drop, reparenting)', () => {
  async function seeded() {
    const m = await make(); const p = m.tally.createProject({ name: 'P' });
    const t = (title: string, parentId: string | null = null) => m.tally.addTask({ projectId: p.id, parentId, title }).id;
    const a = t('a'), b = t('b'), c = t('c'), a1 = t('a1', a);
    return { ...m, p, a, b, c, a1 };
  }

  it('moves a task to first, last, after a sibling, and into another task', async () => {
    const { tally, p, a, b, c } = await seeded();
    expect(tally.moveTaskTo(c, { parentId: null, afterId: null })).toBe(true);
    expect(titles(tally, p.id)).toEqual(['c', 'a', 'b']);
    expect(tally.moveTaskTo(c, { parentId: null })).toBe(true);
    expect(titles(tally, p.id)).toEqual(['a', 'b', 'c']);
    expect(tally.moveTaskTo(c, { parentId: null, afterId: a })).toBe(true);
    expect(titles(tally, p.id)).toEqual(['a', 'c', 'b']);
    expect(tally.moveTaskTo(b, { parentId: a })).toBe(true);
    expect(tree(tally, p.id)).toEqual([{ a: ['a1', 'b'] }, 'c']);
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('reports no change when the task would stay where it is, and records no history', async () => {
    const { tally, p, a, b } = await seeded();
    const label = tally.undoLabel();
    expect(tally.moveTaskTo(b, { parentId: null, afterId: a })).toBe(false);   // already right after a
    expect(tally.moveTaskTo(a, { parentId: null, afterId: null })).toBe(false); // already first
    expect(tally.undoLabel()).toBe(label);
    expect(titles(tally, p.id)).toEqual(['a', 'b', 'c']);
  });

  it('refuses to drop a task inside itself or its descendants, and into a stale position', async () => {
    const { tally, p, a, a1 } = await seeded();
    expect(() => tally.moveTaskTo(a, { parentId: a1 })).toThrow(/own subtree/);
    expect(() => tally.moveTaskTo(a, { parentId: null, afterId: 'ghost' })).toThrow(ValidationError);
    expect(tree(tally, p.id)).toEqual([{ a: ['a1'] }, 'b', 'c']);
  });

  it('a move is one undo step and moves progress with the task', async () => {
    const { tally, p, a, b, a1 } = await seeded();
    tally.toggle(b);
    tally.moveTaskTo(b, { parentId: a });
    expect(counts(tally, p.id)).toEqual({ done: 1, total: 3 });
    expect(tally.workspace.taskCounts(a)).toEqual({ done: 1, total: 2 });
    tally.undo();
    expect(tally.workspace.taskCounts(a)).toEqual({ done: 0, total: 1 });
    void a1;
  });

  it('moves projects between parents, as the last child, with roll-up following', async () => {
    const { tally } = await make();
    const x = tally.createProject({ name: 'X' }), y = tally.createProject({ name: 'Y' }), z = tally.createProject({ name: 'Z', parentId: y.id });
    tally.addTask({ projectId: z.id, title: 't' });
    expect(tally.moveProject(z.id, x.id)).toBe(true);
    expect(tally.projectList().map(e => [e.project.name, e.depth])).toEqual([['X', 0], ['Z', 1], ['Y', 0]]);
    expect(counts(tally, x.id)).toEqual({ done: 0, total: 1 });
    expect(counts(tally, y.id)).toEqual({ done: 0, total: 0 });
    expect(tally.moveProject(z.id, x.id)).toBe(false);
    expect(() => tally.moveProject(x.id, z.id)).toThrow(/own subtree/);
    expect(tally.moveProject(z.id, null)).toBe(true);
    expect(tally.projectList().map(e => e.project.name)).toEqual(['X', 'Y', 'Z']);
    tally.undo();
    expect(tally.projectList().map(e => [e.project.name, e.depth])).toEqual([['X', 0], ['Z', 1], ['Y', 0]]);
    expect(tally.workspace.verify()).toEqual([]);
  });
});

describe('project status', () => {
  it('can be paused, archived and reactivated, validated, and undone', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'P' });
    expect(tally.workspace.getProject(p.id)!.status).toBe('active');
    tally.updateProject(p.id, { status: 'paused' });
    tally.updateProject(p.id, { status: 'archived' });
    expect(tally.workspace.getProject(p.id)!.status).toBe('archived');
    expect(() => tally.updateProject(p.id, { status: 'done' as never })).toThrow(/Status must be/);
    tally.undo();
    expect(tally.workspace.getProject(p.id)!.status).toBe('paused');
    tally.updateProject(p.id, { status: 'active' });
    expect(tally.workspace.getProject(p.id)!.status).toBe('active');
  });

  it('archiving keeps the tasks and their progress', async () => {
    const { tally } = await make();
    const p = tally.createProject({ name: 'P' }); const t = tally.addTask({ projectId: p.id, title: 'a' }); tally.toggle(t.id);
    tally.updateProject(p.id, { status: 'archived' });
    expect(counts(tally, p.id)).toEqual({ done: 1, total: 1 });
  });
});

describe('sibling ordering-key collisions (two devices inserted at the same spot while offline)', () => {
  const NOW = '2026-12-01T00:00:00.000Z';
  const ent = (id: string, parentId: string | null = null, position = 'a0') => ({ id, projectId: 'p', parentId, position, title: id, shortDescription: '', description: '', done: false, completedAt: null, dueDate: null, priority: 0 as const, tags: [], collapsed: false, createdAt: NOW, updatedAt: NOW, deletedAt: null });
  /** a, b, c, d all share the key "a0"; ids break the tie, so they display in this order */
  async function tied() {
    const store = new MemoryStore();
    await store.applyRemote([{ id: 'p', parentId: null, position: 'a0', name: 'P', shortDescription: '', longDescription: '', status: 'active', color: null, dueDate: null, createdAt: NOW, updatedAt: NOW, deletedAt: null }], ['a', 'b', 'c', 'd'].map(i => ent(i)));
    const m = await make({ store });
    return { ...m, store };
  }
  const positions = (t: Tally) => t.workspace.rootTasks('p').map(x => x.position);
  const distinct = (t: Tally) => new Set(positions(t)).size === positions(t).length;

  it('inserting between tied siblings works and keeps their order', async () => {
    const { tally } = await tied();
    expect(titles(tally, 'p')).toEqual(['a', 'b', 'c', 'd']);
    const mid = tally.workspace.rootTasks('p')[1]!;
    tally.addTask({ projectId: 'p', afterId: mid.id, title: 'new' });
    expect(titles(tally, 'p')).toEqual(['a', 'b', 'new', 'c', 'd']);
    expect(distinct(tally)).toBe(true);
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('move, outdent and drag-style moves work among tied siblings', async () => {
    const { tally } = await tied();
    const id = (t: string) => tally.workspace.allTasks().find(x => x.title === t)!.id;
    expect(tally.move(id('c'), -1)).toBe(true);
    expect(titles(tally, 'p')).toEqual(['a', 'c', 'b', 'd']);
    expect(tally.moveTaskTo(id('d'), { parentId: null, afterId: id('a') })).toBe(true);
    expect(titles(tally, 'p')).toEqual(['a', 'd', 'c', 'b']);
    tally.indent(id('c')); tally.indent(id('b'));                                     // d > c, b
    expect(tally.outdent(id('b'))).toBe(true);
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('inserting at the top between nothing and a tied sibling needs no re-keying surprises', async () => {
    const { tally } = await tied();
    tally.addTask({ projectId: 'p', afterId: null, title: 'first' });
    expect(titles(tally, 'p')).toEqual(['first', 'a', 'b', 'c', 'd']);
  });

  it('the re-key is saved, is not an undo step, and undo only removes the new task', async () => {
    const { tally, store } = await tied();
    tally.addTask({ projectId: 'p', afterId: tally.workspace.rootTasks('p')[0]!.id, title: 'new' });
    await tally.flush();
    expect(tally.undoLabel()).toBe('Add task');
    expect(new Set((await store.loadAll()).tasks.filter(t => !t.deletedAt).map(t => t.position)).size).toBe(5);
    tally.undo();
    expect(titles(tally, 'p')).toEqual(['a', 'b', 'c', 'd']);
    expect(tally.canUndo()).toBe(false);                                              // nothing else to undo: the re-key left no history
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('untied siblings are never touched', async () => {
    const { tally, store } = await make().then(m => ({ ...m, store: m.store }));
    const p = tally.createProject({ name: 'P' });
    const a = tally.addTask({ projectId: p.id, title: 'a' }); tally.addTask({ projectId: p.id, title: 'b' });
    await tally.flush();
    const before = (await store.getTasks([a.id]))[0]!.updatedAt;
    tally.addTask({ projectId: p.id, afterId: a.id, title: 'between' });
    await tally.flush();
    expect((await store.getTasks([a.id]))[0]!.updatedAt).toBe(before);
  });

  it('random commands over a fully tied list never throw anything but a validation error', async () => {
    const fc = await import('fast-check');
    await fc.assert(fc.asyncProperty(fc.array(fc.record({ k: fc.constantFrom('add', 'move', 'indent', 'outdent', 'moveTo', 'toggle', 'undo'), a: fc.nat(30), b: fc.nat(30), dir: fc.boolean() }), { minLength: 1, maxLength: 40 }), async ops => {
      const { tally } = await tied();
      for (const o of ops) {
        const ts = tally.workspace.allTasks();
        const pick = (n: number) => ts[n % ts.length]!;
        try {
          if (o.k === 'add') tally.addTask({ projectId: 'p', parentId: o.dir ? pick(o.b).id : null, afterId: o.a % 3 === 0 ? null : pick(o.a).id === pick(o.b).id ? undefined : undefined, title: 'n' });
          else if (o.k === 'move') tally.move(pick(o.a).id, o.dir ? -1 : 1);
          else if (o.k === 'indent') tally.indent(pick(o.a).id);
          else if (o.k === 'outdent') tally.outdent(pick(o.a).id);
          else if (o.k === 'moveTo') { const t = pick(o.b); tally.moveTaskTo(pick(o.a).id, { parentId: o.dir ? t.id : t.parentId }); }
          else if (o.k === 'toggle') tally.toggle(pick(o.a).id);
          else tally.undo();
        } catch (e) { if (!(e instanceof ValidationError) && !/own subtree|levels deep|not found|unknown/.test((e as Error).message)) throw e; }
        expect(tally.workspace.verify()).toEqual([]);
      }
    }), { numRuns: 60 });
  });
});

describe('a failed save is kept and retried, never dropped', () => {
  it('keeps unsaved edits in order, reports once per streak, and writes everything when the store recovers', async () => {
    const store = new MemoryStore(); const errors: string[] = [];
    let broken = true; const saved: string[] = [];
    const tally = await Tally.open({ store, retryMs: 20, onPersistError: e => errors.push((e as Error).message), record: async m => { if (broken) throw new Error('disk full'); saved.push(...m.projects.map(p => 'p:' + p.name), ...m.tasks.map(t => 't:' + t.title)); await store.commit(m.projects, m.tasks); } });
    const p = tally.createProject({ name: 'P' });
    tally.addTask({ projectId: p.id, title: 'one' }); tally.addTask({ projectId: p.id, title: 'two' });
    await tally.flush();
    expect(tally.hasUnsaved()).toBe(true);
    expect(errors).toEqual(['disk full']);                               // once, not once per edit or per retry
    await new Promise(r => setTimeout(r, 70));                           // several retries, all failing
    expect(errors).toHaveLength(1);
    broken = false;
    await new Promise(r => setTimeout(r, 60)); await tally.flush();
    expect(tally.hasUnsaved()).toBe(false);
    expect(saved).toEqual(['p:P', 't:one', 't:two']);                    // nothing lost, original order
    expect((await store.loadAll()).tasks.map(t => t.title).sort()).toEqual(['one', 'two']);
  });

  it('a later edit also flushes the earlier unsaved ones first, and a new failure streak reports again', async () => {
    const store = new MemoryStore(); const errors: string[] = []; let broken = true;
    const tally = await Tally.open({ store, retryMs: 10_000, onPersistError: e => errors.push((e as Error).message), record: async m => { if (broken) throw new Error('boom'); await store.commit(m.projects, m.tasks); } });
    tally.createProject({ name: 'A' }); await tally.flush();
    broken = false;
    tally.createProject({ name: 'B' }); await tally.flush();             // this drain writes A then B
    expect((await store.loadAll()).projects.map(p => p.name).sort()).toEqual(['A', 'B']);
    broken = true; tally.createProject({ name: 'C' }); await tally.flush();
    expect(errors).toEqual(['boom', 'boom']);
  });

  it('onSaved fires only for edits that really reached the store', async () => {
    const store = new MemoryStore(); let saved = 0, broken = true;
    const tally = await Tally.open({ store, retryMs: 10_000, onSaved: () => { saved++; }, record: async m => { if (broken) throw new Error('x'); await store.commit(m.projects, m.tasks); } });
    tally.createProject({ name: 'A' }); await tally.flush();
    expect(saved).toBe(0);
    broken = false; tally.createProject({ name: 'B' }); await tally.flush();
    expect(saved).toBe(2);
  });
});

describe('backup of everything', () => {
  it('exports every project including nested, paused and archived ones, and restores into a fresh app', async () => {
    const { tally } = await make();
    const a = tally.createProject({ name: 'A', shortDescription: 'first' }); const b = tally.createProject({ name: 'B', parentId: a.id });
    const c = tally.createProject({ name: 'C' });
    const g = tally.addTask({ projectId: a.id, title: 'group', tags: ['x'], priority: 2, dueDate: '2027-01-01', description: 'details' });
    const leaf = tally.addTask({ projectId: a.id, parentId: g.id, title: 'leaf' }); tally.toggle(leaf.id);
    tally.addTask({ projectId: b.id, title: 'in B' });
    tally.updateProject(c.id, { status: 'archived' });
    const file = tally.exportAll();
    const { tally: fresh } = await make();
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
    const { tally } = await make();
    expect(() => tally.exportAll()).toThrow(/nothing to back up/);
  });
});
