import { usePace } from './context';
import { exportProject } from './actions';
import { pct } from './format';
import { Icon } from './icons';
import { SyncPill } from './Account';
import { goHome, openProject, setSidebar, setTheme, ui, useUI } from './ui';

export function Sidebar() {
  const pace = usePace();
  const ws = pace.workspace;
  const view = useUI(s => s.view), current = useUI(s => s.projectId), theme = useUI(s => s.theme);
  const showArchived = useUI(s => s.showArchived);
  const all = pace.projectList();
  const archivedCount = all.filter(({ project: p }) => p.status === 'archived').length;
  const list = all.filter(({ project: p }) => showArchived || p.status !== 'archived' || p.id === current);
  return (
    <div className="sb-inner">
      <div className="sb-top" data-tauri-drag-region><span className="brand"><img src="/favicon.svg" alt="" width={24} height={24} />Pace</span></div>
      <button className="nav" aria-current={view === 'home' ? 'page' : undefined} onClick={goHome}><Icon name="home" />Home</button>
      <button className="nav" onClick={() => ui.set({ modal: { kind: 'palette' } })}><Icon name="search" />Search<span className="kbd">⌘K</span></button>
      <div className="sb-label">Projects<button aria-label="New project" title="New project (⌘N)" onClick={() => ui.set({ modal: { kind: 'new', parentId: null } })}><Icon name="plus" size={14} /></button></div>
      {list.length > 0 ? <ul className="plist" aria-label="Projects">
        {list.map(({ project: p }) => {
          const c = ws.projectCounts(p.id);
          return (
            <li key={p.id}><button className="nav" title={pace.projectPath(p.id).map(a => a.name).join(' › ')} aria-current={p.id === current && view !== 'home' ? 'page' : undefined} onClick={() => openProject(p.id)}>
              <span className="pdot" style={{ background: p.color ?? 'var(--s1)' }} /><span className="pname">{p.name}</span>{p.status !== 'active' && <span className="stat-tag">{p.status}</span>}<span className="ppct">{c.total ? `${pct(c.done, c.total)}%` : ''}</span>
            </button></li>
          );
        })}
      </ul> : <div style={{ padding: '6px 10px', color: 'var(--ink-2)', fontSize: 13 }}>No projects yet.</div>}
      <div>
        {archivedCount > 0 && <button className="nav" style={{ color: 'var(--ink-2)', fontSize: 13 }} onClick={() => ui.set({ showArchived: !showArchived })}>{showArchived ? 'Hide' : 'Show'} {archivedCount} archived</button>}
      </div>
      <div className="sb-foot">
        <button className="nav" onClick={() => ui.set({ modal: { kind: 'account' } })}><Icon name="cloud" />Account & sync</button>
        <button className="nav" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" />Import JSON…<span className="kbd">⌘⇧I</span></button>
        <button className="nav" onClick={() => ui.set({ modal: { kind: 'shortcuts' } })}><Icon name="keys" />Keyboard shortcuts<span className="kbd">?</span></button>
        <button className="nav" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} />{theme === 'dark' ? 'Light' : 'Dark'} theme</button>
      </div>
    </div>
  );
}

export function SidebarToggle() {
  const open = useUI(s => s.sidebar);
  return <button className="btn ghost sq" id="sbtoggle" aria-controls="sidebar" aria-expanded={open} aria-label={open ? 'Hide sidebar' : 'Show sidebar'} title={`${open ? 'Hide' : 'Show'} sidebar (⌘\\)`} onClick={() => setSidebar(!open)}><Icon name="sidebar" /></button>;
}

export function Toolbar() {
  const pace = usePace();
  const view = useUI(s => s.view), projectId = useUI(s => s.projectId), inspector = useUI(s => s.inspector);
  const project = projectId ? pace.workspace.getProject(projectId) : undefined;
  const search = <button className="searchpill" aria-label="Search or jump to" onClick={() => ui.set({ modal: { kind: 'palette' } })}><Icon name="search" size={14} /><span className="txt">Search or jump to…</span><span className="kbd">⌘K</span></button>;
  if (view === 'home' || !project) return (
    <div className="toolbar" role="region" aria-label="Toolbar" data-tauri-drag-region><SidebarToggle /><div className="tb-title"><span className="t">Projects</span></div><span className="sp" /><SyncPill />{search}
      <button className="btn" onClick={() => ui.set({ modal: { kind: 'import', text: '' } })}><Icon name="upload" size={14} /><span className="bt">Import JSON</span></button>
      <button className="btn primary" onClick={() => ui.set({ modal: { kind: 'new', parentId: null } })}><Icon name="plus" size={14} /><span className="bt">New project</span></button></div>
  );
  const path = pace.projectPath(project.id);
  return (
    <div className="toolbar" role="region" aria-label="Toolbar" data-tauri-drag-region>
      <SidebarToggle />
      <div className="tb-title">
        {path.slice(0, -1).map(a => <span key={a.id} style={{ display: 'contents' }}><button className="tbcrumb" onClick={() => openProject(a.id, view)}>{a.name}</button><span className="sep" aria-hidden="true">›</span></span>)}
        <span className="pdot" style={{ background: project.color ?? 'var(--s1)' }} /><span className="t">{project.name}</span>
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={view === 'outline'} onClick={() => ui.set({ view: 'outline' })}><Icon name="outline" size={14} />Outline</button>
        <button role="tab" aria-selected={view === 'dashboard'} onClick={() => ui.set({ view: 'dashboard' })}><Icon name="chart" size={14} />Dashboard</button>
      </div>
      <span className="sp" /><SyncPill />{search}
      <button className="btn" onClick={() => exportProject(pace, project.id)}><Icon name="download" size={14} /><span className="bt">Export</span></button>
      {view === 'outline' && <button className="btn sq" aria-pressed={inspector} aria-label="Toggle inspector" title="Toggle inspector (⌘⌥I)" onClick={() => ui.set({ inspector: !inspector })}><Icon name="inspector" /></button>}
    </div>
  );
}

/** Shown on a paused or archived project, with a one-click way back. */
export function StatusBanner({ project }: { project: { id: string; status: string } }) {
  const pace = usePace();
  if (project.status === 'active') return null;
  return <div className="banner" role="status">This project is {project.status}.<button className="btn" onClick={() => pace.updateProject(project.id, { status: 'active' })}>Reactivate</button></div>;
}
