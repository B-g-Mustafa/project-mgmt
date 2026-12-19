import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { normIso, toTaskRow, type Project, type Task } from '@pace/core';
import { MemoryStore, type LocalStore } from '@pace/sync';
import { describe, expect, it } from 'vitest';
import { IndexedDbStore, SqlLocalStore } from '../src';
import { NodeSqliteDriver } from './helpers/node-sqlite';

const proj = (id: string, extra: Partial<Project> = {}): Project => ({ id, parentId: null, position: 'a0', name: id, shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0, dueDate: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null, ...extra });
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, projectId: 'p1', parentId: null, position: 'a0', title: id, shortDescription: '', description: '', done: false, completedAt: null, dueDate: null, priority: 0, tags: ['x'], collapsed: false, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null, ...extra });

const impls: Array<[string, () => Promise<LocalStore>]> = [
  ['MemoryStore', async () => new MemoryStore()],
  ['IndexedDbStore', async () => IndexedDbStore.open(`t-${Math.random()}`, new IDBFactory())],
  ['SqlLocalStore (SQLite)', async () => SqlLocalStore.open(new NodeSqliteDriver())],
];

describe.each(impls)('LocalStore contract: %s', (_name, make) => {
  it('commit saves entities and queues them together; applyRemote saves without queueing', async () => {
    const s = await make();
    await s.commit([proj('p1')], [task('t1')]);
    await s.applyRemote([proj('p2')], [task('t2')]);
    const all = await s.loadAll();
    expect(all.projects.map(p => p.id).sort()).toEqual(['p1', 'p2']);
    expect(all.tasks.map(t => t.id).sort()).toEqual(['t1', 't2']);
    expect(await s.outboxSize()).toBe(2);
    const box = await s.peekOutbox(10);
    expect(box.projects.map(r => r.id)).toEqual(['p1']);
    expect(box.tasks.map(r => r.id)).toEqual(['t1']);
  });

  it('round-trips every task field (tags array included)', async () => {
    const s = await make();
    const t = task('t1', { title: 'Ünï ✓', tags: ['a', 'b'], priority: 3, done: true, completedAt: '2026-12-02T00:00:00.000Z', dueDate: '2027-01-01', collapsed: true });
    await s.commit([], [t]);
    expect((await s.getTasks(['t1']))[0]).toEqual(t);
    expect(await s.getTasks(['missing'])).toEqual([]);
  });

  it('keeps one queue entry per id: the latest', async () => {
    const s = await make();
    await s.commit([], [task('t1', { title: 'v1', updatedAt: '2026-12-02T00:00:00.000Z' })]);
    await s.commit([], [task('t1', { title: 'v2', updatedAt: '2026-12-03T00:00:00.000Z' })]);
    expect(await s.outboxSize()).toBe(1);
    expect((await s.peekOutbox(5)).tasks[0]!.title).toBe('v2');
  });

  it('peeks oldest first and honours the limit', async () => {
    const s = await make();
    for (const id of ['c', 'a', 'b']) await s.commit([], [task(id)]);
    expect((await s.peekOutbox(2)).tasks.map(r => r.id)).toEqual(['c', 'a']);
  });

  it('ack removes an entry only if it has not been superseded', async () => {
    const s = await make();
    const v1 = task('t1', { updatedAt: '2026-12-02T00:00:00.000Z' });
    await s.commit([], [v1]);
    await s.commit([], [task('t1', { title: 'newer', updatedAt: '2026-12-03T00:00:00.000Z' })]);
    await s.ackOutbox([], [{ id: 't1', updatedAt: normIso(toTaskRow(v1).client_updated_at) }]);
    expect(await s.outboxSize()).toBe(1);
    await s.ackOutbox([], [{ id: 't1', updatedAt: '2026-12-03T00:00:00.000Z' }]);
    expect(await s.outboxSize()).toBe(0);
  });

  it('rejectOutbox moves a row out of the queue and remembers why', async () => {
    const s = await make();
    await s.commit([proj('p1')], [task('t1')]);
    await s.rejectOutbox('tasks', 't1', 'check constraint');
    expect(await s.outboxSize()).toBe(1);
    expect(await s.rejected()).toEqual([{ table: 'tasks', id: 't1', reason: 'check constraint' }]);
    expect((await s.getTasks(['t1']))).toHaveLength(1);       // the local copy stays
  });

  it('retryRejected puts refused rows back in the queue (as they are now) and forgets the refusals', async () => {
    const s = await make();
    await s.commit([proj('p1')], [task('t1', { title: 'v1' })]);
    await s.rejectOutbox('projects', 'p1', 'no such column'); await s.rejectOutbox('tasks', 't1', 'bad');
    expect(await s.outboxSize()).toBe(0); expect(await s.rejected()).toHaveLength(2);
    await s.commit([], [task('t1', { title: 'v2', updatedAt: '2026-12-05T00:00:00.000Z' })]);          // edited since: the retry must send the current copy
    await s.retryRejected();
    expect(await s.rejected()).toEqual([]);
    const box = await s.peekOutbox(10);
    expect(box.projects.map(r => r.id)).toEqual(['p1']); expect(box.tasks.map(r => [r.id, r.title])).toEqual([['t1', 'v2']]);
    await s.retryRejected();                                                                           // nothing set aside: harmless
    expect(await s.outboxSize()).toBe(2);
  });

  it('retryRejected ignores a refused row that no longer exists locally', async () => {
    const s = await make();
    await s.rejectOutbox('tasks', 'ghost', 'x');
    await s.retryRejected();
    expect(await s.outboxSize()).toBe(0); expect(await s.rejected()).toEqual([]);
  });

  it('enqueueAll queues everything; clearAll empties it all', async () => {
    const s = await make();
    await s.applyRemote([proj('p1')], [task('t1'), task('t2')]);
    expect(await s.outboxSize()).toBe(0);
    await s.enqueueAll();
    expect(await s.outboxSize()).toBe(3);
    await s.clearAll();
    expect(await s.outboxSize()).toBe(0);
    expect((await s.loadAll()).tasks).toEqual([]);
  });

  it('stores meta values and deletes them with null', async () => {
    const s = await make();
    expect(await s.getMeta('k')).toBeNull();
    await s.setMeta('k', 'v');
    expect(await s.getMeta('k')).toBe('v');
    await s.setMeta('k', null);
    expect(await s.getMeta('k')).toBeNull();
  });
});

describe('IndexedDbStore persistence', () => {
  it('survives closing and reopening the database, queue included', async () => {
    const factory = new IDBFactory();
    const a = await IndexedDbStore.open('keep', factory);
    await a.commit([proj('p1')], [task('t1', { title: 'saved' })]);
    await a.setMeta('cursor.tasks', '2026-12-01T00:00:00.000Z');
    a.close();
    const b = await IndexedDbStore.open('keep', factory);
    expect((await b.loadAll()).tasks[0]!.title).toBe('saved');
    expect(await b.outboxSize()).toBe(2);
    expect(await b.getMeta('cursor.tasks')).toBe('2026-12-01T00:00:00.000Z');
  });

  it('a failed write leaves nothing half-saved', async () => {
    const s = await IndexedDbStore.open(`t-${Math.random()}`, new IDBFactory());
    const bad = { ...task('t1'), id: undefined } as unknown as Task;       // no key: the put throws inside the transaction
    await expect(s.commit([proj('p1')], [bad])).rejects.toBeTruthy();
    expect((await s.loadAll()).projects).toEqual([]);
    expect(await s.outboxSize()).toBe(0);
  });
});
