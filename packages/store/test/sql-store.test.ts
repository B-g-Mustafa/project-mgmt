import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Project, Task } from '@pace/core';
import { FakeAuth, FakeRemote, ManualScheduler } from '@pace/sync/testing';
import { describe, expect, it } from 'vitest';
import { SQL_MIGRATIONS, SqlLocalStore, SyncController, Pace } from '../src';
import { NodeSqliteDriver } from './helpers/node-sqlite';

const proj = (id: string, extra: Partial<Project> = {}): Project => ({ id, parentId: null, position: 'a0', name: id, shortDescription: '', longDescription: '', status: 'active', color: null, priority: 0, dueDate: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null, ...extra });
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, projectId: 'p1', parentId: null, position: 'a0', title: id, shortDescription: '', description: '', done: false, completedAt: null, dueDate: null, priority: 0, tags: [], collapsed: false, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null, ...extra });
const userVersion = async (d: NodeSqliteDriver) => Number((await d.select<{ user_version: number }>('PRAGMA user_version'))[0]!.user_version);
const tableNames = async (d: NodeSqliteDriver) => (await d.select<{ name: string }>(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).map(r => r.name);

describe('SqlLocalStore', () => {
  it('creates the schema on a new file and records its version', async () => {
    const d = new NodeSqliteDriver(); await SqlLocalStore.open(d);
    expect(await userVersion(d)).toBe(SQL_MIGRATIONS.length);
    expect(await tableNames(d)).toEqual(['meta', 'outbox_projects', 'outbox_tasks', 'projects', 'rejected', 'tasks']);
  });

  it('keeps everything, queue and meta included, in a real file across closing and reopening', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'pace-')), 'pace.db');
    const a = await SqlLocalStore.open(new NodeSqliteDriver(path));
    await a.commit([proj('p1', { name: 'Kept' })], [task('t1', { title: 'Ünï "quoted" \'single\' ✓; DROP TABLE tasks;--', tags: ['a', 'b'], done: true, completedAt: '2026-12-02T00:00:00.000Z', priority: 3, collapsed: true })]);
    await a.setMeta('cursor', 'x');
    const d2 = new NodeSqliteDriver(path); const b = await SqlLocalStore.open(d2);
    const all = await b.loadAll();
    expect(all.projects[0]!.name).toBe('Kept');
    expect(all.tasks[0]).toMatchObject({ title: 'Ünï "quoted" \'single\' ✓; DROP TABLE tasks;--', tags: ['a', 'b'], done: true, priority: 3, collapsed: true });
    expect(await b.outboxSize()).toBe(2);
    expect(await b.getMeta('cursor')).toBe('x');
    expect(await userVersion(d2)).toBe(SQL_MIGRATIONS.length);
  });

  it('a batch is all-or-nothing: one bad row saves nothing and queues nothing', async () => {
    const s = await SqlLocalStore.open(new NodeSqliteDriver());
    const bad = { ...task('t2'), position: null } as unknown as Task;                  // violates NOT NULL, after p1 and t1 were already written in the batch
    await expect(s.commit([proj('p1')], [task('t1'), bad])).rejects.toBeTruthy();
    expect((await s.loadAll())).toEqual({ projects: [], tasks: [] });
    expect(await s.outboxSize()).toBe(0);
  });

  it('works with more ids than SQLite allows in one statement', async () => {
    const s = await SqlLocalStore.open(new NodeSqliteDriver());
    const tasks = Array.from({ length: 1500 }, (_, i) => task(`t${String(i).padStart(4, '0')}`));
    await s.commit([proj('p1')], tasks);
    expect(await s.getTasks(tasks.map(t => t.id))).toHaveLength(1500);
    expect((await s.peekOutbox(2000)).tasks).toHaveLength(1500);
  });

  it('the row to upload is the CURRENT one: an edit after queueing uploads the newer data once', async () => {
    const s = await SqlLocalStore.open(new NodeSqliteDriver());
    await s.commit([], [task('t1', { title: 'v1', updatedAt: '2026-12-02T00:00:00.000Z' })]);
    await s.commit([], [task('t1', { title: 'v2', updatedAt: '2026-12-03T00:00:00.000Z' }), task('t0', { updatedAt: '2026-12-03T00:00:00.000Z' })]);
    const box = await s.peekOutbox(10);
    expect(box.tasks.map(r => [r.id, r.title])).toEqual([['t1', 'v2'], ['t0', 't0']]);              // one entry per id; the re-edited one moved to the back
    await s.ackOutbox([], [{ id: 't1', updatedAt: '2026-12-02T00:00:00.000Z' }]);                       // an ack for the OLD version
    expect(await s.outboxSize()).toBe(2);                                                              // must not remove the newer queued edit
    await s.ackOutbox([], [{ id: 't1', updatedAt: '2026-12-03T00:00:00.000Z' }, { id: 't0', updatedAt: '2026-12-03T00:00:00.000Z' }]);
    expect(await s.outboxSize()).toBe(0);
  });

  it('remote changes arriving for a queued row do not drop it from the queue', async () => {
    const s = await SqlLocalStore.open(new NodeSqliteDriver());
    await s.commit([], [task('t1', { title: 'mine', updatedAt: '2026-12-02T00:00:00.000Z' })]);
    await s.applyRemote([], [task('t2')]);
    expect((await s.peekOutbox(10)).tasks.map(r => r.id)).toEqual(['t1']);
  });
});

describe('SQLite schema upgrades', () => {
  it('a database created before projects had a priority upgrades in place: nothing lost, priority starts at none', async () => {
    const d = new NodeSqliteDriver();
    d.db.exec(SQL_MIGRATIONS[0]!.join(';\n')); d.db.exec('PRAGMA user_version = 1');                                  // exactly what the first release created
    d.db.exec(`INSERT INTO projects VALUES ('p1', NULL, 'a0', 'Old project', '', '', 'active', '#00b894', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', NULL)`);
    const s = await SqlLocalStore.open(d);
    expect((await s.loadAll()).projects[0]).toMatchObject({ id: 'p1', name: 'Old project', color: '#00b894', priority: 0 });
    await s.commit([proj('p2', { priority: 3 })], []);
    expect((await s.getProjects(['p2']))[0]!.priority).toBe(3);
    expect((await s.peekOutbox(5)).projects[0]).toMatchObject({ id: 'p2', priority: 3 });                          // and it is what gets uploaded
  });

  const v2: string[] = ['ALTER TABLE tasks ADD COLUMN note TEXT', `UPDATE tasks SET title = title || ' (migrated)'`];

  it('upgrading keeps every row and queue entry, and runs only the new steps', async () => {
    const d = new NodeSqliteDriver();
    const old = await SqlLocalStore.open(d); await old.commit([proj('p1')], [task('t1')]);
    await SqlLocalStore.open(d, [...SQL_MIGRATIONS, v2]);
    expect(await userVersion(d)).toBe(SQL_MIGRATIONS.length + 1);
    const again = await SqlLocalStore.open(d, [...SQL_MIGRATIONS, v2]);                               // reopening must not run step 2 again
    expect((await again.loadAll()).tasks[0]!.title).toBe('t1 (migrated)');
    expect(await again.outboxSize()).toBe(2);
  });

  it('a failing step rolls the whole upgrade back, including the version number', async () => {
    const d = new NodeSqliteDriver();
    const old = await SqlLocalStore.open(d); await old.commit([proj('p1')], [task('t1')]);
    await expect(SqlLocalStore.open(d, [...SQL_MIGRATIONS, ['CREATE TABLE half (x)', 'ALTER TABLE tasks ADD COLUMN y TEXT', 'THIS IS NOT SQL']])).rejects.toBeTruthy();
    expect(await userVersion(d)).toBe(SQL_MIGRATIONS.length);
    expect(await tableNames(d)).not.toContain('half');
    expect((await (await SqlLocalStore.open(d)).loadAll()).tasks.map(t => t.id)).toEqual(['t1']);
  });

  it('a file from a newer version is refused and left alone', async () => {
    const d = new NodeSqliteDriver(); await SqlLocalStore.open(d, [...SQL_MIGRATIONS, v2]);
    await expect(SqlLocalStore.open(d)).rejects.toThrow(/newer version of Pace/);
    expect(await userVersion(d)).toBe(SQL_MIGRATIONS.length + 1);
  });
});

describe('a SQLite device syncing through the real engine', () => {
  it('uploads its edits, pulls another device\'s, and converges', async () => {
    const remote = new FakeRemote(); let clock = 0;
    const now = () => new Date(Date.parse('2026-12-10T10:00:00Z') + ++clock * 1000).toISOString();
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
    async function dev(store: SqlLocalStore | import('@pace/sync').MemoryStore) {
      const sched = new ManualScheduler(), auth = new FakeAuth({ 'me@example.com': 'u1' }); let ctrl!: SyncController;
      const pace = await Pace.open({ store, now, onSaved: () => ctrl.noteLocalChange() });
      ctrl = new SyncController({ store, pace, backend: { remote, auth }, scheduler: sched }); await ctrl.start();
      await ctrl.sendCode('me@example.com'); await ctrl.verifyCode('me@example.com', auth.sent.at(-1)!.code); await settle();
      return { pace, ctrl, sched, flush: async () => { await pace.flush(); await sched.advance(900); await settle(); } };
    }
    const { MemoryStore } = await import('@pace/sync');
    const mac = await dev(await SqlLocalStore.open(new NodeSqliteDriver()));
    const web = await dev(new MemoryStore());
    const p = mac.pace.createProject({ name: 'From the Mac' }); mac.pace.addTask({ projectId: p.id, title: 'ticked' }); await mac.flush();
    await web.ctrl.syncNow(); await settle();
    expect(web.pace.projectList().map(x => x.project.name)).toEqual(['From the Mac']);
    const t = web.pace.workspace.allTasks()[0]!; web.pace.toggle(t.id); await web.flush();
    await mac.ctrl.syncNow(); await settle();
    expect(mac.pace.workspace.projectCounts(p.id)).toEqual({ done: 1, total: 1 });
  });
});
