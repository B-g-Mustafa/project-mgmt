import { isRealDate } from './dates';
import { newId as defaultNewId } from './ids';
import { positionsBetween } from './order';
import { PRIORITY_NAMES, type Priority, type Project, type Task } from './types';

import { LIMITS } from './limits';
export { LIMITS };

/** Must equal the property names in schema/project.schema.json (a test enforces this). */
export const KNOWN_KEYS = {
  file: ['$schema', 'schemaVersion', 'project', 'projects'],
  project: ['id', 'name', 'shortDescription', 'longDescription', 'status', 'color', 'priority', 'dueDate', 'createdAt', 'tasks', 'subprojects'],
  task: ['id', 'title', 'shortDescription', 'description', 'done', 'dueDate', 'priority', 'tags', 'createdAt', 'completedAt', 'subtasks'],
} as const;

export interface Issue { path: string; message: string }
export interface ImportStats { projects: number; tasks: number; leaves: number; taskDepth: number; projectDepth: number }
export interface ImportOptions {
  newId?: () => string;
  /** ISO timestamp used for updatedAt and for missing createdAt / completedAt. */
  now?: string;
  /** Import under an existing project instead of at the top level. */
  parentProjectId?: string | null;
  /** Position of the sibling the imported projects should follow (null = first). */
  afterPosition?: string | null;
}
export interface ImportResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  stats: ImportStats;
  /** Flat, ready for Workspace.from(). null when there are errors. */
  data: { projects: Project[]; tasks: Task[] } | null;
  rootProjectIds: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse and validate a Pace JSON file. Strict on shape, lenient on content:
 * unknown properties and derived fields only warn. Iterative: deep nesting cannot overflow the stack.
 */
export function parseProjectFile(text: string, opts: ImportOptions = {}): ImportResult {
  const newId = opts.newId ?? defaultNewId;
  const now = opts.now ?? new Date().toISOString();
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const stats: ImportStats = { projects: 0, tasks: 0, leaves: 0, taskDepth: 0, projectDepth: 0 };
  const err = (path: string, message: string) => { errors.push({ path, message }); };
  const warn = (path: string, message: string) => { warnings.push({ path, message }); };
  const fail = (): ImportResult => ({ ok: false, errors, warnings, stats, data: null, rootProjectIds: [] });

  if (text.length > LIMITS.maxChars) { err('(file)', 'File is larger than 5 MB'); return fail(); }
  let json: unknown;
  try { json = JSON.parse(text); } catch (e) { err('(file)', `Not valid JSON. ${(e as Error).message}`); return fail(); }
  if (!isObj(json)) { err('(root)', 'The top level must be an object'); return fail(); }

  if (json.schemaVersion === undefined) err('/schemaVersion', 'required');
  else if (json.schemaVersion !== 1) err('/schemaVersion', typeof json.schemaVersion === 'number' && json.schemaVersion > 1 ? 'This file needs a newer version of the app' : 'Unsupported schemaVersion');
  for (const k of Object.keys(json)) if (!(KNOWN_KEYS.file as readonly string[]).includes(k)) warn(`/${k}`, 'Unknown property, ignored');

  let roots: Array<[string, unknown]> = [];
  if (json.project !== undefined && json.projects !== undefined) err('(root)', 'Use either "project" or "projects", not both');
  else if (json.project !== undefined) roots = [['/project', json.project]];
  else if (Array.isArray(json.projects) && json.projects.length > 0) roots = json.projects.map((p, i) => [`/projects/${i}`, p]);
  else err('(root)', 'Expected a "project" object or a non-empty "projects" array');

  const str = (v: unknown, path: string, max: number, required = false): string => {
    if (v === undefined) { if (required) err(path, 'required'); return ''; }
    if (typeof v !== 'string') { err(path, 'must be a string'); return ''; }
    if (required && v.trim() === '') err(path, 'must not be empty');
    if (v.length > max) err(path, `is ${v.length} characters; the limit is ${max}`);
    return v;
  };
  const date = (v: unknown, path: string): string | null => {
    if (v === undefined) return null;
    if (typeof v !== 'string' || !isRealDate(v)) { err(path, 'must be a real date like 2027-03-31'); return null; }
    return v;
  };
  const stamp = (v: unknown, path: string): string | null => {
    if (v === undefined) return null;
    if (typeof v !== 'string' || !DATETIME.test(v) || Number.isNaN(Date.parse(v))) { err(path, 'must be an ISO date-time like 2026-12-18T09:30:00Z'); return null; }
    return new Date(v).toISOString();
  };
  const unknownKeys = (o: Obj, known: readonly string[], path: string) => {
    for (const k of Object.keys(o)) if (!known.includes(k)) warn(`${path}/${k}`, 'Unknown property, ignored');
  };

  const projects: Project[] = [];
  const tasks: Task[] = [];
  const projectIds = new Set<string>();
  const taskIds = new Set<string>();
  const rootProjectIds: string[] = [];
  let tooMany = false;
  let warnedTaskDepth = false;
  let warnedProjectDepth = false;

  type Frame =
    | { kind: 'project'; raw: unknown; path: string; depth: number; parentId: string | null; position: string }
    | { kind: 'task'; raw: unknown; path: string; depth: number; projectId: string; parentId: string | null; position: string };
  const rootPositions = positionsBetween(opts.afterPosition ?? null, null, roots.length);
  const stack: Frame[] = [];
  for (let i = roots.length - 1; i >= 0; i--) {
    stack.push({ kind: 'project', raw: roots[i]![1], path: roots[i]![0], depth: 1, parentId: opts.parentProjectId ?? null, position: rootPositions[i]! });
  }

  while (stack.length && !tooMany) {
    const f = stack.pop()!;
    if (!isObj(f.raw)) { err(f.path, 'must be an object'); continue; }
    const raw = f.raw;

    if (f.kind === 'project') {
      stats.projects++;
      stats.projectDepth = Math.max(stats.projectDepth, f.depth);
      if (f.depth > LIMITS.projectDepthError) { err(f.path, `Projects are nested ${f.depth} levels deep; the limit is ${LIMITS.projectDepthError}`); continue; }
      if (f.depth > LIMITS.projectDepthWarn && !warnedProjectDepth) { warnedProjectDepth = true; warn(f.path, `Projects are nested ${f.depth} levels deep`); }
      unknownKeys(raw, KNOWN_KEYS.project, f.path);
      const id = newId();
      if (f.parentId === (opts.parentProjectId ?? null) && f.depth === 1) rootProjectIds.push(id);
      if (raw.id !== undefined) {
        if (typeof raw.id !== 'string' || raw.id === '') err(`${f.path}/id`, 'must be a non-empty string');
        else if (projectIds.has(raw.id)) err(`${f.path}/id`, `duplicate id "${raw.id}"`);
        else projectIds.add(raw.id);
      }
      let status: Project['status'] = 'active';
      if (raw.status !== undefined) {
        if (raw.status === 'active' || raw.status === 'paused' || raw.status === 'archived') status = raw.status;
        else err(`${f.path}/status`, 'must be active, paused or archived');
      }
      let color: string | null = null;
      if (raw.color !== undefined) {
        if (typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color)) color = raw.color;
        else err(`${f.path}/color`, 'must be a hex colour like #2F5BEA');
      }
      let priority: Priority = 0;
      if (raw.priority !== undefined) {
        const ix = PRIORITY_NAMES.indexOf(raw.priority as never);
        if (ix < 0) err(`${f.path}/priority`, 'must be none, low, medium or high'); else priority = ix as Priority;
      }
      projects.push({
        id, parentId: f.parentId, position: f.position,
        name: str(raw.name, `${f.path}/name`, 120, true),
        shortDescription: str(raw.shortDescription, `${f.path}/shortDescription`, 200),
        longDescription: str(raw.longDescription, `${f.path}/longDescription`, 20000),
        status, color, priority, dueDate: date(raw.dueDate, `${f.path}/dueDate`),
        createdAt: stamp(raw.createdAt, `${f.path}/createdAt`) ?? now, updatedAt: now, deletedAt: null,
      });
      for (const [key, kind] of [['tasks', 'task'], ['subprojects', 'project']] as const) {
        const list = raw[key];
        if (list === undefined) continue;
        if (!Array.isArray(list)) { err(`${f.path}/${key}`, 'must be an array'); continue; }
        const pos = positionsBetween(null, null, list.length);
        for (let i = list.length - 1; i >= 0; i--) {
          stack.push(kind === 'task'
            ? { kind: 'task', raw: list[i], path: `${f.path}/tasks/${i}`, depth: 1, projectId: id, parentId: null, position: pos[i]! }
            : { kind: 'project', raw: list[i], path: `${f.path}/subprojects/${i}`, depth: f.depth + 1, parentId: id, position: pos[i]! });
        }
      }
      continue;
    }

    // task
    stats.tasks++;
    if (stats.tasks > LIMITS.maxTasks) { err('(file)', 'More than 20,000 tasks'); tooMany = true; break; }
    stats.taskDepth = Math.max(stats.taskDepth, f.depth);
    if (f.depth > LIMITS.taskDepthError) { err(f.path, `Nesting is ${f.depth} levels deep; the limit is ${LIMITS.taskDepthError}`); continue; }
    if (f.depth > LIMITS.taskDepthWarn && !warnedTaskDepth) { warnedTaskDepth = true; warn(f.path, `Nesting is ${f.depth} levels deep`); }
    unknownKeys(raw, KNOWN_KEYS.task, f.path);
    if (raw.id !== undefined) {
      if (typeof raw.id !== 'string' || raw.id === '') err(`${f.path}/id`, 'must be a non-empty string');
      else if (taskIds.has(raw.id)) err(`${f.path}/id`, `duplicate id "${raw.id}"`);
      else taskIds.add(raw.id);
    }
    let priority: Priority = 0;
    if (raw.priority !== undefined) {
      const ix = PRIORITY_NAMES.indexOf(raw.priority as never);
      if (ix < 0) err(`${f.path}/priority`, 'must be none, low, medium or high'); else priority = ix as Priority;
    }
    let tags: string[] = [];
    if (raw.tags !== undefined) {
      if (!Array.isArray(raw.tags) || raw.tags.length > 20 || raw.tags.some(x => typeof x !== 'string' || x === '' || x.length > 40)) err(`${f.path}/tags`, 'must be a list of up to 20 short, non-empty strings');
      else tags = [...new Set(raw.tags as string[])];
    }
    if (raw.done !== undefined && typeof raw.done !== 'boolean') err(`${f.path}/done`, 'must be true or false');
    let kids: unknown[] = [];
    if (raw.subtasks !== undefined) {
      if (!Array.isArray(raw.subtasks)) err(`${f.path}/subtasks`, 'must be an array'); else kids = raw.subtasks;
    }
    const completedAt = stamp(raw.completedAt, `${f.path}/completedAt`);
    let done = false;
    let doneAt: string | null = null;
    if (kids.length > 0) {
      if (raw.done !== undefined) warn(`${f.path}/done`, 'Ignored: a task with subtasks is done when all its subtasks are');
      if (raw.completedAt !== undefined) warn(`${f.path}/completedAt`, 'Ignored on a task with subtasks');
    } else {
      stats.leaves++;
      done = raw.done === true;
      if (done) doneAt = completedAt ?? now;
      else if (raw.completedAt !== undefined) warn(`${f.path}/completedAt`, 'Ignored on an open task');
    }
    const id = newId();
    tasks.push({
      id, projectId: f.projectId, parentId: f.parentId, position: f.position,
      title: str(raw.title, `${f.path}/title`, 200, true),
      shortDescription: str(raw.shortDescription, `${f.path}/shortDescription`, 200),
      description: str(raw.description, `${f.path}/description`, 10000),
      done, completedAt: doneAt, dueDate: date(raw.dueDate, `${f.path}/dueDate`), priority, tags, collapsed: false,
      createdAt: stamp(raw.createdAt, `${f.path}/createdAt`) ?? now, updatedAt: now, deletedAt: null,
    });
    const pos = positionsBetween(null, null, kids.length);
    for (let i = kids.length - 1; i >= 0; i--) {
      stack.push({ kind: 'task', raw: kids[i], path: `${f.path}/subtasks/${i}`, depth: f.depth + 1, projectId: f.projectId, parentId: id, position: pos[i]! });
    }
  }

  if (errors.length) return fail();
  return { ok: true, errors, warnings, stats, data: { projects, tasks }, rootProjectIds };
}
