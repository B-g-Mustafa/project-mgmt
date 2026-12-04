import { dayDiff } from '@tally/core';
import type { Tally } from '@tally/store';
import { backupNow } from './backup';
import { download, slug, today } from './format';
import { openProject, toast, ui } from './ui';

/** Run a model command; show validation or limit problems as a toast instead of crashing. */
export function safe<T>(fn: () => T): T | undefined {
  try { return fn(); } catch (e) { toast((e as Error).message || 'Something went wrong'); return undefined; }
}

export function tick(tally: Tally, id: string): void {
  const r = safe(() => tally.toggle(id));
  if (r && r.changed > 1) toast(`${r.reopened ? 'Reopened' : 'Marked'} ${r.changed} tasks${r.reopened ? '' : ' done'}`, true);
}

export function undo(tally: Tally): void { const l = tally.undo(); if (l) { ensureVisible(tally); toast(`Undid: ${l.toLowerCase()}`); } }
export function redo(tally: Tally): void { const l = tally.redo(); if (l) { ensureVisible(tally); toast(`Redid: ${l.toLowerCase()}`); } }
/** After an undo the open project or selection may no longer exist. */
function ensureVisible(tally: Tally): void {
  const s = ui.get();
  if (s.projectId && !tally.workspace.getProject(s.projectId)) ui.set({ view: 'home', projectId: null, selectedId: null, focusId: null, editingId: null, draft: null });
  else if (s.selectedId && !tally.workspace.getTask(s.selectedId)) ui.set({ selectedId: null, editingId: null });
}

export function removeTask(tally: Tally, id: string, rowsBefore: string[]): void {
  const i = rowsBefore.indexOf(id);
  const next = rowsBefore[i + 1] ?? rowsBefore[i - 1] ?? null;
  const title = tally.workspace.getTask(id)?.title ?? '';
  const n = safe(() => tally.deleteTask(id));
  if (n === undefined) return;
  ui.set({ selectedId: next, editingId: null, draft: null });
  toast(n > 0 ? `Deleted “${title}” and ${n} task${n === 1 ? '' : 's'} inside` : `Deleted “${title}”`, true);
}

export async function exportProject(tally: Tally, id: string): Promise<void> {
  const p = tally.workspace.getProject(id); if (!p) return;
  try { if (await download(`${slug(p.name)}.tally.json`, tally.exportProject(id))) toast(`Exported “${p.name}”`); }
  catch (e) { toast(`Could not save the file: ${(e as Error).message}`); }
}

/** Jump to a task, revealing it (expanding its ancestors). */
export function gotoTask(tally: Tally, taskId: string): void {
  const t = tally.workspace.getTask(taskId); if (!t) return;
  for (const a of tally.workspace.ancestors(taskId)) tally.setCollapsed(a.id, false);
  openProject(t.projectId);
  ui.set({ selectedId: taskId });
  setTimeout(() => document.querySelector(`[data-id="${taskId}"]`)?.scrollIntoView?.({ block: 'center' }), 0);
}

export const dueState = (due: string | null, complete: boolean): 'over' | 'soon' | 'later' | null => {
  if (!due) return null;
  if (complete) return 'later';
  const n = dayDiff(today(), due);
  return n < 0 ? 'over' : n <= 7 ? 'soon' : 'later';
};

export type DropZone = 'before' | 'after' | 'inside';

/** Can `dragId` be dropped on `targetId`? Never onto itself or into its own subtree. */
export function canDrop(tally: Tally, dragId: string, targetId: string): boolean {
  if (dragId === targetId) return false;
  return !tally.workspace.ancestors(targetId).some(a => a.id === dragId);
}

/** Move a dragged row relative to the row it was dropped on. before/after = become a sibling; inside = become the last child. */
export function dropTask(tally: Tally, dragId: string, targetId: string, zone: DropZone): void {
  const ws = tally.workspace, target = ws.getTask(targetId);
  if (!target || !canDrop(tally, dragId, targetId)) return;
  let to: { parentId: string | null; afterId?: string | null };
  if (zone === 'inside') to = { parentId: target.id };
  else if (zone === 'after' && ws.isBranch(target.id) && !target.collapsed) to = { parentId: target.id, afterId: null };   // right under an open group = its first child
  else if (zone === 'after') to = { parentId: target.parentId, afterId: target.id };
  else {
    const sibs = (target.parentId ? ws.childTasks(target.parentId) : ws.rootTasks(target.projectId)).filter(s => s.id !== dragId);
    const i = sibs.findIndex(s => s.id === target.id);
    to = { parentId: target.parentId, afterId: i > 0 ? sibs[i - 1]!.id : null };
  }
  const moved = safe(() => tally.moveTaskTo(dragId, to));
  if (moved && (zone === 'inside' || (to.parentId === target.id))) tally.setCollapsed(target.id, false);
  if (moved) ui.set({ selectedId: dragId });
}

/** A choice from the native menu bar (Mac app). The ids are the ones created in apps/mac/src-tauri/src/lib.rs. */
export function runMenuCommand(tally: Tally, id: string): void {
  const s = ui.get(), pid = s.projectId && tally.workspace.getProject(s.projectId) ? s.projectId : null;
  switch (id) {
    case 'new-project': ui.set({ modal: { kind: 'new', parentId: null } }); break;
    case 'new-subproject': if (pid) ui.set({ modal: { kind: 'new', parentId: pid } }); break;
    case 'import': ui.set({ modal: { kind: 'import', text: '' } }); break;
    case 'export-project': if (pid) void exportProject(tally, pid); break;
    case 'backup': void backupNow(tally); break;
    case 'account': ui.set({ modal: { kind: 'account' } }); break;
    case 'search': ui.set({ modal: { kind: 'palette' } }); break;
    case 'shortcuts': ui.set({ modal: { kind: 'shortcuts' } }); break;
  }
}
