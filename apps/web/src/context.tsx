import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Tally } from '@tally/store';

const Ctx = createContext<Tally | null>(null);
export const TallyProvider = Ctx.Provider;

/** The model, re-rendering the caller whenever anything changes. */
export function useTally(): Tally {
  const t = useContext(Ctx);
  if (!t) throw new Error('useTally outside <TallyProvider>');
  useSyncExternalStore(t.subscribe, t.getVersion);
  return t;
}
export const useTallyRaw = (): Tally => { const t = useContext(Ctx); if (!t) throw new Error('no provider'); return t; };
