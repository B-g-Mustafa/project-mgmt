import { PROVIDERS, type Env, type ProviderDef } from './backends';

export type SyncConfig =
  | { status: 'off' }
  | { status: 'invalid'; problem: string }
  | { status: 'ready'; provider: ProviderDef; env: Env };

/**
 * Decide from the environment (the `.env` file, via Vite) whether sync is off, misconfigured, or ready.
 * Everything blank = off: the app runs local-only and nothing leaves the device.
 */
export function readSyncConfig(env: Env, providers: ProviderDef[] = PROVIDERS): SyncConfig {
  const id = (env.VITE_SYNC_PROVIDER ?? '').trim() || providers[0]!.id;
  const provider = providers.find(p => p.id === id);
  if (!provider) return { status: 'invalid', problem: `Unknown sync provider "${id}". Available: ${providers.map(p => p.id).join(', ')}.` };
  const set = provider.required.filter(k => (env[k] ?? '').trim() !== '');
  if (set.length === 0) return { status: 'off' };
  const missing = provider.required.filter(k => !set.includes(k));
  if (missing.length) return { status: 'invalid', problem: `Sync is half configured: add ${missing.join(' and ')} to .env (or clear the others).` };
  const trimmed: Env = { ...env }; for (const k of provider.required) trimmed[k] = env[k]!.trim();
  const problem = provider.check?.(trimmed);
  return problem ? { status: 'invalid', problem } : { status: 'ready', provider, env: trimmed };
}
