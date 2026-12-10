import { useEffect, useRef, useState } from 'react';
import { addDays, burnup, dayDiff, metrics, paceEstimate, sections, type Project, type Task } from '@pace/core';
import { tick } from './actions';
import { usePace } from './context';
import { fmt, fmtY, pct, rel, today } from './format';
import { Icon, Ring } from './icons';
import { gotoTask } from './actions';
import { StatusBanner } from './Shell';
import { openProject, ui } from './ui';

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(560);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const set = () => setW(Math.max(el.clientWidth, 300));
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function Burnup({ project }: { project: Project }) {
  const pace = usePace();
  const ws = pace.workspace;
  const now = today();
  const [host, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [range, setRange] = useState<'all' | 30 | 7>('all');
  const b = burnup(ws, project.id, now, range === 'all' ? {} : { days: range });
  if (b.days < 1) return <p style={{ color: 'var(--ink-2)' }}>Not enough history yet.</p>;
  const H = 250, m = { l: 34, r: 78, t: 12, b: 28 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
  const yMax = Math.max(5, Math.ceil(Math.max(...b.scope) * 1.12 / 5) * 5);
  const x = (i: number) => m.l + (iw * i) / b.days, y = (v: number) => m.t + ih * (1 - v / yMax);
  const path = (a: number[]) => { let d = `M${x(0).toFixed(1)} ${y(a[0]!).toFixed(1)}`; for (let i = 1; i <= b.days; i++) if (a[i] !== a[i - 1]) d += ` H${x(i).toFixed(1)} V${y(a[i]!).toFixed(1)}`; return `${d} H${x(b.days).toFixed(1)}`; };
  const sN = b.scope[b.days]!, dN = b.done[b.days]!, close = Math.abs(y(sN) - y(dN)) < 16;
  const ticks: number[] = []; for (let v = 0; v <= yMax; v += yMax > 60 ? 20 : 10) ticks.push(v);
  const step = b.days <= 14 ? 2 : b.days <= 90 ? 7 : 30;          // tick spacing suited to the range
  const xs: number[] = []; for (let i = 0; i <= b.days; i += step) if (i === 0 || b.days - i >= Math.min(8, step)) xs.push(i);
  const mt = metrics(ws, project.id, now), paceInfo = paceEstimate(mt, burnup(ws, project.id, now).days, now);   // history = the whole project, not the visible range
  const hv = hover === null ? null : { i: hover, date: addDays(b.start, hover) };
  const rows: number[] = []; for (let i = 0; i < b.days; i += step) rows.push(i); rows.push(b.days);
  return (
    <>
      <div className="range" role="group" aria-label="Date range">
        {([['All time', 'all'], ['30 days', 30], ['7 days', 7]] as const).map(([label, v]) => <button key={label} aria-pressed={range === v} onClick={() => { setRange(v); setHover(null); }}>{label}</button>)}
      </div>
      <div className="legend"><span><i style={{ background: 'var(--s1)' }} />Done</span><span><i style={{ background: 'var(--s2)' }} />Total scope</span></div>
      <div className="chart" ref={host} tabIndex={0} role="group" aria-label="Burn-up chart. Use the left and right arrow keys to read each day; Page Up and Page Down jump a week."
        onFocus={() => setHover(h => h ?? b.days)} onBlur={() => setHover(null)}
        onKeyDown={e => {
          const go = (d: number) => { e.preventDefault(); setHover(h => Math.max(0, Math.min(b.days, (h ?? b.days) + d))); };
          if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1);
          else if (e.key === 'PageUp') go(-7); else if (e.key === 'PageDown') go(7);
          else if (e.key === 'Home') go(-b.days); else if (e.key === 'End') go(b.days);
          else if (e.key === 'Escape') { setHover(null); (e.currentTarget as HTMLElement).blur(); }
        }}>
        <div className="sr-only" aria-live="polite">{hv ? `${fmtY(hv.date)}: ${b.done[hv.i]} of ${b.scope[hv.i]} tasks done, ${b.scope[hv.i]! - b.done[hv.i]!} remaining` : ''}</div>
        <svg width={W} height={H} role="img" aria-label={`Burn-up chart. On ${fmt(now)}, ${dN} of ${sN} tasks are done. Scope went from ${b.scope[0]} to ${sN} tasks since ${fmt(b.start)}.`}>
          {ticks.map(v => <g key={v}><line className={v ? 'gl' : 'axl'} x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} /><text className="tk" x={m.l - 8} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
          {xs.map(i => <text key={i} className="tk" x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : 'middle'}>{fmt(addDays(b.start, i))}</text>)}
          <text className="tk" x={x(b.days)} y={H - 8} textAnchor="end">{fmt(now)}</text>
          <path className="ln s2" d={path(b.scope)} /><path className="ln s1" d={path(b.done)} />
          {hv && <><line className="cross" x1={x(hv.i)} x2={x(hv.i)} y1={m.t} y2={m.t + ih} /><circle className="dot s1" r={5} cx={x(hv.i)} cy={y(b.done[hv.i]!)} /><circle className="dot s2" r={5} cx={x(hv.i)} cy={y(b.scope[hv.i]!)} /></>}
          <circle className="dot s2" cx={x(b.days)} cy={y(sN)} r={5} /><circle className="dot s1" cx={x(b.days)} cy={y(dN)} r={5} />
          {!close && <text className="lbl-end" x={x(b.days) + 12} y={y(sN) + 4}>Scope {sN}</text>}<text className="lbl-end" x={x(b.days) + 12} y={y(dN) + 4}>Done {dN}</text>
          <rect x={m.l} y={m.t} width={iw} height={ih} fill="transparent" onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(b.days, Math.round(((e.clientX - r.left) / r.width) * b.days)))); }} onMouseLeave={() => setHover(null)} />
        </svg>
        {hv && <div className="tip" style={{ top: m.t + 6, left: Math.min(x(hv.i) + 14, W - 150) }}><b>{fmtY(hv.date)}</b><br /><i style={{ background: 'var(--s1)' }} />Done {b.done[hv.i]}<br /><i style={{ background: 'var(--s2)' }} />Scope {b.scope[hv.i]}<br />Remaining {b.scope[hv.i]! - b.done[hv.i]!}</div>}
      </div>
      {paceInfo && <p className="pace">At the last-4-week pace ({paceInfo.perWeek.toFixed(1)} tasks a week) this finishes around {fmtY(paceInfo.finish)}{project.dueDate ? `; it is due ${fmtY(project.dueDate)}` : ''}. An estimate, not a promise.</p>}
      <details className="tbl"><summary>View as table</summary>
        <table><thead><tr><th>Date</th><th>Done</th><th>Scope</th><th>Remaining</th></tr></thead>
          <tbody>{rows.map(i => <tr key={i}><td>{fmtY(addDays(b.start, i))}</td><td>{b.done[i]}</td><td>{b.scope[i]}</td><td>{b.scope[i]! - b.done[i]!}</td></tr>)}</tbody></table></details>
    </>
  );
}

function DueChip({ task, now }: { task: Task; now: string }) {
  if (!task.dueDate) return null;
  const n = dayDiff(now, task.dueDate);
  if (n < 0) return <span className="chip over"><Icon name="alert" size={12} />Overdue {-n}d</span>;
  if (n <= 7) return <span className="chip soon"><Icon name="clock" size={12} />{fmt(task.dueDate)} · {n === 0 ? 'today' : `${n}d`}</span>;
  return <span className="chip">{fmt(task.dueDate)}</span>;
}

export function Dashboard({ project }: { project: Project }) {
  const pace = usePace();
  const ws = pace.workspace;
  const now = today();
  const c = ws.projectCounts(project.id);
  if (!c.total) return <div className="empty"><Icon name="chart" size={36} /><h2>Nothing to track yet</h2><p>Add tasks in the outline and this dashboard fills in by itself.</p><div className="acts"><button className="btn primary" onClick={() => ui.set({ view: 'outline' })}>Open outline</button></div></div>;
  const m = metrics(ws, project.id, now), p = pct(c.done, c.total), left = project.dueDate ? dayDiff(now, project.dueDate) : null;
  const secs = sections(ws, project.id);
  const item = (t: Task, sub: string) => (
    <div className="li" key={t.id}>
      <button className={`check ${t.done ? 'on' : ''}`} role="checkbox" aria-checked={t.done} aria-label={`Done: ${t.title}`} onClick={() => tick(pace, t.id)}><Icon name="check" size={14} className="tick" /></button>
      <button className="tx" style={{ textAlign: 'left' }} onClick={() => gotoTask(pace, t.id)}><b>{t.title}</b><small>{sub}</small></button><DueChip task={t} now={now} />
    </div>
  );
  return (
    <>
      <StatusBanner project={project} />
      <div className="ph" style={{ marginBottom: 16 }}><h1>{project.name}</h1>{project.shortDescription && <p className="short">{project.shortDescription}</p>}</div>
      <div className="dash">
        <section className="card c-hero" aria-label="Overall progress">
          <div className="hero"><Ring value={c.done / c.total} size={176} stroke={14} /><span className="big">{p}%</span></div>
          <div className="hero-sub">{c.done} of {c.total} tasks done</div>
          <div className="hero-sub2">{left === null ? 'No due date' : left >= 0 ? `Due ${fmtY(project.dueDate!)} · ${left} days left` : `Was due ${fmtY(project.dueDate!)}`}</div>
        </section>
        <div className="stack c-right">
          <section className="card c-strip" aria-label="Status"><h2>Status</h2>
            <div className="stats4">
              <div className="stat"><b>{c.done}</b><span>Done</span></div><div className="stat"><b>{c.total - c.done}</b><span>Remaining</span></div>
              <button className="stat over" disabled={!m.overdue.length} onClick={() => m.overdue[0] && gotoTask(pace, m.overdue[0].id)}><b>{m.overdue.length}</b><span><Icon name="alert" size={13} />Overdue</span></button>
              <button className="stat soon" disabled={!m.dueSoon.length} onClick={() => m.dueSoon[0] && gotoTask(pace, m.dueSoon[0].id)}><b>{m.dueSoon.length}</b><span><Icon name="clock" size={13} />Due in 7 days</span></button>
            </div></section>
          <section className="card c-sections"><h2>Progress by section</h2>
            {secs.map(s => <button key={s.id} className="secrow" aria-label={`${s.title}: ${s.done} of ${s.total} done`} onClick={() => (s.kind === 'project' ? openProject(s.id, 'dashboard') : ui.set({ view: 'outline', focusId: s.id, selectedId: null }))}>
              <span className="n">{s.title}</span><span className="bar" aria-hidden="true"><i style={{ width: `${pct(s.done, s.total)}%` }} /></span><span className="count">{s.done}/{s.total}</span></button>)}</section>
        </div>
        <section className="card c-burn"><h2>Burn-up</h2><Burnup project={project} /></section>
        <div className="stack c-side">
          <section className="card c-next"><h2>Up next</h2>{m.upNext.slice(0, 5).map(x => item(x.task, x.section.title))}{!m.upNext.length && <p style={{ color: 'var(--ink-2)' }}>Everything is done.</p>}</section>
          <section className="card c-recent"><h2>Recently completed</h2>
            {m.recent.map(x => <div className="li hov" key={x.task.id}><span className="check on" aria-hidden="true"><Icon name="check" size={14} className="tick" /></span><span className="tx"><b>{x.task.title}</b><small>{x.section.title}</small></span><span className="when">{rel(x.task.completedAt!, now)}</span></div>)}
            {!m.recent.length && <p style={{ color: 'var(--ink-2)' }}>Nothing ticked yet.</p>}</section>
        </div>
      </div>
    </>
  );
}
