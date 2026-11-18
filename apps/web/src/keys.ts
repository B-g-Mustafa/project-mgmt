import type { Tally } from '@tally/store';
import { exportProject, redo, removeTask, safe, tick, undo } from './actions';
import { visibleRows } from './rows';
import { clearFilters, setSidebar, ui } from './ui';

const typing = (el: EventTarget | null): boolean => el instanceof HTMLElement && (el.matches('input, textarea, select') || el.isContentEditable);

/** One keyboard handler for the whole app. Row editors handle their own keys; this covers everything else. */
export function handleKeydown(e: KeyboardEvent, tally: Tally): void {
  const s = ui.get(), k = e.key, mod = e.metaKey || e.ctrlKey, alt = e.altKey && !mod, isTyping = typing(e.target);
  const ws = tally.workspace;
  const project = s.projectId ? ws.getProject(s.projectId) : undefined;

  if (mod && k.toLowerCase() === 'k') { e.preventDefault(); ui.set({ modal: s.modal?.kind === 'palette' ? null : { kind: 'palette' } }); return; }
  if (mod && k === '\\') { e.preventDefault(); setSidebar(!s.sidebar); return; }
  if (s.modal) { if (k === 'Escape') { e.preventDefault(); ui.set({ modal: null }); } return; }

  if ((mod && k.toLowerCase() === 'n') || (alt && k.toLowerCase() === 'n')) { e.preventDefault(); ui.set({ modal: { kind: 'new', parentId: null } }); return; }
  if (mod && e.shiftKey && k.toLowerCase() === 'i') { e.preventDefault(); ui.set({ modal: { kind: 'import', text: '' } }); return; }
  if (mod && e.shiftKey && k.toLowerCase() === 'e') { e.preventDefault(); if (project) exportProject(tally, project.id); return; }
  if (project && ((mod && k === '1') || (alt && k === '1'))) { e.preventDefault(); ui.set({ view: 'outline' }); return; }
  if (project && ((mod && k === '2') || (alt && k === '2'))) { e.preventDefault(); ui.set({ view: 'dashboard' }); return; }
  if (mod && e.altKey && k.toLowerCase() === 'i') { e.preventDefault(); ui.set({ inspector: !s.inspector }); return; }
  if (mod && !isTyping && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(tally); else undo(tally); return; }
  if (isTyping) { if (k === 'Escape' && !(e.target as HTMLElement).matches('.title-input')) (e.target as HTMLElement).blur(); return; }

  if (k === '?') { ui.set({ modal: { kind: 'shortcuts' } }); return; }
  if (s.view !== 'outline' || !project) return;

  const rows = visibleRows(ws, project.id, s.focusId, s.query);
  const i = rows.findIndex(r => r.task.id === s.selectedId), cur = rows[i];
  const select = (id: string) => { ui.set({ selectedId: id }); setTimeout(() => document.querySelector(`[data-id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' }), 0); };
  const inTree = e.target === document.body || (e.target instanceof HTMLElement && (e.target.id === 'main' || !!e.target.closest('.tree, .addrow')));   // <main> takes focus when a row is clicked
  if (!inTree) return;

  if (k === 'ArrowDown') { e.preventDefault(); const n = rows[i + 1] ?? rows[0]; if (n) select(n.task.id); }
  else if (k === 'ArrowUp') { e.preventDefault(); const n = rows[i - 1] ?? rows.at(-1); if (n) select(n.task.id); }
  else if (k === 'Escape') { if (s.query || s.show !== 'all' || s.tag || s.highOnly) clearFilters(); else if (s.focusId) ui.set({ focusId: ws.getTask(s.focusId)?.parentId ?? null }); }   // before the no-selection branch: Esc must work with nothing selected
  else if (!cur) { if (k === 'Enter' && !rows.length) { e.preventDefault(); ui.set({ draft: { projectId: project.id, parentId: s.focusId, afterId: null } }); } }
  else if (alt && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); safe(() => tally.move(cur.task.id, k === 'ArrowUp' ? -1 : 1)); }
  else if (k === 'ArrowRight' && mod) { e.preventDefault(); ui.set({ focusId: cur.task.id, selectedId: null, query: '' }); }
  else if (k === 'ArrowLeft' && mod) { e.preventDefault(); if (s.focusId) { const f = ws.getTask(s.focusId); ui.set({ focusId: f?.parentId ?? null, selectedId: s.focusId }); } }
  else if (k === 'ArrowRight') { e.preventDefault(); if (cur.branch && cur.task.collapsed) tally.setCollapsed(cur.task.id, false); else if (cur.branch) { const n = rows[i + 1]; if (n) select(n.task.id); } }
  else if (k === 'ArrowLeft') { e.preventDefault(); if (cur.branch && !cur.task.collapsed) tally.setCollapsed(cur.task.id, true); else if (cur.task.parentId && cur.task.parentId !== s.focusId) select(cur.task.parentId); }
  else if (k === ' ' || (k === 'Enter' && mod)) { e.preventDefault(); tick(tally, cur.task.id); }
  else if (k === 'Enter' && e.altKey) { e.preventDefault(); ui.set({ draft: { projectId: project.id, parentId: cur.task.id, afterId: ws.childTasks(cur.task.id).at(-1)?.id ?? null } }); }
  else if (k === 'Enter' || k.toLowerCase() === 'e') { e.preventDefault(); ui.set({ editingId: cur.task.id }); }
  else if (k === 'Tab') { e.preventDefault(); safe(() => (e.shiftKey ? tally.outdent(cur.task.id, s.focusId) : tally.indent(cur.task.id))); }
  else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); removeTask(tally, cur.task.id, rows.map(r => r.task.id)); }
}
