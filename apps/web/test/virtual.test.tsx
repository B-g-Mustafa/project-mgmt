import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Tally } from '@tally/store';
import { MemoryStore } from '@tally/sync';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { TallyProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';
import { VIRTUAL_THRESHOLD } from '../src/virtual';

/** jsdom has no layout: give the scroll pane a 600px viewport and a scrollTop we control. */
let scrollTop = 0;
beforeEach(() => {
  scrollTop = 0;
  // the list sits 100px below the top of the pane's content, so on screen it moves up as the pane scrolls
  Element.prototype.getBoundingClientRect = function (this: Element) { const top = this.classList.contains('tree') ? 100 - scrollTop : 0; return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 36, width: 300, height: 36, toJSON() {} } as DOMRect; };
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return this.classList?.contains('pane') ? 600 : 0; } });
});

async function open(n: number) {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const tally = await Tally.open({ store: new MemoryStore() });
  const r = tally.importJson(JSON.stringify({ schemaVersion: 1, project: { name: 'Big', tasks: Array.from({ length: n }, (_, i) => ({ title: `T${i}` })) } }));
  ui.set({ view: 'outline', projectId: r.rootProjectIds[0]!, inspector: false });
  render(<TallyProvider value={tally}><App /></TallyProvider>);
  const pane = document.querySelector('.pane') as HTMLElement;
  Object.defineProperty(pane, 'scrollTop', { configurable: true, get: () => scrollTop, set: v => { scrollTop = v; } });
  return { tally, pane };
}
const titles = () => [...document.querySelectorAll('[role=treeitem] .title')].map(e => e.textContent!);
const scrollTo = async (pane: HTMLElement, top: number) => { scrollTop = top; fireEvent.scroll(pane); };

describe('long outlines are windowed', () => {
  it('renders every row of a short list', async () => {
    await open(VIRTUAL_THRESHOLD - 1);
    expect(titles()).toHaveLength(VIRTUAL_THRESHOLD - 1);
  });

  it('renders only a window of a long list, with spacers holding the rest of the height', async () => {
    await open(2000);
    await waitFor(() => expect(titles().length).toBeGreaterThan(5));
    expect(titles().length).toBeLessThan(80);
    expect(titles()[0]).toBe('T0');
    const spacer = document.querySelector('.tree > [aria-hidden=true]:last-child') as HTMLElement;
    expect(parseFloat(spacer.style.height)).toBeGreaterThan(36 * 1800);              // ~2000 rows x 36px minus the window
  });

  it('scrolling mounts the rows now in view and unmounts the old ones', async () => {
    const { pane } = await open(2000);
    await scrollTo(pane, 36 * 1000);
    await waitFor(() => expect(titles()).toContain('T1000'));
    expect(titles()).not.toContain('T0');
    expect(titles().length).toBeLessThan(80);
    await scrollTo(pane, 0);
    await waitFor(() => expect(titles()).toContain('T0'));
  });

  it('selecting a row that is far off screen scrolls it into view', async () => {
    const { tally } = await open(2000);
    const target = tally.workspace.rootTasks(ui.get().projectId!)[1500]!;
    await act(async () => { ui.set({ selectedId: target.id }); });
    await waitFor(() => expect(titles()).toContain('T1500'));
    expect(scrollTop).toBeGreaterThan(36 * 1400);
  });

  it('ticking works in a windowed list and survives scrolling away and back', async () => {
    const { tally, pane } = await open(2000);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Done: T3' }));
    expect(tally.workspace.projectCounts(ui.get().projectId!)).toEqual({ done: 1, total: 2000 });
    await scrollTo(pane, 36 * 1200); await waitFor(() => expect(titles()).toContain('T1200'));
    await scrollTo(pane, 0); await waitFor(() => expect(titles()).toContain('T3'));
    expect(screen.getByRole('checkbox', { name: 'Done: T3' }).getAttribute('aria-checked')).toBe('true');
  });

  it('adding a task at the end of a long list brings the new input into view', async () => {
    const { tally } = await open(1000);
    const last = tally.workspace.rootTasks(ui.get().projectId!).at(-1)!;
    await act(async () => { ui.set({ draft: { projectId: ui.get().projectId!, parentId: null, afterId: last.id } }); });
    await waitFor(() => expect(screen.getByLabelText('New task title')).toBeTruthy());
  });
});
