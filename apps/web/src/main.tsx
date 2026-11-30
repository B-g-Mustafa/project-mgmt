import { createRoot } from 'react-dom/client';
import { IndexedDbStore, SyncController, Tally } from '@tally/store';
import { App } from './App';
import { TallyProvider } from './context';
import './styles.css';
import { registerServiceWorker } from './pwa';
import { SyncProvider } from './sync/context';
import { readSyncConfig } from './sync/config';
import { toast } from './ui';

async function boot() {
  const root = document.getElementById('root')!;
  try {
    const store = await IndexedDbStore.open();
    let controller: SyncController | null = null;
    const tally = await Tally.open({ store, onPersistError: e => toast(`Could not save your last change: ${(e as Error).message}`), onSaved: () => controller?.noteLocalChange() });
    // sync is configured entirely from .env (see .env.example); with nothing set the app is local-only
    const config = readSyncConfig(import.meta.env as Record<string, string | undefined>);
    if (config.status === 'ready') {
      try {
        controller = new SyncController({ store, tally, backend: await config.provider.create(config.env) });
        void controller.start();                      // do not hold up the first paint on the network
      } catch (e) { toast(`Sync could not start: ${(e as Error).message}`); }
    }
    if (import.meta.env.DEV) (window as unknown as { __tally: Tally; __sync: SyncController | null }).__tally = tally, (window as unknown as { __sync: SyncController | null }).__sync = controller;   // dev-only handles for the console
    void navigator.storage?.persist?.();
    if (import.meta.env.PROD) registerServiceWorker();
    createRoot(root).render(<SyncProvider value={{ config, controller }}><TallyProvider value={tally}><App /></TallyProvider></SyncProvider>);
  } catch (e) {
    root.innerHTML = `<div style="padding:40px;font:15px system-ui;max-width:560px"><h2>Tally can't open its local database</h2><p>${String((e as Error).message).replace(/</g, '&lt;')}</p><p>Private browsing modes sometimes block IndexedDB. Try a normal window.</p></div>`;
  }
}
void boot();
