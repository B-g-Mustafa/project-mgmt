import type { Counts, Task, Workspace } from '@tally/core';

export interface Row { task: Task; depth: number; counts: Counts; branch: boolean }

/** The rows the outline shows, top to bottom: respects collapsed groups, the zoomed-in task and the filter. */
export function visibleRows(ws: Workspace, projectId: string, focusId: string | null, query: string): Row[] {
  const q = query.trim().toLowerCase();
  const hit = (t: Task) => `${t.title} ${t.shortDescription} ${t.tags.join(' ')}`.toLowerCase().includes(q);
  const memo = new Map<string, boolean>();
  const any = (t: Task): boolean => { let v = memo.get(t.id); if (v === undefined) { v = hit(t) || ws.childTasks(t.id).some(any); memo.set(t.id, v); } return v; };
  const out: Row[] = [];
  const walk = (ts: Task[], depth: number) => {
    for (const task of ts) {
      if (q && !any(task)) continue;
      const kids = ws.childTasks(task.id);
      out.push({ task, depth, counts: ws.taskCounts(task.id), branch: kids.length > 0 });
      if (kids.length && (q || !task.collapsed)) walk(kids, depth + 1);
    }
  };
  walk(focusId && ws.getTask(focusId) ? ws.childTasks(focusId) : ws.rootTasks(projectId), 0);
  return out;
}
