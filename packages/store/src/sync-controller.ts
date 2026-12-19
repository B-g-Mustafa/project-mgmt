import { SyncEngine, type AuthProvider, type AuthSession, type LocalStore, type Scheduler, type SyncBackend, type SyncStatus } from '@pace/sync';
import type { Pace } from './pace';

export type SyncPhase = 'starting' | 'signed-out' | 'needs-choice' | 'ready';
export interface SyncState {
  phase: SyncPhase;
  user: AuthSession | null;
  /** set when this device holds data and the user must say what to do with it before syncing starts */
  choice: null | { reason: 'first-sign-in' | 'other-account' };
  status: SyncStatus;
}

const IDLE: SyncStatus = { state: 'idle', pending: 0, rejected: 0, lastSyncAt: null, error: null };
const SAVE_DEBOUNCE_MS = 800;
const defaultScheduler: Scheduler = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>) };

/**
 * Runs sync for the app: follows the sign-in session, protects against mixing accounts on one device, and keeps the
 * app model fresh when other devices change things. Framework-free; the web app (and later the Mac app) just renders its state.
 *
 * Edits made while signed out are queued by the store as usual and upload after the next sign-in.
 */
export class SyncController {
  private state: SyncState = { phase: 'starting', user: null, choice: null, status: { ...IDLE, state: 'signed-out' } };
  private readonly subs = new Set<() => void>();
  private engine: SyncEngine | null = null;
  private unsubAuth: (() => void) | null = null;
  private saveTimer: unknown = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly store: LocalStore;
  private readonly pace: Pace;
  private readonly backend: SyncBackend;
  private readonly sched: Scheduler;
  private readonly now: () => number;

  constructor(o: { store: LocalStore; pace: Pace; backend: SyncBackend; scheduler?: Scheduler; now?: () => number }) {
    this.store = o.store; this.pace = o.pace; this.backend = o.backend; this.sched = o.scheduler ?? defaultScheduler; this.now = o.now ?? Date.now;
  }

  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  getState = (): SyncState => this.state;
  private set(p: Partial<SyncState>) { this.state = { ...this.state, ...p }; for (const f of this.subs) f(); }
  /** Run session changes one at a time so a refresh event cannot interleave with a sign-in in progress. */
  private enqueue(fn: () => Promise<void>): Promise<void> { this.chain = this.chain.then(fn, fn); return this.chain; }

  async start(): Promise<void> {
    this.unsubAuth = this.backend.auth.onChange(s => { void this.enqueue(() => this.onSession(s)); });
    const s = await this.backend.auth.getSession();
    await this.enqueue(() => this.onSession(s));
  }

  stop(): void {
    this.unsubAuth?.(); this.unsubAuth = null;
    this.engine?.stop(); this.engine = null;
    if (this.saveTimer) this.sched.clearTimeout(this.saveTimer); this.saveTimer = null;
  }

  // ───────────── user actions ─────────────
  sendCode(email: string): Promise<void> { return this.backend.auth.sendCode(email.trim()); }
  async verifyCode(email: string, code: string): Promise<void> {
    const s = await this.backend.auth.verifyCode(email.trim(), code);
    await this.enqueue(() => this.onSession(s));                   // do not depend on the provider's event arriving first
  }
  /** Which sign-in methods the backend offers; the dialog shows only these. */
  get methods() { const a = this.backend.auth; return { password: !!(a.signInWithPassword && a.signUpWithPassword), google: !!a.signInWithGoogle }; }
  async signInWithPassword(email: string, password: string): Promise<void> {
    const s = await this.backend.auth.signInWithPassword!(email.trim(), password);
    await this.enqueue(() => this.onSession(s));
  }
  /** Resolves 'confirm-email' when the account was created but must be confirmed before logging in. */
  async signUpWithPassword(email: string, password: string): Promise<'signed-in' | 'confirm-email'> {
    const r = await this.backend.auth.signUpWithPassword!(email.trim(), password);
    if (!r.session) return 'confirm-email';
    await this.enqueue(() => this.onSession(r.session));
    return 'signed-in';
  }
  signInWithGoogle(): Promise<void> { return this.backend.auth.signInWithGoogle!(); }
  async signOut(): Promise<void> {
    await this.backend.auth.signOut();
    await this.enqueue(() => this.onSession(null));
  }
  /** Answer the question shown after signing in on a device that already has data. */
  adopt(mode: 'merge' | 'replace'): Promise<void> {
    return this.enqueue(async () => {
      const user = this.state.user;
      if (this.state.phase !== 'needs-choice' || !user) return;
      this.engine = this.makeEngine();
      if (mode === 'replace') await this.pace.flush();
      await this.engine.adoptCloud(mode);
      await this.store.setMeta('syncUser', user.userId);
      await this.pace.flush(); await this.pace.reload();
      this.set({ phase: 'ready', choice: null });
      this.engine.start();
    });
  }
  /** Send the items the server refused once more. Use after fixing the cause (for example applying a missing migration). */
  async retryRejected(): Promise<void> { await this.pace.flush(); await this.engine?.retryRejected(); }

  /** Sync right now (also the way back after a "signed out" or "unavailable" state). */
  async syncNow(): Promise<void> { await this.pace.flush(); await this.engine?.resume(); }

  /** Called by the app model after every saved edit. */
  noteLocalChange(): void {
    void this.refreshPending();
    if (!this.engine || this.state.phase !== 'ready') return;
    if (this.saveTimer) this.sched.clearTimeout(this.saveTimer);
    this.saveTimer = this.sched.setTimeout(() => { this.saveTimer = null; void this.engine?.sync(); }, SAVE_DEBOUNCE_MS);
  }

  // ───────────── internals ─────────────
  private async refreshPending() { const pending = await this.store.outboxSize(); this.set({ status: { ...this.state.status, pending } }); }

  private makeEngine(): SyncEngine {
    return new SyncEngine({
      store: this.store, remote: this.backend.remote, now: this.now, scheduler: this.sched,
      onStatus: status => this.set({ status }),
      onRemoteChange: () => { void this.pace.flush().then(() => this.pace.reload()); },   // never reload over an edit that is still being saved
    });
  }

  private async onSession(s: AuthSession | null): Promise<void> {
    if (!s) {
      this.engine?.stop(); this.engine = null;
      this.set({ phase: 'signed-out', user: null, choice: null, status: { ...this.state.status, state: 'signed-out', pending: await this.store.outboxSize() } });
      return;
    }
    if (this.state.phase === 'ready' && this.state.user?.userId === s.userId) { this.set({ user: s }); return; }   // token refresh
    const owner = await this.store.getMeta('syncUser');
    if (owner === s.userId) { await this.begin(s); return; }
    const hasData = (await this.store.loadAll()).projects.some(p => !p.deletedAt);
    if (owner === null && !hasData) { await this.store.setMeta('syncUser', s.userId); await this.begin(s); return; }
    // this device holds data that is not (known to be) this account's: ask, and never upload it silently
    this.engine?.stop(); this.engine = null;
    this.set({ phase: 'needs-choice', user: s, choice: { reason: owner === null ? 'first-sign-in' : 'other-account' } });
  }

  private async begin(s: AuthSession): Promise<void> {
    this.engine?.stop();
    this.engine = this.makeEngine();
    this.set({ phase: 'ready', user: s, choice: null });
    this.engine.start();
    await this.refreshPending();
  }
}

export type { AuthProvider };
