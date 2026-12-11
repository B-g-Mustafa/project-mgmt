import { AuthError, MemoryStore } from '@pace/sync';
import { FakeAuth, FakeRemote, ManualScheduler } from '@pace/sync/testing';
import { describe, expect, it } from 'vitest';
import { SyncController, Pace } from '../src';

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
const EMAIL = 'me@example.com';
let clock = 0;   // ONE wall clock for every simulated device: a later edit must carry a later timestamp, whichever device made it

/** One simulated device: its own store, app model, scheduler and controller. Devices share a remote (the "server"). */
async function device(remote: FakeRemote, ids: Record<string, string> = { [EMAIL]: 'u1' }) {
  const store = new MemoryStore(), sched = new ManualScheduler(), auth = new FakeAuth(ids);
  let ctrl!: SyncController;
  const pace = await Pace.open({ store, now: () => new Date(Date.parse('2026-12-10T10:00:00Z') + ++clock * 1000).toISOString(), onSaved: () => ctrl.noteLocalChange() });
  ctrl = new SyncController({ store, pace, backend: { remote, auth }, scheduler: sched });
  await ctrl.start();
  const signIn = async (email = EMAIL) => { await ctrl.sendCode(email); await ctrl.verifyCode(email, auth.sent.at(-1)!.code); await settle(); };
  return { store, sched, auth, pace, ctrl, signIn, state: () => ctrl.getState() };
}
type Dev = Awaited<ReturnType<typeof device>>;
const names = (d: Dev) => d.pace.projectList().map(x => x.project.name);
const upload = async (d: Dev) => { await d.pace.flush(); await d.sched.advance(900); await settle(); };

describe('SyncController', () => {
  it('starts signed out; edits are saved and queued, but nothing is uploaded', async () => {
    const remote = new FakeRemote(); const a = await device(remote);
    expect(a.state()).toMatchObject({ phase: 'signed-out', user: null });
    a.pace.createProject({ name: 'Offline work' });
    await upload(a);
    expect(remote.projects.size).toBe(0);
    expect(a.state().status.pending).toBe(1);
  });

  it('sign-in on an empty device just starts syncing and pulls everything', async () => {
    const remote = new FakeRemote(); const a = await device(remote); await a.signIn();
    a.pace.createProject({ name: 'From A' }); await upload(a);
    const b = await device(remote); await b.signIn();
    expect(b.state()).toMatchObject({ phase: 'ready', choice: null });
    expect(names(b)).toEqual(['From A']);
  });

  it('wrong codes are refused with a clear error and leave you signed out', async () => {
    const a = await device(new FakeRemote());
    await a.ctrl.sendCode(EMAIL);
    await expect(a.ctrl.verifyCode(EMAIL, '000000')).rejects.toMatchObject({ kind: 'invalid-code' });
    expect(a.state().phase).toBe('signed-out');
    await expect(a.ctrl.sendCode('not an email')).rejects.toBeInstanceOf(AuthError);
  });

  describe('a device that already has data', () => {
    async function withLocalData() {
      const remote = new FakeRemote();
      const cloud = await device(remote); await cloud.signIn(); cloud.pace.createProject({ name: 'In the cloud' }); await upload(cloud);
      const local = await device(remote); local.pace.createProject({ name: 'Only on this device' });
      await local.pace.flush();
      return { remote, cloud, local };
    }

    it('asks first, and uploads nothing until you answer', async () => {
      const { remote, local } = await withLocalData();
      await local.signIn();
      expect(local.state()).toMatchObject({ phase: 'needs-choice', choice: { reason: 'first-sign-in' } });
      await upload(local);
      expect([...remote.projects.values()].map(p => p.name)).toEqual(['In the cloud']);
    });

    it('"merge" keeps both sets of projects, here and in the cloud', async () => {
      const { remote, cloud, local } = await withLocalData();
      await local.signIn(); await local.ctrl.adopt('merge'); await settle();
      expect(local.state().phase).toBe('ready');
      expect(names(local).sort()).toEqual(['In the cloud', 'Only on this device']);
      expect([...remote.projects.values()].map(p => p.name).sort()).toEqual(['In the cloud', 'Only on this device']);
      await cloud.sched.advance(400); await settle();                                   // the other device hears about it
      expect(names(cloud).sort()).toEqual(['In the cloud', 'Only on this device']);
    });

    it('"replace" throws this device’s data away and takes the cloud copy', async () => {
      const { remote, local } = await withLocalData();
      await local.signIn(); await local.ctrl.adopt('replace'); await settle();
      expect(names(local)).toEqual(['In the cloud']);
      expect([...remote.projects.values()].map(p => p.name)).toEqual(['In the cloud']);
    });
  });

  it('a different account on the same device never has the first account’s data uploaded into it', async () => {
    const remote1 = new FakeRemote(), remote2 = new FakeRemote();
    const ids = { 'me@example.com': 'u1', 'other@example.com': 'u2' };
    const a = await device(remote1, ids); await a.signIn('me@example.com');
    a.pace.createProject({ name: 'Private to u1' }); await upload(a);
    await a.ctrl.signOut();
    (a.ctrl as unknown as { backend: { remote: unknown } }).backend.remote = remote2;          // the second account's server side
    await a.signIn('other@example.com');
    expect(a.state()).toMatchObject({ phase: 'needs-choice', choice: { reason: 'other-account' } });
    await upload(a);
    expect(remote2.projects.size).toBe(0);                                                       // nothing leaked
    await a.ctrl.adopt('replace'); await settle();
    expect(names(a)).toEqual([]);
    expect(a.state().phase).toBe('ready');
  });

  it('live changes: an edit on one device appears on the other without any action', async () => {
    const remote = new FakeRemote();
    const a = await device(remote); await a.signIn(); const b = await device(remote); await b.signIn();
    const p = a.pace.createProject({ name: 'Shared' }); a.pace.addTask({ projectId: p.id, title: 'first' });
    await upload(a);
    await b.sched.advance(400); await settle();
    expect(b.pace.workspace.rootTasks(p.id).map(t => t.title)).toEqual(['first']);
    b.pace.toggle(b.pace.workspace.rootTasks(p.id)[0]!.id);
    await upload(b);
    await a.sched.advance(400); await settle();
    expect(a.pace.workspace.projectCounts(p.id)).toEqual({ done: 1, total: 1 });
  });

  it('a refresh from another device never wipes an edit that is still being saved', async () => {
    const remote = new FakeRemote();
    const a = await device(remote); await a.signIn(); const b = await device(remote); await b.signIn();
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const commit = a.store.commit.bind(a.store);
    a.store.commit = async (p, t) => { await gate; return commit(p, t); };                       // A's disk is slow
    a.pace.createProject({ name: 'Typed just now' });                                           // visible at once, not saved yet
    b.pace.createProject({ name: 'From B' }); await upload(b);
    await a.sched.advance(400); await settle();                                                  // A hears about B's change and refreshes
    release(); await settle(); await a.pace.flush(); await settle();
    expect(names(a).sort()).toEqual(['From B', 'Typed just now']);
  });

  it('signing out keeps your data and keeps queuing edits; signing back in uploads them with no question', async () => {
    const remote = new FakeRemote(); const a = await device(remote); await a.signIn();
    a.pace.createProject({ name: 'Before' }); await upload(a);
    await a.ctrl.signOut();
    expect(a.state()).toMatchObject({ phase: 'signed-out', user: null });
    a.pace.createProject({ name: 'While signed out' }); await upload(a);
    expect(remote.projects.size).toBe(1);
    expect(a.state().status.pending).toBe(1);
    await a.signIn();
    expect(a.state()).toMatchObject({ phase: 'ready', choice: null });
    await settle();
    expect([...remote.projects.values()].map(p => p.name).sort()).toEqual(['Before', 'While signed out']);
    expect(names(a).sort()).toEqual(['Before', 'While signed out']);
  });

  it('a session that expires or is refreshed behaves sensibly', async () => {
    const remote = new FakeRemote(); const a = await device(remote); await a.signIn();
    const session = a.auth.session!;
    a.auth.set({ ...session });                                                                // token refresh: same user
    await settle();
    expect(a.state()).toMatchObject({ phase: 'ready', user: { userId: 'u1' } });
    a.auth.set(null);                                                                          // expired elsewhere
    await settle();
    expect(a.state()).toMatchObject({ phase: 'signed-out', status: { state: 'signed-out' } });
  });

  it('reports an outage, keeps editing, and catches up when the server returns', async () => {
    const remote = new FakeRemote(); const a = await device(remote); await a.signIn();
    remote.online = false;
    a.pace.createProject({ name: 'During outage' }); await upload(a);
    expect(a.state().status).toMatchObject({ state: 'offline', pending: 1 });
    remote.online = true;
    await a.sched.advance(60_000); await settle();
    expect(a.state().status).toMatchObject({ state: 'idle', pending: 0 });
    expect(remote.projects.size).toBe(1);
  });

  it('syncNow recovers from a signed-out server rejection once you are signed in again', async () => {
    const remote = new FakeRemote(); const a = await device(remote); await a.signIn();
    a.pace.createProject({ name: 'X' }); await a.pace.flush();
    remote.failNext('auth', 'JWT expired');
    await a.ctrl.syncNow(); await settle();
    expect(a.state().status.state).toBe('signed-out');
    await a.ctrl.syncNow(); await settle();
    expect(a.state().status.state).toBe('idle');
    expect(remote.projects.size).toBe(1);
  });

  it('stop() ends all activity', async () => {
    const remote = new FakeRemote(); const a = await device(remote); await a.signIn();
    a.ctrl.stop();
    a.pace.createProject({ name: 'After stop' }); await upload(a);
    expect(remote.projects.size).toBe(0);
  });
});

describe('SyncController: password and Google sign-in', () => {
  it('lists the methods the backend offers', async () => {
    const a = await device(new FakeRemote());
    expect(a.ctrl.methods).toEqual({ password: true, google: true });
  });

  it('creating an account signs you in and syncs; the same account can log in on another device', async () => {
    const remote = new FakeRemote(); const a = await device(remote), b = await device(remote);
    expect(await a.ctrl.signUpWithPassword(' me@example.com ', 'long-enough-1')).toBe('signed-in');
    expect(a.state()).toMatchObject({ phase: 'ready', user: { email: 'me@example.com' } });
    a.pace.createProject({ name: 'Made after sign-up' }); await upload(a);
    b.auth.passwords.set('me@example.com', 'long-enough-1');
    await b.ctrl.signInWithPassword('me@example.com', 'long-enough-1'); await settle();
    expect(names(b)).toEqual(['Made after sign-up']);
  });

  it('a wrong password is refused and nothing changes', async () => {
    const a = await device(new FakeRemote()); a.auth.passwords.set('me@example.com', 'right-password');
    await expect(a.ctrl.signInWithPassword('me@example.com', 'wrong')).rejects.toMatchObject({ kind: 'invalid-credentials' });
    expect(a.state().phase).toBe('signed-out');
  });

  it('a project that needs email confirmation creates the account but does not sign in yet', async () => {
    const a = await device(new FakeRemote()); a.auth.confirmEmail = true;
    expect(await a.ctrl.signUpWithPassword('me@example.com', 'long-enough-1')).toBe('confirm-email');
    expect(a.state().phase).toBe('signed-out');
    await a.ctrl.signInWithPassword('me@example.com', 'long-enough-1');
    expect(a.state().phase).toBe('ready');
  });

  it('weak passwords and duplicate accounts are refused with a reason', async () => {
    const a = await device(new FakeRemote());
    await expect(a.ctrl.signUpWithPassword('me@example.com', 'short')).rejects.toMatchObject({ kind: 'weak-password' });
    await a.ctrl.signUpWithPassword('me@example.com', 'long-enough-1'); await a.ctrl.signOut();
    await expect(a.ctrl.signUpWithPassword('me@example.com', 'long-enough-1')).rejects.toMatchObject({ kind: 'exists' });
  });

  it('data already on the device still triggers the merge-or-replace question on password sign-in', async () => {
    const remote = new FakeRemote(); const cloud = await device(remote); await cloud.ctrl.signUpWithPassword('me@example.com', 'long-enough-1'); cloud.pace.createProject({ name: 'Cloud' }); await upload(cloud);
    const local = await device(remote); local.pace.createProject({ name: 'Local' }); await local.pace.flush();
    local.auth.passwords.set('me@example.com', 'long-enough-1');
    await local.ctrl.signInWithPassword('me@example.com', 'long-enough-1'); await settle();
    expect(local.state()).toMatchObject({ phase: 'needs-choice', choice: { reason: 'first-sign-in' } });
    expect(remote.projects.size).toBe(1);                               // nothing of "Local" was uploaded yet
  });

  it('Google sign-in hands over to the provider', async () => {
    const a = await device(new FakeRemote());
    await a.ctrl.signInWithGoogle(); expect(a.auth.googleCalls).toBe(1);
    a.auth.googleAvailable = false;
    await expect(a.ctrl.signInWithGoogle()).rejects.toMatchObject({ kind: 'disabled' });
  });
});

