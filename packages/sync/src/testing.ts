import type { ProjectRow, TaskRow } from '@pace/core';
import { MemoryStore } from './memory';
import { AuthError, SyncError, type AuthProvider, type AuthSession, type Scheduler, type SyncRemote } from './types';

export { MemoryStore };

type Row = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * An in-memory backend that behaves like supabase/migrations/0001_init.sql: newer `client_updated_at` wins,
 * equal or older writes are skipped, far-future clocks are clamped, `server_updated_at` is assigned on every applied write.
 * One FakeRemote can serve several devices. Flip `online` or call `failNext` to simulate outages.
 */
export class FakeRemote implements SyncRemote {
  online = true;
  readonly projects = new Map<string, ProjectRow>();
  readonly tasks = new Map<string, TaskRow>();
  pushCalls = 0;
  pullCalls = 0;
  /** reject any row for which this returns a reason */
  validate: (table: 'projects' | 'tasks', row: Row) => string | null = (t, r) => (t === 'tasks' && (!(r as TaskRow).title || (r as TaskRow).title.length > 200) ? 'check constraint "tasks_title_check"' : null);
  private fail: SyncError[] = [];
  private listeners = new Set<() => void>();
  private tick = 0;
  constructor(private readonly base = Date.parse('2026-12-15T00:00:00.000Z')) {}

  /** server clock: strictly increasing, 1 ms per applied write */
  serverNow(): string { return new Date(this.base + this.tick).toISOString(); }
  failNext(kind: SyncError['kind'], message: string = kind) { this.fail.push(new SyncError(kind, message)); }
  /** simulate a change made by something other than a synced device */
  notify() { for (const l of this.listeners) l(); }

  private gate() {
    if (!this.online) throw new SyncError('offline', 'network unavailable');
    const f = this.fail.shift(); if (f) throw f;
  }
  private apply(table: 'projects' | 'tasks', rows: Row[]) {
    const map = (table === 'projects' ? this.projects : this.tasks) as Map<string, Row>;
    for (const r of rows) {
      const why = this.validate(table, r); if (why) throw new SyncError('rejected', why);
    }
    for (const r of rows) {
      const ceiling = Date.parse(this.serverNow()) + 5 * 60_000;
      const client = new Date(Math.min(Date.parse(r.client_updated_at), ceiling)).toISOString();
      const old = map.get(r.id);
      if (old && client <= new Date(old.client_updated_at).toISOString()) continue; // stale or equal: skipped, cursor does not move
      this.tick++;
      map.set(r.id, { ...r, client_updated_at: client, server_updated_at: this.serverNow() });
    }
    this.notify();
  }
  private page(map: Map<string, any>, since: string | null, limit: number): Row[] {
    return [...map.values()]
      .filter(r => !since || r.server_updated_at! > since)
      .sort((a, b) => (a.server_updated_at! < b.server_updated_at! ? -1 : a.server_updated_at! > b.server_updated_at! ? 1 : a.id < b.id ? -1 : 1))
      .slice(0, limit).map(r => ({ ...r }));
  }

  async pushProjects(rows: ProjectRow[]) { this.gate(); this.pushCalls++; this.apply('projects', rows); }
  async pushTasks(rows: TaskRow[]) { this.gate(); this.pushCalls++; this.apply('tasks', rows); }
  async pullProjects(since: string | null, limit: number) { this.gate(); this.pullCalls++; return this.page(this.projects, since, limit) as ProjectRow[]; }
  async pullTasks(since: string | null, limit: number) { this.gate(); this.pullCalls++; return this.page(this.tasks, since, limit) as TaskRow[]; }
  subscribe(onChange: () => void) { this.listeners.add(onChange); return () => { this.listeners.delete(onChange); }; }
}

/** A scheduler you advance by hand, so backoff and debounce can be tested without waiting. */
export class ManualScheduler implements Scheduler {
  now = 0;
  private timers: Array<{ at: number; fn: () => void; id: number }> = [];
  private next = 1;
  setTimeout(fn: () => void, ms: number) { const id = this.next++; this.timers.push({ at: this.now + ms, fn, id }); return id; }
  clearTimeout(h: unknown) { this.timers = this.timers.filter(t => t.id !== h); }
  get pending() { return this.timers.map(t => t.at - this.now).sort((a, b) => a - b); }
  /** advance time, running due timers in order */
  async advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const due = this.timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers = this.timers.filter(t => t !== due); this.now = due.at; due.fn();
      await new Promise(r => setTimeout(r, 0));   // let the async work the timer started run to completion
    }
    this.now = end;
  }
}

/** An AuthProvider that signs in with codes you choose, for tests. `sent` records emailed codes. */
export class FakeAuth implements AuthProvider {
  session: AuthSession | null = null;
  readonly sent: Array<{ email: string; code: string }> = [];
  online = true;
  private listeners = new Set<(s: AuthSession | null) => void>();
  private n = 0;
  constructor(private readonly ids: Record<string, string> = {}) {}
  async getSession() { return this.session; }
  onChange(cb: (s: AuthSession | null) => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  async sendCode(email: string) {
    if (!this.online) throw new AuthError('network', 'offline');
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new AuthError('other', 'Enter a valid email address.');
    this.sent.push({ email, code: String(100000 + ++this.n) });
  }
  async verifyCode(email: string, code: string) {
    const hit = [...this.sent].reverse().find(x => x.email === email);
    if (!hit || hit.code !== code.trim()) throw new AuthError('invalid-code', 'That code is wrong or has expired. Request a new one.');
    const s = { userId: this.ids[email] ?? `user-${email}`, email };
    this.set(s); return s;
  }
  readonly passwords = new Map<string, string>();
  googleAvailable = true; googleCalls = 0;
  async signInWithPassword(email: string, password: string) {
    if (!this.online) throw new AuthError('network', 'offline');
    if (this.passwords.get(email) !== password) throw new AuthError('invalid-credentials', 'That email and password do not match.');
    const s = { userId: this.ids[email] ?? `user-${email}`, email }; this.set(s); return s;
  }
  /** `confirmEmail` mimics a project that requires confirming the address before the first sign-in */
  confirmEmail = false;
  async signUpWithPassword(email: string, password: string) {
    if (!this.online) throw new AuthError('network', 'offline');
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new AuthError('other', 'Enter a valid email address.');
    if (password.length < 8) throw new AuthError('weak-password', 'Password should be at least 8 characters.');
    if (this.passwords.has(email)) throw new AuthError('exists', 'An account with this email already exists. Log in instead.');
    this.passwords.set(email, password);
    if (this.confirmEmail) return { session: null, needsConfirmation: true };
    const s = { userId: this.ids[email] ?? `user-${email}`, email }; this.set(s); return { session: s, needsConfirmation: false };
  }
  async signInWithGoogle() { this.googleCalls++; if (!this.googleAvailable) throw new AuthError('disabled', 'Google sign-in is not enabled for this project.'); }
  async signOut() { this.set(null); }
  /** change the session as the backend would (sign in elsewhere, token refresh, expiry) */
  set(s: AuthSession | null) { this.session = s; for (const l of this.listeners) l(s); }
}
