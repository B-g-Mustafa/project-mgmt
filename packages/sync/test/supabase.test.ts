import { describe, expect, it, vi } from 'vitest';
import { SupabaseRemote, SyncError, toSyncError, type SupabaseLike } from '../src';

/** A chainable stand-in for supabase-js's query builder that records every call. */
function fakeClient(result: { data?: unknown; error?: unknown; status?: number } | (() => never)) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  const chain = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); return builder; };
  for (const m of ['select', 'order', 'limit', 'gt']) builder[m] = chain(m);
  builder.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
    try { return Promise.resolve(typeof result === 'function' ? result() : { data: [], error: null, status: 200, ...result }).then(ok, bad); }
    catch (e) { return Promise.reject(e).then(ok, bad); }
  };
  const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) };
  const client = {
    from: (t: string) => ({ ...builder, upsert: (rows: unknown, opts: unknown) => { calls.push(['upsert', t, rows, opts]); return builder; }, select: (...a: unknown[]) => { calls.push(['from', t]); calls.push(['select', ...a]); return builder; } }),
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(),
  } as unknown as SupabaseLike;
  return { client, calls, channel };
}

describe('SupabaseRemote', () => {
  it('upserts rows by id', async () => {
    const { client, calls } = fakeClient({});
    await new SupabaseRemote(client).pushTasks([{ id: 't1' } as never]);
    expect(calls).toEqual([['upsert', 'tasks', [{ id: 't1' }], { onConflict: 'id' }]]);
  });

  it('does not call the server for an empty batch', async () => {
    const { client, calls } = fakeClient({});
    await new SupabaseRemote(client).pushProjects([]);
    expect(calls).toEqual([]);
  });

  it('pulls oldest-first, with a stable tiebreak, after the cursor', async () => {
    const { client, calls } = fakeClient({ data: [{ id: 'a' }] });
    const rows = await new SupabaseRemote(client).pullTasks('2026-12-01T00:00:00.000Z', 100);
    expect(rows).toEqual([{ id: 'a' }]);
    expect(calls).toEqual([
      ['from', 'tasks'], ['select', '*'],
      ['order', 'server_updated_at', { ascending: true }], ['order', 'id', { ascending: true }],
      ['limit', 100], ['gt', 'server_updated_at', '2026-12-01T00:00:00.000Z'],
    ]);
  });

  it('pulls from the beginning when there is no cursor', async () => {
    const { client, calls } = fakeClient({ data: [] });
    await new SupabaseRemote(client).pullProjects(null, 10);
    expect(calls.some(c => c[0] === 'gt')).toBe(false);
  });

  it('subscribes to both tables and unsubscribes', () => {
    const { client, channel } = fakeClient({});
    const cb = vi.fn();
    const off = new SupabaseRemote(client).subscribe(cb);
    expect(channel.on).toHaveBeenCalledTimes(2);
    expect(channel.on.mock.calls.map(c => (c as unknown[])[1])).toEqual([
      { event: '*', schema: 'public', table: 'projects' }, { event: '*', schema: 'public', table: 'tasks' },
    ]);
    expect(channel.subscribe).toHaveBeenCalled();
    off();
    expect(client.removeChannel).toHaveBeenCalledWith(channel);
  });

  it('surfaces errors from the client as SyncErrors', async () => {
    const { client } = fakeClient({ error: { message: 'JWT expired' }, status: 401 });
    await expect(new SupabaseRemote(client).pullTasks(null, 1)).rejects.toMatchObject({ kind: 'auth' });
    const net = fakeClient(() => { throw new TypeError('Failed to fetch'); });
    await expect(new SupabaseRemote(net.client).pushTasks([{ id: 'x' } as never])).rejects.toMatchObject({ kind: 'offline' });
  });
});

describe('toSyncError: a database that is missing a migration', () => {
  it('is "unavailable" with instructions, never "rejected" (which would set the rows aside for good)', () => {
    for (const [e, status] of [[{ code: 'PGRST204', message: "Could not find the 'priority' column of 'projects' in the schema cache" }, 400], [{ code: '42703', message: 'column "priority" of relation "projects" does not exist' }, 400], [{ code: 'PGRST205', message: "Could not find the table 'public.projects' in the schema cache" }, 404], [{ code: '42P01', message: 'relation "public.projects" does not exist' }, 404]] as const) {
      const r = toSyncError(e, status);
      expect(r.kind).toBe('unavailable'); expect(r.message).toMatch(/Apply every file in supabase\/migrations/); expect(r.message).toContain(e.message);
    }
    expect(toSyncError({ code: '23514', message: 'violates check constraint' }, 400).kind).toBe('rejected');          // real bad data is still refused
  });
});

describe('toSyncError', () => {
  const kind = (e: unknown, status?: number) => toSyncError(e, status).kind;
  it('classifies', () => {
    expect(kind(new TypeError('Failed to fetch'))).toBe('offline');
    expect(kind({ message: 'NetworkError when attempting to fetch resource.' })).toBe('offline');
    expect(kind({ message: 'x' }, 401)).toBe('auth');
    expect(kind({ message: 'x', code: '42501' })).toBe('auth');
    expect(kind({ message: 'new row violates row-level security policy' })).toBe('auth');
    expect(kind({ message: 'x' }, 503)).toBe('unavailable');
    expect(kind({ message: 'x', code: '08006' })).toBe('unavailable');
    expect(kind({ message: 'x', code: '23514' })).toBe('rejected');
    expect(kind({ message: 'x', code: '22P02' })).toBe('rejected');
    expect(kind({ message: 'x' }, 400)).toBe('rejected');
    expect(kind({ message: 'mystery' })).toBe('unavailable');
  });
  it('passes SyncErrors through unchanged', () => {
    const e = new SyncError('offline', 'x');
    expect(toSyncError(e)).toBe(e);
  });
});
