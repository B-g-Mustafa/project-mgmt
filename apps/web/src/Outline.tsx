import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Project, Task } from '@pace/core';
import { dayDiff } from '@pace/core';
import { canDrop, dropTask, safe, tick, type DropZone } from './actions';
import { projectColor } from './colors';
import { usePace } from './context';
import { PriorityMark } from './marks';
import { fmt, md, pct, today } from './format';
import { Icon, PrioIcon, Ring } from './icons';
import { filtersActive, splitMatches, visibleRows, type Row } from './rows';
import { clearFilters, openProject, ui, useUI, type Draft } from './ui';
import { StatusBanner } from './Shell';
import { useVirtual, VIRTUAL_THRESHOLD, type VItem } from './virtual';

function ProgressLine({ done, total, label }: { done: number; total: number; label: string }) {
  const p = pct(done, total);
  return (
    <div className="pbar">
      <span className="pct">{total ? `${p}%` : '–'}</span>
      <div className="bar" role="progressbar" aria-label={`${label} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p}><i style={{ width: `${p}%` }} /></div>
      <span className="count">{total ? `${done} of ${total} tasks` : 'No tasks yet'}</span>
    </div>
  );
}

function Header({ project }: { project: Project }) {
  const pace = usePace();
  const ws = pace.workspace;
  const focusId = useUI(s => s.focusId);
  const focus = focusId ? ws.getTask(focusId) : undefined;
  const c = ws.projectCounts(project.id);
  if (focus) {
    const path = [...ws.ancestors(focus.id).reverse(), focus];
    const fc = ws.taskCounts(focus.id);
    return (
      <div className="ph">
        <div className="crumbs">
          <button onClick={() => ui.set({ focusId: null })}>{project.name}</button>
          {path.slice(0, -1).map(a => <span key={a.id}><span>›</span><button onClick={() => ui.set({ focusId: a.id })}>{a.title}</button></span>)}
        </div>
        <h1>{focus.title}</h1>
        {focus.shortDescription && <p className="short">{focus.shortDescription}</p>}
        <ProgressLine done={fc.done} total={fc.total} label={focus.title} />
      </div>
    );
  }
  return (
    <div className="ph">
      <h1>{project.name} <button className="btn ghost sq" style={{ verticalAlign: 'middle' }} aria-label="Edit project" title="Edit project" onClick={() => ui.set({ modal: { kind: 'edit', id: project.id } })}><Icon name="edit" size={14} /></button></h1>
      {project.shortDescription && <p className="short">{project.shortDescription}</p>}
      {project.longDescription && <details className="about"><summary>About this project</summary><div className="md" dangerouslySetInnerHTML={{ __html: md(project.longDescription) }} /></details>}
      <ProgressLine done={c.done} total={c.total} label={project.name} />
    </div>
  );
}

function Subprojects({ project }: { project: Project }) {
  const pace = usePace(), ws = pace.workspace;
  const kids = ws.subprojects(project.id);
  if (!kids.length) return null;
  return (
    <>
      <div className="subs">
        <div className="subs-h">Subprojects</div>
        {kids.map(c => { const k = ws.projectCounts(c.id); return (
          <button key={c.id} className="subrow" onClick={() => openProject(c.id)}>
            <span className="pdot" style={{ background: projectColor(pace, c.id) }} /><span className="n">{c.name}<PriorityMark level={c.priority} /></span>
            <span className="bar" aria-hidden="true"><i style={{ width: `${pct(k.done, k.total)}%` }} /></span>
            <span className="count">{k.done}/{k.total}</span><span className="count dd">{c.dueDate ? fmt(c.dueDate) : ''}</span>
          </button>
        ); })}
      </div>
      {ws.rootTasks(project.id).length > 0 && <div className="subs-h" style={{ margin: '4px 0 6px' }}>Tasks in this project</div>}
    </>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  return <>{splitMatches(text, query).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i} style={{ display: 'contents' }}>{p.text}</span>))}</>;
}

function DueChip({ task, complete }: { task: Task; complete: boolean }) {
  if (!task.dueDate) return null;
  const n = dayDiff(today(), task.dueDate);
  if (!complete && n < 0) return <span className="chip over"><Icon name="alert" size={12} />Overdue {-n}d</span>;
  if (!complete && n <= 7) return <span className="chip soon"><Icon name="clock" size={12} />{fmt(task.dueDate)} · {n === 0 ? 'today' : `${n}d`}</span>;
  return <span className="chip">{fmt(task.dueDate)}</span>;
}

function TitleInput({ initial, placeholder, onKeyDown, onBlur, label }: { initial: string; placeholder?: string; label: string; onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>, value: string) => void; onBlur: (value: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { const i = ref.current; if (i && document.activeElement !== i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
  return <input ref={ref} className="title-input" defaultValue={initial} placeholder={placeholder} aria-label={label} maxLength={200} onKeyDown={e => onKeyDown(e, e.currentTarget.value)} onBlur={e => onBlur(e.currentTarget.value)} />;
}

function TaskRow({ row, selected, editing }: { row: Row; selected: boolean; editing: boolean }) {
  const pace = usePace();
  const { task: t, depth, counts, branch } = row;
  const complete = counts.total > 0 && counts.done === counts.total;
  const done = branch ? complete : t.done;
  const query = useUI(s => s.query);
  const focusId = useUI(s => s.focusId);
  const dropZone = useUI(s => (s.dropOver === t.id ? s.dropZone : null));
  const dragging = useUI(s => s.dragId === t.id);

  // ── drag and drop: the grip is the drag handle; the whole row is the drop target ──
  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const dragId = ui.get().dragId;
    if (!dragId || !canDrop(pace, dragId, t.id)) { if (ui.get().dropOver === t.id) ui.set({ dropOver: null, dropZone: null }); return; }
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const y = r.height ? (e.clientY - r.top) / r.height : 0.5;
    const zone: DropZone = y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'inside';
    if (ui.get().dropOver !== t.id || ui.get().dropZone !== zone) ui.set({ dropOver: t.id, dropZone: zone });
  };
  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const { dragId, dropZone: zone } = ui.get();
    e.preventDefault();
    ui.set({ dragId: null, dropOver: null, dropZone: null });
    if (dragId && zone) dropTask(pace, dragId, t.id, zone);
  };

  const commitTitle = (v: string): boolean => {
    const next = v.trim();
    if (!next || next === t.title) return true;
    return safe(() => { pace.updateTask(t.id, { title: next }); return true; }) ?? false;
  };
  const finish = () => ui.set({ editingId: null });
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, v: string) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (e.key === 'Enter' && mod) { e.preventDefault(); commitTitle(v); tick(pace, t.id); }
    else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); if (commitTitle(v)) ui.set({ editingId: null, draft: { projectId: t.projectId, parentId: t.id, afterId: pace.workspace.childTasks(t.id).at(-1)?.id ?? null } }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (commitTitle(v)) ui.set({ editingId: null, draft: { projectId: t.projectId, parentId: t.parentId, afterId: t.id } }); }
    else if (e.key === 'Tab') { e.preventDefault(); if (commitTitle(v)) safe(() => (e.shiftKey ? pace.outdent(t.id, focusId) : pace.indent(t.id))); }
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); safe(() => pace.move(t.id, e.key === 'ArrowUp' ? -1 : 1)); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const rows = visibleRows(pace.workspace, t.projectId, focusId, query), i = rows.findIndex(r => r.task.id === t.id), n = rows[i + (e.key === 'ArrowUp' ? -1 : 1)];
      if (commitTitle(v) && n) ui.set({ editingId: n.task.id, selectedId: n.task.id });
    }
  };

  return (
    <div className={`row ${selected ? 'sel' : ''} ${editing ? 'editing' : ''} ${done ? 'done' : ''} ${dragging ? 'dragging' : ''} ${dropZone ? `drop-${dropZone}` : ''}`} onDragOver={onDragOver} onDrop={onDrop} role="treeitem" aria-level={depth + 1} aria-expanded={branch ? !t.collapsed || !!query : undefined} aria-selected={selected} data-id={t.id}
      onClick={() => ui.set({ selectedId: t.id })} onDoubleClick={e => { if (!(e.target as HTMLElement).closest('button')) ui.set({ selectedId: t.id, editingId: t.id }); }}>
      <span className="handle" draggable title="Drag to reorder or nest (keyboard: ⌥↑ ⌥↓, Tab, ⇧Tab)"
        onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); const row = (e.currentTarget as HTMLElement).closest('.row'); if (row) e.dataTransfer.setDragImage?.(row, 16, 12); ui.set({ dragId: t.id, selectedId: t.id }); }}
        onDragEnd={() => ui.set({ dragId: null, dropOver: null, dropZone: null })}><Icon name="grip" size={14} /></span>
      <span className="guides" style={{ ['--d' as string]: Math.min(depth, 8) }} />
      {branch
        ? <button className="chev" aria-expanded={!t.collapsed} aria-label={`${t.collapsed ? 'Expand' : 'Collapse'} “${t.title}”`} onClick={e => { e.stopPropagation(); pace.setCollapsed(t.id, !t.collapsed); }}><Icon name="chevron" size={14} /></button>
        : <span className="chev none" />}
      {branch
        ? <button className={`check branch ${complete ? 'on' : ''}`} role="checkbox" aria-checked={complete ? true : counts.done ? 'mixed' : false} aria-label={`Mark all of “${t.title}” ${complete ? 'open' : 'done'}`} onClick={e => { e.stopPropagation(); ui.set({ selectedId: t.id }); tick(pace, t.id); }}>
          <Ring value={counts.total ? counts.done / counts.total : 0} size={20} stroke={2.6} /><Icon name="check" size={14} className="tick" /></button>
        : <button className={`check ${t.done ? 'on' : ''}`} role="checkbox" aria-checked={t.done} aria-label={`Done: ${t.title}`} onClick={e => { e.stopPropagation(); ui.set({ selectedId: t.id }); tick(pace, t.id); }}><Icon name="check" size={14} className="tick" /></button>}
      <div className="tt">
        {editing
          ? <TitleInput initial={t.title} label="Task title" onKeyDown={onKey} onBlur={v => { if (ui.get().editingId === t.id) { commitTitle(v); finish(); } }} />
          : <span className="title"><Highlight text={t.title} query={query} /></span>}
        {t.shortDescription && <span className="sdesc"><Highlight text={t.shortDescription} query={query} /></span>}
      </div>
      <div className="meta">
        {t.tags.slice(0, 2).map(g => <span key={g} className="tag">#{g}</span>)}
        <DueChip task={t} complete={done} />
        {branch && <span className="count" title={`${counts.done} of ${counts.total} tasks done`}>{counts.done}/{counts.total}</span>}
        {t.priority > 0 && <PrioIcon level={t.priority} />}
      </div>
    </div>
  );
}

function DraftRow({ draft, depth }: { draft: Draft; depth: number }) {
  const pace = usePace();
  const focusId = useUI(s => s.focusId);
  const create = (v: string): Task | undefined => {
    const title = v.trim(); if (!title) return undefined;
    return safe(() => pace.addTask({ projectId: draft.projectId, parentId: draft.parentId, afterId: draft.afterId, title }));
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, v: string) => {
    if (e.key === 'Escape') { e.preventDefault(); ui.set({ draft: null }); }
    else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); const t = create(v); if (t) { e.currentTarget.value = ''; ui.set({ selectedId: t.id, draft: { projectId: t.projectId, parentId: t.id, afterId: null } }); } }
    else if (e.key === 'Enter') { e.preventDefault(); const t = create(v); if (t) { e.currentTarget.value = ''; ui.set({ selectedId: t.id, draft: { projectId: t.projectId, parentId: t.parentId, afterId: t.id } }); } else ui.set({ draft: null }); }
    else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      if (draft.afterId) ui.set({ draft: { ...draft, parentId: draft.afterId, afterId: pace.workspace.childTasks(draft.afterId).at(-1)?.id ?? null } });   // become a child of the task above
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const parent = draft.parentId ? pace.workspace.getTask(draft.parentId) : undefined;
      if (parent && parent.id !== focusId) ui.set({ draft: { ...draft, parentId: parent.parentId, afterId: parent.id } });
    }
  };
  return (
    <div className="row editing draftrow" data-id="draft" role="treeitem" aria-level={depth + 1} aria-selected="false" style={{ paddingLeft: 0 }}>
      <span className="handle" /><span className="guides" style={{ ['--d' as string]: Math.min(depth, 8) }} /><span className="chev none" />
      <span className="check" aria-hidden="true" style={{ opacity: 0.5 }} />
      <div className="tt"><TitleInput initial="" label="New task title" placeholder="New task: Enter to add, Tab to nest, Esc to stop" onKeyDown={onKey}
        onBlur={v => { if (ui.get().draft) { const t = create(v); ui.set({ draft: null, ...(t ? { selectedId: t.id } : {}) }); } }} /></div>
    </div>
  );
}

export function Outline({ project }: { project: Project }) {
  const pace = usePace();
  const ws = pace.workspace;
  const focusId = useUI(s => s.focusId), query = useUI(s => s.query), selectedId = useUI(s => s.selectedId), editingId = useUI(s => s.editingId), draft = useUI(s => s.draft);
  const show = useUI(s => s.show), tag = useUI(s => s.tag), highOnly = useUI(s => s.highOnly);
  const filter = { show, tag, highOnly };
  const rows = visibleRows(ws, project.id, focusId, query, filter);
  const filtering = filtersActive(query, filter);
  const version = pace.getVersion();
  const topTags = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of ws.allTasks()) if (t.projectId === project.id) for (const g of t.tags) n.set(g, (n.get(g) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 8).map(x => x[0]);
  }, [version, project.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // where the draft row goes: after the last visible row of the sibling it follows (or right under its parent)
  let draftAt = -1, draftDepth = 0;
  if (draft && draft.projectId === project.id) {
    const rowOf = (id: string) => rows.findIndex(r => r.task.id === id);
    if (draft.afterId && rowOf(draft.afterId) >= 0) {
      const i = rowOf(draft.afterId), d = rows[i]!.depth; let j = i + 1;
      while (j < rows.length && rows[j]!.depth > d) j++;
      draftAt = j; draftDepth = d;
    } else if (draft.parentId && rowOf(draft.parentId) >= 0) { draftAt = rowOf(draft.parentId) + 1; draftDepth = rows[draftAt - 1]!.depth + 1; }
    else if (!draft.parentId || draft.parentId === focusId) { draftAt = 0; draftDepth = 0; }
  }
  const addAtEnd = () => {
    const sibs = focusId ? ws.childTasks(focusId) : ws.rootTasks(project.id);
    ui.set({ draft: { projectId: project.id, parentId: focusId, afterId: sibs.at(-1)?.id ?? null }, editingId: null });
  };
  // one flat keyed list, so the draft input keeps its typed text when Tab moves it
  const items: ReactNode[] = rows.map(r => <TaskRow key={r.task.id} row={r} selected={selectedId === r.task.id} editing={editingId === r.task.id} />);
  const meta: VItem[] = rows.map(r => ({ key: r.task.id, est: r.task.shortDescription ? 54 : 36 }));
  if (draft && draftAt >= 0) { items.splice(draftAt, 0, <DraftRow key="draft" draft={draft} depth={draftDepth} />); meta.splice(draftAt, 0, { key: 'draft', est: 36 }); }
  // long lists: mount only the rows near the viewport (see virtual.ts)
  const listRef = useRef<HTMLDivElement>(null);
  const virt = useVirtual(meta, meta.length > VIRTUAL_THRESHOLD, listRef);
  const focusKey = editingId ?? (draft ? 'draft' : selectedId);
  useEffect(() => { if (focusKey) virt.scrollToKey(focusKey); }, [focusKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  const empty = !rows.length && !draft && !focusId && !query && ws.rootTasks(project.id).length === 0;

  return (
    <>
      <StatusBanner project={project} />
      <Header project={project} />
      {!focusId && <Subprojects project={project} />}
      <div className="bar-row">
        {focusId ? <span /> : <button className="btn ghost" onClick={() => ui.set({ modal: { kind: 'new', parentId: project.id } })}><Icon name="plus" size={14} />Add subproject</button>}
        <label className="filter"><Icon name="search" size={14} /><input placeholder="Filter tasks…" aria-label="Filter tasks" value={query} onChange={e => ui.set({ query: e.target.value })} /></label>
      </div>
      <div className="chips" role="group" aria-label="Quick filters">
        <button className="fchip" aria-pressed={show === 'open'} onClick={() => ui.set({ show: show === 'open' ? 'all' : 'open' })}>Open</button>
        <button className="fchip" aria-pressed={show === 'overdue'} onClick={() => ui.set({ show: show === 'overdue' ? 'all' : 'overdue' })}>Overdue</button>
        <button className="fchip" aria-pressed={highOnly} onClick={() => ui.set({ highOnly: !highOnly })}>High priority</button>
        {topTags.map(g => <button key={g} className="fchip" aria-pressed={tag === g} onClick={() => ui.set({ tag: tag === g ? null : g })}>#{g}</button>)}
        {filtering && <button className="fchip clear" onClick={clearFilters}>Clear filters</button>}
      </div>
      {empty ? (
        <div className="empty"><Icon name="outline" size={36} /><h2>Type your first task</h2>
          <p>Press <span className="kbd">Enter</span> for a new task, <span className="kbd">Tab</span> to make it a subtask. Nest as deep as you like.</p>
          <div className="acts"><button className="btn primary" onClick={addAtEnd}><Icon name="plus" size={14} />Add task</button><button className="btn" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" size={14} />Import JSON</button></div></div>
      ) : (
        <>
          <div className="tree" role={rows.length ? 'tree' : undefined} aria-label={rows.length ? 'Tasks' : undefined} ref={listRef}>
            {virt.topPad > 0 && <div aria-hidden="true" style={{ height: virt.topPad }} />}
            {items.slice(virt.start, virt.end)}
            {virt.bottomPad > 0 && <div aria-hidden="true" style={{ height: virt.bottomPad }} />}
            {!rows.length && filtering && <p style={{ color: 'var(--ink-2)' }}>No tasks match your filters. <button className="btn ghost" onClick={clearFilters}>Clear filters</button></p>}
          </div>
          <button className="addrow" onClick={addAtEnd}><Icon name="plus" size={14} />Add task<span className="kbd">Enter</span></button>
        </>
      )}
    </>
  );
}

