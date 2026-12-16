import { createRoot } from 'react-dom/client';
import { IndexedDbStore, SyncController, Pace } from '@pace/store';
import { App } from './App';
import { runMenuCommand } from './actions';
import { isNative, onNativeMenu, openNativeStore, watchFullscreen } from './native';
import { PaceProvider } from './context';
import './styles.css';
import { registerServiceWorker } from './pwa';
import { SyncProvider } from './sync/context';
import { readSyncConfig } from './sync/config';
import { toast } from './ui';

async function boot() {
  const root = document.getElementById('root')!;
  try {
    const native = isNative();                                   // true only inside the Mac app (a Tauri window)
    if (native) { document.body.dataset.frame = 'mac'; void watchFullscreen(full => { document.body.dataset.fullscreen = String(full); }).catch(() => {}); }              // room for the traffic-light buttons (styles.css)
    const store = native ? await openNativeStore() : await IndexedDbStore.open();
    let controller: SyncController | null = null;
    const pace = await Pace.open({ store, onPersistError: e => toast(`Could not save your last change: ${(e as Error).message}`), onSaved: () => controller?.noteLocalChange() });
    // sync is configured entirely from .env (see .env.example); with nothing set the app is local-only
    const config = readSyncConfig(import.meta.env as Record<string, string | undefined>);
    if (config.status === 'ready') {
      try {
        controller = new SyncController({ store, pace, backend: await config.provider.create(config.env) });
        void controller.start();                      // do not hold up the first paint on the network
      } catch (e) { toast(`Sync could not start: ${(e as Error).message}`); }
    }
    if (import.meta.env.DEV) (window as unknown as { __pace: Pace; __sync: SyncController | null }).__pace = pace, (window as unknown as { __sync: SyncController | null }).__sync = controller;   // dev-only handles for the console
    if (native) void onNativeMenu(id => runMenuCommand(pace, id)).catch(e => toast(`The menu is not connected: ${(e as Error).message}`));
    else void navigator.storage?.persist?.();
    if (import.meta.env.PROD && !native) registerServiceWorker();      // offline support comes from the app bundle itself in the Mac app
    createRoot(root).render(<SyncProvider value={{ config, controller }}><PaceProvider value={pace}><App /></PaceProvider></SyncProvider>);
  } catch (e) {
    root.innerHTML = `<div style="padding:40px;font:15px system-ui;max-width:560px"><h2>Pace can't open its local database</h2><p>${String((e as Error).message).replace(/</g, '&lt;')}</p><p>In a browser, private windows sometimes block local storage: try a normal window. In the Mac app, the data file may be damaged or from a newer version.</p></div>`;
  }
}
void boot();
