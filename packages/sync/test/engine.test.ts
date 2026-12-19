import { toTaskRow, type TaskRow } from '@pace/core';
import { describe, expect, it } from 'vitest';
import { FULL_RESYNC_AFTER_MS, PULL_OVERLAP_MS, SyncError, toSyncError, type SyncRemote } from '../src';
import { FakeRemote } from '../src/testing';
import { at, device, flush, mkProject, mkTask, seedMutations } from './helpers';

async function seeded(remote: FakeRemote) {
  const a = device(remote);
  for (const m of seedMutations().mutations) await a.engine.record(m);
  await a.engine.sync();
  return a;
}
const counts = async (d: ReturnType<typeof device>, project = 'p1') => (await d.workspace()).projectCounts(project);

describe('push and pull', () => {
  it('uploads local edits and empties the queue', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    expect(remote.projects.size).toBe(1);
    expect(remote.tasks.size).toBe(3);
    expect(a.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0, rejected: 0, error: null });
    expect(a.engine.getStatus().lastSyncAt).not.toBeNull();
  });

  it('a second device pulls everything and reports what changed', async () => {
    const remote = new FakeRemote();
    await seeded(remote);
    const b = device(remote);
    await b.engine.sync();
    expect(await counts(b)).toEqual({ done: 0, total: 2 }); // t1 and t3 are leaves
    expect(b.changes).toHaveLength(1);
    expect(b.changes[0]!.tasks.map(t => t.id).sort()).toEqual(['t1', 't2', 't3']);
    expect(b.changes[0]!.projects.map(p => p.id)).toEqual(['p1']);
  });

  it('ticking on one device changes the progress on the other', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    const b = device(remote); await b.engine.sync();
    const ws = await a.workspace();
    await a.edit(ws, w => w.setDone('t1', true, at(10)));
    await a.engine.sync();
    await b.engine.sync();
    expect(await counts(b)).toEqual({ done: 1, total: 2 });
    expect((await b.workspace()).getTask('t1')!.completedAt).toBe(at(10));
  });

  it('pulls in pages and remembers the cursor', async () => {
    const remote = new FakeRemote();
    const a = device(remote);
    const { ws } = seedMutations();
    await a.engine.record(ws.addProject({ ...ws.getProject('p1')!, id: 'p2' }));
    for (let i = 0; i < 7; i++) await a.engine.record(ws.addTask(mkTask(`x${i}`, 'p2', null, { updatedAt: at(2) }), at(2)));
    await a.engine.sync();
    const b = device(remote, { pageSize: 2 });
    await b.engine.sync();
    expect((await b.store.loadAll()).tasks).toHaveLength(7);
    expect(await b.store.getMeta('cursor.tasks')).not.toBeNull();
  });

  it('a repeat pull inside the overlap window re-reads rows but reports no change', async () => {
    const remote = new FakeRemote();
    await seeded(remote);
    const b = device(remote);
    await b.engine.sync();
    expect(b.changes).toHaveLength(1);
    const before = remote.pullCalls;
    await b.engine.sync();
    expect(remote.pullCalls).toBeGreaterThan(before);   // it did ask again (overlap)
    expect(b.changes).toHaveLength(1);                   // but nothing new to apply
  });

  it('folds overlapping sync() calls into one run plus one follow-up', async () => {
    const remote = new FakeRemote();
    const a = device(remote);
    await a.engine.record(seedMutations().mutations[0]!);
    await Promise.all([a.engine.sync(), a.engine.sync(), a.engine.sync()]);
    expect(remote.pushCalls).toBe(1);
    expect(remote.pullCalls).toBeLessThanOrEqual(4);
  });
});

describe('conflicts (newest row wins)', () => {
  it('concurrent edits to one task converge on the later one everywhere', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    const b = device(remote); await b.engine.sync();
    await a.edit(await a.workspace(), w => w.updateTask('t1', { title: 'from A' }, at(20)));
    await b.edit(await b.workspace(), w => w.updateTask('t1', { title: 'from B' }, at(30)));
    await a.engine.sync(); await b.engine.sync(); await a.engine.sync();
    expect((await a.workspace()).getTask('t1')!.title).toBe('from B');
    expect((await b.workspace()).getTask('t1')!.title).toBe('from B');
    expect(remote.tasks.get('t1')!.title).toBe('from B');
  });

  it('a stale offline write is skipped by the server and the device then converges', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    const b = device(remote); await b.engine.sync();
    remote.online = true;
    await a.edit(await a.workspace(), w => w.updateTask('t1', { title: 'old offline edit' }, at(15)));   // never synced yet
    await b.edit(await b.workspace(), w => w.updateTask('t1', { title: 'newer edit' }, at(40)));
    await b.engine.sync();
    await a.engine.sync();                                                                               // A's older write loses
    expect(remote.tasks.get('t1')!.title).toBe('newer edit');
    expect((await a.workspace()).getTask('t1')!.title).toBe('newer edit');
    expect(a.engine.getStatus().pending).toBe(0);
  });

  it('an older server row that arrives during a pull never overwrites a newer local edit', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    const ws = await a.workspace();
    const racing: SyncRemote = Object.create(remote);
    racing.pullTasks = async (since, limit) => {
      const rows = await remote.pullTasks(since, limit);                                   // the server still has the old title
      await a.engine.record(ws.updateTask('t1', { title: 'edited mid-pull' }, at(80)));    // the user types while the pull is in flight
      return rows;
    };
    const engine = new (a.engine.constructor as new (o: object) => typeof a.engine)({ store: a.store, remote: racing, scheduler: a.sched, now: () => a.clock.t });
    await a.store.setMeta('cursor.tasks', null);                                           // force a full re-read of the old rows
    await engine.sync();
    expect((await a.workspace()).getTask('t1')!.title).toBe('edited mid-pull');             // the pull did not clobber it
    expect(await a.store.outboxSize()).toBe(1);                                             // it is still queued
    await engine.sync();
    expect(remote.tasks.get('t1')!.title).toBe('edited mid-pull');                          // and goes up on the next pass
  });

  it('deletes travel as tombstones and update the other device’s progress', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    const b = device(remote); await b.engine.sync();
    await a.edit(await a.workspace(), w => w.removeTask('t2', at(50)));      // removes t2 and its child t3
    await a.engine.sync(); await b.engine.sync();
    const wsB = await b.workspace();
    expect(wsB.getTask('t2')).toBeUndefined();
    expect(wsB.projectCounts('p1')).toEqual({ done: 0, total: 1 });
    expect(remote.tasks.get('t2')!.deleted_at).toBe(at(50));
  });

  it('keeps only the latest of several offline edits to the same row', async () => {
    const remote = new FakeRemote(); remote.online = false;
    const a = device(remote);
    const { ws, mutations } = seedMutations();
    for (const m of mutations) await a.engine.record(m);
    for (let i = 1; i <= 3; i++) await a.engine.record(ws.updateTask('t1', { title: `v${i}` }, at(10 + i)));
    expect(await a.store.outboxSize()).toBe(4);           // 1 project + 3 tasks, not 6 task rows
    remote.online = true;
    await a.engine.sync();
    expect(remote.tasks.get('t1')!.title).toBe('v3');
  });

  it('does not drop an edit made while an upload was in flight', async () => {
    const remote = new FakeRemote();
    const a = device(remote);
    const { ws, mutations } = seedMutations();
    for (const m of mutations) await a.engine.record(m);
    const racing: SyncRemote = Object.create(remote);
    let fired = false;
    racing.pushTasks = async (rows: TaskRow[]) => {
      await remote.pushTasks(rows);
      if (!fired) { fired = true; await a.engine.record(ws.updateTask('t1', { title: 'typed during upload' }, at(60))); }
    };
    const engine = new (a.engine.constructor as new (o: object) => typeof a.engine)({ store: a.store, remote: racing, scheduler: a.sched, now: () => a.clock.t });
    await engine.sync();
    expect(remote.tasks.get('t1')!.title).toBe('typed during upload');
    expect(await a.store.outboxSize()).toBe(0);
  });
});

describe('failures and recovery', () => {
  it('offline: keeps edits, reports offline, retries with backoff and recovers', async () => {
    const remote = new FakeRemote(); remote.online = false;
    const a = device(remote);
    for (const m of seedMutations().mutations) await a.engine.record(m);
    await a.engine.sync();
    expect(a.engine.getStatus()).toMatchObject({ state: 'offline', pending: 4 });
    expect(a.sched.pending).toEqual([2_000]);
    await a.sched.advance(2_000);                       // first retry fails too
    expect(a.sched.pending).toEqual([5_000]);
    await a.sched.advance(5_000);
    expect(a.sched.pending).toEqual([15_000]);
    remote.online = true;
    await a.sched.advance(15_000);
    expect(a.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
    expect(remote.tasks.size).toBe(3);
    expect(a.sched.pending).toEqual([]);
  });

  it('signed out: stops retrying until resume()', async () => {
    const remote = new FakeRemote();
    const a = device(remote);
    await a.engine.record(seedMutations().mutations[0]!);
    remote.failNext('auth', 'JWT expired');
    await a.engine.sync();
    expect(a.engine.getStatus()).toMatchObject({ state: 'signed-out', error: 'JWT expired', pending: 1 });
    expect(a.sched.pending).toEqual([]);
    await a.engine.resume();
    expect(a.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0 });
  });

  it('server unavailable: retries slowly and says so', async () => {
    const remote = new FakeRemote();
    const a = device(remote);
    await a.engine.record(seedMutations().mutations[0]!);
    remote.failNext('unavailable', 'HTTP 503');
    await a.engine.sync();
    expect(a.engine.getStatus()).toMatchObject({ state: 'unavailable', error: 'HTTP 503' });
    expect(a.sched.pending).toEqual([2_000]);
    await a.sched.advance(2_000);
    expect(a.engine.getStatus().state).toBe('idle');
  });

  it('a row the server refuses cannot block the rows behind it', async () => {
    const remote = new FakeRemote();
    const a = device(remote);
    const { ws, mutations } = seedMutations();
    for (const m of mutations) await a.engine.record(m);
    await a.engine.record(ws.updateTask('t1', { title: '' }, at(5)));          // violates the title constraint
    await a.engine.record(ws.updateTask('t3', { title: 'good edit' }, at(5)));
    await a.engine.sync();
    expect(remote.tasks.get('t3')!.title).toBe('good edit');
    expect(a.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0, rejected: 1 });
    expect((await a.store.rejected())[0]).toMatchObject({ table: 'tasks', id: 't1' });
  });
});

describe('a database that is missing a migration', () => {
  it('keeps every row queued, says what to do, and uploads everything once the database is fixed', async () => {
    const remote = new FakeRemote(); const a = device(remote);
    // the server has no "priority" column yet: this is what PostgREST answers, and how toSyncError classifies it
    let migrated = false;
    const real = remote.validate;
    remote.validate = (t, r) => { if (t === 'projects' && !migrated) throw toSyncError({ code: 'PGRST204', message: "Could not find the 'priority' column of 'projects' in the schema cache" }, 400); return real(t, r); };
    for (const m of seedMutations().mutations) await a.engine.record(m);
    await a.engine.sync();
    const st = a.engine.getStatus();
    expect(st.state).toBe('unavailable'); expect(st.rejected).toBe(0);                               // nothing was set aside
    expect(st.error).toMatch(/database is out of date.*supabase\/migrations/);
    expect(st.pending).toBeGreaterThan(0); expect(remote.projects.size).toBe(0);
    migrated = true;
    await a.engine.resume();
    expect(remote.projects.size).toBe(1); expect(remote.tasks.size).toBe(3);
    expect(a.engine.getStatus()).toMatchObject({ state: 'idle', pending: 0, rejected: 0 });
  });

  it('rows refused for real can be sent again after the cause is fixed', async () => {
    const remote = new FakeRemote(); const a = device(remote);
    let broken = true;
    remote.validate = (t, r) => (t === 'projects' && broken ? 'check constraint "projects_name_check"' : null) ?? (t === 'tasks' && !(r as TaskRow).title ? 'bad' : null);
    for (const m of seedMutations().mutations) await a.engine.record(m);
    await a.engine.sync();
    expect(a.engine.getStatus()).toMatchObject({ rejected: 1, pending: 0 }); expect(remote.projects.size).toBe(0); expect(remote.tasks.size).toBe(3);
    broken = false;
    await a.engine.sync();                                                                          // a plain sync does not retry set-aside rows
    expect(remote.projects.size).toBe(0);
    await a.engine.retryRejected();
    expect(remote.projects.size).toBe(1);
    expect(a.engine.getStatus()).toMatchObject({ rejected: 0, pending: 0, state: 'idle' });
    expect(await a.store.rejected()).toEqual([]);
  });
});

describe('realtime', () => {
  it('another device’s change triggers a debounced pull', async () => {
    const remote = new FakeRemote();
    const a = await seeded(remote);
    const b = device(remote);
    const stop = b.engine.start();
    await flush();
    expect((await b.store.loadAll()).tasks).toHaveLength(3);
    await a.edit(await a.workspace(), w => w.setDone('t1', true, at(70)));
    await a.engine.sync();                               // remote.notify() fires b's subscription
    expect(b.sched.pending).toContain(300);
    expect((await b.workspace()).getTask('t1')!.done).toBe(false);
    await b.sched.advance(300); await flush();
    expect((await b.workspace()).getTask('t1')!.done).toBe(true);
    stop();
    const calls = remote.pullCalls;
    remote.notify(); await b.sched.advance(1_000); await flush();
    expect(remote.pullCalls).toBe(calls);                // unsubscribed
  });
});

describe('signing in on a device that already has data', () => {
  it('merge: uploads local rows; the newer copy of each row wins', async () => {
    const remote = new FakeRemote();
    const cloud = await seeded(remote);
    await cloud.edit(await cloud.workspace(), w => w.updateTask('t1', { title: 'cloud title' }, at(30)));
    await cloud.engine.sync();
    const local = device(remote);
    await local.store.commit([mkProjectLocal()], [mkTask('t1', 'p1', null, { title: 'older local title', updatedAt: at(5) }), mkTask('only-local', 'p1', null, { updatedAt: at(6) })]);
    await local.engine.adoptCloud('merge');
    expect(remote.tasks.get('t1')!.title).toBe('cloud title');
    expect(remote.tasks.has('only-local')).toBe(true);
    expect((await local.workspace()).getTask('t1')!.title).toBe('cloud title');
  });

  it('replace: throws away local data and takes the cloud copy', async () => {
    const remote = new FakeRemote();
    await seeded(remote);
    const local = device(remote);
    await local.store.commit([mkProjectLocal('junk')], [mkTask('junk-task', 'junk')]);
    await local.engine.adoptCloud('replace');
    const all = await local.store.loadAll();
    expect(all.projects.map(p => p.id)).toEqual(['p1']);
    expect(all.tasks.map(t => t.id).sort()).toEqual(['t1', 't2', 't3']);
    expect(remote.tasks.has('junk-task')).toBe(false);
  });
});

describe('long offline', () => {
  it('after 30 days the cursor is reset so nothing the cursor would skip is missed', async () => {
    const remote = new FakeRemote();
    await seeded(remote);
    const b = device(remote);
    await b.engine.sync();
    // a row whose server time is far older than b's cursor: a normal pull never asks for it
    remote.tasks.set('old', { ...toTaskRow(mkTask('old', 'p1')), server_updated_at: '2026-11-01T00:00:00.000Z' });
    await b.engine.sync();
    expect((await b.store.getTasks(['old']))).toHaveLength(0);
    b.clock.t += FULL_RESYNC_AFTER_MS + 1000;
    await b.engine.sync();
    expect((await b.store.getTasks(['old']))).toHaveLength(1);
  });

  it('exports its tuning constants', () => {
    expect(PULL_OVERLAP_MS).toBe(5000);
    expect(new SyncError('offline', 'x').kind).toBe('offline');
  });
});

const mkProjectLocal = (id = 'p1') => mkProject(id, { updatedAt: at(1) });
