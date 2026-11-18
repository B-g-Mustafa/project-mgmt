/**
 * Register the offline service worker. Offline support is a bonus: if registration is impossible or fails, the app still works.
 * Registers right away if the page has already finished loading (our startup is async, so `load` has usually fired
 * by the time we get here and waiting for it would mean never registering).
 */
export function registerServiceWorker(
  nav: { serviceWorker?: { register(url: string): Promise<unknown> } } = navigator,
  doc: { readyState: string } = document,
  win: { addEventListener(type: 'load', fn: () => void): void } = window,
): void {
  const sw = nav.serviceWorker;
  if (!sw) return;
  const go = () => { void sw.register('/sw.js').catch(() => { /* ignore: the app works without it */ }); };
  if (doc.readyState === 'complete') go(); else win.addEventListener('load', go);
}
