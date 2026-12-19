import { normIso, toProjectRow, toTaskRow, type Project, type ProjectRow, type Task, type TaskRow } from '@pace/core';
import type { LocalStore, RowKey, Table } from './types';

/**
 * Reference implementation of LocalStore, used by tests and as the contract the IndexedDB (web) and SQLite (Mac)
 * stores must satisfy. Every method that writes entities and the outbox must do so atomically in a real store.
 */
export class MemoryStore implements LocalStore {
  private projects = new Map<string, Project>();
  private tasks = new Map<string, Task>();
  private outP = new Map<string, ProjectRow>();
  private outT = new Map<string, TaskRow>();
  private dead: Array<{ table: Table; id: string; reason: string }> = [];
  private meta = new Map<string, string>();

  async loadAll() { return { projects: [...this.projects.values()].map(p => ({ ...p })), tasks: [...this.tasks.values()].map(t => ({ ...t, tags: [...t.tags] })) }; }
  async getProjects(ids: string[]) { return ids.flatMap(id => { const p = this.projects.get(id); return p ? [{ ...p }] : []; }); }
  async getTasks(ids: string[]) { return ids.flatMap(id => { const t = this.tasks.get(id); return t ? [{ ...t, tags: [...t.tags] }] : []; }); }

  async commit(projects: Project[], tasks: Task[]) {
    for (const p of projects) { this.projects.set(p.id, { ...p }); this.outP.set(p.id, toProjectRow(p)); }
    for (const t of tasks) { this.tasks.set(t.id, { ...t, tags: [...t.tags] }); this.outT.set(t.id, toTaskRow(t)); }
  }
  async applyRemote(projects: Project[], tasks: Task[]) {
    for (const p of projects) this.projects.set(p.id, { ...p });
    for (const t of tasks) this.tasks.set(t.id, { ...t, tags: [...t.tags] });
  }
  async peekOutbox(limit: number) { return { projects: [...this.outP.values()].slice(0, limit), tasks: [...this.outT.values()].slice(0, limit) }; }
  async ackOutbox(projects: RowKey[], tasks: RowKey[]) {
    for (const k of projects) { const r = this.outP.get(k.id); if (r && normIso(r.client_updated_at) === k.updatedAt) this.outP.delete(k.id); }
    for (const k of tasks) { const r = this.outT.get(k.id); if (r && normIso(r.client_updated_at) === k.updatedAt) this.outT.delete(k.id); }
  }
  async rejectOutbox(table: Table, id: string, reason: string) {
    (table === 'projects' ? this.outP : this.outT).delete(id);
    this.dead.push({ table, id, reason });
  }
  async rejected() { return [...this.dead]; }
  async retryRejected() {
    for (const d of this.dead) {
      if (d.table === 'projects') { const p = this.projects.get(d.id); if (p) this.outP.set(d.id, toProjectRow(p)); }
      else { const t = this.tasks.get(d.id); if (t) this.outT.set(d.id, toTaskRow(t)); }
    }
    this.dead = [];
  }
  async enqueueAll() {
    for (const p of this.projects.values()) this.outP.set(p.id, toProjectRow(p));
    for (const t of this.tasks.values()) this.outT.set(t.id, toTaskRow(t));
  }
  async clearAll() { this.projects.clear(); this.tasks.clear(); this.outP.clear(); this.outT.clear(); this.dead = []; }
  async outboxSize() { return this.outP.size + this.outT.size; }
  async getMeta(key: string) { return this.meta.get(key) ?? null; }
  async setMeta(key: string, value: string | null) { if (value === null) this.meta.delete(key); else this.meta.set(key, value); }
}
