import { metrics } from '@pace/core';
import sampleJson from '../../../schema/sample-project.json?raw';
import { dayDiff } from '@pace/core';
import { projectColor } from './colors';
import { usePace } from './context';
import { PriorityMark } from './marks';
import { fmtY, pct, today } from './format';
import { Icon, Ring } from './icons';
import { backupDue, backupNow, daysSince, noteDataExists, readBackupState, snoozeBackup } from './backup';
import { openProject, toast, ui, useUI } from './ui';
import { useState } from 'react';
import { sections } from '@pace/core';

export function Home() {
  const pace = usePace();
  const ws = pace.workspace;
  const showArchived = useUI(s => s.showArchived);
  const allTops = ws.subprojects(null);
  const archived = allTops.filter(p => p.status === 'archived');
  const tops = showArchived ? allTops : allTops.filter(p => p.status !== 'archived');
  const now = today();
  if (!allTops.length) return (
    <div className="empty"><Icon name="outline" size={36} /><h2>Plan something</h2>
      <p>A project is a tree of tasks. Tick them off and every branch shows its own progress.</p>
      <div className="acts"><button className="btn primary" onClick={() => ui.set({ modal: { kind: 'new', parentId: null } })}><Icon name="plus" size={14} />New project</button>
        <button className="btn" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" size={14} />Import JSON</button>
        <button className="btn" onClick={() => { const r = pace.importJson(sampleJson); if (r.ok) { openProject(r.rootProjectIds[0]!); toast('Loaded the sample project', true); } }}>Try a sample</button></div>
      <p style={{ fontSize: 12.5 }}>Tip: drop a .json file anywhere on this window.</p></div>
  );
  noteDataExists(Date.now());
  let overdue = 0, week = 0;
  for (const p of tops.filter(p => p.status !== 'archived')) {
    overdue += metrics(ws, p.id, now).overdue.length;
    const stack = [p.id];
    while (stack.length) { const id = stack.pop()!; for (const s of ws.subprojects(id)) stack.push(s.id); for (const r of ws.rootTasks(id)) for (const l of ws.leavesOf(r.id)) if (l.done && l.completedAt && dayDiff(l.completedAt, now) <= 6 && dayDiff(l.completedAt, now) >= 0) week++; }
  }
  const nsub = (id: string): number => ws.subprojects(id).reduce((n, s) => n + 1 + nsub(s.id), 0);
  return (
    <>
      <BackupNudge />
      <div className="home-head"><h1>Projects</h1>
        <div className="hstats"><div className="stat"><b>{tops.filter(p => p.status === 'active').length}</b><span>Active projects</span></div><div className="stat"><b>{week}</b><span>Tasks done this week</span></div><div className="stat over"><b>{overdue}</b><span><Icon name="alert" size={13} />Overdue</span></div></div></div>
      {archived.length > 0 && <p><button className="btn ghost" onClick={() => ui.set({ showArchived: !showArchived })}>{showArchived ? 'Hide' : 'Show'} {archived.length} archived project{archived.length === 1 ? '' : 's'}</button></p>}
      <div className="pgrid">
        {tops.map(p => { const c = ws.projectCounts(p.id), n = nsub(p.id); return (
          <button key={p.id} className="pcard" onClick={() => openProject(p.id)}>
            <div className="top"><div className="ringwrap"><Ring value={c.total ? c.done / c.total : 0} size={60} stroke={6} /><span className="lab">{c.total ? `${pct(c.done, c.total)}%` : '–'}</span></div>
              <div><h2><span className="pdot" style={{ background: projectColor(pace, p.id) }} />{p.name}<PriorityMark level={p.priority} />{p.status !== 'active' && <span className="stat-tag">{p.status}</span>}</h2><p className="sd">{p.shortDescription || ' '}</p></div></div>
            <div className="strip" aria-hidden="true">{sections(ws, p.id).map(s => <i key={s.id} style={{ flex: s.total || 1 }}><b style={{ display: 'block', width: `${pct(s.done, s.total)}%` }} /></i>)}</div>
            <div className="pfoot"><span>{c.done} of {c.total} tasks{n ? ` · ${n} subproject${n === 1 ? '' : 's'}` : ''}</span><span>{p.dueDate ? `Due ${fmtY(p.dueDate)}` : 'No due date'}</span></div>
          </button>); })}
        <button className="pcard new" onClick={() => ui.set({ modal: { kind: 'new', parentId: null } })}><Icon name="plus" size={22} /><b style={{ color: 'var(--ink)' }}>New project</b><span style={{ fontSize: 13 }}>or drop a JSON file to import</span></button>
      </div>
    </>
  );
}

/** "It has been a while since your last backup." Dismissible for a week. */
function BackupNudge() {
  const pace = usePace();
  const [, rerender] = useState(0);
  const now = Date.now(), st = readBackupState();
  if (!backupDue(st, now, pace.projectList().length > 0)) return null;
  const d = daysSince(st, now);
  return (
    <div className="banner" role="status" style={{ maxWidth: 1100 }}>
      {d === null ? 'You have not backed up your projects yet.' : `It has been ${d} days since your last backup.`}
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
        <button className="btn" onClick={() => { void backupNow(pace).then(() => rerender(n => n + 1)); }}>Back up now</button>
        <button className="btn ghost" onClick={() => { snoozeBackup(Date.now()); rerender(n => n + 1); }}>Remind me in a week</button>
      </span>
    </div>
  );
}
