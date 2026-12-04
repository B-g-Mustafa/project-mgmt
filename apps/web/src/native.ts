// Everything that only exists inside the Mac app (a Tauri window). In a normal browser none of this runs and
// none of the @tauri-apps packages are downloaded: they are imported on demand.
import { SqlLocalStore, type SqlDriver, type SqlStatement, type SqlValue } from '@tally/store';
import type { LocalStore } from '@tally/sync';

export type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

/**
 * The two Rust commands in apps/mac/src-tauri/src/lib.rs (`db_select`, `db_batch`) behind the SqlDriver interface.
 * `db_batch` is a single call that runs every statement in one SQLite transaction, which is what makes
 * "saved and queued together" hold on the Mac.
 */
export class TauriSqlDriver implements SqlDriver {
  constructor(private readonly invoke: Invoke) {}
  select<T = Record<string, SqlValue>>(sql: string, params: SqlValue[] = []): Promise<T[]> { return this.invoke('db_select', { sql, params }) as Promise<T[]>; }
  async batch(statements: SqlStatement[]): Promise<void> { await this.invoke('db_batch', { statements: statements.map(s => ({ sql: s.sql, params: s.params ?? [] })) }); }
}

export const isNative = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function openNativeStore(): Promise<LocalStore> {
  const { invoke } = await import('@tauri-apps/api/core');
  return SqlLocalStore.open(new TauriSqlDriver(invoke));
}

/** Ask where to save (a real macOS save panel) and write the file. Resolves false if the user cancelled. */
export async function saveTextFileNative(name: string, text: string): Promise<boolean> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const { writeTextFile } = await import('@tauri-apps/plugin-fs');
  const path = await save({ defaultPath: name, filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (!path) return false;
  await writeTextFile(path, text);
  return true;
}

/** The native menu bar tells the page which item was chosen (see the `menu` event in src-tauri/src/lib.rs). */
export async function onNativeMenu(handler: (id: string) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<string>('menu', e => handler(e.payload));
}
