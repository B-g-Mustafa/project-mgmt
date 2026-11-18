import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tally } from '@tally/store';
import { MemoryStore } from '@tally/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { TallyProvider } from '../src/context';
import { splitMatches } from '../src/rows';
import { resetUI, ui } from '../src/ui';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 19, 12, 0, 0)); });
afterEach(() => vi.useRealTimers());

async function setup() {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const tally = await Tally.open({ store: new MemoryStore() });
  const p = tally.createProject({ name: 'P' });
  const add = (title: string, o: Record<string, unknown> = {}) => tally.addTask({ projectId: p.id, title, ...o } as never);
  const design = add('Design', { tags: ['ui'], priority: 3, dueDate: '2026-12-01' });
  add('Homepage', { parentId: design.id, tags: ['ui'] });
  const pricing = add('Pricing', { parentId: design.id }); tally.toggle(pricing.id);
  add('Build', { tags: ['eng'] });
  add('Launch', { dueDate: '2027-01-01', tags: ['eng'] });
  const docs = add('Docs'); tally.toggle(docs.id);
  ui.set({ view: 'outline', projectId: p.id, inspector: false });
  render(<TallyProvider value={tally}><App /></TallyProvider>);
  return { tally, p, design, user: userEvent.setup() };
}
const titles = () => [...document.querySelectorAll('[role=treeitem] .title')].map(e => e.textContent);
const chip = (name: string | RegExp) => screen.getByRole('button', { name });

describe('quick filters', () => {
  it('shows everything by default and lists the project’s tags, most used first', async () => {
    await setup();
    expect(titles()).toEqual(['Design', 'Homepage', 'Pricing', 'Build', 'Launch', 'Docs']);
    const group = within(screen.getByRole('group', { name: 'Quick filters' }));
    expect(group.getAllByRole('button').map(b => b.textContent)).toEqual(['Open', 'Overdue', 'High priority', '#eng', '#ui']);   // eng and ui both x2: alphabetical
  });

  it('"Open" hides finished tasks but keeps the open ones and the groups they are in', async () => {
    const { user } = await setup();
    await user.click(chip('Open'));
    expect(titles()).toEqual(['Design', 'Homepage', 'Build', 'Launch']);
    expect(chip('Open').getAttribute('aria-pressed')).toBe('true');
  });

  it('"Overdue" shows only open tasks past their due date', async () => {
    const { user } = await setup();
    await user.click(chip('Overdue'));
    expect(titles()).toEqual(['Design']);
  });

  it('a tag shows matching tasks and the groups that contain them', async () => {
    const { user } = await setup();
    await user.click(chip('#ui'));
    expect(titles()).toEqual(['Design', 'Homepage']);
    await user.click(chip('#ui'));
    expect(titles()).toHaveLength(6);
  });

  it('"High priority" and filters combine (all must hold)', async () => {
    const { user } = await setup();
    await user.click(chip('High priority'));
    expect(titles()).toEqual(['Design']);
    await user.click(chip('#eng'));
    expect(titles()).toEqual([]);                                                            // nothing is both high priority and #eng
    expect(screen.getByText(/No tasks match your filters/)).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    expect(titles()).toHaveLength(6);
  });

  it('combines with the text filter', async () => {
    const { user } = await setup();
    await user.click(chip('#eng'));
    await user.type(screen.getByLabelText('Filter tasks'), 'lau');
    expect(titles()).toEqual(['Launch']);
  });

  it('opens collapsed groups while filtering and puts them back afterwards', async () => {
    const { user, tally, design } = await setup();
    tally.setCollapsed(design.id, true);
    await act(async () => {});
    expect(titles()).toEqual(['Design', 'Build', 'Launch', 'Docs']);
    await user.click(chip('#ui'));
    expect(titles()).toEqual(['Design', 'Homepage']);
    await user.click(chip('#ui'));
    expect(titles()).toEqual(['Design', 'Build', 'Launch', 'Docs']);
  });

  it('Esc clears every filter at once', async () => {
    const { user } = await setup();
    await user.click(chip('Open')); await user.click(chip('#ui'));
    await user.click(document.body);
    await user.keyboard('{Escape}');
    expect(ui.get()).toMatchObject({ show: 'all', tag: null, query: '' });
    expect(titles()).toHaveLength(6);
  });

  it('arrow keys move through the filtered rows only', async () => {
    const { user } = await setup();
    await user.click(chip('#eng'));
    await user.click(document.body);
    await user.keyboard('{ArrowDown}'); await user.keyboard('{ArrowDown}');
    expect(document.querySelector('.row.sel .title')!.textContent).toBe('Launch');
    await user.keyboard('{ArrowDown}');
    expect(document.querySelector('.row.sel .title')!.textContent).toBe('Build');          // wraps within the filtered list
  });

  it('filters reset when you open another project', async () => {
    const { user, tally } = await setup();
    await user.click(chip('Open'));
    const q = tally.createProject({ name: 'Q' });
    await act(async () => { ui.set({ view: 'outline', projectId: q.id }); });
    const { openProject } = await import('../src/ui');
    await act(async () => { openProject(q.id); });
    expect(ui.get().show).toBe('all');
  });
});

describe('search highlighting', () => {
  it('marks every match in titles, case-insensitively', async () => {
    const { user } = await setup();
    await user.type(screen.getByLabelText('Filter tasks'), 'ho');
    const row = [...document.querySelectorAll('.title')].find(e => e.textContent === 'Homepage')!;
    expect([...row.querySelectorAll('mark')].map(m => m.textContent)).toEqual(['Ho']);
    expect(titles()).toEqual(['Design', 'Homepage']);
  });

  it('is safe for regex characters and HTML in titles', async () => {
    const { user, tally, p } = await setup();
    tally.addTask({ projectId: p.id, title: '<b>bold</b> (x+) [y]' });
    await user.type(screen.getByLabelText('Filter tasks'), '(x+');
    const row = document.querySelector('.row .title')!;
    expect(row.textContent).toBe('<b>bold</b> (x+) [y]');
    expect(row.querySelector('b')).toBeNull();
    expect(row.querySelector('mark')!.textContent).toBe('(x+');
  });
});

describe('splitMatches', () => {
  it('splits around repeated matches and keeps the original casing', () => {
    expect(splitMatches('Banana band', 'ban')).toEqual([{ text: 'Ban', hit: true }, { text: 'ana ', hit: false }, { text: 'ban', hit: true }, { text: 'd', hit: false }]);
  });
  it('returns the text untouched for an empty or missing query', () => {
    expect(splitMatches('abc', '')).toEqual([{ text: 'abc', hit: false }]);
    expect(splitMatches('abc', '  ')).toEqual([{ text: 'abc', hit: false }]);
    expect(splitMatches('abc', 'zzz')).toEqual([{ text: 'abc', hit: false }]);
  });
  it('handles a match at the very start and very end', () => {
    expect(splitMatches('abab', 'ab')).toEqual([{ text: 'ab', hit: true }, { text: 'ab', hit: true }]);
  });
});
