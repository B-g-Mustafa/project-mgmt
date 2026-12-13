import { Workspace, type Mutation, type Project, type Task } from '@pace/core';
import { ManualScheduler, MemoryStore } from '../src/testing';
import { SyncEngine, type RemoteChange, type SyncRemote, type SyncStatus } from '../src';

export const T0 = Date.parse('2026-12-10T10:00:00.000Z');
/** a timestamp `min` minutes after T0 */
export const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

export const mkProject = (id: string, extra: Partial<Project> = {}): Project => ({
  id, parentId: null, position: 'a0', name: id, shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0,
  dueDate: null, createdAt: at(0), updatedAt: at(0), deletedAt: null, ...extra,
});
export const mkTask = (id: string, projectId: string, parentId: string | null = null, extra: Partial<Task> = {}): Task => ({
  id, projectId, parentId, position: 'a0', title: id, shortDescription: '', description: '', done: false, completedAt: null,
  dueDate: null, priority: 0, tags: [], collapsed: false, createdAt: at(0), updatedAt: at(0), deletedAt: null, ...extra,
});

export function device(remote: SyncRemote, o: { pageSize?: number } = {}) {
  const store = new MemoryStore();
  const sched = new ManualScheduler();
  const clock = { t: T0 };
  const changes: RemoteChange[] = [];
  const statuses: SyncStatus[] = [];
  const engine = new SyncEngine({ store, remote, scheduler: sched, now: () => clock.t, pageSize: o.pageSize, onStatus: s => statuses.push(s), onRemoteChange: c => changes.push(c) });
  const workspace = async () => { const a = await store.loadAll(); return Workspace.from(a.projects, a.tasks); };
  /** run a Workspace edit and record its mutation, like the app does */
  const edit = async (ws: Workspace, fn: (ws: Workspace) => Mutation) => { await engine.record(fn(ws)); };
  return { store, engine, sched, clock, changes, statuses, workspace, edit };
}
export type Device = ReturnType<typeof device>;

/** A workspace pre-loaded with one project and a few tasks, as mutations ready to record. */
export function seedMutations(): { ws: Workspace; mutations: Mutation[] } {
  const ws = Workspace.from([], []);
  const mutations: Mutation[] = [];
  mutations.push(ws.addProject(mkProject('p1', { updatedAt: at(1) })));
  mutations.push(ws.addTask(mkTask('t1', 'p1', null, { position: 'a0', updatedAt: at(1) }), at(1)));
  mutations.push(ws.addTask(mkTask('t2', 'p1', null, { position: 'a1', updatedAt: at(1) }), at(1)));
  mutations.push(ws.addTask(mkTask('t3', 'p1', 't2', { position: 'a0', updatedAt: at(1) }), at(1)));
  return { ws, mutations };
}
export const flush = () => new Promise<void>(r => setTimeout(r, 0));
