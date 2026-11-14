import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tally } from '@tally/store';
import { MemoryStore } from '@tally/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sample from '../../../schema/sample-project.json';
import { App } from '../src/App';
import { TallyProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';

/** The sample project, with every task created on 2 Nov so the burn-up has real history. */
const withCreated = (): string => {
  const walk = (ts: Array<Record<string, unknown>>) => ts.forEach(t => { t.createdAt = '2026-11-02T09:00:00Z'; walk((t.subtasks as never) ?? []); });
  const copy = JSON.parse(JSON.stringify(sample));
  walk(copy.project.tasks);
  return JSON.stringify(copy);
};

async function dash(opts: { json?: string; view?: 'dashboard' | 'outline' } = {}) {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const tally = await Tally.open({ store: new MemoryStore() });
  const r = tally.importJson(opts.json ?? withCreated());
  const user = userEvent.setup();
  ui.set({ view: opts.view ?? 'dashboard', projectId: r.rootProjectIds[0]! });
  render(<TallyProvider value={tally}><App /></TallyProvider>);
  return { tally, user, id: r.rootProjectIds[0]! };
}
const stat = (label: string) => [...document.querySelectorAll<HTMLElement>('.stats4 .stat')].find(e => e.textContent!.includes(label))!;
const hero = () => document.querySelector('.hero .big')!.textContent;
const num = (label: string) => within(stat(label)).getByText(/^\d+$/).textContent;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 19, 12, 0, 0)); });
afterEach(() => { vi.useRealTimers(); });

describe('dashboard numbers', () => {
  it('shows the ring, counts, due date and status tiles for the sample', async () => {
    await dash();
    expect(hero()).toBe('43%');
    expect(screen.getByText('13 of 30 tasks done')).toBeTruthy();
    expect(screen.getByText('Due 31 Mar 2027 · 102 days left')).toBeTruthy();
    expect([num('Done'), num('Remaining'), num('Overdue'), num('Due in 7 days')]).toEqual(['13', '17', '1', '1']);
  });

  it('lists every section with its own progress', async () => {
    await dash();
    const rows = within(screen.getByText('Progress by section').closest('section')!).getAllByRole('button');
    expect(rows.map(r => r.getAttribute('aria-label'))).toEqual(['Research & discovery: 6 of 7 done', 'Design: 4 of 9 done', 'Build: 3 of 10 done', 'Launch: 0 of 4 done']);
  });

  it('up next puts the overdue task first; recently completed is newest first with relative dates', async () => {
    await dash();
    const next = within(screen.getByText('Up next').closest('section')!);
    expect(next.getAllByRole('checkbox').map(c => c.getAttribute('aria-label'))).toEqual(['Done: Synthesize notes', 'Done: Feature grid', 'Done: Hero component', 'Done: QA & cross-browser testing']);
    expect(next.getByText('Overdue 4d')).toBeTruthy();
    const recent = within(screen.getByText('Recently completed').closest('section')!);
    expect(recent.getAllByRole('generic').length).toBeGreaterThan(0);
    expect(recent.getByText('Choose CMS')).toBeTruthy();
    expect(recent.getByText('5 days ago')).toBeTruthy();
  });

  it('ticking from "Up next" updates every number at once', async () => {
    const { user } = await dash();
    await user.click(screen.getByRole('checkbox', { name: 'Done: Synthesize notes' }));
    expect([num('Done'), num('Remaining'), num('Overdue')]).toEqual(['14', '16', '0']);
    expect(hero()).toBe('47%');
    expect(within(screen.getByText('Progress by section').closest('section')!).getByRole('button', { name: 'Research & discovery: 7 of 7 done' })).toBeTruthy();
  });

  it('says when the finish is estimated and from what', async () => {
    await dash();
    expect(screen.getByText(/At the last-4-week pace \(1\.5 tasks a week\) this finishes around 9 Mar 2027; it is due 31 Mar 2027\. An estimate, not a promise\./)).toBeTruthy();
  });

  it('an empty project explains itself and offers the outline', async () => {
    localStorage.clear(); resetUI();
    const tally = await Tally.open({ store: new MemoryStore() });
    const p = tally.createProject({ name: 'Empty' });
    ui.set({ view: 'dashboard', projectId: p.id });
    render(<TallyProvider value={tally}><App /></TallyProvider>);
    expect(screen.getByText('Nothing to track yet')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open outline' }));
    expect(ui.get().view).toBe('outline');
  });
});

describe('click-through', () => {
  it('a task section opens the outline zoomed into it', async () => {
    const { user } = await dash();
    await user.click(screen.getByRole('button', { name: 'Build: 3 of 10 done' }));
    expect(ui.get().view).toBe('outline');
    expect(await screen.findByRole('heading', { name: 'Build' })).toBeTruthy();
  });

  it('the Overdue tile jumps to the overdue task, selected', async () => {
    const { user, tally } = await dash();
    await user.click(stat('Overdue'));
    expect(ui.get().view).toBe('outline');
    expect(ui.get().selectedId).toBe(tally.workspace.allTasks().find(t => t.title === 'Synthesize notes')!.id);
  });

  it('tiles with a zero count are disabled', async () => {
    const { user } = await dash();
    await user.click(screen.getByRole('checkbox', { name: 'Done: Synthesize notes' }));
    expect((stat('Overdue') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a parent project rolls its subprojects into one dashboard and opens a subproject on click', async () => {
    const nested = JSON.stringify({ schemaVersion: 1, project: { name: 'Parent', createdAt: '2026-12-01T00:00:00Z', tasks: [{ title: 'own', done: true }], subprojects: [{ name: 'Kid', tasks: [{ title: 'k1', done: true }, { title: 'k2' }] }] } });
    const { user } = await dash({ json: nested });
    expect(screen.getByText('2 of 3 tasks done')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Kid: 1 of 2 done' }));
    expect(ui.get().view).toBe('dashboard');                       // stays on the dashboard, now of the subproject
    expect(screen.getByRole('heading', { name: 'Kid' })).toBeTruthy();
    expect(screen.getByText('1 of 2 tasks done')).toBeTruthy();
  });
});

describe('burn-up chart', () => {
  it('has a text summary and a table view with the same numbers', async () => {
    const { user } = await dash();
    expect(screen.getByRole('img', { name: /On 19 Dec, 13 of 30 tasks are done\. Scope went from 30 to 30 tasks since 2 Nov\./ })).toBeTruthy();
    await user.click(screen.getByText('View as table'));
    const rows = screen.getAllByRole('row').map(r => r.textContent);
    expect(rows[1]).toBe('2 Nov 202603030');
    expect(rows.at(-1)).toBe('19 Dec 2026133017');
  });

  it('range buttons narrow the chart and the table to the last 30 or 7 days', async () => {
    const { user } = await dash();
    await user.click(screen.getByText('View as table'));
    const first = () => screen.getAllByRole('row')[1]!.textContent;
    expect(screen.getByRole('button', { name: 'All time' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: '30 days' }));
    expect(first()).toMatch(/^19 Nov 2026/);
    await user.click(screen.getByRole('button', { name: '7 days' }));
    expect(first()).toMatch(/^12 Dec 2026/);
    expect(screen.getByRole('button', { name: '7 days' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('row').at(-1)!.textContent).toBe('19 Dec 2026133017');   // today's numbers do not change with the range
  });

  it('the finish estimate does not depend on the chart range', async () => {
    const { user } = await dash();
    await user.click(screen.getByRole('button', { name: '7 days' }));
    expect(screen.getByText(/this finishes around 9 Mar 2027/)).toBeTruthy();
  });

  it('hovering shows a tooltip for that day and leaving hides it', async () => {
    await dash();
    const svg = screen.getByRole('img', { name: /Burn-up chart/ });
    const hit = svg.querySelector('rect')!;
    hit.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON() {} }) as DOMRect;
    fireEvent.mouseMove(hit, { clientX: 200 });
    expect(document.querySelector('.tip')!.textContent).toContain('19 Dec 2026');
    expect(document.querySelector('.tip')!.textContent).toContain('Done 13');
    fireEvent.mouseLeave(hit);
    expect(document.querySelector('.tip')).toBeNull();
  });

  it('can be read with the keyboard: arrows step a day, Home/End jump, announced politely', async () => {
    const { user } = await dash();
    const chart = screen.getByRole('group', { name: /Burn-up chart\. Use the left and right arrow keys/ });
    const live = () => chart.querySelector('[aria-live]')!.textContent;
    expect(live()).toBe('');
    await act(async () => { chart.focus(); });
    expect(live()).toBe('19 Dec 2026: 13 of 30 tasks done, 17 remaining');
    for (let i = 0; i < 6; i++) await user.keyboard('{ArrowLeft}');
    expect(live()).toBe('13 Dec 2026: 12 of 30 tasks done, 18 remaining');
    await user.keyboard('{Home}');
    expect(live()).toBe('2 Nov 2026: 0 of 30 tasks done, 30 remaining');
    await user.keyboard('{PageDown}');
    expect(live()).toBe('9 Nov 2026: 2 of 30 tasks done, 28 remaining');
    await user.keyboard('{End}{ArrowRight}');
    expect(live()).toMatch(/^19 Dec 2026/);                           // cannot go past today
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(chart);
    expect(document.querySelector('.tip')).toBeNull();
  });
});

describe('project status', () => {
  async function two() {
    localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
    const tally = await Tally.open({ store: new MemoryStore() });
    const live = tally.createProject({ name: 'Live' }); const old = tally.createProject({ name: 'Old news' });
    tally.addTask({ projectId: old.id, title: 'late', dueDate: '2026-12-01' });         // overdue, but in a project we archive
    tally.addTask({ projectId: live.id, title: 'fine' });
    const user = userEvent.setup();
    ui.set({ view: 'home' });
    render(<TallyProvider value={tally}><App /></TallyProvider>);
    return { tally, user, live, old };
  }
  const sidebar = () => within(screen.getByRole('list', { name: 'Projects' }));

  it('archiving hides the project from the sidebar and Home and stops it counting as overdue', async () => {
    const { user, tally, old } = await two();
    expect(screen.getByText('Overdue').closest('.stat')!.querySelector('b')!.textContent).toBe('1');
    await act(async () => { ui.set({ view: 'outline', projectId: old.id }); });
    await user.click(screen.getByRole('button', { name: 'Edit project' }));
    await user.selectOptions(screen.getByLabelText('Status'), 'archived');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(tally.workspace.getProject(old.id)!.status).toBe('archived');
    expect(screen.getByRole('status').textContent).toContain('This project is archived.');   // you are still looking at it, with a way back
    await act(async () => { ui.set({ view: 'home', projectId: null }); });
    expect(sidebar().queryByText('Old news')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Old news' })).toBeNull();
    expect(screen.getByText('Overdue').closest('.stat')!.querySelector('b')!.textContent).toBe('0');
    expect(screen.getByText('Active projects').closest('.stat')!.querySelector('b')!.textContent).toBe('1');
  });

  it('"Show archived" brings it back, tagged, and Reactivate restores it', async () => {
    const { user, tally, old } = await two();
    tally.updateProject(old.id, { status: 'archived' });
    await act(async () => {});
    await user.click(screen.getByRole('button', { name: 'Show 1 archived project' }));
    expect(screen.getByRole('heading', { name: /Old news/ }).textContent).toContain('archived');
    expect(screen.getByText('Overdue').closest('.stat')!.querySelector('b')!.textContent).toBe('0');   // shown, but its overdue task still does not count
    await user.click(screen.getByRole('heading', { name: /Old news/ }));
    await user.click(await screen.findByRole('button', { name: 'Reactivate' }));
    expect(tally.workspace.getProject(old.id)!.status).toBe('active');
    expect(screen.queryByRole('button', { name: 'Reactivate' })).toBeNull();
  });

  it('a paused project stays visible and is labelled', async () => {
    const { tally, old } = await two();
    tally.updateProject(old.id, { status: 'paused' });
    await act(async () => {});
    expect(sidebar().getByText('Old news')).toBeTruthy();
    expect(sidebar().getByText('paused')).toBeTruthy();
    expect(screen.getByText('Active projects').closest('.stat')!.querySelector('b')!.textContent).toBe('1');
  });
});
