import { dayDiff, type Counts, type Task, type Workspace } from '@tally/core';
import { today } from './format';
import { ui } from './ui';

export interface Row { task: Task; depth: number; counts: Counts; branch: boolean }
export interface RowFilter { show: 'all' | 'open' | 'overdue'; tag: string | null; highOnly: boolean }

/** The filters currently chosen in the UI (read at call time, so keyboard handlers see what the user sees). */
export const currentFilter = (): RowFilter => { const s = ui.get(); return { show: s.show, tag: s.tag, highOnly: s.highOnly }; };
export const filtersActive = (query: string, f: RowFilter = currentFilter()): boolean => !!query.trim() || f.show !== 'all' || !!f.tag || f.highOnly;

/**
 * The rows the outline shows, top to bottom. Respects collapsed groups and the zoomed-in task.
 * With a text query or any quick filter on, a row shows if it matches OR something under it matches (so you see where
 * matches live), and every group is expanded.
 */
export function visibleRows(ws: Workspace, projectId: string, focusId: string | null, query: string, f: RowFilter = currentFilter()): Row[] {
  const q = query.trim().toLowerCase(), active = filtersActive(query, f), now = today();
  const complete = (t: Task) => (ws.isBranch(t.id) ? ws.isComplete(t.id) : t.done);
  const hit = (t: Task) =>
    (!q || `${t.title} ${t.shortDescription} ${t.tags.join(' ')}`.toLowerCase().includes(q)) &&
    (!f.tag || t.tags.includes(f.tag)) &&
    (!f.highOnly || t.priority === 3) &&
    (f.show === 'all' || (!complete(t) && (f.show === 'open' || (!!t.dueDate && dayDiff(now, t.dueDate) < 0))));
  const memo = new Map<string, boolean>();
  const any = (t: Task): boolean => { let v = memo.get(t.id); if (v === undefined) { v = hit(t) || ws.childTasks(t.id).some(any); memo.set(t.id, v); } return v; };
  const out: Row[] = [];
  const walk = (ts: Task[], depth: number) => {
    for (const task of ts) {
      if (active && !any(task)) continue;
      const kids = ws.childTasks(task.id);
      out.push({ task, depth, counts: ws.taskCounts(task.id), branch: kids.length > 0 });
      if (kids.length && (active || !task.collapsed)) walk(kids, depth + 1);
    }
  };
  walk(focusId && ws.getTask(focusId) ? ws.childTasks(focusId) : ws.rootTasks(projectId), 0);
  return out;
}

/** Split text around case-insensitive matches of `query`, for highlighting. No regular expressions, so any input is safe. */
export function splitMatches(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const q = query.trim().toLowerCase();
  if (!q) return [{ text, hit: false }];
  const lower = text.toLowerCase(), out: Array<{ text: string; hit: boolean }> = [];
  let i = 0;
  for (;;) {
    const j = lower.indexOf(q, i);
    if (j < 0) { if (i < text.length) out.push({ text: text.slice(i), hit: false }); break; }
    if (j > i) out.push({ text: text.slice(i, j), hit: false });
    out.push({ text: text.slice(j, j + q.length), hit: true });
    i = j + q.length;
  }
  return out.length ? out : [{ text, hit: false }];
}
