import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const pub = join(dirname(fileURLToPath(import.meta.url)), '../public');
const text = (f: string) => readFileSync(join(pub, f), 'utf8');

/** Run public/sw.js in a sandbox with an in-memory Cache Storage and a scripted network. */
function worker(opts: { online?: boolean; responses?: Record<string, { ok?: boolean; type?: string; body?: string }> } = {}) {
  const store = new Map<string, Map<string, string>>();
  const handlers: Record<string, (e: unknown) => void> = {};
  const net = { online: opts.online ?? true, calls: [] as string[] };
  const keyOf = (r: unknown) => (typeof r === 'string' ? r : (r as { url: string }).url).replace('https://app.test', '') || '/';
  const caches = {
    open: async (name: string) => { if (!store.has(name)) store.set(name, new Map()); const m = store.get(name)!; return { addAll: async (urls: string[]) => { for (const u of urls) m.set(u, 'shell:' + u); }, put: async (r: unknown, res: { body: string }) => { m.set(keyOf(r), res.body); } }; },
    match: async (r: unknown) => { for (const m of store.values()) if (m.has(keyOf(r))) return { body: m.get(keyOf(r)), cached: true }; return undefined; },
    keys: async () => [...store.keys()], delete: async (k: string) => store.delete(k),
  };
  const mkRes = (key: string) => { const c = opts.responses?.[key] ?? {}; const body = c.body ?? `net:${key}`; return { ok: c.ok ?? true, type: c.type ?? 'basic', body, clone() { return { ...this }; } }; };
  const sandbox = {
    self: { location: { origin: 'https://app.test' }, addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f; }, skipWaiting: () => { sandbox.skipped = true; return Promise.resolve(); }, clients: { claim: () => { sandbox.claimed = true; return Promise.resolve(); } } },
    caches, URL, skipped: false, claimed: false,
    Response: { error: () => ({ error: true }) },
    fetch: async (r: { url: string }) => { net.calls.push(keyOf(r)); if (!net.online) throw new Error('offline'); return mkRes(keyOf(r)); },
  };
  vm.runInNewContext(text('sw.js'), sandbox);
  const lifecycle = async (type: string) => { let p: Promise<unknown> = Promise.resolve(); handlers[type]!({ waitUntil: (x: Promise<unknown>) => { p = x; } }); await p; };
  const request = async (url: string, o: { method?: string; mode?: string } = {}) => {
    let responded: Promise<unknown> | undefined;
    handlers.fetch!({ request: { url: 'https://app.test' + url.replace('https://app.test', ''), method: o.method ?? 'GET', mode: o.mode ?? 'cors' }, respondWith: (p: Promise<unknown>) => { responded = p; } });
    if (!responded) return 'ignored' as const;
    await new Promise(r => setTimeout(r, 0));          // let background cache writes finish
    return (await responded) as { body?: string; cached?: boolean; error?: boolean };
  };
  return { store, net, lifecycle, request, sandbox };
}

describe('service worker (public/sw.js)', () => {
  it('install caches the app shell and takes over immediately', async () => {
    const w = worker();
    await w.lifecycle('install');
    expect([...w.store.get('tally-v1')!.keys()]).toEqual(['/', '/manifest.webmanifest', '/favicon.svg']);
    expect(w.sandbox.skipped).toBe(true);
  });

  it('activate removes caches from older versions and claims open pages', async () => {
    const w = worker();
    w.store.set('tally-v0', new Map([['/', 'old']])); w.store.set('tally-v1', new Map());
    await w.lifecycle('activate');
    expect([...w.store.keys()]).toEqual(['tally-v1']);
    expect(w.sandbox.claimed).toBe(true);
  });

  it('opening the page: network first, and the fresh copy replaces the cached one', async () => {
    const w = worker({ responses: { '/': { body: 'fresh page' } } });
    await w.lifecycle('install');
    const res = await w.request('/', { mode: 'navigate' }) as { body: string };
    expect(res.body).toBe('fresh page');
    expect(w.store.get('tally-v1')!.get('/')).toBe('fresh page');
  });

  it('opening the page offline serves the cached copy', async () => {
    const w = worker();
    await w.lifecycle('install');
    w.net.online = false;
    const res = await w.request('/some/path', { mode: 'navigate' }) as { body: string; cached: boolean };
    expect(res.cached).toBe(true);
    expect(res.body).toBe('shell:/');
  });

  it('offline with nothing cached fails cleanly instead of hanging', async () => {
    const w = worker({ online: false });
    expect(await w.request('/', { mode: 'navigate' })).toEqual({ error: true });
  });

  it('built files are fetched once, then served from cache even offline', async () => {
    const w = worker();
    const first = await w.request('/assets/index-abc123.js') as { body: string };
    expect(first.body).toBe('net:/assets/index-abc123.js');
    w.net.online = false;
    const again = await w.request('/assets/index-abc123.js') as { cached: boolean };
    expect(again.cached).toBe(true);
    expect(w.net.calls).toEqual(['/assets/index-abc123.js']);
  });

  it('does not cache failed or non-basic responses', async () => {
    const w = worker({ responses: { '/broken.js': { ok: false }, '/opaque.js': { type: 'opaque' } } });
    await w.request('/broken.js'); await w.request('/opaque.js');
    expect(w.store.get('tally-v1')?.has('/broken.js') ?? false).toBe(false);
    expect(w.store.get('tally-v1')?.has('/opaque.js') ?? false).toBe(false);
  });

  it('never touches other origins (a Supabase server) or anything but GET', async () => {
    const w = worker();
    expect(await w.request('https://abcd.supabase.co/rest/v1/tasks')).toBe('ignored');
    expect(await w.request('/api', { method: 'POST' })).toBe('ignored');
    expect(await w.request('/x', { method: 'PUT' })).toBe('ignored');
    expect(w.net.calls).toEqual([]);
  });
});

describe('web app manifest and icons', () => {
  const m = JSON.parse(text('manifest.webmanifest'));
  const dims = (f: string) => { const b = readFileSync(join(pub, f)); expect(b.subarray(1, 4).toString()).toBe('PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

  it('has what browsers need to offer installation', () => {
    expect(m).toMatchObject({ name: 'Tally', start_url: '/', scope: '/', display: 'standalone' });
    expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('every icon exists with the size it claims, including a maskable one', () => {
    for (const icon of m.icons.filter((i: { type: string }) => i.type === 'image/png')) {
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(dims(icon.src.slice(1)), icon.src).toEqual([w, h]);
    }
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
    expect(m.icons.some((i: { sizes: string }) => i.sizes === '192x192')).toBe(true);
    expect(m.icons.some((i: { sizes: string }) => i.sizes === '512x512')).toBe(true);
    expect(dims('apple-touch-icon.png')).toEqual([180, 180]);
  });

  it('index.html links the manifest, icons and theme colour', () => {
    const html = readFileSync(join(pub, '../index.html'), 'utf8');
    for (const needle of ['rel="manifest" href="/manifest.webmanifest"', 'rel="apple-touch-icon"', 'rel="icon"', 'name="theme-color"']) expect(html).toContain(needle);
  });
});

import { registerServiceWorker } from '../src/pwa';
describe('registerServiceWorker', () => {
  const sw = () => { const calls: string[] = []; return { calls, serviceWorker: { register: (u: string) => { calls.push(u); return Promise.resolve({}); } } }; };

  it('registers immediately when the page has already finished loading (the bug that kept it from ever registering)', () => {
    const nav = sw(); let listened = false;
    registerServiceWorker(nav, { readyState: 'complete' }, { addEventListener: () => { listened = true; } });
    expect(nav.calls).toEqual(['/sw.js']);
    expect(listened).toBe(false);
  });

  it('waits for the load event when the page is still loading', () => {
    const nav = sw(); let fire = () => {};
    registerServiceWorker(nav, { readyState: 'loading' }, { addEventListener: (_t, f) => { fire = f; } });
    expect(nav.calls).toEqual([]);
    fire();
    expect(nav.calls).toEqual(['/sw.js']);
  });

  it('does nothing without service worker support, and swallows a failed registration', async () => {
    expect(() => registerServiceWorker({}, { readyState: 'complete' }, { addEventListener() {} })).not.toThrow();
    const failing = { serviceWorker: { register: () => Promise.reject(new Error('blocked')) } };
    expect(() => registerServiceWorker(failing, { readyState: 'complete' }, { addEventListener() {} })).not.toThrow();
    await new Promise(r => setTimeout(r, 0));                                  // no unhandled rejection
  });
});
