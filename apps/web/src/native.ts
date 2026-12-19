// Everything that only exists inside the Mac app (a Tauri window). In a normal browser none of this runs and
// none of the @tauri-apps packages are downloaded: they are imported on demand.
import { SqlLocalStore, type SqlDriver, type SqlStatement, type SqlValue } from '@pace/store';
import type { LocalStore } from '@pace/sync';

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

/** The few supabase-js calls the Google flow needs (described structurally, like the rest of the adapter). */
export interface OAuthClient {
  auth: {
    signInWithOAuth(a: { provider: 'google'; options: { redirectTo: string; skipBrowserRedirect: boolean } }): Promise<{ data: { url: string | null }; error: { message: string } | null }>;
    exchangeCodeForSession(code: string): Promise<{ error: { message: string } | null }>;
  };
}
/** Ports tried for the one-time callback server. Add `http://localhost:*` to Supabase's Redirect URLs. */
export const OAUTH_PORTS = [53682, 53683, 53684, 53685, 53686];

/**
 * Google sign-in for the Mac window, which has no web address for Google to send you back to:
 *  1. start a tiny local server that lives only until Google calls back (plugin-oauth),
 *  2. open Google's page in the system browser,
 *  3. receive `http://localhost:<port>/?code=…` and trade the code for a session (PKCE, so the code is in the query string
 *     the server can see, not in a #fragment it cannot).
 * The session then arrives through the normal auth-change event, exactly as on the web.
 */
export async function googleSignInNative(client: OAuthClient, timeoutMs = 5 * 60_000): Promise<void> {
  const { start, cancel, onUrl } = await import('@fabianlars/tauri-plugin-oauth');
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  const port = await start({ ports: OAUTH_PORTS, response: 'You are signed in to Pace. You can close this tab and go back to the app.' });
  const stops: Array<() => void> = [];
  try {
    const callback = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Google sign-in timed out. Try again.')), timeoutMs);
      void onUrl(u => { clearTimeout(timer); resolve(u); }).then(un => { stops.push(un); });
    });
    const { data, error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `http://localhost:${port}`, skipBrowserRedirect: true } });
    if (error || !data.url) throw new Error(error?.message ?? 'Google sign-in is not available');
    await openUrl(data.url);
    const url = new URL(await callback);
    const failure = url.searchParams.get('error_description') ?? url.searchParams.get('error');
    if (failure) throw new Error(failure.replace(/\+/g, ' '));
    const code = url.searchParams.get('code');
    if (!code) throw new Error('Google did not send back a sign-in code. Try again.');
    const done = await client.auth.exchangeCodeForSession(code);
    if (done.error) throw new Error(done.error.message);
  } finally { stops.forEach(f => f()); await cancel(port).catch(() => {}); }
}

/** Tells the page when the Mac window enters or leaves full screen (the traffic-light buttons are hidden in full screen). */
export async function watchFullscreen(on: (full: boolean) => void): Promise<() => void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const w = getCurrentWindow(), check = async () => on(await w.isFullscreen());
  await check();
  return w.onResized(() => { void check(); });
}

// ───────────── links that come back from Supabase (email confirmation, magic links) ─────────────

/** Where Supabase sends the user after they click an emailed link. The system hands `pace://…` links to this app. */
export const AUTH_LINK = 'pace://auth-callback';

/** The few supabase-js calls a returning link may need. */
export interface AuthLinkClient {
  auth: {
    exchangeCodeForSession(code: string): Promise<{ error: { message: string } | null }>;
    setSession(s: { access_token: string; refresh_token: string }): Promise<{ error: { message: string } | null }>;
    verifyOtp(a: { token_hash: string; type: 'signup' | 'email' | 'magiclink' | 'recovery' | 'invite' | 'email_change' }): Promise<{ error: { message: string } | null }>;
  };
}
export type AuthLinkResult = { kind: 'ignored' } | { kind: 'signed-in' } | { kind: 'error'; message: string };

const OTP_TYPES = ['signup', 'email', 'magiclink', 'recovery', 'invite', 'email_change'] as const;

/**
 * Finish whatever a `pace://auth-callback` link carries. Supabase puts the answer in one of three places depending on how the
 * project is set up, so all are handled: `?code=` (PKCE, what this app uses), `#access_token=&refresh_token=` (implicit), and
 * `?token_hash=&type=` (a customised email template). Failures arrive as `error_description`, in the query or the #fragment.
 * Anything that is not our link is ignored.
 */
export async function handleAuthLink(client: AuthLinkClient, raw: string): Promise<AuthLinkResult> {
  let url: URL;
  try { url = new URL(raw); } catch { return { kind: 'ignored' }; }
  if (url.protocol !== 'pace:' || url.host !== 'auth-callback') return { kind: 'ignored' };
  const q = new URLSearchParams(url.search), h = new URLSearchParams(url.hash.replace(/^#/, ''));
  const get = (k: string) => q.get(k) ?? h.get(k);
  const fail = (m: string): AuthLinkResult => ({ kind: 'error', message: m });

  const problem = get('error_description') ?? get('error');
  if (problem) return fail(problem.replace(/\+/g, ' '));
  try {
    const code = get('code'), access = get('access_token'), refresh = get('refresh_token'), hash = get('token_hash'), type = get('type');
    let error: { message: string } | null;
    if (code) ({ error } = await client.auth.exchangeCodeForSession(code));
    else if (access && refresh) ({ error } = await client.auth.setSession({ access_token: access, refresh_token: refresh }));
    else if (hash && type && (OTP_TYPES as readonly string[]).includes(type)) ({ error } = await client.auth.verifyOtp({ token_hash: hash, type: type as (typeof OTP_TYPES)[number] }));
    else return fail('That link was incomplete. Log in with your email and password.');
    if (!error) return { kind: 'signed-in' };
    // The code can only be redeemed by the app that asked for it. Opened elsewhere, the email is still confirmed.
    if (/code verifier|verifier/i.test(error.message)) return fail('Your email is confirmed, but this link was started somewhere else. Log in here with your email and password.');
    if (/expired|invalid/i.test(error.message)) return fail('That link has expired or was already used. If you have confirmed your email, just log in.');
    return fail(error.message);
  } catch (e) { return fail((e as Error).message); }
}

/**
 * Listen for `pace://` links, including the one that launched the app. macOS only delivers them to a bundled app installed in
 * /Applications (the scheme is registered by the app bundle), so this does nothing under `tauri dev`.
 */
export async function watchAuthLinks(client: AuthLinkClient, onResult: (r: AuthLinkResult) => void): Promise<() => void> {
  const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link');
  const seen = new Set<string>();                         // a code works once; the same link can be reported twice (launch URL, then event)
  const run = (urls: string[] | null) => { for (const u of urls ?? []) { if (seen.has(u)) continue; seen.add(u); void handleAuthLink(client, u).then(r => { if (r.kind !== 'ignored') onResult(r); }); } };
  run(await getCurrent());
  return onOpenUrl(run);
}
