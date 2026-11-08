import { describe, expect, it } from 'vitest';
import { burnup, metrics, paceEstimate, sections } from '../src';
import { byTitle, load } from './helpers';

const TODAY = '2026-12-19';

describe('dashboard metrics (sample project, demo date 19 Dec 2026)', () => {
  const { ws, rootIds } = load('sample-project.json'); // every task created 2026-11-02
  const id = rootIds[0]!;
  const m = metrics(ws, id, TODAY);

  it('status numbers', () => {
    expect([m.done, m.remaining, m.total]).toEqual([13, 17, 30]);
    expect(m.overdue.map(t => t.title)).toEqual(['Synthesize notes']);
    expect(m.dueSoon.map(t => t.title)).toEqual(['Design review with stakeholders']);
  });

  it('sections in outline order with counts', () => {
    expect(sections(ws, id).map(s => [s.title, s.done, s.total])).toEqual([['Research & discovery', 6, 7], ['Design', 4, 9], ['Build', 3, 10], ['Launch', 0, 4]]);
  });

  it('up next: first open leaf per section, overdue first', () => {
    expect(m.upNext.map(x => x.task.title)).toEqual(['Synthesize notes', 'Feature grid', 'Hero component', 'QA & cross-browser testing']);
  });

  it('recently completed is newest first', () => {
    expect(m.recent.map(x => x.task.title)).toEqual(['Choose CMS', 'Hero section', 'Layout shell', 'Design tokens', 'Navigation model']);
  });

  it('burn-up runs from creation to today', () => {
    const b = burnup(ws, id, TODAY);
    expect(b.start).toBe('2026-11-02');
    expect(b.days).toBe(47);
    expect(b.scope[0]).toBe(30);
    expect(b.done[0]).toBe(0);
    expect(b.done[47]).toBe(13);
    expect(b.done.every((v, i, a) => i === 0 || v >= a[i - 1]!)).toBe(true);
  });

  it('pace estimate: 6 completions in 28 days → 1.5 a week → 9 Mar 2027', () => {
    expect(m.completedLast28).toBe(6);
    expect(paceEstimate(m, 47, TODAY)).toEqual({ perWeek: 1.5, finish: '2027-03-09' });
    expect(paceEstimate(m, 10, TODAY)).toBeNull();
  });

  it('a completed branch is not overdue', () => {
    const { ws: w, rootIds: r } = load('sample-project.json');
    w.toggle(byTitle(w, 'Synthesize notes').id, '2026-12-19T00:00:00.000Z');
    expect(metrics(w, r[0]!, TODAY).overdue).toEqual([]);
  });
});

describe('metrics across nested projects', () => {
  it('aggregates subprojects and uses them as sections', () => {
    const { ws, rootIds } = load('fixtures/nested-projects.json');
    const m = metrics(ws, rootIds[0]!, TODAY);
    expect([m.done, m.total]).toEqual([3, 6]);
    expect(sections(ws, rootIds[0]!).map(s => [s.kind, s.title, s.done, s.total])).toEqual([
      ['project', 'Website', 1, 3], ['project', 'Talk', 1, 2], ['task', 'Kick-off meeting', 1, 1],
    ]);
  });
});

describe('burn-up range', () => {
  const { ws, rootIds } = load('sample-project.json');
  const id = rootIds[0]!;
  const full = burnup(ws, id, '2026-12-19');

  it('shows only the last N days but keeps true (not re-based) values', () => {
    const r = burnup(ws, id, '2026-12-19', { days: 30 });
    expect(r.days).toBe(30);
    expect(r.start).toBe('2026-11-19');
    expect(r.scope).toHaveLength(31);
    expect(r.done[0]).toBe(full.done[17]);                 // 47 - 30
    expect(r.done.at(-1)).toBe(13);
    expect(r.scope.at(-1)).toBe(30);
  });

  it('a range longer than the history is the whole history; a tiny range is at least one day', () => {
    expect(burnup(ws, id, '2026-12-19', { days: 999 })).toEqual(full);
    expect(burnup(ws, id, '2026-12-19', { days: 0 }).days).toBe(1);
    expect(burnup(ws, id, '2026-12-19', {})).toEqual(full);
  });
});
