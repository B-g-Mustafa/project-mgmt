import { AUTH_LINK, googleSignInNative, isNative, watchAuthLinks } from '../native';
import { toast } from '../ui';
import { SupabaseAuth, SupabaseRemote, type SyncBackend } from '@pace/sync';

export type Env = Record<string, string | undefined>;

/**
 * A sync backend the app can be configured to use. To add another service (your own server, Firebase, PocketBase...):
 *  1. implement `SyncRemote` and `AuthProvider` from `@pace/sync` (see docs/06-sync-and-ios.md),
 *  2. add an entry here with the VITE_ variables it needs,
 *  3. set VITE_SYNC_PROVIDER and those variables in `.env`.
 * Nothing else in the app knows which backend is in use.
 */
export interface ProviderDef {
  id: string;
  label: string;
  /** environment variables that must all be set */
  required: string[];
  /** extra checks on the values; return a problem description or null */
  check?(env: Env): string | null;
  create(env: Env): Promise<SyncBackend>;
}

const isHttp = (u: string): boolean => /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(u);

export const supabaseProvider: ProviderDef = {
  id: 'supabase',
  label: 'Supabase',
  required: ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'],
  check: env => (isHttp(env.VITE_SUPABASE_URL ?? '') ? null : 'VITE_SUPABASE_URL must start with https:// (for example https://abcd1234.supabase.co).'),
  async create(env) {
    const { createClient } = await import('@supabase/supabase-js');          // loaded only when sync is configured
    const client = createClient(env.VITE_SUPABASE_URL!, env.VITE_SUPABASE_PUBLISHABLE_KEY!, {
      // web: detectSessionInUrl lets the page pick up the session when Google sends you back to it.
      // Mac window: PKCE with no URL detection, because the answer arrives on a one-time local server instead.
      auth: isNative() ? { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'pkce' } : { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    // Mac window: emailed links return through the pace:// scheme, which the system hands to this app (see native.ts).
    if (isNative()) void watchAuthLinks(client as never, r => { toast(r.kind === 'signed-in' ? 'Email confirmed. You are signed in.' : r.kind === 'error' ? r.message : ''); }).catch(() => { /* not a bundled app: no links to receive */ });
    return {
      remote: new SupabaseRemote(client as never),
      auth: new SupabaseAuth(client.auth as never, isNative() ? AUTH_LINK : typeof location === 'undefined' ? undefined : `${location.origin}${location.pathname}`,
        isNative() ? { google: () => googleSignInNative(client as never) } : {}),
    };
  },
};

export const PROVIDERS: ProviderDef[] = [supabaseProvider];
