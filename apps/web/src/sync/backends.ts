import { isNative } from '../native';
import { SupabaseAuth, SupabaseRemote, type SyncBackend } from '@tally/sync';

export type Env = Record<string, string | undefined>;

/**
 * A sync backend the app can be configured to use. To add another service (your own server, Firebase, PocketBase...):
 *  1. implement `SyncRemote` and `AuthProvider` from `@tally/sync` (see docs/06-sync-and-ios.md),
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
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },   // detectSessionInUrl: lets the emailed link sign you in
    });
    return {
      remote: new SupabaseRemote(client as never),
      // the Mac app has no web address an emailed link could return to, so it signs in with the code only
      auth: new SupabaseAuth(client.auth as never, typeof location === 'undefined' || isNative() ? undefined : `${location.origin}${location.pathname}`),
    };
  },
};

export const PROVIDERS: ProviderDef[] = [supabaseProvider];
