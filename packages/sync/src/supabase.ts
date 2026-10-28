import type { ProjectRow, TaskRow } from '@tally/core';
import { SyncError, type SyncRemote } from './types';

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
    const ch = this.client.channel(`tally-sync-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, onChange)
      .subscribe();
    return () => { void this.client.removeChannel(ch); };
  }
}
