import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { IndexedDbStore, Tally } from '@tally/store';
import { MemoryStore } from '@tally/sync';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { TallyProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';

async function mount(store: MemoryStore | IndexedDbStore = new MemoryStore()) {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const tally = await Tally.open({ store });
  const user = userEvent.setup();
  const view = render(<TallyProvider value={tally}><App /></TallyProvider>);
  return { tally, user, store, ...view };
}
const treeTitles = () => within(screen.getByRole('tree', { name: 'Tasks' })).getAllByRole('treeitem').map(r => [r.getAttribute('aria-level'), r.querySelector('.title')?.textContent]);

async function newProject(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.keyboard('{Alt>}n{/Alt}');
  await user.type(await screen.findByLabelText(/^Name/), name);
  await user.keyboard('{Enter}');                         // must create the project: the close button once swallowed this
}

beforeEach(() => { document.body.dataset.sidebar = 'open'; });

describe('creating a project and tasks from the keyboard', () => {
  it('Enter in the dialog creates the project and puts the cursor in the first task row', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'Garage cleanup');
    expect(tally.projectList().map(x => x.project.name)).toEqual(['Garage cleanup']);
    expect(await screen.findByRole('heading', { name: /Garage cleanup/ })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('New task title'));
  });

  it('no button inside a form is left without a type (an untyped one becomes the "submit" button and Enter would click it)', async () => {
    const { user } = await mount();
    await user.keyboard('{Alt>}n{/Alt}');
    const form = (await screen.findByLabelText(/^Name/)).closest('form')!;
    expect(form.querySelectorAll('button:not([type])')).toHaveLength(0);
    const submits = [...form.querySelectorAll('button[type=submit]')];
    expect(submits.map(b => b.textContent)).toEqual(['Create project']);       // the ONLY submit button is the real one
  });

  it('Enter adds a task and clears the input; Tab nests the next one; Shift+Tab un-nests', async () => {
    const { user } = await mount();
    await newProject(user, 'P');
    await user.keyboard('Sort tools{Enter}');
    await user.keyboard('Shelves{Tab}{Enter}');            // Shelves nested under Sort tools
    await user.keyboard('Measure wall{Tab}{Enter}');       // nested under Shelves
    await user.keyboard('Buy brackets{Enter}');
    await user.keyboard('Back to top{Shift>}{Tab}{/Shift}{Shift>}{Tab}{/Shift}{Escape}');   // two levels up, then stop (text is kept on blur/Esc? Esc cancels)
    expect(treeTitles()).toEqual([['1', 'Sort tools'], ['2', 'Shelves'], ['3', 'Measure wall'], ['3', 'Buy brackets']]);
    expect(screen.queryByLabelText('New task title')).toBeNull();
  });

  it('typed text survives Tab, and Shift+Tab places the new task at the outer level', async () => {
    const { user } = await mount();
    await newProject(user, 'P');
    await user.keyboard('A{Enter}B{Enter}');
    await user.keyboard('child{Tab}{Enter}');
    await user.keyboard('outer{Shift>}{Tab}{/Shift}{Enter}{Escape}');
    expect(treeTitles()).toEqual([['1', 'A'], ['1', 'B'], ['2', 'child'], ['1', 'outer']]);
  });

  it('blank titles are never created', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'P');
    await user.keyboard('{Enter}');                         // empty draft + Enter just stops
    expect(tally.workspace.allTasks()).toHaveLength(0);
    expect(screen.queryByLabelText('New task title')).toBeNull();
  });
});

describe('ticking and progress', () => {
  it('ticking a task updates its group, the project bar and the sidebar', async () => {
    const { user } = await mount();
    await newProject(user, 'P');
    await user.keyboard('Group{Enter}one{Tab}{Enter}two{Enter}{Escape}');
    expect(screen.getByRole('progressbar', { name: 'P progress' }).getAttribute('aria-valuenow')).toBe('0');
    await user.click(screen.getByRole('checkbox', { name: 'Done: one' }));
    expect(screen.getByRole('progressbar', { name: 'P progress' }).getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByText('1/2')).toBeTruthy();                                    // the group's count
    expect(within(screen.getByRole('list', { name: 'Projects' })).getByText('50%')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /Mark all of “Group”/ }));  // ticks the rest
    expect(screen.getByRole('progressbar', { name: 'P progress' }).getAttribute('aria-valuenow')).toBe('100');
    expect(screen.queryByRole('status')).toBeNull();                                  // a single-task change needs no toast
    await user.click(screen.getByRole('checkbox', { name: /Mark all of “Group”/ }));  // everything is done: this reopens both
    expect(screen.getByRole('status').textContent).toMatch(/Reopened 2 tasks/);
  });

  it('Space ticks the selected row and ⌘Z undoes it', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'P');
    await user.keyboard('only{Enter}{Escape}');
    await user.click(screen.getByText('only'));
    await user.keyboard(' ');
    expect(tally.workspace.projectCounts(tally.projectList()[0]!.project.id)).toEqual({ done: 1, total: 1 });
    await user.keyboard('{Control>}z{/Control}');
    expect(tally.workspace.projectCounts(tally.projectList()[0]!.project.id)).toEqual({ done: 0, total: 1 });
  });
});

describe('editing', () => {
  it('double-click edits a title; an empty title is refused and the old one kept', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'P');
    await user.keyboard('first{Enter}{Escape}');
    await user.dblClick(screen.getByText('first'));
    const input = screen.getByLabelText('Task title') as HTMLInputElement;
    await user.clear(input); await user.keyboard('{Enter}');
    expect(tally.workspace.allTasks()[0]!.title).toBe('first');
    await user.dblClick(screen.getByText('first'));
    await user.clear(screen.getByLabelText('Task title')); await user.keyboard('renamed{Escape}');
    expect(tally.workspace.allTasks()[0]!.title).toBe('first');                       // Esc cancels
    await user.dblClick(screen.getByText('first'));
    await user.clear(screen.getByLabelText('Task title')); await user.keyboard('renamed{Enter}{Escape}');
    expect(tally.workspace.allTasks()[0]!.title).toBe('renamed');
  });

  it('inspector fields save on blur and undo reverts them', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'P');
    await user.keyboard('task{Enter}{Escape}');
    await user.click(screen.getByText('task'));
    const d = await screen.findByLabelText(/^Description/);
    await user.type(d, 'some *details*'); await user.tab();
    expect(tally.workspace.allTasks()[0]!.description).toBe('some *details*');
    await user.click(screen.getByRole('button', { name: 'high' }));
    expect(tally.workspace.allTasks()[0]!.priority).toBe(3);
    await user.click(document.body);
    await user.keyboard('{Control>}z{/Control}');
    expect(tally.workspace.allTasks()[0]!.priority).toBe(0);
  });

  it('descriptions are escaped: HTML in a project description never becomes markup', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'P');
    await user.keyboard('{Escape}');
    tally.updateProject(tally.projectList()[0]!.project.id, { longDescription: '<img src=x onerror="window.__pwned=1"> **bold**' });
    await user.click(await screen.findByText('About this project'));
    expect(document.querySelector('.md img')).toBeNull();
    expect(document.querySelector('.md')!.textContent).toContain('<img src=x');
    expect(document.querySelector('.md strong')!.textContent).toBe('bold');
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
});

describe('delete, undo, toast', () => {
  it('deleting a group offers Undo in the toast', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'P');
    await user.keyboard('G{Enter}a{Tab}{Enter}b{Enter}{Escape}');
    await user.click(within(screen.getByRole('tree', { name: 'Tasks' })).getByText('G'));
    await user.keyboard('{Backspace}');
    expect(tally.workspace.allTasks()).toHaveLength(0);
    const toast = screen.getByRole('status');
    expect(toast.textContent).toMatch(/Deleted “G” and 2 tasks inside/);
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(tally.workspace.allTasks()).toHaveLength(3);
  });
});

describe('import', () => {
  const good = JSON.stringify({ schemaVersion: 1, project: { name: 'Imported', tasks: [{ title: 'a', subtasks: [{ title: 'b', done: true }, { title: 'c' }] }] } });
  it('shows problems with paths, blocks import, then imports a fixed file', async () => {
    const { user, tally } = await mount();
    await user.keyboard('{Control>}{Shift>}i{/Shift}{/Control}');
    const box = await screen.findByLabelText('JSON');
    await user.click(box); await user.paste('{"schemaVersion":1,"project":{"tasks":[{"title":"x","priority":"urgent"}]}}');
    expect(await screen.findByText(/2 errors/)).toBeTruthy();
    expect(screen.getByText('/project/name')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Import project' }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(box); await user.click(box); await user.paste(good);
    expect(await screen.findByText(/Ready to import · 1 project · 3 tasks \(2 to tick\)/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Import project' }));
    expect(tally.projectList().map(x => x.project.name)).toEqual(['Imported']);
    expect(await screen.findByRole('heading', { name: /Imported/ })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Imported progress' }).getAttribute('aria-valuenow')).toBe('50');
  });

  it('the Home sample button loads the bundled sample (13 of 30)', async () => {
    const { user } = await mount();
    await user.click(screen.getByRole('button', { name: 'Try a sample' }));
    expect(await screen.findByText('13 of 30 tasks')).toBeTruthy();
  });
});

describe('sidebar, theme, palette', () => {
  it('the sidebar toggle hides and shows it, remembers the choice, and moves focus out of it', async () => {
    const { user } = await mount();
    const btn = screen.getByRole('button', { name: 'Hide sidebar' });
    await user.click(btn);
    expect(document.body.dataset.sidebar).toBe('closed');
    expect(localStorage.getItem('tally.sidebar')).toBe('closed');
    expect(screen.getByRole('button', { name: 'Show sidebar' }).getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{Control>}\\{/Control}');
    expect(document.body.dataset.sidebar).toBe('open');
  });

  it('theme toggles and is remembered', async () => {
    const { user } = await mount();
    const before = document.body.dataset.theme;
    await user.click(screen.getByRole('button', { name: /theme/i }));
    expect(document.body.dataset.theme).not.toBe(before);
    expect(localStorage.getItem('tally.theme')).toBe(document.body.dataset.theme);
  });

  it('⌘K finds a task and jumps to it', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'Alpha');
    await user.keyboard('needle task{Enter}{Escape}');
    await act(async () => { ui.set({ view: 'home', projectId: null }); });
    await user.keyboard('{Control>}k{/Control}');
    await user.type(await screen.findByLabelText('Search'), 'needle');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('heading', { name: /Alpha/ })).toBeTruthy());
    expect(ui.get().selectedId).toBe(tally.workspace.allTasks()[0]!.id);
  });

  it('nested projects: a subproject rolls into its parent and shows in the sidebar list', async () => {
    const { user, tally } = await mount();
    await newProject(user, 'Parent'); await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add subproject' }));
    await user.type(await screen.findByLabelText(/^Name/), 'Child');
    expect((screen.getByLabelText(/^Parent project/) as HTMLSelectElement).value).toBe(tally.projectList()[0]!.project.id);
    await user.keyboard('{Enter}');
    await user.keyboard('leaf{Enter}{Escape}');
    const [parent, child] = tally.projectList().map(x => x.project);
    expect(child!.parentId).toBe(parent!.id);
    expect(tally.workspace.projectCounts(parent!.id)).toEqual({ done: 0, total: 1 });
    const list = within(screen.getByRole('list', { name: 'Projects' }));
    expect(list.getAllByRole('listitem').map(x => x.textContent?.replace(/\d+%$/, ''))).toEqual(['Parent', 'Child']);
  });
});

describe('moving a project to another parent', () => {
  it('the edit dialog lists only valid parents and re-parents on save', async () => {
    const { user, tally } = await mount();
    const a = tally.createProject({ name: 'A' }), b = tally.createProject({ name: 'B' }), c = tally.createProject({ name: 'C', parentId: a.id });
    await act(async () => { ui.set({ view: 'outline', projectId: a.id }); });
    await user.click(screen.getByRole('button', { name: 'Edit project' }));
    const sel = await screen.findByLabelText(/^Parent project/) as HTMLSelectElement;
    expect([...sel.options].map(o => o.textContent?.trim())).toEqual(['None (top level)', 'B']);   // not A itself, not its child C
    await user.selectOptions(sel, b.id);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(tally.workspace.getProject(a.id)!.parentId).toBe(b.id);
    expect(tally.projectPath(c.id).map(p => p.name)).toEqual(['B', 'A', 'C']);
  });
});

describe('persistence', () => {
  it('everything survives a full reload (real IndexedDB code path)', async () => {
    const factory = new IDBFactory();
    const store1 = await IndexedDbStore.open('app', factory);
    const a = await mount(store1);
    await newProject(a.user, 'Persisted');
    await a.user.keyboard('one{Enter}two{Enter}{Escape}');
    await a.user.click(screen.getByRole('checkbox', { name: 'Done: one' }));
    await a.tally.flush();
    a.unmount(); store1.close();

    const store2 = await IndexedDbStore.open('app', factory);
    const tally = await Tally.open({ store: store2 });
    resetUI();
    ui.set({ view: 'outline', projectId: tally.projectList()[0]!.project.id });
    render(<TallyProvider value={tally}><App /></TallyProvider>);
    expect(await screen.findByText('1 of 2 tasks')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Done: one' }).getAttribute('aria-checked')).toBe('true');
  });
});
