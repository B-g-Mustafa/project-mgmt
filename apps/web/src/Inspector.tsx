import type { Priority } from '@tally/core';
import { removeTask, safe } from './actions';
import { useTally } from './context';
import { fmt, pct } from './format';
import { Icon, PrioIcon, Ring } from './icons';
import { visibleRows } from './rows';
import { ui, useUI } from './ui';

export function Inspector() {
  const tally = useTally();
  const ws = tally.workspace;
  const id = useUI(s => s.selectedId), focusId = useUI(s => s.focusId), query = useUI(s => s.query);
  const t = id ? ws.getTask(id) : undefined;
  if (!t) return <div className="noinsp"><Icon name="inspector" size={28} /><p>Select a task to see and edit its details.</p></div>;
  const project = ws.getProject(t.projectId)!;
  const crumbs = [project.name, ...ws.ancestors(t.id).reverse().map(a => a.title)];
  const counts = ws.taskCounts(t.id);
  const kids = ws.childTasks(t.id);
  const edit = (patch: Parameters<typeof tally.updateTask>[1], key: string) => safe(() => { tally.updateTask(t.id, patch, key); return true; });
  const k = t.id;   // text inputs are uncontrolled and remount only when THEIR value or the selection changes (so undo shows up, typing is never interrupted)
  const blurTitle = (e: React.FocusEvent<HTMLInputElement>) => { const v = e.currentTarget.value.trim(); if (!v) { e.currentTarget.value = t.title; return; } if (v !== t.title && !edit({ title: v }, 'title')) e.currentTarget.value = t.title; };
  return (
    <>
      <div className="crumbs">{crumbs.map((c, i) => <span key={i}>{i > 0 && <span>› </span>}{c}</span>)}</div>
      <div className="field"><label className="vh" htmlFor="f-title">Title</label><input key={`${k}:${t.title}`} id="f-title" className="in big" defaultValue={t.title} maxLength={200} onBlur={blurTitle} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></div>
      <div className="field"><label htmlFor="f-sd">Short description <span className="hint">one line</span></label><input key={`${k}:${t.shortDescription}`} id="f-sd" className="in" defaultValue={t.shortDescription} maxLength={200} placeholder="Shown under the title" onBlur={e => { if (e.currentTarget.value !== t.shortDescription) edit({ shortDescription: e.currentTarget.value }, 'sd'); }} /></div>
      <div className="field"><label htmlFor="f-d">Description <span className="hint">Markdown</span></label><textarea key={`${k}:${t.description}`} id="f-d" className="in" rows={6} defaultValue={t.description} maxLength={10000} placeholder="Details, links, acceptance criteria…" onBlur={e => { if (e.currentTarget.value !== t.description) edit({ description: e.currentTarget.value }, 'd'); }} /></div>
      <div className="row2">
        <div className="field"><label htmlFor="f-due">Due date</label><input id="f-due" className="in" type="date" value={t.dueDate ?? ''} onChange={e => edit({ dueDate: e.currentTarget.value || null }, 'due')} /></div>
        <div className="field"><span className="lbl" id="prl">Priority</span>
          <div className="seg2" role="group" aria-labelledby="prl">
            {([0, 1, 2, 3] as Priority[]).map(p => <button key={p} aria-pressed={t.priority === p} aria-label={['none', 'low', 'medium', 'high'][p]} title={['none', 'low', 'medium', 'high'][p]} onClick={() => edit({ priority: p }, 'prio')}>{p === 0 ? '–' : <PrioIcon level={p} />}</button>)}
          </div></div>
      </div>
      <div className="field"><label htmlFor="f-tag">Tags</label>
        <div className="tagbox">
          {t.tags.map(g => <span key={g} className="chip">#{g}<button aria-label={`Remove tag ${g}`} onClick={() => edit({ tags: t.tags.filter(x => x !== g) }, 'tags')}><Icon name="x" size={11} /></button></span>)}
          <input key={k + 'e'} id="f-tag" placeholder="Add tag, press Enter" maxLength={40} onKeyDown={e => { if (e.key === 'Enter' && e.currentTarget.value.trim()) { e.preventDefault(); const v = e.currentTarget.value.trim().replace(/^#/, ''); e.currentTarget.value = ''; if (!t.tags.includes(v)) edit({ tags: [...t.tags, v] }, 'tags'); } }} />
        </div></div>
      {kids.length > 0 && (
        <div className="field"><span className="lbl">Progress</span>
          <div className="pbar"><span className="pct">{pct(counts.done, counts.total)}%</span><div className="bar" role="progressbar" aria-label="Progress" aria-valuenow={pct(counts.done, counts.total)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct(counts.done, counts.total)}%` }} /></div><span className="count">{counts.done} of {counts.total}</span></div>
          <ul className="kids">{kids.map(c => { const cc = ws.taskCounts(c.id), complete = cc.done === cc.total; return (
            <li key={c.id}><button onClick={() => ui.set({ selectedId: c.id })}>
              <span className={`check ${complete ? 'on' : ''} ${ws.isBranch(c.id) ? 'branch' : ''}`} style={{ pointerEvents: 'none' }}>{ws.isBranch(c.id) && !complete && <Ring value={cc.done / cc.total} size={20} stroke={2.6} />}<Icon name="check" size={14} className="tick" /></span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span><span className="count">{cc.done}/{cc.total}</span></button></li>); })}</ul></div>)}
      <div className="minfo">Created {fmt(t.createdAt)}{t.done && t.completedAt ? ` · Completed ${fmt(t.completedAt)}` : ''}</div>
      <div className="iactions">
        <button className="btn" onClick={() => ui.set({ draft: { projectId: t.projectId, parentId: t.id, afterId: kids.at(-1)?.id ?? null }, editingId: null })}><Icon name="plus" size={14} />Add subtask<span className="kbd" style={{ marginLeft: 'auto' }}>⌥↵</span></button>
        <button className="btn" onClick={() => ui.set({ focusId: t.id, selectedId: null })}><Icon name="zoom" size={14} />Focus on this task<span className="kbd" style={{ marginLeft: 'auto' }}>⌘→</span></button>
        <button className="btn danger" onClick={() => removeTask(tally, t.id, visibleRows(ws, t.projectId, focusId, query).map(r => r.task.id))}><Icon name="trash" size={14} />Delete{kids.length ? ` with ${counts.total} tasks` : ''}<span className="kbd" style={{ marginLeft: 'auto' }}>⌫</span></button>
      </div>
    </>
  );
}
