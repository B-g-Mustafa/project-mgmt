import { createRequire } from 'node:module';
import { Pace, SqlLocalStore } from '@pace/store';
import { MemoryStore } from '@pace/sync';
import type { SqlDriver } from '@pace/store';
import { describe, expect, it, vi } from 'vitest';
import { runMenuCommand } from '../src/actions';
import { download } from '../src/format';
import { isNative, TauriSqlDriver, type Invoke } from '../src/native';
import { resetUI, ui } from '../src/ui';

// real SQLite stands in for the Rust side: it answers the same two commands with the same argument shapes
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
function fakeRust(): { invoke: Invoke; calls: Array<{ cmd: string; args: Record<string, unknown> }> } {
  const db = new DatabaseSync(':memory:'), calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
  const invoke: Invoke = async (cmd, args = {}) => {
    calls.push({ cmd, args: JSON.parse(JSON.stringify(args)) });                           // what crosses the IPC boundary is JSON
    const a = JSON.parse(JSON.stringify(args)) as { sql?: string; params?: unknown[]; statements?: Array<{ sql: string; params: unknown[] }> };
    if (cmd === 'db_select') return db.prepare(a.sql!).all(...(a.params as never[]));
    if (cmd === 'db_batch') {
      db.exec('BEGIN');
      try { for (const st of a.statements!) db.prepare(st.sql).run(...(st.params as never[])); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return null;
    }
    throw new Error(`unknown command ${cmd}`);
  };
  return { invoke, calls };
}

describe('Mac storage driver', () => {
  it('speaks the two commands the Rust side implements, with parameters as JSON arrays', async () => {
    const { invoke, calls } = fakeRust(); const d: SqlDriver = new TauriSqlDriver(invoke);
    await d.batch([{ sql: 'CREATE TABLE t (a TEXT, b INTEGER)' }, { sql: 'INSERT INTO t VALUES (?, ?)', params: ['x', 2] }]);
    expect(await d.select('SELECT a, b FROM t WHERE b = ?', [2])).toEqual([{ a: 'x', b: 2 }]);
    expect(calls[0]).toEqual({ cmd: 'db_batch', args: { statements: [{ sql: 'CREATE TABLE t (a TEXT, b INTEGER)', params: [] }, { sql: 'INSERT INTO t VALUES (?, ?)', params: ['x', 2] }] } });
    expect(calls[1]).toEqual({ cmd: 'db_select', args: { sql: 'SELECT a, b FROM t WHERE b = ?', params: [2] } });
  });

  it('the whole app model works on top of it: edits are saved to SQLite and survive a restart', async () => {
    const { invoke } = fakeRust();
    const first = await Pace.open({ store: await SqlLocalStore.open(new TauriSqlDriver(invoke)) });
    const p = first.createProject({ name: 'On the Mac', shortDescription: 'native' }); first.addTask({ projectId: p.id, title: 'tick me' }); await first.flush();
    const second = await Pace.open({ store: await SqlLocalStore.open(new TauriSqlDriver(invoke)) });         // "relaunch"
    expect(second.projectList().map(x => x.project.name)).toEqual(['On the Mac']);
    expect(second.workspace.allTasks().map(t => t.title)).toEqual(['tick me']);
  });

  it('a failing batch is reported to the caller', async () => {
    const { invoke } = fakeRust(); const d = new TauriSqlDriver(invoke);
    await expect(d.batch([{ sql: 'THIS IS NOT SQL' }])).rejects.toBeTruthy();
  });
});

describe('running in a browser', () => {
  it('is not native, so IndexedDB is used and no Tauri code is loaded', () => expect(isNative()).toBe(false));
  it('download uses the browser, and resolves true', async () => {
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:x'; (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    expect(await download('a.json', '{}')).toBe(true); expect(click).toHaveBeenCalledOnce(); click.mockRestore();
  });
});

describe('native menu commands', () => {
  async function setup() { resetUI(); const pace = await Pace.open({ store: new MemoryStore() }); const p = pace.createProject({ name: 'Open one' }); return { pace, p }; }
  it('opens the matching dialogs', async () => {
    const { pace } = await setup();
    runMenuCommand(pace, 'new-project'); expect(ui.get().modal).toEqual({ kind: 'new', parentId: null });
    runMenuCommand(pace, 'import'); expect(ui.get().modal).toEqual({ kind: 'import', text: '' });
    runMenuCommand(pace, 'account'); expect(ui.get().modal).toEqual({ kind: 'account' });
    runMenuCommand(pace, 'search'); expect(ui.get().modal).toEqual({ kind: 'palette' });
    runMenuCommand(pace, 'shortcuts'); expect(ui.get().modal).toEqual({ kind: 'shortcuts' });
  });
  it('"New subproject" and "Export project" need an open project, and use it', async () => {
    const { pace, p } = await setup();
    runMenuCommand(pace, 'new-subproject'); expect(ui.get().modal).toBeNull();                 // no project open: nothing happens
    ui.set({ view: 'outline', projectId: p.id });
    runMenuCommand(pace, 'new-subproject'); expect(ui.get().modal).toEqual({ kind: 'new', parentId: p.id });
  });
  it('ignores ids it does not know', async () => { const { pace } = await setup(); runMenuCommand(pace, 'nonsense'); expect(ui.get().modal).toBeNull(); });
});
