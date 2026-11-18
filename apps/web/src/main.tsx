import { createRoot } from 'react-dom/client';
import { IndexedDbStore, Tally } from '@tally/store';
import { App } from './App';
import { TallyProvider } from './context';
import './styles.css';
import { registerServiceWorker } from './pwa';
import { toast } from './ui';

async function boot() {
  const root = document.getElementById('root')!;
  try {
    const store = await IndexedDbStore.open();
    const tally = await Tally.open({ store, onPersistError: e => toast(`Could not save your last change: ${(e as Error).message}`) });
    if (import.meta.env.DEV) (window as unknown as { __tally: Tally }).__tally = tally;   // dev-only handle for the console and perf checks
    void navigator.storage?.persist?.();
    if (import.meta.env.PROD) registerServiceWorker();
    createRoot(root).render(<TallyProvider value={tally}><App /></TallyProvider>);
  } catch (e) {
    root.innerHTML = `<div style="padding:40px;font:15px system-ui;max-width:560px"><h2>Tally can't open its local database</h2><p>${String((e as Error).message).replace(/</g, '&lt;')}</p><p>Private browsing modes sometimes block IndexedDB. Try a normal window.</p></div>`;
  }
}
void boot();
