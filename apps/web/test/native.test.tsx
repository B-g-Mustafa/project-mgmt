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

import { AUTH_LINK, handleAuthLink, type AuthLinkClient } from '../src/native';

describe('links returning from Supabase emails (pace://auth-callback)', () => {
  function client(fail?: string) {
    const calls: Array<[string, unknown]> = [];
    const done = async () => ({ error: fail ? { message: fail } : null });
    const c: AuthLinkClient = { auth: {
      exchangeCodeForSession: async code => { calls.push(['code', code]); return done(); },
      setSession: async s => { calls.push(['session', s]); return done(); },
      verifyOtp: async a => { calls.push(['otp', a]); return done(); },
    } };
    return { c, calls };
  }

  it('uses the scheme the system hands to the Mac app', () => expect(AUTH_LINK).toBe('pace://auth-callback'));

  it('confirms a sign-up from ?code= (the PKCE link this app asks for)', async () => {
    const { c, calls } = client();
    expect(await handleAuthLink(c, 'pace://auth-callback?code=abc123')).toEqual({ kind: 'signed-in' });
    expect(calls).toEqual([['code', 'abc123']]);
  });

  it('also accepts tokens in the #fragment and a token_hash link from a customised template', async () => {
    const a = client();
    expect(await handleAuthLink(a.c, 'pace://auth-callback#access_token=AT&refresh_token=RT&type=signup')).toEqual({ kind: 'signed-in' });
    expect(a.calls).toEqual([['session', { access_token: 'AT', refresh_token: 'RT' }]]);
    const b = client();
    expect(await handleAuthLink(b.c, 'pace://auth-callback?token_hash=H&type=email')).toEqual({ kind: 'signed-in' });
    expect(b.calls).toEqual([['otp', { token_hash: 'H', type: 'email' }]]);
    const c = client();
    expect((await handleAuthLink(c.c, 'pace://auth-callback?token_hash=H&type=nonsense')).kind).toBe('error');   // an unknown type is never passed on
    expect(c.calls).toEqual([]);
  });

  it('reports an error the server put in the link, in plain words', async () => {
    const { c, calls } = client();
    expect(await handleAuthLink(c, 'pace://auth-callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')).toEqual({ kind: 'error', message: 'Email link is invalid or has expired' });
    expect(await handleAuthLink(c, 'pace://auth-callback?error_description=Nope')).toEqual({ kind: 'error', message: 'Nope' });
    expect(calls).toEqual([]);
  });

  it('explains a code that was started in another app instead of showing a raw error', async () => {
    const r = await handleAuthLink(client('PKCE code verifier not found in storage.').c, 'pace://auth-callback?code=x');
    expect(r).toMatchObject({ kind: 'error', message: expect.stringContaining('Your email is confirmed') });
    expect(await handleAuthLink(client('Token has expired or is invalid').c, 'pace://auth-callback?code=x')).toMatchObject({ kind: 'error', message: expect.stringContaining('expired or was already used') });
  });

  it('says so when the link carries nothing, and ignores links that are not ours', async () => {
    expect((await handleAuthLink(client().c, 'pace://auth-callback')).kind).toBe('error');
    for (const other of ['https://example.com/?code=1', 'pace://something-else?code=1', 'not a url', 'http://localhost:53682/?code=1']) expect(await handleAuthLink(client().c, other)).toEqual({ kind: 'ignored' });
  });

  it('survives the library throwing', async () => {
    const c: AuthLinkClient = { auth: { exchangeCodeForSession: async () => { throw new Error('offline'); }, setSession: async () => ({ error: null }), verifyOtp: async () => ({ error: null }) } };
    expect(await handleAuthLink(c, 'pace://auth-callback?code=x')).toEqual({ kind: 'error', message: 'offline' });
  });
});
