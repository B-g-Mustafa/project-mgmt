import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { Tally } from '@tally/store';
import { MemoryStore } from '@tally/sync';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { TallyProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';

/** axe-core cannot compute colours in jsdom; contrast is verified separately with measured ratios (docs/05). */
async function audit(label: string) {
  const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
  const msg = r.violations.map(v => `${v.id} (${v.impact}): ${v.help}\n   ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join('\n   ')}`).join('\n');
  expect(r.violations, `${label}\n${msg}`).toEqual([]);
}

async function app() {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const tally = await Tally.open({ store: new MemoryStore() });
  const user = userEvent.setup();
  const view = render(<TallyProvider value={tally}><App /></TallyProvider>);
  return { tally, user, ...view };
}
const seed = (tally: Tally) => {
  const p = tally.createProject({ name: 'Website', shortDescription: 'Refresh', longDescription: 'Goals\n\n- one', dueDate: '2027-01-01' });
  const g = tally.addTask({ projectId: p.id, title: 'Design', tags: ['ui'], priority: 3, dueDate: '2026-12-01' });
  tally.addTask({ projectId: p.id, parentId: g.id, title: 'Homepage', shortDescription: 'Hero and grid' });
  tally.addTask({ projectId: p.id, title: 'Build' });
  tally.createProject({ name: 'Child', parentId: p.id });
  return { p, g };
};

describe('automated accessibility audit (axe-core)', () => {
  it('home: empty state', async () => { await app(); await audit('home empty'); });

  it('home: project cards', async () => { const { tally } = await app(); seed(tally); await act(async () => {}); await audit('home with projects'); });

  it('outline with inspector, a selected row and subprojects', async () => {
    const { tally } = await app(); const { p, g } = seed(tally);
    await act(async () => { ui.set({ view: 'outline', projectId: p.id, selectedId: g.id }); });
    await audit('outline');
  });

  it('outline while adding and while editing a task', async () => {
    const { tally } = await app(); const { p, g } = seed(tally);
    await act(async () => { ui.set({ view: 'outline', projectId: p.id, draft: { projectId: p.id, parentId: null, afterId: g.id } }); });
    await audit('draft row');
    await act(async () => { ui.set({ draft: null, editingId: g.id }); });
    await audit('editing row');
  });

  it('dashboard', async () => {
    const { tally } = await app(); const { p } = seed(tally);
    await act(async () => { ui.set({ view: 'dashboard', projectId: p.id }); });
    await audit('dashboard');
  });

  it('every dialog', async () => {
    const { tally } = await app(); const { p } = seed(tally);
    await act(async () => { ui.set({ view: 'outline', projectId: p.id }); });
    for (const modal of [{ kind: 'new', parentId: null }, { kind: 'edit', id: p.id }, { kind: 'import', text: '{"schemaVersion":1}' }, { kind: 'shortcuts' }, { kind: 'palette' }] as const) {
      await act(async () => { ui.set({ modal }); });
      await audit(`dialog ${modal.kind}`);
      await act(async () => { ui.set({ modal: null }); });
    }
  });

  it('sidebar closed, dark theme, toast', async () => {
    const { tally } = await app(); const { p } = seed(tally);
    await act(async () => { ui.set({ view: 'outline', projectId: p.id, sidebar: false, theme: 'dark', toast: { id: 1, msg: 'Deleted “x”', undo: true } }); });
    expect(screen.getByRole('status')).toBeTruthy();
    await audit('sidebar closed + toast');
  });
});

describe('dialog focus management', () => {
  it('moves focus into the dialog, wraps Tab at both ends, and returns focus to the opener', async () => {
    const { user } = await app();
    const opener = screen.getByRole('button', { name: /Import JSON…/ });
    await user.click(opener);
    const dlg = await screen.findByRole('dialog', { name: 'Import from JSON' });
    expect(dlg.contains(document.activeElement)).toBe(true);
    const items = [...dlg.querySelectorAll<HTMLElement>('button:not([disabled]), textarea, input:not([type=hidden])')];
    const first = items[0]!, last = items.at(-1)!;
    last.focus(); await user.tab();
    expect(document.activeElement).toBe(first);
    first.focus(); await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('the command palette traps focus too and gives it back', async () => {
    const { user } = await app();
    const opener = screen.getByRole('button', { name: 'Search or jump to' });
    opener.focus();
    await user.keyboard('{Control>}k{/Control}');
    const input = await screen.findByLabelText('Search', { selector: 'input' });
    expect(document.activeElement).toBe(input);
    await user.tab();
    expect(screen.getByRole('dialog', { name: 'Command palette' }).contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(opener);
  });

  it('every dialog is labelled and modal', async () => {
    const { tally } = await app(); const { p } = seed(tally);
    await act(async () => { ui.set({ view: 'outline', projectId: p.id }); });
    for (const modal of [{ kind: 'new', parentId: null }, { kind: 'edit', id: p.id }, { kind: 'import', text: '' }, { kind: 'shortcuts' }, { kind: 'palette' }] as const) {
      await act(async () => { ui.set({ modal }); });
      const d = screen.getByRole('dialog');
      expect(d.getAttribute('aria-modal')).toBe('true');
      expect(d.getAttribute('aria-labelledby') || d.getAttribute('aria-label')).toBeTruthy();
      await act(async () => { ui.set({ modal: null }); });
    }
  });
});

describe('skip link', () => {
  it('is the first tab stop and moves focus to the main content', async () => {
    const { user } = await app();
    await user.tab();
    const link = screen.getByRole('link', { name: 'Skip to content' });
    expect(document.activeElement).toBe(link);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(document.getElementById('main'));
    expect(document.getElementById('main')!.tagName).toBe('MAIN');
  });
});

describe('theme follows the operating system until the user chooses', () => {
  function fakeMedia() {
    const listeners = new Set<() => void>(); let dark = false;
    window.matchMedia = ((q: string) => ({ get matches() { return dark; }, media: q, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f), addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
    return { set(v: boolean) { dark = v; listeners.forEach(f => f()); } };
  }
  it('switches when the system switches, and stops once the user has picked a theme', async () => {
    const media = fakeMedia();
    const { user } = await app();
    expect(document.body.dataset.theme).toBe('light');
    await act(async () => media.set(true));
    expect(document.body.dataset.theme).toBe('dark');
    await act(async () => media.set(false));
    expect(document.body.dataset.theme).toBe('light');
    await user.click(screen.getByRole('button', { name: /Dark theme/ }));          // explicit choice
    expect(document.body.dataset.theme).toBe('dark');
    await act(async () => media.set(false));                                        // the system changes again: ignored now
    expect(document.body.dataset.theme).toBe('dark');
  });
});
