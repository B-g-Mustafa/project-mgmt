import { PRIORITY_NAMES, type Project, type Task } from './types';
import type { Workspace } from './workspace';

export interface TaskJson { [k: string]: unknown }
export interface ProjectFile { schemaVersion: 1; project?: TaskJson; projects?: TaskJson[] }

/**
 * Serialise projects (with their subprojects and tasks) in outline order.
 * Parents omit `done` / `completedAt` because they are derived; importing the result gives an identical tree.
 * Iterative, so any nesting depth is safe.
 */
export function exportProjects(ws: Workspace, projectIds: string[]): ProjectFile {
  const objs = projectIds.map(id => {
    const p = ws.getProject(id);
    if (!p) throw new Error(`exportProjects: unknown project ${id}`);
    return buildProject(ws, p);
  });
  return objs.length === 1 ? { schemaVersion: 1, project: objs[0]! } : { schemaVersion: 1, projects: objs };
}

function projectObj(p: Project): TaskJson {
  const o: TaskJson = { id: p.id, name: p.name };
  if (p.shortDescription) o.shortDescription = p.shortDescription;
  if (p.longDescription) o.longDescription = p.longDescription;
  o.status = p.status;
  if (p.color) o.color = p.color;
  if (p.priority) o.priority = PRIORITY_NAMES[p.priority];
  if (p.dueDate) o.dueDate = p.dueDate;
  o.createdAt = p.createdAt;
  return o;
}

function taskObj(t: Task, branch: boolean): TaskJson {
  const o: TaskJson = { id: t.id, title: t.title };
  if (t.shortDescription) o.shortDescription = t.shortDescription;
  if (t.description) o.description = t.description;
  if (!branch) { o.done = t.done; if (t.done && t.completedAt) o.completedAt = t.completedAt; }
  if (t.dueDate) o.dueDate = t.dueDate;
  if (t.priority !== 0) o.priority = PRIORITY_NAMES[t.priority];
  if (t.tags.length) o.tags = t.tags;
  o.createdAt = t.createdAt;
  return o;
}

function buildProject(ws: Workspace, root: Project): TaskJson {
  const rootObj = projectObj(root);
  const pstack: Array<[Project, TaskJson]> = [[root, rootObj]];
  while (pstack.length) {
    const [p, obj] = pstack.pop()!;
    const roots = ws.rootTasks(p.id);
    if (roots.length) {
      const tstack: Array<[Task, TaskJson]> = [];
      obj.tasks = roots.map(t => {
        const kids = ws.childTasks(t.id);
        const o = taskObj(t, kids.length > 0);
        tstack.push([t, o]);
        return o;
      });
      while (tstack.length) {
        const [t, o] = tstack.pop()!;
        const kids = ws.childTasks(t.id);
        if (!kids.length) continue;
        o.subtasks = kids.map(k => {
          const kk = ws.childTasks(k.id);
          const ko = taskObj(k, kk.length > 0);
          tstack.push([k, ko]);
          return ko;
        });
      }
    }
    const subs = ws.subprojects(p.id);
    if (subs.length) obj.subprojects = subs.map(s => { const so = projectObj(s); pstack.push([s, so]); return so; });
  }
  return rootObj;
}
