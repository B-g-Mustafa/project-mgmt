import { createContext, useContext, useSyncExternalStore } from 'react';
import type { SyncController, SyncState } from '@tally/store';
import type { SyncConfig } from './config';

export interface SyncEnv { config: SyncConfig; controller: SyncController | null }
const Ctx = createContext<SyncEnv>({ config: { status: 'off' }, controller: null });
export const SyncProvider = Ctx.Provider;

const NONE = () => () => {};
const NO_STATE = () => null;

/** The sync configuration and, when sync is set up, its live state. */
export function useSync(): { config: SyncConfig; controller: SyncController | null; state: SyncState | null } {
  const { config, controller } = useContext(Ctx);
  const state = useSyncExternalStore(controller ? controller.subscribe : NONE, controller ? controller.getState : NO_STATE);
  return { config, controller, state };
}
