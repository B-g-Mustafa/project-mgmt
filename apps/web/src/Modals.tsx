import { useEffect, useMemo, useRef, useState } from 'react';
import { parseProjectFile, Workspace, type Project } from '@pace/core';
import { exportProject, gotoTask, redo, safe, undo } from './actions';
import { usePace } from './context';
import { pct } from './format';
import { Icon } from './icons';
import { AccountDialog } from './Account';
import { openProject, setSidebar, setTheme, toast, ui, useUI, type Modal } from './ui';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keep Tab inside the dialog, and give focus back to whatever opened it when it closes. */
function useModalFocus(ref: React.RefObject<HTMLElement>) {
  // remembered during the FIRST RENDER: by the time effects run, autoFocus has already moved focus into the dialog
  const openerRef = useRef<HTMLElement | null | undefined>(undefined);
  if (openerRef.current === undefined) openerRef.current = document.activeElement as HTMLElement | null;
  useEffect(() => {
    const opener = openerRef.current;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0]!, last = items[items.length - 1]!, active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (active === last || !el.contains(active))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); if (opener && document.contains(opener)) opener.focus(); };
  }, [ref]);
}

const COLORS = ['#257de0', '#00b894', '#f47230', '#6a4ce2', '#ee7fac'];

export function Frame({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref);
  return (
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="mt" ref={ref}>
        <div className="mh"><h2 id="mt">{title}</h2><button type="button" className="btn ghost sq" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
        <div className="mb">{children}</div>{footer}
      </div>
    </div>
  );
}
export const close = () => ui.set({ modal: null });

function ProjectForm({ edit, parentId }: { edit?: Project; parentId: string | null }) {
  const pace = usePace();
  const [name, setName] = useState(edit?.name ?? ''), [sd, setSd] = useState(edit?.shortDescription ?? ''), [ld, setLd] = useState(edit?.longDescription ?? '');
  const [due, setDue] = useState(edit?.dueDate ?? ''), [color, setColor] = useState<string | null>(edit ? edit.color : parentId ? null : COLORS[0]!), [priority, setPriority] = useState<Project['priority']>(edit?.priority ?? 0), [parent, setParent] = useState(edit ? edit.parentId ?? '' : parentId ?? ''), [status, setStatus] = useState(edit?.status ?? 'active');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (edit) {
      const ok = safe(() => { pace.updateProject(edit.id, { name: name.trim(), shortDescription: sd, longDescription: ld, dueDate: due || null, color, priority, status }); if ((parent || null) !== edit.parentId) pace.moveProject(edit.id, parent || null); return true; });
      if (ok) close();
      return;
    }
    const p = safe(() => pace.createProject({ name: name.trim(), shortDescription: sd, longDescription: ld, dueDate: due || null, color, priority, parentId: parent || null }));
    if (p) { ui.set({ modal: null, view: 'outline', projectId: p.id, selectedId: null, focusId: null, query: '', draft: { projectId: p.id, parentId: null, afterId: null }, editingId: null }); }
  };
  // a project cannot become a child of itself or of one of its own subprojects
  const options = pace.projectList().filter(({ project }) => !edit || !pace.projectPath(project.id).some(a => a.id === edit.id));
  return (
    <form onSubmit={submit}>
      <Frame title={edit ? 'Edit project' : 'New project'} onClose={close} footer={
        <div className="mf">
          <span className="l">{edit
            ? <button type="button" className="btn ghost" onClick={() => { if (!confirmDelete) setConfirmDelete(true); else { const n = pace.workspace.projectCounts(edit.id).total; pace.deleteProject(edit.id); ui.set({ modal: null, view: 'home', projectId: null }); toast(`Deleted “${edit.name}”${n ? ` and its ${n} tasks` : ''}`, true); } }}><Icon name="trash" size={14} />{confirmDelete ? 'Click again to delete everything inside' : 'Delete project…'}</button>
            : <button type="button" className="btn ghost" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" size={14} />Import from JSON instead</button>}</span>
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" type="submit" disabled={!name.trim()}>{edit ? 'Save' : 'Create project'}</button>
        </div>}>
        <div className="field"><label htmlFor="n-name">Name <span className="hint">required</span></label><input id="n-name" className="in" value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="e.g. Website redesign" autoFocus autoComplete="off" /></div>
        <div className="field"><label htmlFor="n-sd">Short description <span className="hint">one line, shown on the project card</span></label><input id="n-sd" className="in" value={sd} onChange={e => setSd(e.target.value)} maxLength={200} autoComplete="off" /></div>
        <div className="field"><label htmlFor="n-ld">Long description <span className="hint">Markdown</span></label><textarea id="n-ld" className="in" rows={4} value={ld} onChange={e => setLd(e.target.value)} maxLength={20000} /></div>
        <div className="field"><label htmlFor="n-par">Parent project <span className="hint">{edit ? 'move this project under another' : 'optional: makes this a subproject'}</span></label>
          <select id="n-par" className="in" value={parent} onChange={e => setParent(e.target.value)}><option value="">None (top level)</option>{options.map(({ project, depth }) => <option key={project.id} value={project.id}>{'  '.repeat(depth)}{project.name}</option>)}</select></div>
        {edit && <div className="field"><label htmlFor="n-status">Status</label>
          <select id="n-status" className="in" value={status} onChange={e => setStatus(e.target.value as Project['status'])}>
            <option value="active">Active</option><option value="paused">Paused (stays visible, marked as paused)</option><option value="archived">Archived (hidden from the sidebar and Home)</option></select></div>}
        <div className="field"><label htmlFor="n-prio">Priority <span className="hint">shown as ! marks next to the name</span></label>
          <select id="n-prio" className="in" value={priority} onChange={e => setPriority(Number(e.target.value) as Project['priority'])}>
            <option value={0}>None</option><option value={1}>! Low</option><option value={2}>!! Medium</option><option value={3}>!!! High</option></select></div>
        <div className="row2">
          <div className="field"><label htmlFor="n-due">Due date <span className="hint">optional</span></label><input id="n-due" className="in" type="date" value={due} onChange={e => setDue(e.target.value)} /></div>
          <div className="field"><span className="lbl" id="cl">Colour</span><div className="sw" role="group" aria-labelledby="cl">{parent && <button type="button" className="auto" aria-pressed={color === null} onClick={() => setColor(null)} title="A shade of the parent project's colour">{color === null && <Icon name="check" size={12} />}Match parent</button>}{COLORS.map(c => <button type="button" key={c} style={{ background: c }} aria-pressed={color === c} aria-label={`Colour ${c}`} onClick={() => setColor(c)}>{color === c && <Icon name="check" size={14} />}</button>)}</div></div>
        </div>
      </Frame>
    </form>
  );
}

const TEMPLATE = '{\n  "schemaVersion": 1,\n  "project": {\n    "name": "Pack for trip",\n    "shortDescription": "Everything before the flight.",\n    "tasks": [\n      { "title": "Passport", "done": true },\n      { "title": "Clothes", "subtasks": [ { "title": "Socks" }, { "title": "Jacket", "priority": "high" } ] }\n    ]\n  }\n}\n';
const AI_PROMPT = 'Create a project plan as JSON that follows the attached JSON Schema (schemaVersion 1). Use project.name, shortDescription and longDescription. Break the work into top-level tasks with nested "subtasks" as deep as is useful. Give every task a "title"; add "shortDescription" and "description" only where they help. Leave "done" as false. Output only the JSON.';
async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast('Could not copy. Select the text and copy it by hand.'); } }

function ImportDialog({ initial }: { initial: string }) {
  const pace = usePace();
  const [text, setText] = useState(initial);
  const r = useMemo(() => (text.trim() ? parseProjectFile(text) : null), [text]);
  const ok = !!r?.ok;
  const preview = useMemo(() => {
    if (!r?.ok || !r.data) return null;
    const ws = Workspace.from(r.data.projects, r.data.tasks);
    const rows: Array<{ key: string; depth: number; label: string; count?: string; project?: boolean }> = [];
    const walkTasks = (id: string, depth: number) => { for (const t of ws.childTasks(id)) { rows.push({ key: t.id, depth, label: t.title, count: ws.isBranch(t.id) ? `${ws.taskCounts(t.id).done}/${ws.taskCounts(t.id).total}` : undefined }); walkTasks(t.id, depth + 1); } };
    const walkProject = (id: string, depth: number) => { const p = ws.getProject(id)!, c = ws.projectCounts(id); rows.push({ key: id, depth, label: p.name, count: `${c.done}/${c.total}`, project: true });
      for (const t of ws.rootTasks(id)) { rows.push({ key: t.id, depth: depth + 1, label: t.title, count: ws.isBranch(t.id) ? `${ws.taskCounts(t.id).done}/${ws.taskCounts(t.id).total}` : undefined }); walkTasks(t.id, depth + 2); }
      for (const s of ws.subprojects(id)) walkProject(s.id, depth + 1); };
    for (const id of r.rootProjectIds) walkProject(id, 0);
    return rows;
  }, [r]);
  const readFile = (f: File | undefined) => { if (f) void f.text().then(setText); };
  const doImport = () => {
    const res = pace.importJson(text);
    if (!res.ok) return;
    openProject(res.rootProjectIds[0]!); toast(`Imported “${pace.workspace.getProject(res.rootProjectIds[0]!)?.name}”`, true);
  };
  return (
    <Frame wide title="Import from JSON" onClose={close} footer={
      <div className="mf"><span className="l" style={{ color: 'var(--ink-2)', fontSize: 12.5 }}>Creates a new project. Nothing is overwritten.</span><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={!ok} onClick={doImport}>Import project</button></div>}>
      <div className="imp">
        <div>
          <label className="lbl" htmlFor="imp-t">JSON</label>
          <textarea id="imp-t" className="in" spellCheck={false} value={text} onChange={e => setText(e.target.value)} placeholder='{ "schemaVersion": 1, "project": { "name": "…", "tasks": [ … ] } }' autoFocus />
          <div className="drop">Drop a .json file here, or <label style={{ color: 'var(--link)', cursor: 'pointer', textDecoration: 'underline' }}>choose a file<input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={e => readFile(e.target.files?.[0])} /></label></div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            <button className="btn ghost" onClick={() => void copy(TEMPLATE, 'JSON template')}><Icon name="copy" size={14} />Copy JSON template</button>
            <button className="btn ghost" onClick={() => void copy(AI_PROMPT, 'AI prompt')}><Icon name="copy" size={14} />Copy AI prompt</button></div>
        </div>
        <div aria-live="polite">
          {!r && <div className="empty" style={{ padding: '30px 10px' }}><Icon name="file" size={30} /><p>Paste JSON, choose a file or drop one here. Nothing is imported until you confirm.</p></div>}
          {r && <div className={`vr ${ok ? 'ok' : 'bad'}`}><Icon name={ok ? 'check' : 'alert'} />{ok ? `Ready to import · ${r.stats.projects} project${r.stats.projects === 1 ? '' : 's'} · ${r.stats.tasks} tasks (${r.stats.leaves} to tick) · depth ${r.stats.taskDepth}${r.warnings.length ? ` · ${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'}` : ''}` : `${r.errors.length} error${r.errors.length === 1 ? '' : 's'}: fix these to import`}</div>}
          {r && (r.errors.length > 0 || r.warnings.length > 0) && <ul className="issues">
            {r.errors.map((e, i) => <li key={`e${i}`}><Icon name="alert" size={14} className="e" /><span><code>{e.path}</code> {e.message}</span></li>)}
            {r.warnings.map((e, i) => <li key={`w${i}`}><Icon name="alert" size={14} className="w" /><span><code>{e.path}</code> {e.message}</span></li>)}</ul>}
          {preview && <><div className="lbl" style={{ margin: '6px 0' }}>Preview</div><div className="prev">
            {preview.slice(0, 40).map(x => <div key={x.key} style={{ paddingLeft: x.depth * 16 }}>{x.project ? <b>{x.label}</b> : <span>{x.label}</span>}{x.count && <span className="cnt">{x.count}</span>}</div>)}
            {preview.length > 40 && <div style={{ color: 'var(--ink-2)' }}>… {preview.length - 40} more rows</div>}</div></>}
        </div>
      </div>
    </Frame>
  );
}

export const SHORTCUTS: Array<[string, string]> = [['New task below', 'Enter'], ['New subtask', '⌥↵'], ['Indent / outdent', 'Tab / ⇧Tab'], ['Toggle done', '⌘↵ · Space'], ['Edit title', 'Enter · double-click'], ['Stop editing', 'Esc'], ['Move selection', '↑ ↓'], ['Collapse / expand', '← →'], ['Reorder', '⌥↑ ⌥↓'], ['Focus on subtree', '⌘→'], ['Delete task', '⌫'], ['Undo / redo', '⌘Z / ⌘⇧Z'], ['Command palette', '⌘K'], ['Show / hide sidebar', '⌘\\'], ['New project', '⌘N (web: ⌥N)'], ['Import / export JSON', '⌘⇧I / ⌘⇧E'], ['Outline / dashboard', '⌘1 / ⌘2 (web: ⌥1 / ⌥2)']];

function Shortcuts() {
  return <Frame title="Keyboard shortcuts" onClose={close}><div className="sc-grid">{SHORTCUTS.map(([a, b]) => <div key={a}><span>{a}</span><span className="kbd">{b}</span></div>)}</div>
    <p className="minfo">Browsers reserve ⌘N and ⌘1–9, so the web app also binds ⌥N, ⌥1 and ⌥2.</p></Frame>;
}

interface Item { group: string; text: string; sub?: string; key?: string; run: () => void }
function Palette() {
  const pace = usePace();
  const [q, setQ] = useState(''), [i, setI] = useState(0);
  const projectId = useUI(s => s.projectId), theme = useUI(s => s.theme), sidebar = useUI(s => s.sidebar), showArchived = useUI(s => s.showArchived);
  const ws = pace.workspace;
  const items = useMemo(() => {
    const ql = q.trim().toLowerCase(), ok = (s: string) => !ql || s.toLowerCase().includes(ql), out: Item[] = [];
    const cmds: Array<[string, string, () => void]> = [['New project…', '⌘N', () => ui.set({ modal: { kind: 'new', parentId: null } })], ['Toggle sidebar', '⌘\\', () => setSidebar(!sidebar)], ['Account & sync…', '', () => ui.set({ modal: { kind: 'account' } })], ['Import JSON…', '⌘⇧I', () => ui.set({ modal: { kind: 'import', text: '' } })], ['Keyboard shortcuts', '?', () => ui.set({ modal: { kind: 'shortcuts' } })], ['Toggle light / dark theme', '', () => setTheme(theme === 'dark' ? 'light' : 'dark')], ['Undo', '⌘Z', () => undo(pace)], ['Redo', '⌘⇧Z', () => redo(pace)]];
    cmds.push([showArchived ? 'Hide archived projects' : 'Show archived projects', '', () => ui.set({ showArchived: !showArchived })]);
    if (projectId && ws.getProject(projectId)) cmds.unshift(['New subproject in this project…', '', () => ui.set({ modal: { kind: 'new', parentId: projectId } })], ['Show dashboard', '⌘2', () => ui.set({ view: 'dashboard' })], ['Show outline', '⌘1', () => ui.set({ view: 'outline' })], ['Export this project as JSON', '⌘⇧E', () => exportProject(pace, projectId)]);
    for (const [text, key, run] of cmds) if (ok(text)) out.push({ group: 'Commands', text, key, run });
    for (const { project: p } of pace.projectList()) if (ok(p.name)) { const c = ws.projectCounts(p.id); out.push({ group: 'Projects', text: p.name, sub: [...pace.projectPath(p.id).slice(0, -1).map(a => a.name), `${pct(c.done, c.total)}%`, ...(p.status === 'active' ? [] : [p.status])].join(' · '), run: () => openProject(p.id) }); }
    if (ql) { let n = 0; for (const t of ws.allTasks()) { if (n >= 8) break; if (t.title.toLowerCase().includes(ql)) { n++; out.push({ group: 'Tasks', text: t.title, sub: ws.getProject(t.projectId)?.name, run: () => gotoTask(pace, t.id) }); } } }
    return out;
  }, [q, projectId, theme, sidebar, showArchived, pace, ws]);
  const run = (it?: Item) => { if (!it) return; ui.set({ modal: null }); it.run(); };
  const listRef = useRef<HTMLDivElement>(null);
  const dlg = useRef<HTMLDivElement>(null);
  useModalFocus(dlg);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [i]);
  let g = '';
  return (
    <div className="scrim" style={{ paddingTop: '12vh' }} onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Command palette" ref={dlg}>
        <div className="pal-in"><Icon name="search" /><input autoFocus aria-label="Search" placeholder="Jump to a project or task, or run a command…" value={q} autoComplete="off"
          onChange={e => { setQ(e.target.value); setI(0); }}
          onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setI(x => (x + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1)); } else if (e.key === 'Enter') { e.preventDefault(); run(items[i]); } }} /></div>
        <div id="pal-list" role="listbox" aria-label="Results" ref={listRef}>
          {items.map((it, n) => { const head = it.group !== g ? <div className="pg" key={`g${it.group}`}>{(g = it.group)}</div> : null; return (<div key={`${it.group}${n}`} style={{ display: 'contents' }}>{head}
            <button className="pi" role="option" aria-selected={n === i} onMouseEnter={() => setI(n)} onClick={() => run(it)}><Icon name={it.group === 'Projects' ? 'outline' : it.group === 'Tasks' ? 'check' : 'search'} size={14} /><span>{it.text}</span>{it.sub && <small>{it.sub}</small>}{it.key && <span className="kbd">{it.key}</span>}</button></div>); })}
          {!items.length && <div className="pg">No results</div>}
        </div>
      </div>
    </div>
  );
}

export function Overlays() {
  const pace = usePace();
  const modal: Modal = useUI(s => s.modal);
  if (!modal) return null;
  if (modal.kind === 'new') return <ProjectForm key="new" parentId={modal.parentId} />;
  if (modal.kind === 'edit') { const p = pace.workspace.getProject(modal.id); return p ? <ProjectForm key={modal.id} edit={p} parentId={null} /> : null; }
  if (modal.kind === 'import') return <ImportDialog initial={modal.text} />;
  if (modal.kind === 'account') return <AccountDialog />;
  if (modal.kind === 'shortcuts') return <Shortcuts />;
  return <Palette />;
}
