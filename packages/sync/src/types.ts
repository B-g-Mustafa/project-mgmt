import type { Mutation, Project, ProjectRow, Task, TaskRow } from '@pace/core';

export type Table = 'projects' | 'tasks';

/**
 * Why a call failed. The engine decides what to do from this, not from the backend's error text.
 *  - offline:     no network. Keep working, retry with backoff.
 *  - auth:        not signed in or session expired. Stop retrying until the app signs in again.
 *  - unavailable: the server answered with a 5xx, or is unreachable in a way that is not "offline"
 *                 (for example a free Supabase project that has been paused). Retry slowly and tell the user.
 *  - rejected:    the server refused this data (a constraint failed). Retrying cannot help.
 */
export type SyncErrorKind = 'offline' | 'auth' | 'unavailable' | 'rejected';
export class SyncError extends Error {
  constructor(public readonly kind: SyncErrorKind, message: string) { super(message); this.name = 'SyncError'; }
}

/** The one thing a backend has to provide. Supabase is one implementation; a fake and a Postgres test double are others. */
export interface SyncRemote {
  pushProjects(rows: ProjectRow[]): Promise<void>;
  pushTasks(rows: TaskRow[]): Promise<void>;
  /** Rows with `server_updated_at` strictly after `since` (null = from the beginning), oldest first, at most `limit`. */
  pullProjects(since: string | null, limit: number): Promise<ProjectRow[]>;
  pullTasks(since: string | null, limit: number): Promise<TaskRow[]>;
  /** Call `onChange` whenever another device changed something. Returns an unsubscribe function. */
  subscribe(onChange: () => void): () => void;
}

export interface RowKey { id: string; updatedAt: string }

/** Device-local persistence (IndexedDB on web, SQLite on Mac). The engine never touches storage directly. */
export interface LocalStore {
  loadAll(): Promise<{ projects: Project[]; tasks: Task[] }>;
  getProjects(ids: string[]): Promise<Project[]>;
  getTasks(ids: string[]): Promise<Task[]>;
  /** A local edit: save the entities AND queue them for upload, in ONE transaction. */
  commit(projects: Project[], tasks: Task[]): Promise<void>;
  /** Entities that came from the server: save only (nothing to upload). */
  applyRemote(projects: Project[], tasks: Task[]): Promise<void>;
  /** Oldest-first slice of the upload queue. The queue holds at most one (latest) row per id. */
  peekOutbox(limit: number): Promise<{ projects: ProjectRow[]; tasks: TaskRow[] }>;
  /** Remove queue entries that were uploaded, but only if they have not been superseded by a newer edit meanwhile. */
  ackOutbox(projects: RowKey[], tasks: RowKey[]): Promise<void>;
  /** Move a row the server refuses out of the queue so it cannot block everything behind it. */
  rejectOutbox(table: Table, id: string, reason: string): Promise<void>;
  rejected(): Promise<Array<{ table: Table; id: string; reason: string }>>;
  /** Put every set-aside row back in the upload queue and forget the refusals (for when the cause, such as a missing migration, is fixed). */
  retryRejected(): Promise<void>;
  /** Queue every local row for upload (first sign-in, "merge"). */
  enqueueAll(): Promise<void>;
  clearAll(): Promise<void>;
  outboxSize(): Promise<number>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string | null): Promise<void>;
}

export type SyncState = 'idle' | 'syncing' | 'offline' | 'signed-out' | 'unavailable';
export interface SyncStatus {
  state: SyncState;
  /** edits waiting to upload */
  pending: number;
  /** rows the server refused (see LocalStore.rejected) */
  rejected: number;
  lastSyncAt: string | null;
  /** human-readable detail for the last failure, if any */
  error: string | null;
}

/** What changed on this device because of a pull. The app should refresh its Workspace from these. */
export interface RemoteChange { projects: Project[]; tasks: Task[] }

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SyncOptions {
  store: LocalStore;
  remote: SyncRemote;
  onStatus?: (s: SyncStatus) => void;
  onRemoteChange?: (c: RemoteChange) => void;
  now?: () => number;
  scheduler?: Scheduler;
  /** rows per request */
  pageSize?: number;
}

export type { Mutation };

// ───────────── sign-in ─────────────
/** Who is signed in. Backends are free to put more in their own session; the app only needs these two. */
export interface AuthSession { userId: string; email: string | null }

export type AuthErrorKind = 'invalid-code' | 'invalid-credentials' | 'weak-password' | 'exists' | 'unconfirmed' | 'rate-limit' | 'network' | 'disabled' | 'other';
export class AuthError extends Error {
  constructor(public readonly kind: AuthErrorKind, message: string) { super(message); this.name = 'AuthError'; }
}

/**
 * Passwordless sign-in by emailed code. The second half of a backend, next to SyncRemote.
 * Supabase is one implementation; to use another service, implement SyncRemote and AuthProvider and register it
 * (see docs/06-sync-and-ios.md, "Using a different backend").
 */
export interface AuthProvider {
  getSession(): Promise<AuthSession | null>;
  /** Called when the user signs in, signs out, or the session is refreshed. Returns an unsubscribe function. */
  onChange(cb: (s: AuthSession | null) => void): () => void;
  /** Email a one-time code (the email may also contain a sign-in link). */
  sendCode(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<AuthSession>;
  signOut(): Promise<void>;
  /** Optional: a backend offers only the methods it supports, and the UI shows only those. */
  signInWithPassword?(email: string, password: string): Promise<AuthSession>;
  /** `session` is null when the backend first wants the email confirmed (`needsConfirmation`). */
  signUpWithPassword?(email: string, password: string): Promise<{ session: AuthSession | null; needsConfirmation: boolean }>;
  /** Leaves the page for the provider's sign-in screen and comes back signed in, so it resolves only if that fails. */
  signInWithGoogle?(): Promise<void>;
}

export interface SyncBackend { remote: SyncRemote; auth: AuthProvider }
