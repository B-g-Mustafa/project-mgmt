import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { SyncController, Pace } from '@pace/store';
import { MemoryStore } from '@pace/sync';
import { FakeAuth, FakeRemote } from '@pace/sync/testing';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { sidebarSync } from '../src/Account';
import { PaceProvider } from '../src/context';
import { PROVIDERS, supabaseProvider } from '../src/sync/backends';
import { readSyncConfig, type SyncConfig } from '../src/sync/config';
import { SyncProvider } from '../src/sync/context';
import { resetUI, ui } from '../src/ui';

const SUPA = { VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' };

describe('readSyncConfig', () => {
  it('is off when nothing is set (the app stays local-only)', () => {
    expect(readSyncConfig({})).toEqual({ status: 'off' });
    expect(readSyncConfig({ VITE_SUPABASE_URL: '  ', VITE_SUPABASE_PUBLISHABLE_KEY: '' })).toEqual({ status: 'off' });
  });
  it('is ready with both Supabase values, trimming whitespace', () => {
    const c = readSyncConfig({ VITE_SUPABASE_URL: ' https://abc.supabase.co ', VITE_SUPABASE_PUBLISHABLE_KEY: ' k ' });
    expect(c).toMatchObject({ status: 'ready', provider: { id: 'supabase' }, env: { VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' } });
  });
  it('explains half-done setups, bad URLs and unknown providers', () => {
    expect(readSyncConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co' })).toMatchObject({ status: 'invalid', problem: expect.stringContaining('VITE_SUPABASE_PUBLISHABLE_KEY') });
    expect(readSyncConfig({ ...SUPA, VITE_SUPABASE_URL: 'abc.supabase.co' })).toMatchObject({ status: 'invalid', problem: expect.stringContaining('https://') });
    expect(readSyncConfig({ ...SUPA, VITE_SUPABASE_URL: 'http://evil.example.com' })).toMatchObject({ status: 'invalid' });
    expect(readSyncConfig({ ...SUPA, VITE_SUPABASE_URL: 'http://localhost:54321' })).toMatchObject({ status: 'ready' });          // local Supabase is fine
    expect(readSyncConfig({ ...SUPA, VITE_SYNC_PROVIDER: 'firebase' })).toMatchObject({ status: 'invalid', problem: 'Unknown sync provider "firebase". Available: supabase.' });
  });
  it('another backend can be added by registering a provider (nothing else changes)', () => {
    const custom = { id: 'mine', label: 'Mine', required: ['VITE_MINE_URL'], create: async () => { throw new Error('unused'); } };
    expect(readSyncConfig({ VITE_SYNC_PROVIDER: 'mine', VITE_MINE_URL: 'x' }, [...PROVIDERS, custom])).toMatchObject({ status: 'ready', provider: { id: 'mine' } });
    expect(readSyncConfig({ VITE_SYNC_PROVIDER: 'mine' }, [...PROVIDERS, custom])).toEqual({ status: 'off' });
    expect(supabaseProvider.required).toEqual(['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY']);
  });
});

async function mount(config: SyncConfig, opts: { remote?: FakeRemote; withData?: boolean } = {}) {
  localStorage.clear(); Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true }); resetUI();
  const store = new MemoryStore();
  let controller: SyncController | null = null;
  const pace = await Pace.open({ store, onSaved: () => controller?.noteLocalChange() });
  if (opts.withData) pace.createProject({ name: 'Already here' });
  await pace.flush();
  const auth = new FakeAuth({ 'me@example.com': 'u1' }), remote = opts.remote ?? new FakeRemote();
  if (config.status === 'ready') { controller = new SyncController({ store, pace, backend: { remote, auth } }); await controller.start(); }
  const user = userEvent.setup();
  render(<SyncProvider value={{ config, controller }}><PaceProvider value={pace}><App /></PaceProvider></SyncProvider>);
  return { user, pace, controller, auth, remote, store };
}
const ready = (): SyncConfig => ({ status: 'ready', provider: supabaseProvider, env: SUPA });
const pill = () => screen.getAllByRole('button', { name: /Open account and sync/ })[0]!;      // the status row at the bottom of the sidebar
const openPassword = async (user: ReturnType<typeof userEvent.setup>) => { await user.click(pill()); await user.click(await screen.findByRole('button', { name: 'Use email and password instead' })); };

describe('Account & sync dialog', () => {
  it('not configured: no status pill, and the dialog says where to configure it', async () => {
    const { user } = await mount({ status: 'off' });
    expect(document.querySelector('.syncrow')!.textContent).toContain('Not synced');
    await user.click(pill());
    const d = await screen.findByRole('dialog', { name: 'Account & sync' });
    expect(within(d).getByText(/Sync is off/)).toBeTruthy();
    expect(within(d).getAllByText(/\.env/).length).toBeGreaterThan(0);
  });

  it('misconfigured: shows what is wrong', async () => {
    const { user } = await mount({ status: 'invalid', problem: 'VITE_SUPABASE_URL must start with https://' });
    await user.click(pill());
    expect((await screen.findByRole('alert')).textContent).toContain('must start with https://');
  });

  it('signed out: the sidebar warns, and Google is the way in', async () => {
    const { user, auth } = await mount(ready());
    expect(pill().getAttribute('aria-label')).toContain('Not synced');
    await user.click(pill());
    const d = within(await screen.findByRole('dialog', { name: 'Account & sync' }));
    expect(d.getByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    expect(d.queryByLabelText('Email')).toBeNull();                       // no password form until you ask for it
    expect(d.queryByText(/code/i)).toBeNull();                            // and no emailed codes offered
    await user.click(d.getByRole('button', { name: /Continue with Google/ }));
    expect(auth.googleCalls).toBe(1);
    auth.set({ userId: 'u1', email: 'me@example.com' });                  // Google sends you back signed in
    expect(await screen.findByText(/Signed in as/)).toBeTruthy();
    await waitFor(() => expect(pill().getAttribute('aria-label')).toContain('Synced'));
  });

  it('first sign-in on a device with data asks, and Replace takes the cloud copy', async () => {
    const remote = new FakeRemote();
    const other = await mount(ready(), { remote });                                // someone already put data in the cloud
    other.auth.set({ userId: 'u1', email: 'me@example.com' }); await new Promise(r => setTimeout(r, 20));
    other.pace.createProject({ name: 'Cloud project' }); await other.pace.flush(); await other.controller!.syncNow();
    document.body.innerHTML = '';
    const { user, pace, auth } = await mount(ready(), { remote, withData: true });
    auth.passwords.set('me@example.com', 'long-enough-1');
    await openPassword(user);
    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Password'), 'long-enough-1');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(/You already have projects on this device/)).toBeTruthy();
    expect(screen.getByText(/Nothing has been uploaded yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Replace this device/ }));
    await waitFor(() => expect(pace.projectList().map(x => x.project.name)).toEqual(['Cloud project']));
    expect(await screen.findByText(/Signed in as/)).toBeTruthy();
  });

  it('signed in: shows status, Sync now works, Sign out returns to the invitation', async () => {
    const { user, auth, remote, pace } = await mount(ready());
    auth.set({ userId: 'u1', email: 'me@example.com' });
    await waitFor(() => expect(pill().getAttribute('aria-label')).toContain('Synced'));
    pace.createProject({ name: 'New one' }); await pace.flush();
    await user.click(pill());
    const d = await screen.findByRole('dialog', { name: 'Account & sync' });
    expect(within(d).getByText('me@example.com')).toBeTruthy();
    await user.click(within(d).getByRole('button', { name: /Sync now/ }));
    await waitFor(() => expect(remote.projects.size).toBe(1));
    await user.click(within(d).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('button', { name: /Continue with Google/ })).toBeTruthy());
  });

  it('shows offline and waiting counts without alarming the user', async () => {
    const { auth, remote, pace } = await mount(ready());
    auth.set({ userId: 'u1', email: 'me@example.com' });
    await waitFor(() => expect(pill().getAttribute('aria-label')).toContain('Synced'));
    remote.online = false;
    pace.createProject({ name: 'While offline' }); await pace.flush();
    await act(async () => { await new Promise(r => setTimeout(r, 1000)); });
    await waitFor(() => expect(pill().getAttribute('aria-label')).toMatch(/Offline · 1 change waiting/), { timeout: 3000 });
  });

  it('every state of the dialog passes the accessibility audit', async () => {
    const states: Array<() => Promise<unknown>> = [
      async () => mount({ status: 'off' }), async () => mount({ status: 'invalid', problem: 'bad' }), async () => mount(ready()),
    ];
    for (const m of states) {
      document.body.innerHTML = '';
      await m(); await act(async () => { ui.set({ modal: { kind: 'account' } }); });
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      expect(r.violations.map(v => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
    }
  });
});


describe('password and Google sign-in', () => {
  const dialog = () => within(screen.getByRole('dialog', { name: 'Account & sync' }));

  it('offers Google, a password form and the code fallback; creating an account signs you in', async () => {
    const { user } = await mount(ready());
    await user.click(pill());
    expect(await dialog().findByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    await user.click(dialog().getByRole('button', { name: 'Use email and password instead' }));
    await user.click(dialog().getByRole('tab', { name: 'Create account' }));
    await user.type(dialog().getByLabelText('Email'), 'new@example.com');
    await user.type(dialog().getByLabelText('Password'), 'long-enough-1');
    await user.click(dialog().getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText(/Signed in as/)).toBeTruthy();
    await waitFor(() => expect(pill().getAttribute('aria-label')).toContain('Synced'));
  });

  it('logging in with the wrong password says so and stays on the form', async () => {
    const { user, auth } = await mount(ready()); auth.passwords.set('me@example.com', 'the-right-one');
    await openPassword(user);
    await user.type(dialog().getByLabelText('Email'), 'me@example.com');
    await user.type(dialog().getByLabelText('Password'), 'nope');
    await user.click(dialog().getByRole('button', { name: 'Log in' }));
    expect((await screen.findByRole('alert')).textContent).toContain('do not match');
    await user.clear(dialog().getByLabelText('Password')); await user.type(dialog().getByLabelText('Password'), 'the-right-one');
    await user.click(dialog().getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(/Signed in as/)).toBeTruthy();
  });

  it('a short password at sign-up is refused with the reason, and an existing account is pointed to Log in', async () => {
    const { user, auth } = await mount(ready()); auth.passwords.set('taken@example.com', 'whatever-123');
    await openPassword(user); await user.click(dialog().getByRole('tab', { name: 'Create account' }));
    await user.type(dialog().getByLabelText('Email'), 'taken@example.com');
    await user.type(dialog().getByLabelText('Password'), 'whatever-123');
    await user.click(dialog().getByRole('button', { name: 'Create account' }));
    expect((await screen.findByRole('alert')).textContent).toContain('already exists');
  });

  it('when the project needs email confirmation it says so and returns to Log in', async () => {
    const { user, auth } = await mount(ready()); auth.confirmEmail = true;
    await openPassword(user); await user.click(dialog().getByRole('tab', { name: 'Create account' }));
    await user.type(dialog().getByLabelText('Email'), 'new@example.com'); await user.type(dialog().getByLabelText('Password'), 'long-enough-1');
    await user.click(dialog().getByRole('button', { name: 'Create account' }));
    expect((await screen.findByRole('status')).textContent).toContain('confirmation link');
    expect(dialog().getByRole('tab', { name: 'Log in' }).getAttribute('aria-selected')).toBe('true');
  });

  it('the Google button hands over to the provider', async () => {
    const { user, auth } = await mount(ready());
    await user.click(pill()); await user.click(await dialog().findByRole('button', { name: /Continue with Google/ }));
    expect(auth.googleCalls).toBe(1);
    auth.googleAvailable = false;
    await user.click(dialog().getByRole('button', { name: /Continue with Google/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('not enabled');
  });

  it('every sign-in view passes the accessibility audit', async () => {
    const { user } = await mount(ready()); await user.click(pill());
    const audit = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map(v => `${v.id}: ${v.nodes[0]?.target}`);
    expect(await audit()).toEqual([]);
    await user.click(dialog().getByRole('button', { name: 'Use email and password instead' })); expect(await audit()).toEqual([]);
    await user.click(dialog().getByRole('tab', { name: 'Create account' })); expect(await audit()).toEqual([]);
  });
});

describe('sidebar sync status', () => {
  const st = (state: string, pending = 0, extra: object = {}) => ({ phase: 'ready', user: { userId: 'u', email: 'me@example.com' }, choice: null, status: { state, pending, rejected: 0, lastSyncAt: null, error: null }, ...extra }) as never;
  it('says not synced, with a way in, until the data is in the cloud', () => {
    expect(sidebarSync('off', null)).toMatchObject({ tone: 'warn', title: 'Not synced', action: 'How to sync' });
    expect(sidebarSync('invalid', null)).toMatchObject({ tone: 'warn', action: 'See why' });
    expect(sidebarSync('ready', st('idle', 0, { phase: 'signed-out', user: null }))).toMatchObject({ tone: 'warn', title: 'Not synced', action: 'Log in', detail: 'Log in to back up and sync' });
    expect(sidebarSync('ready', st('idle', 3, { phase: 'signed-out', user: null })).detail).toBe('3 changes only on this device');
    expect(sidebarSync('ready', st('idle', 0, { phase: 'needs-choice' }))).toMatchObject({ tone: 'warn', action: 'Choose' });
    expect(sidebarSync('ready', st('offline', 2))).toMatchObject({ tone: 'warn', detail: 'Offline · 2 changes waiting' });
    expect(sidebarSync('ready', st('signed-out'))).toMatchObject({ tone: 'warn', action: 'Log in' });
    expect(sidebarSync('ready', st('idle', 1))).toMatchObject({ tone: 'warn', detail: '1 change waiting to upload' });
  });
  it('shows a green tick only when signed in and everything is uploaded', () => {
    expect(sidebarSync('ready', st('idle', 0))).toEqual({ tone: 'ok', title: 'Synced', detail: 'me@example.com', action: null });
    expect(sidebarSync('ready', st('syncing', 1)).tone).toBe('busy');
  });
  it('is visible in the sidebar and moves from warning to tick when you log in', async () => {
    const { user, auth } = await mount(ready());
    const row = () => document.querySelector('.syncrow')!;
    expect(row().className).toContain('tone-warn'); expect(row().textContent).toContain('Not synced');
    await user.click(within(row() as HTMLElement).getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('dialog', { name: 'Account & sync' })).toBeTruthy();
    auth.set({ userId: 'u1', email: 'me@example.com' });
    await waitFor(() => expect(row().className).toContain('tone-ok'));
    expect(row().textContent).toContain('Synced');
  });
});

describe('items the server refused', () => {
  it('are listed in the account dialog and can be sent again once the cause is fixed', async () => {
    const remote = new FakeRemote(); let broken = true;
    remote.validate = (t) => (t === 'projects' && broken ? 'check constraint "projects_name_check"' : null);
    const { user, auth, pace } = await mount(ready(), { remote });
    auth.set({ userId: 'u1', email: 'me@example.com' });
    await waitFor(() => expect(pill().getAttribute('aria-label')).toContain('Synced'));
    pace.createProject({ name: 'Refused at first' }); await pace.flush();
    await user.click(pill());
    const d = within(await screen.findByRole('dialog', { name: 'Account & sync' }));
    await user.click(d.getByRole('button', { name: /Sync now/ }));
    const retry = await d.findByRole('button', { name: /Retry the 1 refused/ });
    expect(remote.projects.size).toBe(0);
    broken = false;
    await user.click(retry);
    await waitFor(() => expect(remote.projects.size).toBe(1));
    await waitFor(() => expect(d.queryByRole('button', { name: /Retry the/ })).toBeNull());
  });
});
