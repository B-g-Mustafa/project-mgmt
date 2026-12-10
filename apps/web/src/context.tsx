import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Pace } from '@pace/store';

const Ctx = createContext<Pace | null>(null);
export const PaceProvider = Ctx.Provider;

/** The model, re-rendering the caller whenever anything changes. */
export function usePace(): Pace {
  const t = useContext(Ctx);
  if (!t) throw new Error('usePace outside <PaceProvider>');
  useSyncExternalStore(t.subscribe, t.getVersion);
  return t;
}
export const usePaceRaw = (): Pace => { const t = useContext(Ctx); if (!t) throw new Error('no provider'); return t; };
