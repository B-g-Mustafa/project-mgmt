import { normIso } from './dates';
import type { Priority, Project, ProjectStatus, Task } from './types';

/** Row shapes of supabase/migrations/0001_init.sql (snake_case). `owner_id` is set by the database default. */
export interface ProjectRow {
  id: string; parent_id: string | null; position: string; name: string; short_description: string;
  long_description: string; status: ProjectStatus; color: string | null; priority?: number; due_date: string | null;
  created_at: string; client_updated_at: string; deleted_at: string | null; server_updated_at?: string;
}
export interface TaskRow {
  id: string; project_id: string; parent_id: string | null; position: string; title: string;
  short_description: string; description: string; done: boolean; completed_at: string | null;
  due_date: string | null; priority: number; tags: string[]; collapsed: boolean;
  created_at: string; client_updated_at: string; deleted_at: string | null; server_updated_at?: string;
}

const nz = (s: string | null | undefined): string | null => (s ? normIso(s) : null);

export const toProjectRow = (p: Project): ProjectRow => ({
  id: p.id, parent_id: p.parentId, position: p.position, name: p.name, short_description: p.shortDescription,
  long_description: p.longDescription, status: p.status, color: p.color, priority: p.priority, due_date: p.dueDate,
  created_at: p.createdAt, client_updated_at: p.updatedAt, deleted_at: p.deletedAt,
});
export const fromProjectRow = (r: ProjectRow): Project => ({
  id: r.id, parentId: r.parent_id, position: r.position, name: r.name, shortDescription: r.short_description,
  longDescription: r.long_description, status: r.status, color: r.color, priority: (r.priority ?? 0) as Priority, dueDate: r.due_date,
  createdAt: normIso(r.created_at), updatedAt: normIso(r.client_updated_at), deletedAt: nz(r.deleted_at),
});
export const toTaskRow = (t: Task): TaskRow => ({
  id: t.id, project_id: t.projectId, parent_id: t.parentId, position: t.position, title: t.title,
  short_description: t.shortDescription, description: t.description, done: t.done, completed_at: t.completedAt,
  due_date: t.dueDate, priority: t.priority, tags: t.tags, collapsed: t.collapsed,
  created_at: t.createdAt, client_updated_at: t.updatedAt, deleted_at: t.deletedAt,
});
export const fromTaskRow = (r: TaskRow): Task => ({
  id: r.id, projectId: r.project_id, parentId: r.parent_id, position: r.position, title: r.title,
  shortDescription: r.short_description, description: r.description, done: r.done, completedAt: nz(r.completed_at),
  dueDate: r.due_date, priority: r.priority as Priority, tags: [...r.tags], collapsed: r.collapsed,
  createdAt: normIso(r.created_at), updatedAt: normIso(r.client_updated_at), deletedAt: nz(r.deleted_at),
});

/**
 * Conflict rule shared by every client and by the database trigger: the newer `updatedAt` wins, whole row.
 * On an exact tie the remote copy wins, so all devices converge on the same row.
 */
export function lastWriterWins<T extends { updatedAt: string }>(local: T, remote: T): T {
  return local.updatedAt > remote.updatedAt ? local : remote;
}

/** Merge two sets of entities by id with lastWriterWins. Tombstones are kept so deletions propagate. */
export function mergeById<T extends { id: string; updatedAt: string }>(local: readonly T[], remote: readonly T[]): T[] {
  const out = new Map(local.map(x => [x.id, x]));
  for (const r of remote) { const l = out.get(r.id); out.set(r.id, l ? lastWriterWins(l, r) : r); }
  return [...out.values()];
}
