import { describe, expect, it } from 'vitest';
import {
  compareByPosition, createUlidFactory, fromProjectRow, fromTaskRow, isUlid, lastWriterWins, mergeById, newId,
  positionBetween, positionsBetween, toProjectRow, toTaskRow, type Project, type Task, type TaskRow,
} from '../src';

describe('ordering keys', () => {
  it('generates keys strictly between neighbours, at both ends and in bulk', () => {
    const a = positionBetween(null, null);
    const b = positionBetween(a, null);
    const mid = positionBetween(a, b);
    expect(a < mid && mid < b).toBe(true);
    expect(positionBetween(null, a) < a).toBe(true);
    const many = positionsBetween(a, b, 50);
    expect(new Set(many).size).toBe(50);
    expect([...many].sort()).toEqual(many);
    expect(many[0]! > a && many[49]! < b).toBe(true);
  });
  it('survives 1,000 inserts at the same spot', () => {
    let lo = positionBetween(null, null);
    const hi = positionBetween(lo, null);
    for (let i = 0; i < 1000; i++) { const k = positionBetween(lo, hi); expect(k > lo && k < hi).toBe(true); lo = k; }
  });
  it('sorts by code unit, ties by id', () => {
    const items = [{ position: 'a1', id: 'x' }, { position: 'Zz', id: 'y' }, { position: 'a1', id: 'a' }];
    expect(items.sort(compareByPosition).map(i => i.id)).toEqual(['y', 'a', 'x']);
  });
});

describe('ulid', () => {
  it('is 26 chars of Crockford base32', () => { for (let i = 0; i < 20; i++) expect(isUlid(newId())).toBe(true); });
  it('is sortable by creation time and monotonic within a millisecond', () => {
    let t = 1_700_000_000_000;
    const gen = createUlidFactory(() => t);
    const same = [gen(), gen(), gen()];
    expect([...same].sort()).toEqual(same);
    t += 5;
    expect(gen() > same[2]!).toBe(true);
  });
  it('does not collide across many ids', () => { const s = new Set(Array.from({ length: 10_000 }, newId)); expect(s.size).toBe(10_000); });
});

const proj: Project = { id: 'p1', parentId: null, position: 'a0', name: 'P', shortDescription: 's', longDescription: 'l', status: 'paused', color: '#257de0', priority: 0, dueDate: '2027-01-01', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', deletedAt: null };
const task: Task = { id: 't1', projectId: 'p1', parentId: null, position: 'a0', title: 'T', shortDescription: '', description: 'd', done: true, completedAt: '2026-12-03T10:00:00.000Z', dueDate: null, priority: 2, tags: ['a', 'b'], collapsed: true, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z', deletedAt: null };

describe('sync rows', () => {
  it('round-trips entities through snake_case rows', () => {
    expect(fromProjectRow(toProjectRow(proj))).toEqual(proj);
    expect(fromTaskRow(toTaskRow(task))).toEqual(task);
  });
  it('normalises Postgres timestamp formats so string comparison is chronological', () => {
    const row: TaskRow = { ...toTaskRow(task), client_updated_at: '2026-12-03 10:00:00+00', created_at: '2026-12-01T02:00:00+02:00', completed_at: '2026-12-03T10:00:00.000000+00:00' };
    expect(fromTaskRow(row)).toMatchObject({ updatedAt: '2026-12-03T10:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', completedAt: '2026-12-03T10:00:00.000Z' });
  });
  it('last writer wins; a tie goes to the remote copy', () => {
    const older = { ...task, title: 'old', updatedAt: '2026-12-03T09:00:00.000Z' };
    expect(lastWriterWins(older, task).title).toBe('T');
    expect(lastWriterWins(task, older).title).toBe('T');
    const tie = { ...task, title: 'remote' };
    expect(lastWriterWins(task, tie).title).toBe('remote');
  });
  it('merges by id and keeps tombstones so deletions propagate', () => {
    const tomb = { ...task, deletedAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z' };
    const merged = mergeById([task, { ...task, id: 't2' }], [tomb, { ...task, id: 't3' }]);
    expect(merged.map(t => t.id).sort()).toEqual(['t1', 't2', 't3']);
    expect(merged.find(t => t.id === 't1')!.deletedAt).not.toBeNull();
  });
  it('merge is commutative for distinct timestamps (devices converge)', () => {
    const a = { ...task, title: 'A', updatedAt: '2026-12-05T00:00:00.000Z' };
    const b = { ...task, title: 'B', updatedAt: '2026-12-06T00:00:00.000Z' };
    expect(mergeById([a], [b])[0]!.title).toBe('B');
    expect(mergeById([b], [a])[0]!.title).toBe('B');
  });
});
