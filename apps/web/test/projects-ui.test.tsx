import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { Pace } from '@pace/store';
import { MemoryStore } from '@pace/sync';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { colourVariant, DEFAULT_PROJECT_COLOR, projectColor } from '../src/colors';
import { PaceProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';

const hsl = (hex: string) => {
  const n = parseInt(hex.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, l };
};

describe('colour variants', () => {
  it('keep the hue and get lighter with each level of nesting', () => {
    const base = '#00b894';
    const [d1, d2] = [colourVariant(base, 1), colourVariant(base, 2)];
    expect(Math.abs(hsl(d1).h - hsl(base).h)).toBeLessThan(3); expect(Math.abs(hsl(d2).h - hsl(base).h)).toBeLessThan(3);
    expect(hsl(d1).l).toBeGreaterThan(hsl(base).l); expect(hsl(d2).l).toBeGreaterThan(hsl(d1).l);
  });
  it('go darker instead when the colour is already pale, and never leave a readable range', () => {
    expect(hsl(colourVariant('#bfe9dd', 1)).l).toBeLessThan(hsl('#bfe9dd').l);
    for (const c of ['#000000', '#ffffff', '#257de0']) for (let d = 1; d < 8; d++) { const l = hsl(colourVariant(c, d)).l; expect(l).toBeGreaterThanOrEqual(0.19); expect(l).toBeLessThanOrEqual(0.89); }
  });
  it('tell siblings apart a little', () => {
    expect(new Set([0, 1, 2].map(i => colourVariant('#257de0', 1, i))).size).toBe(3);
  });
});

async function setup() {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const pace = await Pace.open({ store: new MemoryStore() });
  const parent = pace.createProject({ name: 'Green parent', color: '#00b894', priority: 3 });
  const a = pace.createProject({ name: 'Kitchen', parentId: parent.id });                       // no colour of its own
  const own = pace.createProject({ name: 'Bathroom', parentId: parent.id, color: '#f47230' });  // its own colour
  const deep = pace.createProject({ name: 'Cabinets', parentId: a.id });
  const plain = pace.createProject({ name: 'Plain' });
  render(<PaceProvider value={pace}><App /></PaceProvider>);
  return { pace, parent, a, own, deep, plain, user: userEvent.setup() };
}
const sidebar = () => within(screen.getByRole('list', { name: 'Projects' }));

describe('projectColor', () => {
  it('uses its own colour, else a shade of the nearest coloured ancestor, else the default', async () => {
    const { pace, parent, a, own, deep, plain } = await setup();
    expect(projectColor(pace, parent.id)).toBe('#00b894');
    expect(projectColor(pace, own.id)).toBe('#f47230');
    expect(projectColor(pace, a.id)).not.toBe('#00b894');
    expect(Math.abs(hsl(projectColor(pace, a.id)).h - hsl('#00b894').h)).toBeLessThan(3);          // still green
    expect(hsl(projectColor(pace, deep.id)).l).toBeGreaterThan(hsl(projectColor(pace, a.id)).l);   // a level further down is lighter again
    expect(projectColor(pace, plain.id)).toBe(DEFAULT_PROJECT_COLOR);
    pace.updateProject(parent.id, { color: '#6a4ce2' });                                           // recolour the parent: followers follow
    expect(Math.abs(hsl(projectColor(pace, a.id)).h - hsl('#6a4ce2').h)).toBeLessThan(3);
    expect(projectColor(pace, own.id)).toBe('#f47230');
  });
});

describe('nested sidebar', () => {
  it('shows subprojects under their project, indented, with a collapse control', async () => {
    const { user } = await setup();
    const names = sidebar().getAllByRole('listitem').map(li => li.textContent!.replace(/\d+%|!+/g, '').trim());
    expect(names).toEqual(['Green parent', 'Kitchen', 'Cabinets', 'Bathroom', 'Plain']);              // depth-first, parent before children
    const li = (n: string) => sidebar().getByText(n).closest('li') as HTMLElement;
    expect(li('Green parent').style.paddingLeft).toBe('0px'); expect(li('Kitchen').style.paddingLeft).toBe('14px'); expect(li('Cabinets').style.paddingLeft).toBe('28px');
    await user.click(sidebar().getByRole('button', { name: 'Collapse Green parent' }));
    expect(sidebar().queryByText('Kitchen')).toBeNull(); expect(sidebar().queryByText('Cabinets')).toBeNull(); expect(sidebar().queryByText('Bathroom')).toBeNull();
    expect(sidebar().getByText('Plain')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('pace.collapsedProjects')!).length).toBe(1);          // remembered
    await user.click(sidebar().getByRole('button', { name: 'Expand Green parent' }));
    expect(sidebar().getByText('Cabinets')).toBeTruthy();
  });

  it('folding one level keeps deeper levels where they were', async () => {
    const { user } = await setup();
    await user.click(sidebar().getByRole('button', { name: 'Collapse Kitchen' }));
    expect(sidebar().queryByText('Cabinets')).toBeNull(); expect(sidebar().getByText('Bathroom')).toBeTruthy();
  });

  it('never hides the project you are in', async () => {
    const { user, deep } = await setup();
    await user.click(sidebar().getByRole('button', { name: 'Collapse Green parent' }));
    ui.set({ view: 'outline', projectId: deep.id });
    expect(await sidebar().findByText('Cabinets')).toBeTruthy();
  });

  it('draws each project in its colour', async () => {
    const { user } = await setup(); void user;
    const dot = (n: string) => (sidebar().getByText(n).closest('li')!.querySelector('.pdot') as HTMLElement).style.background;
    expect(dot('Green parent')).toMatch(/rgb\(0, 184, 148\)|#00b894/);
    expect(dot('Bathroom')).toMatch(/rgb\(244, 114, 48\)|#f47230/);
    expect(dot('Kitchen')).not.toBe(dot('Green parent'));
  });
});

describe('project priority in the UI', () => {
  it('shows ! marks in the sidebar for projects that have one', async () => {
    const { pace, a } = await setup();
    expect(sidebar().getByText('Green parent').closest('li')!.querySelector('.pmark')!.textContent).toBe('!!!');
    expect(sidebar().getByText('Kitchen').closest('li')!.querySelector('.pmark')).toBeNull();
    pace.updateProject(a.id, { priority: 2 });
    expect(await sidebar().findByRole('img', { name: 'medium priority' })).toBeTruthy();
  });

  it('is chosen in the project form, and a new subproject defaults to matching its parent colour', async () => {
    const { pace, user, parent } = await setup();
    ui.set({ modal: { kind: 'new', parentId: parent.id } });
    const d = within(await screen.findByRole('dialog', { name: 'New project' }));
    expect(d.getByRole('button', { name: /Match parent/ }).getAttribute('aria-pressed')).toBe('true');
    await user.type(d.getByLabelText(/Name/), 'Garden');
    await user.selectOptions(d.getByLabelText(/Priority/), '2');
    await user.click(d.getByRole('button', { name: 'Create project' }));
    const made = pace.projectList().find(x => x.project.name === 'Garden')!.project;
    expect(made).toMatchObject({ priority: 2, color: null, parentId: parent.id });
  });

  it('a top-level project starts with a real colour, and picking one overrides matching', async () => {
    const { pace, user, a } = await setup();
    ui.set({ modal: { kind: 'new', parentId: null } });
    const top = within(await screen.findByRole('dialog', { name: 'New project' }));
    expect(top.queryByRole('button', { name: /Match parent/ })).toBeNull();
    await user.click(top.getByRole('button', { name: 'Cancel' }));
    ui.set({ modal: { kind: 'edit', id: a.id } });
    const d = within(await screen.findByRole('dialog', { name: 'Edit project' }));
    await user.click(d.getByRole('button', { name: 'Colour #6a4ce2' }));
    await user.click(d.getByRole('button', { name: 'Save' }));
    expect(pace.workspace.getProject(a.id)!.color).toBe('#6a4ce2');
  });

  it('the project dialog and sidebar pass the accessibility audit', async () => {
    const { parent } = await setup();
    ui.set({ modal: { kind: 'edit', id: parent.id } }); await screen.findByRole('dialog');
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(r.violations.map(v => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('colour shades shared with the iPhone app', () => {
  it('schema/fixtures/colour-variants.json is what colourVariant really returns (the Swift tests must match it too)', () => {
    const f = JSON.parse(readFileSync(join(__dirname, '../../../schema/fixtures/colour-variants.json'), 'utf8')) as { cases: Array<{ hex: string; depth: number; idx: number; expect: string }> };
    expect(f.cases.length).toBeGreaterThan(100);
    for (const c of f.cases) expect(colourVariant(c.hex, c.depth, c.idx), JSON.stringify(c)).toBe(c.expect);
  });
});
