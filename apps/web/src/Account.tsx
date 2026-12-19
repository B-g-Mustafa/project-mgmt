import { useEffect, useState } from 'react';
import { AuthError } from '@pace/sync';
import { Icon } from './icons';
import { Frame, close } from './Modals';
import { backupNow, daysSince, readBackupState } from './backup';
import { usePace } from './context';
import { useSync } from './sync/context';
import { ui } from './ui';
import type { SyncController, SyncState } from '@pace/store';

/** What the pill and the dialog say about the sync state, in plain words. */
export function describe(state: SyncState | null, configured: boolean): { label: string; tone: 'off' | 'ok' | 'busy' | 'warn' } {
  if (!configured || !state) return { label: 'Local only', tone: 'off' };
  if (state.phase === 'starting') return { label: 'Starting…', tone: 'busy' };
  if (state.phase === 'signed-out') return { label: state.status.pending ? `Sign in to upload ${state.status.pending}` : 'Sign in to sync', tone: 'warn' };
  if (state.phase === 'needs-choice') return { label: 'Choose what to do with this device’s data', tone: 'warn' };
  const { state: s, pending } = state.status;
  if (s === 'syncing') return { label: 'Syncing…', tone: 'busy' };
  if (s === 'offline') return { label: pending ? `Offline · ${pending} waiting` : 'Offline', tone: 'warn' };
  if (s === 'signed-out') return { label: 'Session expired: sign in again', tone: 'warn' };
  if (s === 'unavailable') return { label: 'Server unavailable · will retry', tone: 'warn' };
  return { label: pending ? `${pending} waiting to upload` : 'Synced', tone: 'ok' };
}

/** What the sidebar says about the data: a warning while it is not safely in the cloud, a green tick when it is. */
export interface SidebarSyncView { tone: 'ok' | 'warn' | 'busy'; title: string; detail: string; action: string | null }
export function sidebarSync(config: 'off' | 'invalid' | 'ready', state: SyncState | null): SidebarSyncView {
  if (config === 'off') return { tone: 'warn', title: 'Not synced', detail: 'Stored on this device only', action: 'How to sync' };
  if (config === 'invalid') return { tone: 'warn', title: 'Not synced', detail: 'Sync settings need fixing', action: 'See why' };
  if (!state || state.phase === 'starting') return { tone: 'busy', title: 'Starting…', detail: '', action: null };
  const n = state.status.pending, edits = `${n} change${n === 1 ? '' : 's'}`;
  if (state.phase === 'signed-out') return { tone: 'warn', title: 'Not synced', detail: n ? `${edits} only on this device` : 'Log in to back up and sync', action: 'Log in' };
  if (state.phase === 'needs-choice') return { tone: 'warn', title: 'Action needed', detail: 'Choose what to do with this device’s data', action: 'Choose' };
  const st = state.status.state;
  if (st === 'syncing') return { tone: 'busy', title: 'Syncing…', detail: n ? `${edits} uploading` : '', action: null };
  if (st === 'signed-out') return { tone: 'warn', title: 'Not synced', detail: 'Your session ended', action: 'Log in' };
  if (st === 'offline') return { tone: 'warn', title: 'Not synced', detail: n ? `Offline · ${edits} waiting` : 'Offline', action: null };
  if (st === 'unavailable') return { tone: 'warn', title: 'Not synced', detail: 'Server unavailable · will retry', action: null };
  if (n > 0) return { tone: 'warn', title: 'Not synced', detail: `${edits} waiting to upload`, action: null };
  return { tone: 'ok', title: 'Synced', detail: state.user?.email ?? '', action: null };
}

export function SidebarSync() {
  const { config, state } = useSync();
  const v = sidebarSync(config.status, state), open = () => ui.set({ modal: { kind: 'account' } });
  return (
    <div className={`syncrow tone-${v.tone}`}>
      <button className="nav" onClick={open} aria-label={`${v.title}${v.detail ? `: ${v.detail}` : ''}. Open account and sync.`}>
        <Icon name={v.tone === 'ok' ? 'checkcircle' : v.tone === 'busy' ? 'refresh' : 'alert'} />
        <span className="syncrow-text"><b>{v.title}</b>{v.detail && <small>{v.detail}</small>}</span>
      </button>
      {v.action && <button className="btn sm syncrow-act" onClick={open}>{v.action}</button>}
    </div>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');

function YourData() {
  const pace = usePace();
  const has = pace.projectList().length > 0, d = daysSince(readBackupState(), Date.now());
  return (
    <section aria-labelledby="yd" style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
      <h3 id="yd" style={{ margin: '0 0 6px', fontSize: 14 }}>Your data</h3>
      <p className="minfo" style={{ marginTop: 0 }}>{d === null ? 'You have not made a backup yet.' : d === 0 ? 'Last backup: today.' : `Last backup: ${d} day${d === 1 ? '' : 's'} ago.`} A backup is one file with every project; keep it somewhere safe. Syncing is not a backup: a deletion syncs too.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn" disabled={!has} onClick={() => { void backupNow(pace).then(() => ui.set({ modal: { kind: 'account' } })); }}><Icon name="download" size={14} />Back up everything</button>
        <button className="btn" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" size={14} />Restore from a backup…</button>
      </div>
    </section>
  );
}

type Mode = 'login' | 'signup' | 'code';

/** Log in, create an account, or use an emailed code; plus Google when the backend offers it. Shows only what the backend supports. */
function SignIn({ controller, pending }: { controller: SyncController; pending: number }) {
  const m = controller.methods, google = m.google;
  const [mode, setMode] = useState<Mode>(m.password ? 'login' : 'code');
  const [showPassword, setShowPassword] = useState(!google);      // with Google on offer it is the main way in; a password is the alternative
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); } finally { setBusy(false); } };
  const go = (next: Mode) => { setMode(next); setError(null); setNotice(null); setSent(null); setCode(''); };
  const err = error && <p className="errtxt" role="alert"><Icon name="alert" size={14} />{error}</p>;

  const head = (
    <>
      <p>{google ? 'Continue with Google to back up your projects and keep them in step across your devices.' : 'Log in to back up your projects and keep them in step across your devices.'}</p>
      {pending > 0 && <p className="minfo">{pending} change{pending === 1 ? '' : 's'} made on this device will upload after you log in.</p>}
      {google && <>
        <button className="btn google" type="button" disabled={busy} onClick={() => void run(() => controller.signInWithGoogle())}><svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.5l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.5-4.1 7-10.2 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 010-9.4l-7.9-6.1a24 24 0 000 21.6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>Continue with Google</button>
        {showPassword && <div className="or" role="separator"><span>or</span></div>}
      </>}
    </>
  );

  if (mode === 'code') return sent === null ? (
    <form onSubmit={e => { e.preventDefault(); void run(async () => { await controller.sendCode(email); setSent(email.trim()); }); }}>
      {head}
      <p className="minfo" style={{ marginTop: 0 }}>We email you a one-time code; no password needed.</p>
      <div className="field"><label htmlFor="acc-email">Email</label><input id="acc-email" className="in" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} autoFocus /></div>
      {err}
      <div className="row-actions"><button className="btn primary" type="submit" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Email me a code'}</button>
</div>
    </form>
  ) : (
    <form onSubmit={e => { e.preventDefault(); void run(() => controller.verifyCode(sent, code)); }}>
      <p>We emailed a code to <b>{sent}</b>. Enter it here, or just click the link in that email.</p>
      <div className="field"><label htmlFor="acc-code">Code</label><input id="acc-code" className="in" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} autoFocus /></div>
      {err}
      <div className="row-actions">
        <button className="btn primary" type="submit" disabled={busy || code.trim().length < 4}>{busy ? 'Checking…' : 'Log in'}</button>
        <button className="btn" type="button" disabled={busy} onClick={() => void run(() => controller.sendCode(sent))}>Send a new code</button>
        <button className="btn ghost" type="button" onClick={() => { setSent(null); setCode(''); setError(null); }}>Use another email</button>
      </div>
    </form>
  );

  if (google && !showPassword) return (
    <div>
      {head}
      {err}
      {m.password && <p><button className="btn ghost" type="button" onClick={() => setShowPassword(true)}>Use email and password instead</button></p>}
    </div>
  );

  const signup = mode === 'signup';
  return (
    <form onSubmit={e => {
      e.preventDefault();
      void run(async () => {
        if (!signup) { await controller.signInWithPassword(email, password); return; }
        if ((await controller.signUpWithPassword(email, password)) === 'confirm-email') { setMode('login'); setPassword(''); setNotice(`Account created. We sent a confirmation link to ${email.trim()}. Open it and you will be signed in; if that does not happen, log in here.`); }
      });
    }}>
      {head}
      {google && <p><button className="btn ghost" type="button" onClick={() => setShowPassword(false)}>← Back to Google</button></p>}
      <div className="tabs" role="tablist" aria-label="Log in or create an account" style={{ marginBottom: 14 }}>
        <button type="button" role="tab" aria-selected={!signup} onClick={() => go('login')}>Log in</button>
        <button type="button" role="tab" aria-selected={signup} onClick={() => go('signup')}>Create account</button>
      </div>
      {notice && <p className="okbox" role="status"><Icon name="checkcircle" size={14} />{notice}</p>}
      <div className="field"><label htmlFor="acc-email">Email</label><input id="acc-email" className="in" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} autoFocus /></div>
      <div className="field"><label htmlFor="acc-pw">Password</label><input id="acc-pw" className="in" type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} />
        {signup && <span className="minfo" style={{ margin: 0 }}>At least 8 characters.</span>}</div>
      {err}
      <div className="row-actions">
        <button className="btn primary" type="submit" disabled={busy || !email.trim() || !password}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
      </div>
    </form>
  );
}

export function AccountDialog() {
  const { config, controller, state } = useSync();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e instanceof AuthError || e instanceof Error ? e.message : 'Something went wrong'); } finally { setBusy(false); } };

  let body: React.ReactNode;
  if (config.status === 'off') body = (
    <>
      <p><b>Sync is off.</b> Everything is stored on this device only, and nothing is sent anywhere.</p>
      <p>To sync between devices, put your backend's settings in the <code>.env</code> file at the root of the project (for Supabase: <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>) and restart. <code>.env.example</code> lists every setting.</p>
    </>);
  else if (config.status === 'invalid') body = <p role="alert"><Icon name="alert" size={14} /> {config.problem}</p>;
  else if (!state || !controller) body = <p>Starting…</p>;
  else if (state.phase === 'signed-out' || state.phase === 'starting') body = <SignIn controller={controller} pending={state.status.pending} />;
  else if (state.phase === 'needs-choice') {
    const other = state.choice?.reason === 'other-account';
    body = (
      <>
        <p>{other ? <>This device holds data from <b>another account</b>.</> : <>You already have projects on this device.</>} Signed in as <b>{state.user?.email ?? 'your account'}</b>. Nothing has been uploaded yet. What should happen to the data on this device?</p>
        {other && <p className="errtxt"><Icon name="alert" size={14} />Merging would copy the other account’s projects into this one. “Replace” is almost always what you want.</p>}
        {error && <p className="errtxt" role="alert"><Icon name="alert" size={14} />{error}</p>}
        <div className="choices">
          <button className="btn" disabled={busy} onClick={() => void run(() => controller.adopt('merge'))}><b>Merge</b><span>Keep what is here and what is in the cloud. If the same item exists in both, the newer one wins.</span></button>
          <button className="btn" disabled={busy} onClick={() => void run(() => controller.adopt('replace'))}><b>Replace this device</b><span>Delete what is on this device and use the cloud copy.</span></button>
        </div>
        <p><button className="btn ghost" disabled={busy} onClick={() => void run(() => controller.signOut())}>Cancel and sign out</button></p>
      </>);
  } else {
    const st = state.status, d = describe(state, true);
    body = (
      <>
        <p>Signed in as <b>{state.user?.email ?? state.user?.userId}</b>.</p>
        <dl className="kv">
          <dt>Status</dt><dd className={`tone-${d.tone}`}>{d.label}</dd>
          <dt>Last synced</dt><dd>{when(st.lastSyncAt)}</dd>
          <dt>Waiting to upload</dt><dd>{st.pending}</dd>
          {st.rejected > 0 && <><dt>Refused by the server</dt><dd>{st.rejected} item{st.rejected === 1 ? '' : 's'} could not be saved to the cloud (they stay on this device).</dd></>}
          {st.error && <><dt>Last problem</dt><dd>{st.error}</dd></>}
        </dl>
        {error && <p className="errtxt" role="alert"><Icon name="alert" size={14} />{error}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" disabled={busy || st.state === 'syncing'} onClick={() => void run(() => controller.syncNow())}><Icon name="refresh" size={14} />Sync now</button>
          {st.rejected > 0 && <button className="btn" disabled={busy || st.state === 'syncing'} onClick={() => void run(() => controller.retryRejected())}>Retry the {st.rejected} refused</button>}
          <button className="btn" disabled={busy} onClick={() => void run(() => controller.signOut())}>Sign out</button>
        </div>
      </>);
  }
  return <Frame title="Account & sync" onClose={close}>{body}<YourData /></Frame>;
}
