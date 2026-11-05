import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Tally } from '@tally/store';
import { MemoryStore } from '@tally/sync';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { TallyProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';

/** jsdom has no DragEvent, so Testing Library would drop clientY. A MouseEvent subclass carries it. */
class DragEventShim extends MouseEvent { dataTransfer: unknown; constructor(type: string, init: MouseEventInit & { dataTransfer?: unknown } = {}) { super(type, init); this.dataTransfer = init.dataTransfer; } }
(window as unknown as { DragEvent: unknown }).DragEvent = DragEventShim;

/** jsdom has no layout: pretend every row is 100px tall starting at y=0, so clientY is a percentage of the row. */
beforeEach(() => {
  Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 100, width: 300, height: 100, toJSON() {} }) as DOMRect;
});

async function setup(build: (t: Tally, projectId: string) => void) {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const tally = await Tally.open({ store: new MemoryStore() });
  const p = tally.createProject({ name: 'P' });
  build(tally, p.id);
  ui.set({ view: 'outline', projectId: p.id });
  render(<TallyProvider value={tally}><App /></TallyProvider>);
  return { tally, p };
}
const dt = () => ({ dataTransfer: { setData() {}, setDragImage() {}, effectAllowed: '', dropEffect: '' } });
const rowOf = (title: string) => screen.getByRole('tree', { name: 'Tasks' }).querySelector(`[data-id="${[...screen.getByRole('tree', { name: 'Tasks' }).querySelectorAll('.row')].find(r => r.querySelector('.title')?.textContent === title)?.getAttribute('data-id')}"]`) as HTMLElement;
const handleOf = (title: string) => rowOf(title).querySelector('.handle') as HTMLElement;
const order = (tally: Tally, p: string) => tally.workspace.rootTasks(p).map(t => t.title);

/** drag `from` and drop it on `onto` at `pct` percent of the target's height; returns whether the drop was accepted */
function drag(from: string, onto: string, pct: number): boolean {
  fireEvent.dragStart(handleOf(from), dt());
  const accepted = !fireEvent.dragOver(rowOf(onto), { ...dt(), clientY: pct });   // false from fireEvent = preventDefault was called = drop allowed
  if (accepted) fireEvent.drop(rowOf(onto), { ...dt(), clientY: pct });
  fireEvent.dragEnd(handleOf(from), dt());
  return accepted;
}

describe('drag and drop', () => {
  const abc = (t: Tally, p: string) => { for (const n of ['a', 'b', 'c']) t.addTask({ projectId: p, title: n }); };

  it('drops after, before, and inside another row', async () => {
    const { tally, p } = await setup(abc);
    expect(drag('a', 'c', 90)).toBe(true);
    expect(order(tally, p.id)).toEqual(['b', 'c', 'a']);
    expect(drag('a', 'b', 10)).toBe(true);
    expect(order(tally, p.id)).toEqual(['a', 'b', 'c']);
    expect(drag('c', 'a', 50)).toBe(true);
    const a = tally.workspace.rootTasks(p.id)[0]!;
    expect(tally.workspace.childTasks(a.id).map(t => t.title)).toEqual(['c']);
    expect(order(tally, p.id)).toEqual(['a', 'b']);
    expect(tally.workspace.verify()).toEqual([]);
  });

  it('shows where the row will land while hovering, and clears it afterwards', async () => {
    await setup(abc);
    fireEvent.dragStart(handleOf('a'), dt());
    expect(rowOf('a').className).toContain('dragging');
    fireEvent.dragOver(rowOf('c'), { ...dt(), clientY: 90 });
    expect(rowOf('c').className).toContain('drop-after');
    fireEvent.dragOver(rowOf('c'), { ...dt(), clientY: 10 });
    expect(rowOf('c').className).toContain('drop-before');
    fireEvent.dragOver(rowOf('c'), { ...dt(), clientY: 50 });
    expect(rowOf('c').className).toContain('drop-inside');
    fireEvent.dragEnd(handleOf('a'), dt());
    expect(rowOf('c').className).not.toMatch(/drop-/);
    expect(rowOf('a').className).not.toContain('dragging');
  });

  it('never accepts a drop on itself or inside its own subtree', async () => {
    const { tally, p } = await setup((t, pid) => { const a = t.addTask({ projectId: pid, title: 'a' }); t.addTask({ projectId: pid, parentId: a.id, title: 'a1' }); t.addTask({ projectId: pid, title: 'b' }); });
    expect(drag('a', 'a', 50)).toBe(false);
    expect(drag('a', 'a1', 50)).toBe(false);
    expect(order(tally, p.id)).toEqual(['a', 'b']);
    expect(tally.workspace.childTasks(tally.workspace.rootTasks(p.id)[0]!.id).map(t => t.title)).toEqual(['a1']);
  });

  it('dropping just below an open group makes the row its first child; below a closed group, its next sibling', async () => {
    const { tally, p } = await setup((t, pid) => { const g = t.addTask({ projectId: pid, title: 'g' }); t.addTask({ projectId: pid, parentId: g.id, title: 'g1' }); t.addTask({ projectId: pid, title: 'x' }); });
    drag('x', 'g', 90);
    const g = tally.workspace.rootTasks(p.id)[0]!;
    expect(tally.workspace.childTasks(g.id).map(t => t.title)).toEqual(['x', 'g1']);
    tally.moveTaskTo(tally.workspace.childTasks(g.id)[0]!.id, { parentId: null });          // put x back at the end
    tally.setCollapsed(g.id, true);
    await act(async () => {});
    drag('x', 'g', 90);
    expect(order(tally, p.id)).toEqual(['g', 'x']);
  });

  it('drop is one undo step and keeps progress correct', async () => {
    const { tally, p } = await setup((t, pid) => { const a = t.addTask({ projectId: pid, title: 'a' }); const b = t.addTask({ projectId: pid, title: 'b' }); t.toggle(b.id); void a; });
    drag('b', 'a', 50);
    const a = tally.workspace.rootTasks(p.id)[0]!;
    expect(tally.workspace.taskCounts(a.id)).toEqual({ done: 1, total: 1 });
    expect(tally.workspace.isComplete(a.id)).toBe(true);
    tally.undo();
    expect(order(tally, p.id)).toEqual(['a', 'b']);
    expect(within(screen.getByRole('tree', { name: 'Tasks' })).getAllByRole('treeitem')).toHaveLength(2);
  });
});
