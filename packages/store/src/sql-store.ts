import { normIso, toProjectRow, toTaskRow, type Priority, type Project, type ProjectStatus, type Task } from '@pace/core';
import type { LocalStore, RowKey, Table } from '@pace/sync';

export type SqlValue = string | number | null;
export interface SqlStatement { sql: string; params?: SqlValue[] }

/**
 * The only two things a SQLite host has to provide. Keeping it this small is deliberate:
 *  - `select` is one read.
 *  - `batch` runs several WRITE statements as ONE transaction (all or nothing). It never needs to read inside the
 *    transaction, so a host can implement it as a single native call (the Mac app does, in Rust) instead of relying on
 *    BEGIN/COMMIT sent as separate calls, which a pooled connection could split across connections.
 */
export interface SqlDriver {
  select<T = Record<string, SqlValue>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  batch(statements: SqlStatement[]): Promise<void>;
}

/**
 * Schema history, oldest first; the SQLite `user_version` is the number of steps applied. NEVER edit a step, only append.
 * The upload queue stores only (id, when), not a copy of the row: the row sent is built from the entity table at upload
 * time, so the queue can never disagree with the data, and "queue everything" is a single INSERT … SELECT.
 */
export const SQL_MIGRATIONS: readonly string[][] = [[
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY, parent_id TEXT, position TEXT NOT NULL, name TEXT NOT NULL,
     short_description TEXT NOT NULL, long_description TEXT NOT NULL, status TEXT NOT NULL, color TEXT, due_date TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
   ) WITHOUT ROWID`,
  `CREATE TABLE tasks (
     id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, position TEXT NOT NULL, title TEXT NOT NULL,
     short_description TEXT NOT NULL, description TEXT NOT NULL, done INTEGER NOT NULL, completed_at TEXT, due_date TEXT,
     priority INTEGER NOT NULL, tags TEXT NOT NULL, collapsed INTEGER NOT NULL,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
   ) WITHOUT ROWID`,
  `CREATE INDEX tasks_by_project ON tasks (project_id)`,
  `CREATE TABLE outbox_projects (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, updated_at TEXT NOT NULL)`,
  `CREATE TABLE outbox_tasks (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, updated_at TEXT NOT NULL)`,
  `CREATE TABLE rejected (n INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, id TEXT NOT NULL, reason TEXT NOT NULL)`,
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`,
], [
  // 2: projects get a priority (0 none … 3 high)
  `ALTER TABLE projects ADD COLUMN priority INTEGER NOT NULL DEFAULT 0`,
]];

type Row = Record<string, SqlValue>;
const s = (v: SqlValue) => v as string, sn = (v: SqlValue) => v as string | null;
const projectOf = (r: Row): Project => ({ id: s(r.id!), parentId: sn(r.parent_id!), position: s(r.position!), name: s(r.name!), shortDescription: s(r.short_description!), longDescription: s(r.long_description!), status: s(r.status!) as ProjectStatus, color: sn(r.color!), priority: (Number(r.priority ?? 0)) as Priority, dueDate: sn(r.due_date!), createdAt: s(r.created_at!), updatedAt: s(r.updated_at!), deletedAt: sn(r.deleted_at!) });
const taskOf = (r: Row): Task => ({ id: s(r.id!), projectId: s(r.project_id!), parentId: sn(r.parent_id!), position: s(r.position!), title: s(r.title!), shortDescription: s(r.short_description!), description: s(r.description!), done: r.done === 1, completedAt: sn(r.completed_at!), dueDate: sn(r.due_date!), priority: r.priority as Priority, tags: JSON.parse(s(r.tags!)) as string[], collapsed: r.collapsed === 1, createdAt: s(r.created_at!), updatedAt: s(r.updated_at!), deletedAt: sn(r.deleted_at!) });

const PCOLS = 'id, parent_id, position, name, short_description, long_description, status, color, priority, due_date, created_at, updated_at, deleted_at';
const TCOLS = 'id, project_id, parent_id, position, title, short_description, description, done, completed_at, due_date, priority, tags, collapsed, created_at, updated_at, deleted_at';
const upsertProject = (p: Project): SqlStatement => ({ sql: `INSERT OR REPLACE INTO projects (${PCOLS}) VALUES (${Array(13).fill('?').join(',')})`, params: [p.id, p.parentId, p.position, p.name, p.shortDescription, p.longDescription, p.status, p.color, p.priority, p.dueDate, p.createdAt, p.updatedAt, p.deletedAt] });
const upsertTask = (t: Task): SqlStatement => ({ sql: `INSERT OR REPLACE INTO tasks (${TCOLS}) VALUES (${Array(16).fill('?').join(',')})`, params: [t.id, t.projectId, t.parentId, t.position, t.title, t.shortDescription, t.description, t.done ? 1 : 0, t.completedAt, t.dueDate, t.priority, JSON.stringify(t.tags), t.collapsed ? 1 : 0, t.createdAt, t.updatedAt, t.deletedAt] });
// INSERT OR REPLACE on the UNIQUE id removes the old queue entry and appends a new one, so the queue holds one entry per id, newest last
const queue = (table: Table, id: string, updatedAt: string): SqlStatement => ({ sql: `INSERT OR REPLACE INTO outbox_${table} (id, updated_at) VALUES (?, ?)`, params: [id, normIso(updatedAt)] });
const placeholders = (n: number) => Array(n).fill('?').join(',');
const CHUNK = 400;   // stays under SQLite's default limit of 999 variables per statement

/** LocalStore on SQLite (the Mac app's database file). Same behaviour as IndexedDbStore; test/store-contract.test.ts runs the same tests on all three. */
export class SqlLocalStore implements LocalStore {
  private constructor(private readonly db: SqlDriver) {}

  static async open(db: SqlDriver, migrations: readonly string[][] = SQL_MIGRATIONS): Promise<SqlLocalStore> {
    const have = Number((await db.select<{ user_version: number }>('PRAGMA user_version'))[0]?.user_version ?? 0);
    if (have > migrations.length) throw new Error('The data on this device was written by a newer version of Pace. Update the app to open it.');
    if (have < migrations.length) {
      // every missing step and the version bump go in one transaction: a failing step leaves the file exactly as it was
      const steps = migrations.slice(have).flat().map<SqlStatement>(sql => ({ sql }));
      await db.batch([...steps, { sql: `PRAGMA user_version = ${migrations.length}` }]);
    }
    return new SqlLocalStore(db);
  }

  async loadAll() {
    return { projects: (await this.db.select(`SELECT ${PCOLS} FROM projects`)).map(projectOf), tasks: (await this.db.select(`SELECT ${TCOLS} FROM tasks`)).map(taskOf) };
  }
  private async byIds<T>(table: string, cols: string, ids: string[], map: (r: Row) => T): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const part = ids.slice(i, i + CHUNK);
      out.push(...(await this.db.select(`SELECT ${cols} FROM ${table} WHERE id IN (${placeholders(part.length)})`, part)).map(map));
    }
    return out;
  }
  getProjects(ids: string[]) { return this.byIds('projects', PCOLS, ids, projectOf); }
  getTasks(ids: string[]) { return this.byIds('tasks', TCOLS, ids, taskOf); }

  async commit(projects: Project[], tasks: Task[]) {
    await this.db.batch([...projects.flatMap(p => [upsertProject(p), queue('projects', p.id, p.updatedAt)]), ...tasks.flatMap(t => [upsertTask(t), queue('tasks', t.id, t.updatedAt)])]);
  }
  async applyRemote(projects: Project[], tasks: Task[]) { await this.db.batch([...projects.map(upsertProject), ...tasks.map(upsertTask)]); }

  async peekOutbox(limit: number) {
    // the row to upload is built from the current entity, so it is always what the device holds now
    const pick = (table: 'projects' | 'tasks', cols: string) => this.db.select(`SELECT ${cols.split(', ').map(c => 'e.' + c).join(', ')} FROM outbox_${table} q JOIN ${table} e ON e.id = q.id ORDER BY q.seq LIMIT ?`, [limit]);
    return { projects: (await pick('projects', PCOLS)).map(r => toProjectRow(projectOf(r))), tasks: (await pick('tasks', TCOLS)).map(r => toTaskRow(taskOf(r))) };
  }

  async ackOutbox(projects: RowKey[], tasks: RowKey[]) {
    // "only if not superseded" is part of the statement itself: a newer edit changed updated_at, so it no longer matches
    await this.db.batch([
      ...projects.map(k => ({ sql: 'DELETE FROM outbox_projects WHERE id = ? AND updated_at = ?', params: [k.id, k.updatedAt] })),
      ...tasks.map(k => ({ sql: 'DELETE FROM outbox_tasks WHERE id = ? AND updated_at = ?', params: [k.id, k.updatedAt] })),
    ]);
  }
  async rejectOutbox(table: Table, id: string, reason: string) {
    await this.db.batch([{ sql: `DELETE FROM outbox_${table} WHERE id = ?`, params: [id] }, { sql: 'INSERT INTO rejected (tbl, id, reason) VALUES (?, ?, ?)', params: [table, id, reason] }]);
  }
  async rejected() { return (await this.db.select('SELECT tbl, id, reason FROM rejected ORDER BY n')).map(r => ({ table: s(r.tbl!) as Table, id: s(r.id!), reason: s(r.reason!) })); }

  async retryRejected() {
    await this.db.batch([
      { sql: "INSERT OR REPLACE INTO outbox_projects (id, updated_at) SELECT id, updated_at FROM projects WHERE id IN (SELECT id FROM rejected WHERE tbl = 'projects')" },
      { sql: "INSERT OR REPLACE INTO outbox_tasks (id, updated_at) SELECT id, updated_at FROM tasks WHERE id IN (SELECT id FROM rejected WHERE tbl = 'tasks')" },
      { sql: 'DELETE FROM rejected' },
    ]);
  }
  async enqueueAll() {
    await this.db.batch([
      { sql: 'INSERT OR REPLACE INTO outbox_projects (id, updated_at) SELECT id, updated_at FROM projects ORDER BY id' },
      { sql: 'INSERT OR REPLACE INTO outbox_tasks (id, updated_at) SELECT id, updated_at FROM tasks ORDER BY id' },
    ]);
  }
  async clearAll() { await this.db.batch(['projects', 'tasks', 'outbox_projects', 'outbox_tasks', 'rejected'].map(t => ({ sql: `DELETE FROM ${t}` }))); }
  async outboxSize() {
    const [r] = await this.db.select<{ n: number }>('SELECT (SELECT COUNT(*) FROM outbox_projects) + (SELECT COUNT(*) FROM outbox_tasks) AS n');
    return Number(r?.n ?? 0);
  }
  async getMeta(key: string) { return ((await this.db.select<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]))[0]?.value) ?? null; }
  async setMeta(key: string, value: string | null) {
    await this.db.batch([value === null ? { sql: 'DELETE FROM meta WHERE key = ?', params: [key] } : { sql: 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', params: [key, value] }]);
  }
}
