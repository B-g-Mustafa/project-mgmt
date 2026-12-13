/** Persisted entities. Shapes match docs/03 and supabase/migrations. Progress is NEVER stored. */

export type Priority = 0 | 1 | 2 | 3;
export const PRIORITY_NAMES = ['none', 'low', 'medium', 'high'] as const;
export type PriorityName = (typeof PRIORITY_NAMES)[number];
export type ProjectStatus = 'active' | 'paused' | 'archived';

export interface Project {
  id: string;
  /** null = top-level project. Projects nest to any depth. */
  parentId: string | null;
  /** fractional-index key, ordered among siblings */
  position: string;
  name: string;
  shortDescription: string;
  longDescription: string;
  status: ProjectStatus;
  color: string | null;
  /** 0 none, 1 low (!), 2 medium (!!), 3 high (!!!). Same scale as task priority. */
  priority: Priority;
  dueDate: string | null; // YYYY-MM-DD
  createdAt: string; // ISO 8601 UTC, normalised (toISOString)
  updatedAt: string;
  /** tombstone for sync; the Workspace only ever holds live entities */
  deletedAt: string | null;
}

export interface Task {
  id: string;
  projectId: string;
  /** null = top-level task of the project */
  parentId: string | null;
  position: string;
  title: string;
  shortDescription: string;
  description: string;
  /** authoritative for LEAVES only; always false on a task that has subtasks */
  done: boolean;
  completedAt: string | null;
  dueDate: string | null;
  priority: Priority;
  tags: string[];
  collapsed: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** total = tickable leaves, done = ticked leaves */
export interface Counts {
  total: number;
  done: number;
}

export const progressOf = (c: Counts): number | null => (c.total === 0 ? null : c.done / c.total);

export type TaskPatch = Partial<
  Pick<Task, 'title' | 'shortDescription' | 'description' | 'dueDate' | 'priority' | 'tags' | 'collapsed'>
>;
export type ProjectPatch = Partial<
  Pick<Project, 'name' | 'shortDescription' | 'longDescription' | 'status' | 'color' | 'priority' | 'dueDate'>
>;

/** What a mutating Workspace call changed, ready to hand to a persistence/sync layer. */
export interface Mutation {
  /** upserted tasks, plus tombstones (deletedAt set) for removed ones */
  tasks: Task[];
  projects: Project[];
  /** ids of done leaves that were reopened because they gained an open subtask */
  reopened: string[];
}
