import type { ProjectRow, TaskRow } from '@pace/core';
import { AuthError, SyncError, type AuthProvider, type AuthSession, type SyncRemote } from './types';

/**
 * The few parts of supabase-js this adapter uses, described structurally so the sync package does not depend on it.
 * Pass the object from `createClient(url, anonKey)`.
 */
export interface SupabaseLike {
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  channel(name: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  removeChannel(channel: unknown): unknown;
}
interface Result<T> { data: T | null; error: { message?: string; code?: string } | null; status?: number }

/** Turn whatever the client threw or returned into a SyncError the engine understands. */
export function toSyncError(error: unknown, status?: number): SyncError {
  if (error instanceof SyncError) return error;
  const e = (error ?? {}) as { message?: string; code?: string };
  const msg = String(e.message ?? error ?? 'unknown error');
  const code = e.code ?? '';
  if (error instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed|fetch failed|internet connection appears to be offline/i.test(msg)) return new SyncError('offline', msg);
  if (status === 401 || status === 403 || code === '42501' || code === 'PGRST301' || /jwt|not authenticated|row-level security/i.test(msg)) return new SyncError('auth', msg);
  // The server does not have a column or table the app expects: the migrations have not been applied (or not all of them).
  // That is NOT bad data, so nothing may be set aside: the rows stay queued and upload as soon as the database is updated.
  if (code === 'PGRST204' || code === 'PGRST205' || code === '42703' || code === '42P01' || /could not find the .* (column|table)|schema cache|does not exist/i.test(msg)) {
    return new SyncError('unavailable', `The database is out of date: ${msg}. Apply every file in supabase/migrations (npm run db:migrate, or paste them into the SQL editor), then press Sync now.`);
  }
  if ((status !== undefined && status >= 500) || code.startsWith('08') || code === '57P03') return new SyncError('unavailable', msg);
  // constraint violations (23xxx), bad data (22xxx), malformed request: retrying the same data cannot help
  if (code.startsWith('23') || code.startsWith('22') || status === 400 || status === 413 || status === 422) return new SyncError('rejected', msg);
  return new SyncError('unavailable', msg);
}

export class SupabaseRemote implements SyncRemote {
  constructor(private readonly client: SupabaseLike) {}

  private async upsert(table: 'projects' | 'tasks', rows: object[]): Promise<void> {
    if (!rows.length) return;
    let res: Result<unknown>;
    try { res = await this.client.from(table).upsert(rows, { onConflict: 'id' }); }
    catch (e) { throw toSyncError(e); }
    if (res.error) throw toSyncError(res.error, res.status);
  }

  private async select<T>(table: 'projects' | 'tasks', since: string | null, limit: number): Promise<T[]> {
    let res: Result<T[]>;
    try {
      let q = this.client.from(table).select('*').order('server_updated_at', { ascending: true }).order('id', { ascending: true }).limit(limit);
      if (since) q = q.gt('server_updated_at', since);
      res = await q;
    } catch (e) { throw toSyncError(e); }
    if (res.error) throw toSyncError(res.error, res.status);
    return res.data ?? [];
  }

  pushProjects(rows: ProjectRow[]) { return this.upsert('projects', rows); }
  pushTasks(rows: TaskRow[]) { return this.upsert('tasks', rows); }
  pullProjects(since: string | null, limit: number) { return this.select<ProjectRow>('projects', since, limit); }
  pullTasks(since: string | null, limit: number) { return this.select<TaskRow>('tasks', since, limit); }

  /** Realtime applies the table's row-level security, so this only fires for the signed-in user's rows. */
  subscribe(onChange: () => void): () => void {
    const ch = this.client.channel(`pace-sync-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, onChange)
      .subscribe();
    return () => { void this.client.removeChannel(ch); };
  }
}

// ───────────── sign-in ─────────────
/** The few parts of supabase-js `client.auth` that SupabaseAuth uses. */
export interface SupabaseAuthLike {
  getSession(): Promise<{ data: { session: { user: { id: string; email?: string | null } } | null } }>;
  onAuthStateChange(cb: (event: string, session: { user: { id: string; email?: string | null } } | null) => void): { data: { subscription: { unsubscribe(): void } } };
  signInWithOtp(args: { email: string; options?: { emailRedirectTo?: string; shouldCreateUser?: boolean } }): Promise<{ error: { message: string; status?: number; code?: string } | null }>;
  verifyOtp(args: { email: string; token: string; type: 'email' }): Promise<{ data: { session: { user: { id: string; email?: string | null } } | null }; error: { message: string; status?: number; code?: string } | null }>;
  signOut(): Promise<{ error: { message: string } | null }>;
  signInWithPassword(args: { email: string; password: string }): Promise<{ data: { session: { user: { id: string; email?: string | null } } | null }; error: { message: string; status?: number; code?: string } | null }>;
  signUp(args: { email: string; password: string; options?: { emailRedirectTo?: string } }): Promise<{ data: { session: { user: { id: string; email?: string | null } } | null; user?: { identities?: unknown[] | null } | null }; error: { message: string; status?: number; code?: string } | null }>;
  signInWithOAuth(args: { provider: 'google'; options?: { redirectTo?: string } }): Promise<{ error: { message: string; status?: number; code?: string } | null }>;
}

/** Turn a Supabase auth failure into something the UI can explain in plain words. */
export function toAuthError(e: unknown): AuthError {
  if (e instanceof AuthError) return e;
  const err = (e ?? {}) as { message?: string; status?: number; code?: string };
  const msg = String(err.message ?? e ?? 'Sign-in failed'), code = err.code ?? '';
  if (e instanceof TypeError || /failed to fetch|network|load failed/i.test(msg)) return new AuthError('network', 'Could not reach the server. Check your connection.');
  if (err.status === 429 || code === 'over_email_send_rate_limit' || /rate limit|too many/i.test(msg)) return new AuthError('rate-limit', 'Too many sign-in emails were requested. Wait a few minutes and try again.');
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return new AuthError('invalid-credentials', 'That email and password do not match.');
  if (code === 'weak_password' || /password should be|weak password/i.test(msg)) return new AuthError('weak-password', msg);
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered|already exists/i.test(msg)) return new AuthError('exists', 'An account with this email already exists. Log in instead.');
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) return new AuthError('unconfirmed', 'Confirm your email first: open the link we sent you, then log in.');
  // a bad email ADDRESS is not a bad code: keep the server's own wording so the user can fix the address
  if (code === 'email_address_invalid' || code === 'validation_failed' || /email address/i.test(msg)) return new AuthError('other', msg);
  if (code === 'otp_expired' || /expired|invalid/i.test(msg)) return new AuthError('invalid-code', 'That code is wrong or has expired. Request a new one.');
  if (code === 'signup_disabled' || code === 'otp_disabled' || /signups? not allowed|disabled/i.test(msg)) return new AuthError('disabled', 'This server does not allow signing in with email codes.');
  return new AuthError('other', msg);
}

export class SupabaseAuth implements AuthProvider {
  /** `opts.google` replaces the browser redirect where there is no page to redirect (the Mac app opens the system browser instead). */
  constructor(private readonly auth: SupabaseAuthLike, private readonly redirectTo?: string, private readonly opts: { google?: () => Promise<void> } = {}) {}
  private static map(s: { user: { id: string; email?: string | null } } | null): AuthSession | null { return s ? { userId: s.user.id, email: s.user.email ?? null } : null; }
  async getSession() { return SupabaseAuth.map((await this.auth.getSession()).data.session); }
  onChange(cb: (s: AuthSession | null) => void) {
    const { data } = this.auth.onAuthStateChange((_event, session) => cb(SupabaseAuth.map(session)));
    return () => data.subscription.unsubscribe();
  }
  async sendCode(email: string) {
    let res; try { res = await this.auth.signInWithOtp({ email, options: { emailRedirectTo: this.redirectTo, shouldCreateUser: true } }); } catch (e) { throw toAuthError(e); }
    if (res.error) throw toAuthError(res.error);
  }
  async verifyCode(email: string, code: string) {
    let res; try { res = await this.auth.verifyOtp({ email, token: code.trim(), type: 'email' }); } catch (e) { throw toAuthError(e); }
    if (res.error) throw toAuthError(res.error);
    const s = SupabaseAuth.map(res.data.session);
    if (!s) throw new AuthError('invalid-code', 'That code is wrong or has expired. Request a new one.');
    return s;
  }
  async signInWithPassword(email: string, password: string) {
    let res; try { res = await this.auth.signInWithPassword({ email, password }); } catch (e) { throw toAuthError(e); }
    if (res.error) throw toAuthError(res.error);
    const s = SupabaseAuth.map(res.data.session);
    if (!s) throw new AuthError('invalid-credentials', 'That email and password do not match.');
    return s;
  }
  async signUpWithPassword(email: string, password: string) {
    let res; try { res = await this.auth.signUp({ email, password, options: { emailRedirectTo: this.redirectTo } }); } catch (e) { throw toAuthError(e); }
    if (res.error) throw toAuthError(res.error);
    // Supabase hides "already registered" from sign-up by returning a user with no identities
    if (res.data.user && Array.isArray(res.data.user.identities) && res.data.user.identities.length === 0) throw new AuthError('exists', 'An account with this email already exists. Log in instead.');
    const session = SupabaseAuth.map(res.data.session);
    return { session, needsConfirmation: session === null };
  }
  async signInWithGoogle() {
    if (this.opts.google) { try { return await this.opts.google(); } catch (e) { throw toAuthError(e); } }
    let res; try { res = await this.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: this.redirectTo } }); } catch (e) { throw toAuthError(e); }
    if (res.error) throw toAuthError(res.error);
  }
  async signOut() {
    let res; try { res = await this.auth.signOut(); } catch (e) { throw toAuthError(e); }
    if (res.error && !/session missing/i.test(res.error.message)) throw toAuthError(res.error);        // already signed out is fine
  }
}
