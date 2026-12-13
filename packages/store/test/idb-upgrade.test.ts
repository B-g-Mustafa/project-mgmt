import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { Project, Task } from '@pace/core';
import { describe, expect, it } from 'vitest';
import { IndexedDbStore, MIGRATIONS, type Migration } from '../src';

const proj = (id: string): Project => ({ id, parentId: null, position: 'a0', name: id, shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0, dueDate: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null });
const task = (id: string): Task => ({ id, projectId: 'p1', parentId: null, position: 'a0', title: id, shortDescription: '', description: '', done: true, completedAt: '2026-12-02T00:00:00.000Z', dueDate: null, priority: 2, tags: ['x'], collapsed: false, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null });

// a hypothetical second schema version: adds a store and rewrites every task in place
const v2: Migration = (db, tx) => {
  db.createObjectStore('extra', { keyPath: 'id' });
  const os = tx.objectStore('tasks'), c = os.openCursor();
  c.onsuccess = () => { const cur = c.result; if (cur) { cur.update({ ...cur.value, title: cur.value.title + ' (migrated)' }); cur.continue(); } };
};
const names = (db: IDBDatabase) => Array.from(db.objectStoreNames as unknown as ArrayLike<string>).sort();
const raw = (f: IDBFactory, name: string) => new Promise<IDBDatabase>((res, rej) => { const r = f.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

describe('IndexedDB schema upgrades', () => {
  it('the shipped schema is version 1 and creates every store the app uses', async () => {
    const f = new IDBFactory(); (await IndexedDbStore.open('t', f)).close();
    const db = await raw(f, 't');
    expect(db.version).toBe(MIGRATIONS.length);
    expect(names(db)).toEqual(['meta', 'outbox_projects', 'outbox_tasks', 'projects', 'rejected', 'tasks']);
    db.close();
  });

  it('upgrading keeps every row and every queued change, and runs only the new steps', async () => {
    const f = new IDBFactory();
    const old = await IndexedDbStore.open('t', f);
    await old.commit([proj('p1')], [task('t1'), task('t2')]);
    await old.setMeta('syncUser', 'u1'); old.close();

    const upgraded = await IndexedDbStore.open('t', f, [...MIGRATIONS, v2]);
    const all = await upgraded.loadAll();
    expect(all.tasks.map(t => t.title).sort()).toEqual(['t1 (migrated)', 't2 (migrated)']);      // the new step ran on existing rows
    expect(all.tasks[0]).toMatchObject({ done: true, priority: 2, tags: ['x'] });                    // and nothing else was disturbed
    expect(all.projects.map(p => p.id)).toEqual(['p1']);
    expect(await upgraded.outboxSize()).toBe(3);                                                      // queued, not yet uploaded: still queued
    expect(await upgraded.getMeta('syncUser')).toBe('u1');
    upgraded.close();
    const db = await raw(f, 't'); expect(db.version).toBe(2); expect(names(db)).toContain('extra'); db.close();

    const again = await IndexedDbStore.open('t', f, [...MIGRATIONS, v2]);                             // reopening does not re-run it
    expect((await again.loadAll()).tasks.map(t => t.title).sort()).toEqual(['t1 (migrated)', 't2 (migrated)']);
  });

  it('a migration that fails leaves the database exactly as it was, and the old version still works', async () => {
    const f = new IDBFactory();
    const old = await IndexedDbStore.open('t', f); await old.commit([proj('p1')], [task('t1')]); old.close();
    const bad: Migration = (db, tx) => { db.createObjectStore('half'); tx.objectStore('tasks').clear(); throw new Error('migration bug'); };
    await expect(IndexedDbStore.open('t', f, [...MIGRATIONS, bad])).rejects.toBeTruthy();
    const db = await raw(f, 't'); expect(db.version).toBe(1); expect(names(db)).not.toContain('half'); db.close();
    const back = await IndexedDbStore.open('t', f);
    expect((await back.loadAll()).tasks.map(t => t.id)).toEqual(['t1']);                              // data intact
  });

  it('data from a newer version is refused with a clear message and is not touched', async () => {
    const f = new IDBFactory();
    const newer = await IndexedDbStore.open('t', f, [...MIGRATIONS, v2]); await newer.commit([], [task('t1')]); newer.close();
    await expect(IndexedDbStore.open('t', f)).rejects.toThrow(/newer version of Pace/);
    const db = await raw(f, 't'); expect(db.version).toBe(2); db.close();
  });

  it('an open tab gets out of the way of an upgrade, and says what happened if used afterwards', async () => {
    const f = new IDBFactory();
    const tabA = await IndexedDbStore.open('t', f);
    await tabA.commit([proj('p1')], []);
    const upgrading = IndexedDbStore.open('t', f, [...MIGRATIONS, v2]);                               // "tab B" upgrades while A is open
    const tabB = await Promise.race([upgrading, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('upgrade was blocked by the other tab')), 1000))]);
    expect((await tabB.loadAll()).projects.map(p => p.id)).toEqual(['p1']);
    await expect(tabA.commit([proj('p2')], [])).rejects.toThrow(/updated in another tab/);          // A must not write with a stale schema
    expect((await tabB.loadAll()).projects.map(p => p.id)).toEqual(['p1']);
  });
});
