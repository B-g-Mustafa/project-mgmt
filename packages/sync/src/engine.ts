import {
  fromProjectRow, fromTaskRow, lastWriterWins, normIso, toProjectRow, toTaskRow,
  type Mutation, type Project, type ProjectRow, type Task, type TaskRow,
} from '@pace/core';
import {
  SyncError, type LocalStore, type RemoteChange, type Scheduler, type SyncOptions, type SyncRemote, type SyncState, type SyncStatus,
} from './types';

/** Pull this far behind the cursor each time. Covers transactions that commit slightly out of order; merging is idempotent. */
export const PULL_OVERLAP_MS = 5_000;
/** A device offline longer than this does a full pull, so tombstones the server has purged cannot resurrect rows. */
export const FULL_RESYNC_AFTER_MS = 30 * 24 * 3_600_000;
const BACKOFF_MS = [2_000, 5_000, 15_000, 60_000, 300_000];
const REALTIME_DEBOUNCE_MS = 300;

const defaultScheduler: Scheduler = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>) };

/**
 * Offline-first sync. The app records local edits (`record`), and `sync()` uploads the queue then pulls changes.
 * Conflict rule everywhere: the newer `updatedAt` wins, whole row (see `lastWriterWins` in @pace/core).
 * Calls to `sync()` never overlap; a call made while one is running is folded into one follow-up run.
 */
export class SyncEngine {
  private readonly store: LocalStore;
  private readonly remote: SyncRemote;
  private readonly now: () => number;
  private readonly sched: Scheduler;
  private readonly pageSize: number;
  private readonly onStatus?: (s: SyncStatus) => void;
  private readonly onRemoteChange?: (c: RemoteChange) => void;

  private status: SyncStatus = { state: 'idle', pending: 0, rejected: 0, lastSyncAt: null, error: null };
  private running: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private retryTimer: unknown = null;
  private debounceTimer: unknown = null;
  private unsubscribe: (() => void) | null = null;
  private stopped = false;

  constructor(o: SyncOptions) {
    this.store = o.store; this.remote = o.remote; this.onStatus = o.onStatus; this.onRemoteChange = o.onRemoteChange;
    this.now = o.now ?? Date.now; this.sched = o.scheduler ?? defaultScheduler; this.pageSize = o.pageSize ?? 500;
  }

  getStatus(): SyncStatus { return { ...this.status }; }

  /** Save a local edit and queue it for upload. Returns immediately; call `sync()` (or rely on `start()`) to upload. */
  async record(m: Mutation): Promise<void> {
    if (!m.projects.length && !m.tasks.length) return;
    await this.store.commit(m.projects, m.tasks);
    await this.setStatus({});
  }

  /** Start listening for changes from other devices and run a first sync. Returns a stop function. */
  start(): () => void {
    this.stopped = false;
    this.unsubscribe = this.remote.subscribe(() => {
      if (this.debounceTimer) this.sched.clearTimeout(this.debounceTimer);
      this.debounceTimer = this.sched.setTimeout(() => { this.debounceTimer = null; void this.sync(); }, REALTIME_DEBOUNCE_MS);
    });
    void this.sync();
    return () => this.stop();
  }

  stop(): void {
    this.stopped = true;
    this.unsubscribe?.(); this.unsubscribe = null;
    if (this.retryTimer) this.sched.clearTimeout(this.retryTimer);
    if (this.debounceTimer) this.sched.clearTimeout(this.debounceTimer);
    this.retryTimer = this.debounceTimer = null;
  }

  /** Call after the user signs in again following a 'signed-out' state. */
  async resume(): Promise<void> { this.failures = 0; return this.sync(); }

  /** Try the rows the server refused once more (after fixing whatever it objected to), then sync. */
  async retryRejected(): Promise<void> { await this.store.retryRejected(); this.failures = 0; return this.sync(); }

  /**
   * First sign-in on a device that already has data.
   *  merge:   upload everything this device has; newest-wins resolves overlaps with the cloud copy.
   *  replace: discard this device's data and take the cloud copy.
   */
  async adoptCloud(mode: 'merge' | 'replace'): Promise<void> {
    if (mode === 'merge') await this.store.enqueueAll();
    else { await this.store.clearAll(); await this.resetCursors(); }
    return this.sync();
  }

  sync(): Promise<void> {
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      try {
        do { this.again = false; await this.runOnce(); } while (this.again && !this.stopped);
      } finally { this.running = null; }
    })();
    return this.running;
  }

  // ───────────── one sync pass ─────────────
  private async runOnce(): Promise<void> {
    if (this.retryTimer) { this.sched.clearTimeout(this.retryTimer); this.retryTimer = null; }
    await this.setStatus({ state: 'syncing' });
    try {
      await this.push();
      await this.pull();
      this.failures = 0;
      await this.store.setMeta('lastSyncAt', new Date(this.now()).toISOString());
      await this.setStatus({ state: 'idle', error: null, lastSyncAt: new Date(this.now()).toISOString() });
    } catch (e) {
      const err = e instanceof SyncError ? e : new SyncError('unavailable', (e as Error).message);
      this.failures++;
      const state: SyncState = err.kind === 'offline' ? 'offline' : err.kind === 'auth' ? 'signed-out' : 'unavailable';
      await this.setStatus({ state, error: err.message });
      if (err.kind !== 'auth' && !this.stopped) {
        const delay = BACKOFF_MS[Math.min(this.failures - 1, BACKOFF_MS.length - 1)]!;
        this.retryTimer = this.sched.setTimeout(() => { this.retryTimer = null; void this.sync(); }, delay);
      }
    }
  }

  private async push(): Promise<void> {
    for (;;) {
      const batch = await this.store.peekOutbox(this.pageSize);
      if (!batch.projects.length && !batch.tasks.length) return;
      await this.pushTable('projects', batch.projects);
      await this.pushTable('tasks', batch.tasks);
      await this.setStatus({});
    }
  }

  private async pushTable(table: 'projects' | 'tasks', rows: Array<ProjectRow | TaskRow>): Promise<void> {
    if (!rows.length) return;
    const send = (r: Array<ProjectRow | TaskRow>) => (table === 'projects' ? this.remote.pushProjects(r as ProjectRow[]) : this.remote.pushTasks(r as TaskRow[]));
    const ack = (r: Array<ProjectRow | TaskRow>) => {
      const keys = r.map(x => ({ id: x.id, updatedAt: normIso(x.client_updated_at) }));
      return table === 'projects' ? this.store.ackOutbox(keys, []) : this.store.ackOutbox([], keys);
    };
    try { await send(rows); await ack(rows); return; }
    catch (e) {
      if (!(e instanceof SyncError) || e.kind !== 'rejected') throw e;
      if (rows.length === 1) { await this.store.rejectOutbox(table, rows[0]!.id, e.message); return; }
    }
    // The server refused the batch: find the bad row(s) so one poison row cannot block the queue.
    for (const row of rows) {
      try { await send([row]); await ack([row]); }
      catch (e) {
        if (e instanceof SyncError && e.kind === 'rejected') await this.store.rejectOutbox(table, row.id, e.message);
        else throw e;
      }
    }
  }

  private async pull(): Promise<void> {
    const last = await this.store.getMeta('lastSyncAt');
    if (last && this.now() - Date.parse(last) > FULL_RESYNC_AFTER_MS) await this.resetCursors();
    const changed: RemoteChange = { projects: [], tasks: [] };
    // projects first, so a child never arrives before the project it belongs to
    changed.projects = await this.pullTable('projects', (rows) => this.mergeProjects(rows as ProjectRow[]));
    changed.tasks = await this.pullTable('tasks', (rows) => this.mergeTasks(rows as TaskRow[]));
    if (changed.projects.length || changed.tasks.length) this.onRemoteChange?.(changed);
  }

  private async pullTable<T>(table: 'projects' | 'tasks', merge: (rows: Array<ProjectRow | TaskRow>) => Promise<T[]>): Promise<T[]> {
    const key = `cursor.${table}`;
    const saved = await this.store.getMeta(key);
    let since: string | null = saved ? new Date(Date.parse(saved) - PULL_OVERLAP_MS).toISOString() : null;
    let newest = saved;
    const out: T[] = [];
    for (;;) {
      const rows = table === 'projects' ? await this.remote.pullProjects(since, this.pageSize) : await this.remote.pullTasks(since, this.pageSize);
      if (!rows.length) break;
      out.push(...await merge(rows));
      const top = rows.reduce((m, r) => { const t = normIso(r.server_updated_at ?? ''); return t > m ? t : m; }, '');
      if (top && (!newest || top > newest)) newest = top;
      if (rows.length < this.pageSize || !top || top === since) break;
      since = top;
    }
    if (newest && newest !== saved) await this.store.setMeta(key, newest);
    return out;
  }

  /** Newer-wins merge of remote rows into the store. Returns only entities that actually changed here. */
  private async mergeProjects(rows: ProjectRow[]): Promise<Project[]> {
    const remote = rows.map(fromProjectRow);
    const local = new Map((await this.store.getProjects(remote.map(r => r.id))).map(p => [p.id, p]));
    const take = remote.filter(r => { const l = local.get(r.id); return !l || (lastWriterWins(l, r) === r && r.updatedAt !== l.updatedAt); });
    if (take.length) await this.store.applyRemote(take, []);
    return take;
  }
  private async mergeTasks(rows: TaskRow[]): Promise<Task[]> {
    const remote = rows.map(fromTaskRow);
    const local = new Map((await this.store.getTasks(remote.map(r => r.id))).map(t => [t.id, t]));
    const take = remote.filter(r => { const l = local.get(r.id); return !l || (lastWriterWins(l, r) === r && r.updatedAt !== l.updatedAt); });
    if (take.length) await this.store.applyRemote([], take);
    return take;
  }

  private async resetCursors(): Promise<void> {
    await this.store.setMeta('cursor.projects', null); await this.store.setMeta('cursor.tasks', null);
  }

  private async setStatus(p: Partial<SyncStatus>): Promise<void> {
    const next: SyncStatus = {
      ...this.status, ...p,
      pending: await this.store.outboxSize(),
      rejected: (await this.store.rejected()).length,
    };
    this.status = next;
    this.onStatus?.({ ...next });
  }
}

/** Convenience for apps: rows ready to hand to a store's outbox. */
export const rowsOf = (m: Mutation) => ({ projects: m.projects.map(toProjectRow), tasks: m.tasks.map(toTaskRow) });
