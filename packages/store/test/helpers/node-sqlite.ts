import { createRequire } from 'node:module';
import type { DatabaseSync as Db } from 'node:sqlite';
import type { SqlDriver, SqlStatement, SqlValue } from '../../src';

/** A real SQLite database (Node's built-in engine) behind the same two-method interface the Mac app implements with Rust. */
// loaded through require because Vite 5 does not recognise `node:sqlite` as a built-in module
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export class NodeSqliteDriver implements SqlDriver {
  readonly db: Db;
  constructor(path = ':memory:') { this.db = new DatabaseSync(path); }
  async select<T = Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): Promise<T[]> { return this.db.prepare(sql).all(...params) as T[]; }
  async batch(statements: SqlStatement[]): Promise<void> {
    this.db.exec('BEGIN');
    try { for (const st of statements) this.db.prepare(st.sql).run(...(st.params ?? [])); this.db.exec('COMMIT'); }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  close() { this.db.close(); }
}
