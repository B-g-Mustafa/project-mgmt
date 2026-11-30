import { useEffect } from 'react';
import { Dashboard } from './Dashboard';
import { Home } from './Home';
import { Inspector } from './Inspector';
import { Overlays } from './Modals';
import { Outline } from './Outline';
import { Sidebar, Toolbar } from './Shell';
import { ToastView } from './Toast';
import { useTally } from './context';
import { handleKeydown } from './keys';
import { hasSavedTheme, ui, useUI } from './ui';

export function App() {
  const tally = useTally();
  const view = useUI(s => s.view), projectId = useUI(s => s.projectId), inspector = useUI(s => s.inspector), theme = useUI(s => s.theme), sidebar = useUI(s => s.sidebar);
  const project = projectId ? tally.workspace.getProject(projectId) : undefined;

  useEffect(() => { document.body.dataset.theme = theme; }, [theme]);
  // follow the operating system's light/dark setting until the user picks a theme themselves
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (!hasSavedTheme()) ui.set({ theme: mq.matches ? 'dark' : 'light' }); };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  useEffect(() => { document.body.dataset.sidebar = sidebar ? 'open' : 'closed'; }, [sidebar]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleKeydown(e, tally);
    document.addEventListener('keydown', onKey);
    // if a save is still failing, ask the browser to confirm before the tab closes (otherwise the change would be lost)
    const warn = (e: BeforeUnloadEvent) => { if (tally.hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    // dropping a .json file anywhere opens the import dialog with it
    const over = (e: DragEvent) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); };
    const drop = (e: DragEvent) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault(); void f.text().then(text => ui.set({ modal: { kind: 'import', text } })); };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('keydown', onKey); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, [tally]);
  // the open project can disappear (deleted, undone): fall back to Home
  useEffect(() => { if (projectId && !project) ui.set({ view: 'home', projectId: null, selectedId: null, focusId: null }); }, [projectId, project]);

  const showInspector = view === 'outline' && inspector && !!project;
  return (
    <>
      <a className="skip" href="#main" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <div className="app">
        <aside className="sidebar" id="sidebar" aria-label="Sidebar"><Sidebar /></aside>
        <div className="main">
          <Toolbar />
          <div className="content">
            <main className="pane" id="main" tabIndex={-1}>
              {view === 'home' || !project ? <Home /> : view === 'dashboard' ? <Dashboard project={project} /> : <Outline project={project} />}
            </main>
            {showInspector && <aside className="inspector" aria-label="Task details"><Inspector /></aside>}
          </div>
        </div>
      </div>
      <Overlays />
      <ToastView />
    </>
  );
}
