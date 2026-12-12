import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Pace } from '@pace/store';
import { MemoryStore } from '@pace/sync';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { backupDue, daysSince, markBackedUp, noteDataExists, readBackupState, snoozeBackup } from '../src/backup';
import { PaceProvider } from '../src/context';
import { resetUI, ui } from '../src/ui';

const DAY = 86_400_000;
const readBlob = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(b); });

describe('backupDue (the reminder rules)', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');
  it('never nags when there is nothing to lose', () => expect(backupDue({ last: null, since: now - 99 * DAY, snoozeUntil: null }, now, false)).toBe(false));
  it('waits 30 days from when data first appeared, then asks', () => {
    expect(backupDue({ last: null, since: now - 29 * DAY, snoozeUntil: null }, now, true)).toBe(false);
    expect(backupDue({ last: null, since: now - 31 * DAY, snoozeUntil: null }, now, true)).toBe(true);
  });
  it('a recent backup resets the clock, an old one does not', () => {
    expect(backupDue({ last: now - 2 * DAY, since: now - 90 * DAY, snoozeUntil: null }, now, true)).toBe(false);
    expect(backupDue({ last: now - 40 * DAY, since: now - 90 * DAY, snoozeUntil: null }, now, true)).toBe(true);
  });
  it('snoozing hides it until the snooze ends', () => {
    const st = { last: null, since: now - 60 * DAY, snoozeUntil: now + 3 * DAY };
    expect(backupDue(st, now, true)).toBe(false);
    expect(backupDue(st, now + 4 * DAY, true)).toBe(true);
  });
  it('with no recorded start it does not ask on the very first run', () => expect(backupDue({ last: null, since: null, snoozeUntil: null }, now, true)).toBe(false));
  it('stores and reads its state, tolerating broken storage', () => {
    const mem = new Map<string, string>(); const s = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    noteDataExists(1000, s); noteDataExists(2000, s); markBackedUp(5000, s); snoozeBackup(5000, 7, s);
    expect(readBackupState(s)).toEqual({ last: 5000, since: 1000, snoozeUntil: 5000 + 7 * DAY });      // "since" is set once
    expect(daysSince({ last: now0() - 3 * DAY, since: null, snoozeUntil: null }, now0())).toBe(3);
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(() => markBackedUp(1, broken)).not.toThrow();
    expect(readBackupState(broken)).toEqual({ last: null, since: null, snoozeUntil: null });
  });
  const now0 = () => now;
});

let blobs: Blob[] = [], clicks = 0;
beforeEach(() => {
  blobs = []; clicks = 0;
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = b => { blobs.push(b); return 'blob:test'; };
  (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { clicks++; });
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 19, 12, 0, 0));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

async function home(o: { daysOfData?: number; record?: (m: never) => Promise<void> } = {}) {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  if (o.daysOfData) localStorage.setItem('pace.dataSince', String(Date.now() - o.daysOfData * DAY));
  const pace = await Pace.open({ store: new MemoryStore(), retryMs: 10_000, ...(o.record ? { record: o.record as never } : {}) });
  const a = pace.createProject({ name: 'Alpha', shortDescription: 'first' }); pace.addTask({ projectId: a.id, title: 'one' });
  pace.createProject({ name: 'Nested', parentId: a.id });
  const user = userEvent.setup({ advanceTimers: () => {} });
  render(<PaceProvider value={pace}><App /></PaceProvider>);
  return { pace, user };
}
const banner = () => screen.queryByText(/backed up your projects yet|since your last backup/);

describe('backup reminder on Home', () => {
  it('does not appear for new data', async () => { await home({ daysOfData: 3 }); expect(banner()).toBeNull(); });

  it('appears after 30 days, "Back up now" downloads a real backup and hides it', async () => {
    const { user, pace } = await home({ daysOfData: 31 });
    expect(banner()).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back up now' }));
    expect(clicks).toBe(1);
    expect(banner()).toBeNull();
    const text = await readBlob(blobs[0]!);
    const file = JSON.parse(text);
    expect(file.schemaVersion).toBe(1);
    expect(file.project.name).toBe('Alpha');                                           // one top-level project, with its subproject inside
    expect(file.project.subprojects[0].name).toBe('Nested');
    const fresh = await Pace.open({ store: new MemoryStore() });
    expect(fresh.importJson(text).ok).toBe(true);                                       // and it restores
    expect(fresh.projectList().map(p => p.project.name)).toEqual(['Alpha', 'Nested']);
    void pace;
  });

  it('"Remind me in a week" hides it, and it returns after the week', async () => {
    const { user } = await home({ daysOfData: 40 });
    await user.click(screen.getByRole('button', { name: 'Remind me in a week' }));
    expect(banner()).toBeNull();
    expect(backupDue(readBackupState(), Date.now() + 3 * DAY, true)).toBe(false);       // still snoozed three days later
    expect(backupDue(readBackupState(), Date.now() + 8 * DAY, true)).toBe(true);        // due again after the week
  });
});

describe('Account dialog: Your data', () => {
  it('backs up everything or opens the restore dialog', async () => {
    const { user } = await home();
    await user.click(screen.getAllByRole('button', { name: /Open account and sync/ })[0]!);
    const d = await screen.findByRole('dialog', { name: 'Account & sync' });
    expect(within(d).getByText(/You have not made a backup yet/)).toBeTruthy();
    expect(within(d).getByText(/Syncing is not a backup/)).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: /Back up everything/ }));
    expect(clicks).toBe(1);
    expect(readBackupState().last).not.toBeNull();
    await user.click(await screen.findByRole('button', { name: /Restore from a backup/ }));
    expect(await screen.findByRole('dialog', { name: 'Import from JSON' })).toBeTruthy();
  });

  it('the backup button is disabled when there is nothing to back up', async () => {
    localStorage.clear(); resetUI();
    const pace = await Pace.open({ store: new MemoryStore() });
    render(<PaceProvider value={pace}><App /></PaceProvider>);
    await userEvent.setup().click(screen.getAllByRole('button', { name: /Open account and sync/ })[0]!);
    expect((await screen.findByRole('button', { name: /Back up everything/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('closing the tab with unsaved changes', () => {
  const closeTab = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };

  it('asks the browser to confirm while a save is still failing, and not otherwise', async () => {
    let broken = true;
    const { pace } = await home({ record: async (m: { projects: unknown[] }) => { if (broken) throw new Error('disk full'); void m; } });
    await pace.flush();
    expect(pace.hasUnsaved()).toBe(true);
    expect(closeTab()).toBe(true);
    broken = false;
    pace.createProject({ name: 'trigger a retry' }); await pace.flush();
    expect(pace.hasUnsaved()).toBe(false);
    expect(closeTab()).toBe(false);
  });
});
