import { useEffect, useState } from 'react';
import { AuthError } from '@tally/sync';
import { Icon } from './icons';
import { Frame, close } from './Modals';
import { backupNow, daysSince, readBackupState } from './backup';
import { useTally } from './context';
import { useSync } from './sync/context';
import { ui } from './ui';
import type { SyncState } from '@tally/store';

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

export function SyncPill() {
  const { config, state } = useSync();
  if (config.status !== 'ready') return null;
  const d = describe(state, true);
  return <button className={`syncpill tone-${d.tone}`} aria-label={`Sync status: ${d.label}. Open account and sync.`} onClick={() => ui.set({ modal: { kind: 'account' } })}><Icon name="cloud" size={14} /><span className="txt">{d.label}</span></button>;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');

function YourData() {
  const tally = useTally();
  const has = tally.projectList().length > 0, d = daysSince(readBackupState(), Date.now());
  return (
    <section aria-labelledby="yd" style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
      <h3 id="yd" style={{ margin: '0 0 6px', fontSize: 14 }}>Your data</h3>
      <p className="minfo" style={{ marginTop: 0 }}>{d === null ? 'You have not made a backup yet.' : d === 0 ? 'Last backup: today.' : `Last backup: ${d} day${d === 1 ? '' : 's'} ago.`} A backup is one file with every project; keep it somewhere safe. Syncing is not a backup: a deletion syncs too.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn" disabled={!has} onClick={() => { void backupNow(tally).then(() => ui.set({ modal: { kind: 'account' } })); }}><Icon name="download" size={14} />Back up everything</button>
        <button className="btn" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" size={14} />Restore from a backup…</button>
      </div>
    </section>
  );
}

export function AccountDialog() {
  const { config, controller, state } = useSync();
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e instanceof AuthError || e instanceof Error ? e.message : 'Something went wrong'); } finally { setBusy(false); } };
  useEffect(() => { if (state?.phase === 'ready') { setSent(null); setCode(''); } }, [state?.phase]);

  let body: React.ReactNode;
  if (config.status === 'off') body = (
    <>
      <p><b>Sync is off.</b> Everything is stored on this device only, and nothing is sent anywhere.</p>
      <p>To sync between devices, put your backend's settings in the <code>.env</code> file at the root of the project (for Supabase: <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>) and restart. <code>.env.example</code> lists every setting.</p>
    </>);
  else if (config.status === 'invalid') body = <p role="alert"><Icon name="alert" size={14} /> {config.problem}</p>;
  else if (!state || !controller) body = <p>Starting…</p>;
  else if (state.phase === 'signed-out' || state.phase === 'starting') body = sent === null ? (
    <form onSubmit={e => { e.preventDefault(); void run(async () => { await controller.sendCode(email); setSent(email.trim()); }); }}>
      <p>Sign in to keep your projects in step across your devices. We email you a one-time code; there is no password.</p>
      {state.status.pending > 0 && <p className="minfo">{state.status.pending} change{state.status.pending === 1 ? '' : 's'} made on this device will upload after you sign in.</p>}
      <div className="field"><label htmlFor="acc-email">Email</label><input id="acc-email" className="in" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} autoFocus /></div>
      {error && <p className="errtxt" role="alert"><Icon name="alert" size={14} />{error}</p>}
      <button className="btn primary" type="submit" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Email me a code'}</button>
    </form>
  ) : (
    <form onSubmit={e => { e.preventDefault(); void run(() => controller.verifyCode(sent, code)); }}>
      <p>We emailed a code to <b>{sent}</b>. Enter it here, or just click the link in that email.</p>
      <div className="field"><label htmlFor="acc-code">Code</label><input id="acc-code" className="in" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} autoFocus /></div>
      {error && <p className="errtxt" role="alert"><Icon name="alert" size={14} />{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn primary" type="submit" disabled={busy || code.trim().length < 4}>{busy ? 'Checking…' : 'Sign in'}</button>
        <button className="btn" type="button" disabled={busy} onClick={() => void run(() => controller.sendCode(sent))}>Send a new code</button>
        <button className="btn ghost" type="button" onClick={() => { setSent(null); setCode(''); setError(null); }}>Use another email</button>
      </div>
    </form>
  );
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
          <button className="btn" disabled={busy} onClick={() => void run(() => controller.signOut())}>Sign out</button>
        </div>
      </>);
  }
  return <Frame title="Account & sync" onClose={close}>{body}<YourData /></Frame>;
}
