import { normIso, toProjectRow, toTaskRow, type Project, type ProjectRow, type Task, type TaskRow } from '@pace/core';
import type { LocalStore, RowKey, Table } from '@pace/sync';

interface OutboxEntry<R> { id: string; seq: number; row: R }

export type Migration = (db: IDBDatabase, tx: IDBTransaction) => void;
/** Schema history, oldest first. The database version is the length of this list: NEVER edit an entry, only append. */
export const MIGRATIONS: readonly Migration[] = [
  db => {
    db.createObjectStore('projects', { keyPath: 'id' });
    db.createObjectStore('tasks', { keyPath: 'id' });
    db.createObjectStore('outbox_projects', { keyPath: 'id' }).createIndex('seq', 'seq');
    db.createObjectStore('outbox_tasks', { keyPath: 'id' }).createIndex('seq', 'seq');
    db.createObjectStore('rejected', { autoIncrement: true });
    db.createObjectStore('meta', { keyPath: 'key' });
  },
];

const req = <T>(r: IDBRequest<T>): Promise<T> => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/**
 * LocalStore backed by IndexedDB (the web app's database; also what a PWA keeps offline).
 * Entities and the upload queue are written in ONE transaction, so an edit can never be saved without being queued.
 * Behaviour is identical to MemoryStore; test/store-contract.test.ts runs the same tests against both.
 */
export class IndexedDbStore implements LocalStore {
  private seq = Date.now() * 1000;
  private constructor(private readonly db: IDBDatabase) {
    // Another tab (or a newer copy of the app) wants to upgrade the schema: get out of its way instead of blocking it forever.
    // Later calls then say what happened, and the app keeps the unsaved edits in memory and retries (see Pace.persist).
    db.onversionchange = () => { this.stale = true; db.close(); };
  }
  private stale = false;

  /**
   * Open (creating or upgrading) the database. Upgrades run `migrations[oldVersion..]` in order inside the browser's
   * upgrade transaction, so a migration that throws leaves the database exactly as it was.
   */
  static async open(name = 'pace', factory: IDBFactory = indexedDB, migrations: readonly Migration[] = MIGRATIONS): Promise<IndexedDbStore> {
    const open = factory.open(name, migrations.length);
    open.onupgradeneeded = e => { for (let v = e.oldVersion; v < migrations.length; v++) migrations[v]!(open.result, open.transaction!); };
    try { return new IndexedDbStore(await req(open)); }
    catch (e) {
      if ((e as DOMException)?.name === 'VersionError') throw new Error('The data on this device was written by a newer version of Pace. Reload the page to get the newest version.');
      throw e;
    }
  }

  close(): void { this.db.close(); }

  private run<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let t: IDBTransaction;
      try { t = this.db.transaction(stores, mode); }
      catch (e) {
        reject(this.stale || (e as DOMException)?.name === 'InvalidStateError' ? new Error('Pace was updated in another tab. Reload this page to continue.') : e);
        return;
      }
      let result: T;
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('transaction aborted'));
      fn(t).then(r => { result = r; }, e => { try { t.abort(); } catch { /* already finished */ } reject(e); });
    });
  }

  async loadAll() {
    return this.run(['projects', 'tasks'], 'readonly', async t => ({
      projects: await req<Project[]>(t.objectStore('projects').getAll()),
      tasks: await req<Task[]>(t.objectStore('tasks').getAll()),
    }));
  }
  private getMany<T>(store: string, ids: string[]): Promise<T[]> {
    return this.run([store], 'readonly', async t => {
      const os = t.objectStore(store);
      const out: T[] = [];
      for (const id of ids) { const v = (await req<unknown>(os.get(id))) as T | undefined; if (v !== undefined) out.push(v); }
      return out;
    });
  }
  getProjects(ids: string[]) { return this.getMany<Project>('projects', ids); }
  getTasks(ids: string[]) { return this.getMany<Task>('tasks', ids); }

  async commit(projects: Project[], tasks: Task[]) {
    await this.run(['projects', 'tasks', 'outbox_projects', 'outbox_tasks'], 'readwrite', async t => {
      for (const p of projects) { t.objectStore('projects').put(p); t.objectStore('outbox_projects').put({ id: p.id, seq: ++this.seq, row: toProjectRow(p) } satisfies OutboxEntry<ProjectRow>); }
      for (const k of tasks) { t.objectStore('tasks').put(k); t.objectStore('outbox_tasks').put({ id: k.id, seq: ++this.seq, row: toTaskRow(k) } satisfies OutboxEntry<TaskRow>); }
    });
  }
  async applyRemote(projects: Project[], tasks: Task[]) {
    await this.run(['projects', 'tasks'], 'readwrite', async t => {
      for (const p of projects) t.objectStore('projects').put(p);
      for (const k of tasks) t.objectStore('tasks').put(k);
    });
  }

  async peekOutbox(limit: number) {
    const slice = <R>(store: string, t: IDBTransaction) => new Promise<R[]>((resolve, reject) => {
      const out: R[] = [];
      const c = t.objectStore(store).index('seq').openCursor();
      c.onerror = () => reject(c.error);
      c.onsuccess = () => { const cur = c.result; if (!cur || out.length >= limit) resolve(out); else { out.push((cur.value as OutboxEntry<R>).row); cur.continue(); } };
    });
    return this.run(['outbox_projects', 'outbox_tasks'], 'readonly', async t => ({
      projects: await slice<ProjectRow>('outbox_projects', t),
      tasks: await slice<TaskRow>('outbox_tasks', t),
    }));
  }

  async ackOutbox(projects: RowKey[], tasks: RowKey[]) {
    await this.run(['outbox_projects', 'outbox_tasks'], 'readwrite', async t => {
      for (const [store, keys] of [['outbox_projects', projects], ['outbox_tasks', tasks]] as const) {
        const os = t.objectStore(store);
        for (const k of keys) {
          const e = await req<OutboxEntry<{ client_updated_at: string }> | undefined>(os.get(k.id));
          if (e && normIso(e.row.client_updated_at) === k.updatedAt) os.delete(k.id);   // keep it if a newer edit replaced it meanwhile
        }
      }
    });
  }

  async rejectOutbox(table: Table, id: string, reason: string) {
    await this.run(['outbox_projects', 'outbox_tasks', 'rejected'], 'readwrite', async t => {
      t.objectStore(table === 'projects' ? 'outbox_projects' : 'outbox_tasks').delete(id);
      t.objectStore('rejected').add({ table, id, reason });
    });
  }
  rejected() { return this.run(['rejected'], 'readonly', t => req<Array<{ table: Table; id: string; reason: string }>>(t.objectStore('rejected').getAll())); }

  async retryRejected() {
    await this.run(['projects', 'tasks', 'outbox_projects', 'outbox_tasks', 'rejected'], 'readwrite', async t => {
      for (const d of await req<Array<{ table: Table; id: string }>>(t.objectStore('rejected').getAll())) {
        if (d.table === 'projects') { const p = await req<Project | undefined>(t.objectStore('projects').get(d.id)); if (p) t.objectStore('outbox_projects').put({ id: p.id, seq: ++this.seq, row: toProjectRow(p) }); }
        else { const k = await req<Task | undefined>(t.objectStore('tasks').get(d.id)); if (k) t.objectStore('outbox_tasks').put({ id: k.id, seq: ++this.seq, row: toTaskRow(k) }); }
      }
      t.objectStore('rejected').clear();
    });
  }
  async enqueueAll() {
    await this.run(['projects', 'tasks', 'outbox_projects', 'outbox_tasks'], 'readwrite', async t => {
      for (const p of await req<Project[]>(t.objectStore('projects').getAll())) t.objectStore('outbox_projects').put({ id: p.id, seq: ++this.seq, row: toProjectRow(p) });
      for (const k of await req<Task[]>(t.objectStore('tasks').getAll())) t.objectStore('outbox_tasks').put({ id: k.id, seq: ++this.seq, row: toTaskRow(k) });
    });
  }
  async clearAll() {
    const stores = ['projects', 'tasks', 'outbox_projects', 'outbox_tasks', 'rejected'];
    await this.run(stores, 'readwrite', async t => { for (const s of stores) t.objectStore(s).clear(); });
  }
  outboxSize() {
    return this.run(['outbox_projects', 'outbox_tasks'], 'readonly', async t => (await req(t.objectStore('outbox_projects').count())) + (await req(t.objectStore('outbox_tasks').count())));
  }
  getMeta(key: string) { return this.run(['meta'], 'readonly', async t => ((await req<{ key: string; value: string } | undefined>(t.objectStore('meta').get(key)))?.value ?? null)); }
  async setMeta(key: string, value: string | null) {
    await this.run(['meta'], 'readwrite', async t => { if (value === null) t.objectStore('meta').delete(key); else t.objectStore('meta').put({ key, value }); });
  }
}
