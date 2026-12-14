import { useSyncExternalStore } from 'react';

/** Where the user is and what they are doing. Data lives in Pace; this is only view state. */
export interface Draft { projectId: string; parentId: string | null; afterId: string | null }
export type Modal =
  | null
  | { kind: 'new'; parentId: string | null }
  | { kind: 'import'; text: string }
  | { kind: 'palette' }
  | { kind: 'shortcuts' }
  | { kind: 'edit'; id: string }
  | { kind: 'account' };
export interface Toast { id: number; msg: string; undo: boolean }
export interface UIState {
  view: 'home' | 'outline' | 'dashboard';
  projectId: string | null;
  selectedId: string | null;
  editingId: string | null;
  draft: Draft | null;
  focusId: string | null;
  query: string;
  showArchived: boolean;
  /** projects whose subprojects are folded away in the sidebar */
  collapsedProjects: string[];
  /** outline quick filters (combine with the text filter) */
  show: 'all' | 'open' | 'overdue';
  tag: string | null;
  highOnly: boolean;
  inspector: boolean;
  sidebar: boolean;
  theme: 'light' | 'dark';
  modal: Modal;
  toast: Toast | null;
  /** drag and drop of outline rows */
  dragId: string | null;
  dropOver: string | null;
  dropZone: 'before' | 'after' | 'inside' | null;
}

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
export const hasSavedTheme = (): boolean => read('pace.theme') !== null;
export const write = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* storage unavailable: fine */ } };

function readList(k: string): string[] { try { const v = JSON.parse(read(k) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; } catch { return []; } }
export function toggleProjectCollapsed(id: string): void {
  const cur = ui.get().collapsedProjects, next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
  write('pace.collapsedProjects', JSON.stringify(next)); ui.set({ collapsedProjects: next });
}

function initial(): UIState {
  const theme = (read('pace.theme') as 'light' | 'dark' | null) ?? (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  return {
    view: 'home', projectId: null, selectedId: null, editingId: null, draft: null, focusId: null, query: '', showArchived: false, collapsedProjects: readList('pace.collapsedProjects'), show: 'all', tag: null, highOnly: false,
    inspector: typeof innerWidth === 'number' ? innerWidth >= 1100 : true, sidebar: read('pace.sidebar') !== 'closed', theme, modal: null, toast: null, dragId: null, dropOver: null, dropZone: null,
  };
}

function createStore<T>(init: T) {
  let s = init; const subs = new Set<() => void>();
  return {
    get: () => s,
    set: (p: Partial<T>) => { s = { ...s, ...p }; subs.forEach(f => f()); },
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    reset: (v: T) => { s = v; subs.forEach(f => f()); },
  };
}
export const ui = createStore<UIState>(initial());
export const resetUI = () => ui.reset(initial());
/** Select a primitive or an otherwise stable value; selectors that build new objects would re-render forever. */
export function useUI<T>(sel: (s: UIState) => T): T { return useSyncExternalStore(ui.subscribe, () => sel(ui.get())); }

let toastTimer: ReturnType<typeof setTimeout> | undefined;
let toastN = 0;
export function toast(msg: string, undo = false): void {
  const id = ++toastN;
  ui.set({ toast: { id, msg, undo } });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (ui.get().toast?.id === id) ui.set({ toast: null }); }, 6000);
}
export const dismissToast = () => ui.set({ toast: null });

export function setSidebar(open: boolean): void { ui.set({ sidebar: open }); write('pace.sidebar', open ? 'open' : 'closed'); }
export function setTheme(theme: 'light' | 'dark'): void { ui.set({ theme }); write('pace.theme', theme); }

/** Navigation helpers. */
export const clearFilters = () => ui.set({ query: '', show: 'all', tag: null, highOnly: false });
export const goHome = () => ui.set({ view: 'home', modal: null, editingId: null, draft: null });
export const openProject = (id: string, view: 'outline' | 'dashboard' = 'outline') =>
  ui.set({ view, projectId: id, selectedId: null, focusId: null, query: '', show: 'all', tag: null, highOnly: false, editingId: null, draft: null, modal: null });
