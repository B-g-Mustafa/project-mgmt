'use strict';
/* Tally design prototype. Vanilla JS, no dependencies.
   The progress engine (annotate), the outline commands and the JSON importer here are the
   REFERENCE BEHAVIOUR for packages/core (see docs/03-data-model-and-json.md). */

const TODAY = '2026-12-19';                       // fixed so the demo always looks the same
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- dates ---------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dnum = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
const dayDiff = (a, b) => dnum(b.slice(0, 10)) - dnum(a.slice(0, 10));        // b minus a, in days
const fmt = iso => +iso.slice(8, 10) + ' ' + MONTHS[+iso.slice(5, 7) - 1];
const fmtY = iso => fmt(iso) + ' ' + iso.slice(0, 4);
const addDays = (iso, n) => new Date((dnum(iso) + n) * 86400000).toISOString().slice(0, 10);
const rel = iso => { const n = dayDiff(iso, TODAY); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago'; };
const nowIso = () => TODAY + 'T12:00:00Z';

/* ---------- icons ---------- */
const P_ = {
  chevron: '<path d="M6 4l4 4-4 4"/>', check: '<path d="M3.5 8.5l3 3 6-7"/>', plus: '<path d="M8 3v10M3 8h10"/>',
  home: '<path d="M2.5 7.5L8 3l5.5 4.5V13H2.5z"/>', search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
  upload: '<path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10"/>', download: '<path d="M8 3v8M4.5 7.5L8 11l3.5-3.5M3 13h10"/>',
  inspector: '<rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M10 3v10"/>', sidebar: '<rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M6.5 3v10"/>', outline: '<path d="M3 4h10M6 8h7M9 12h4"/>',
  chart: '<path d="M3 13V3M3 13h10M6.5 10V8M9.5 10V5M12.5 10V7"/>', grip: '<path d="M6 4v.01M10 4v.01M6 8v.01M10 8v.01M6 12v.01M10 12v.01" stroke-width="2"/>',
  clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5l2 1.5"/>', alert: '<path d="M8 2.5l6 10.5H2z"/><path d="M8 7v3M8 11.6v.01"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>', trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  zoom: '<path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3"/>', keys: '<rect x="2" y="4" width="12" height="8" rx="2"/><path d="M5 7h.01M8 7h.01M11 7h.01M5.5 10h5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="2"/><path d="M10.5 5.5V4a1.5 1.5 0 00-1.5-1.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5"/>',
  file: '<path d="M4 2.5h5l3 3V13a.5.5 0 01-.5.5h-7.5A.5.5 0 013.5 13V3z"/><path d="M9 2.5v3h3"/>',
  logo: '<path d="M3.5 8.5l3 3 6-7"/>', undo: '<path d="M5 6L2.5 8.5 5 11M3 8.5h6a3.5 3.5 0 010 7"/>'
};
const ic = (n, s = 16, c = '') => `<svg class="ic ${c}" width="${s}" height="${s}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P_[n]}</svg>`;
const PR = { none: 0, low: 1, medium: 2, high: 3 };
const prioIc = p => `<svg class="ic prio" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" role="img" aria-label="${p} priority">${[4, 8, 12].map((x, i) => `<path d="M${x} 13V${11 - i * 3}" opacity="${i < PR[p] ? 1 : .25}"/>`).join('')}</svg>`;
const ring = (pct, size, sw) => { const r = (size - sw) / 2, c = 2 * Math.PI * r, h = size / 2; return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle class="rt" cx="${h}" cy="${h}" r="${r}" fill="none" stroke-width="${sw}"/>${pct > 0 ? `<circle class="rf" cx="${h}" cy="${h}" r="${r}" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${(c * pct).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 ${h} ${h})"/>` : ''}</svg>`; };

/* ---------- model ---------- */
let _n = 0; const uid = () => 't' + (++_n);
const newTask = (o = {}) => ({ id: uid(), title: '', shortDescription: '', description: '', done: false, completedAt: null, createdAt: TODAY, dueDate: null, priority: 'none', tags: [], collapsed: false, subtasks: [], ...o });

/* Outline text -> tree. Also what pasting multi-line text will use.
   Line: [x] Title #tag !high due:YYYY-MM-DD done:YYYY-MM-DD new:YYYY-MM-DD | short description  (2 spaces = 1 level) */
function parseOutline(text, createdAt) {
  const root = { subtasks: [], createdAt }, stack = [{ depth: -1, node: root }];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    const depth = raw.match(/^ */)[0].length / 2;
    let line = raw.trim(), done = false;
    if (line.startsWith('[x] ')) { done = true; line = line.slice(4); }
    const i = line.indexOf(' | ');
    let head = i < 0 ? line : line.slice(0, i); const short = i < 0 ? '' : line.slice(i + 3);
    const o = { done, shortDescription: short.trim() };
    head = head.replace(/\s#([\w-]+)/g, (_, t) => { (o.tags ??= []).push(t); return ''; })
      .replace(/\s!(low|medium|high)\b/, (_, p) => { o.priority = p; return ''; })
      .replace(/\sdue:(\d{4}-\d{2}-\d{2})/, (_, d) => { o.dueDate = d; return ''; })
      .replace(/\sdone:(\d{4}-\d{2}-\d{2})/, (_, d) => { o.completedAt = d + 'T12:00:00Z'; o.done = true; return ''; })
      .replace(/\snew:(\d{4}-\d{2}-\d{2})/, (_, d) => { o.createdAt = d; return ''; });
    o.title = head.trim();
    if (o.done && !o.completedAt) o.completedAt = nowIso();
    while (stack[stack.length - 1].depth >= depth) stack.pop();
    const parent = stack[stack.length - 1].node;
    o.createdAt ??= parent.createdAt;
    const t = newTask(o); parent.subtasks.push(t); stack.push({ depth, node: t });
  }
  return root.subtasks;
}

/* Progress engine: a leaf counts 1 (done or not); a branch is the sum of its children.
   Production keeps these counters incrementally (O(depth) per tick); here we recompute, n is tiny. */
function annotate(tasks) {
  let total = 0, done = 0;
  for (const t of tasks) {
    if (t.subtasks.length) { const r = annotate(t.subtasks); t._total = r.total; t._done = r.done; }
    else { t._total = 1; t._done = t.done ? 1 : 0; }
    total += t._total; done += t._done;
  }
  return { total, done };
}
/** A project's counts = its own tasks + all subprojects, at any depth. */
function annotateList(list) {
  const kids = new Map();
  for (const p of list) { p._own = annotate(p.tasks); const k = p.parentId || ''; (kids.get(k) || kids.set(k, []).get(k)).push(p); }
  const go = p => { let t = p._own.total, d = p._own.done; for (const c of kids.get(p.id) || []) { go(c); t += c._total; d += c._done; } p._total = t; p._done = d; };
  (kids.get('') || []).forEach(go);
}
const annotateAll = () => annotateList(state.projects);
const isComplete = t => t._total > 0 && t._done === t._total;

function findNode(tasks, id, parent = null) {
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (t.id === id) return { t, parent, list: tasks, index: i };
    const r = findNode(t.subtasks, id, t); if (r) return r;
  }
  return null;
}
function pathTo(tasks, id, acc = []) {
  for (const t of tasks) {
    if (t.id === id) return [...acc, t];
    const r = pathTo(t.subtasks, id, [...acc, t]); if (r) return r;
  }
  return null;
}
const childProjects = id => state.projects.filter(q => q.parentId === id);
const stitle = s => s.title ?? s.name;
function projectPath(p) { const out = []; for (let q = p; q; q = state.projects.find(x => x.id === q.parentId)) out.unshift(q); return out; }
/** Pre-order list of projects with their depth, following the hierarchy. */
function flatProjects(parent = null, d = 0) { return childProjects(parent).flatMap(q => [{ p: q, d }, ...flatProjects(q.id, d + 1)]); }
function walkTasks(ts, sec, fn) { for (const t of ts) { const s = sec || t; fn(t, s); walkTasks(t.subtasks, s, fn); } }
/** Every task of a project AND its subprojects. `sec` is the top-level child (a root task or a subproject) it belongs to. */
function eachTask(p, fn) {
  walkTasks(p.tasks, null, fn);
  (function sub(q, sec) { for (const c of childProjects(q.id)) { const s = sec || c; walkTasks(c.tasks, s, fn); sub(c, s); } })(p, null);
}
/** Only the project's own tasks (not its subprojects'). */
function eachOwnTask(p, fn) { walkTasks(p.tasks, null, fn); }
function sectionsOf(p) {
  return [...childProjects(p.id).map(c => ({ kind: 'project', id: c.id, title: c.name, _done: c._done, _total: c._total, proj: c })),
    ...p.tasks.map(t => ({ kind: 'task', id: t.id, title: t.title, _done: t._done, _total: t._total, task: t }))];
}
function firstOpenIn(ts) { for (const t of ts) { if (t.subtasks.length) { const r = firstOpenIn(t.subtasks); if (r) return r; } else if (!t.done) return t; } return null; }
function firstOpenInProject(q) { return firstOpenIn(q.tasks) || childProjects(q.id).map(firstOpenInProject).find(Boolean) || null; }
function locate(id) { for (const p of state.projects) { const f = findNode(p.tasks, id); if (f) return { p, ...f }; } return null; }
function eachLeaf(p, fn) { eachTask(p, (t, s) => { if (!t.subtasks.length) fn(t, s); }); }

/* ---------- seed data ---------- */
function seed() {
  const mk = (name, sd, ld, color, due, created, outline) => ({ id: 'p' + (++_n), parentId: null, collapsed: false, name, shortDescription: sd, longDescription: ld, color, dueDate: due, createdAt: created, status: 'active', tasks: parseOutline(outline, created) });
  const web = mk('Website Redesign', 'Refresh the marketing site before the Q1 launch.',
    'Our marketing site has not been touched in three years. Bounce rate on mobile is high and the pricing page confuses prospects.\n\n**Goals**\n\n- Cut mobile bounce rate\n- Make pricing self-explanatory\n- Move the blog onto a CMS the team can edit\n\n**Out of scope:** app redesign, rebranding.',
    '#257de0', '2027-03-31', '2026-11-02', `
Research & discovery #research !medium | Understand what is broken today.
  Audit current site
    [x] Analytics review done:2026-11-05 | Top exits, mobile funnel, search terms.
    [x] Content inventory done:2026-11-09
    [x] Accessibility scan done:2026-11-10
  Interview 5 customers
    [x] Write interview script done:2026-11-12
    [x] Run interviews done:2026-11-24
    Synthesize notes !high due:2026-12-15 | Turn raw notes into 5 themes.
  [x] Competitor teardown done:2026-11-18
Design #design !high due:2027-01-31 | From sitemap to approved visuals.
  Information architecture
    [x] Sitemap done:2026-11-20
    [x] Navigation model done:2026-11-27
  Visual design
    [x] Design tokens done:2026-12-03 | Colour, type, spacing, radius.
    Homepage
      [x] Hero section done:2026-12-10
      Feature grid
      Pricing teaser
      Testimonials
    Pricing page !high
  Design review with stakeholders !medium due:2026-12-23 | One hour, all comments in writing.
Build #engineering due:2027-02-28 new:2026-11-16 | Implementation and content migration.
  [x] Set up repo & CI done:2026-11-16
  Frontend
    [x] Layout shell done:2026-12-08
    Homepage
      Hero component
      Feature grid component
    Pricing page
    Blog
  CMS integration
    [x] Choose CMS done:2026-12-14
    Model content types
    Migrate 40 posts
  Performance budget | LCP under 2.5 s on mid-range Android.
Launch !high due:2027-03-31 new:2026-12-02
  QA & cross-browser testing
  SEO redirects map
  Announce to newsletter
  Post-launch retrospective`);
  const syn = findNode(web.tasks, web.tasks[0].subtasks[1].subtasks[2].id).t;
  syn.description = 'Cluster quotes by theme. Look for repeated friction in the pricing page and the sign-up flow.\n\nDeliverable: a one-page summary the design team can pin.';
  const kit = mk('Kitchen Renovation', 'New cabinets, counters and lighting by January.', 'Budget and contractor details live in the shared sheet.', '#00b894', '2027-01-15', '2026-09-14', `
Plan & budget
  [x] Set budget ceiling done:2026-09-16
  [x] Collect 3 contractor quotes done:2026-09-30
  [x] Sign contract done:2026-10-06
Demolition
  [x] Disconnect appliances done:2026-10-12
  [x] Remove old cabinets done:2026-10-14
  [x] Remove flooring done:2026-10-15
Electrical & plumbing
  Plumbing
    [x] Relocate sink supply done:2026-10-24
    [x] Install dishwasher line done:2026-10-26
  Electrical
    [x] New circuit for oven done:2026-10-27
    Under-cabinet lighting !medium due:2026-12-22
Cabinets & counters
  [x] Order cabinets done:2026-10-02
  [x] Install cabinets done:2026-11-20
  Countertop
    [x] Template measurement done:2026-11-24
    Fabrication
    Install countertop due:2026-12-28
Finishing
  Backsplash tiles !low
  Paint
  Final walkthrough`);
  const rust = mk('Learn Rust', 'Read the Book, do the exercises, ship a small CLI.', '', '#ee7fac', null, '2026-11-20', `
The Book
  [x] Ch 1-3: basics done:2026-11-24
  [x] Ch 4: ownership done:2026-12-01
  Ch 5-8
    Structs
    Enums & pattern matching
    Collections
  Ch 9-12
Exercises
  [x] Rustlings: intro done:2026-11-26
  Rustlings: ownership
  Rustlings: traits
Project: CLI todo app
  Design the data model
  Implement parsing
  Write tests`);
  const talk = mk('Conference Talk', 'Twenty-minute talk in January.', '', '#f47230', '2027-01-09', '2026-11-10', `
Outline & abstract
  [x] Submit abstract done:2026-11-12
  [x] Draft outline done:2026-11-15
Slides
  [x] Title and agenda done:2026-11-30
  [x] Demo section done:2026-12-06
  [x] Closing and Q&A slide done:2026-12-12
  Speaker notes
    [x] Intro notes done:2026-12-14
    [x] Demo notes done:2026-12-15
    Closing notes !medium due:2026-12-20
Rehearsal
  [x] Rehearse alone done:2026-12-16
  Rehearse with a friend due:2026-12-21
Logistics
  [x] Book travel done:2026-11-28
  [x] Register for the event done:2026-11-12`);
  // Projects nest: "Q1 Launch" holds the website and the talk; "Home" holds the kitchen and the garage.
  const q1 = mk('Q1 Launch', 'The website and the conference talk, both due this quarter.', 'Parent project. Its progress includes everything inside its subprojects.', '#6a4ce2', '2027-03-31', '2026-11-02', `
[x] Kick-off meeting done:2026-11-03
Budget sign-off !medium due:2026-12-21`);
  const home = mk('Home', 'Projects around the house.', '', '#00b894', null, '2026-09-14', '');
  const garage = mk('Garage cleanup', 'Weekend job before the cold sets in.', '', '#00b894', '2026-12-27', '2026-12-05', `
[x] Sort tools done:2026-12-06
Shelves
  Measure wall
  Buy brackets`);
  web.parentId = q1.id; talk.parentId = q1.id; kit.parentId = home.id; garage.parentId = home.id;
  return [q1, web, talk, home, kit, garage, rust];
}

/* ---------- state ---------- */
const state = { projects: [], projectId: null, view: 'outline', selectedId: null, editingId: null, focusId: null, inspector: true, query: '', modal: null, importText: '', pal: { q: '', i: 0 }, toast: null, undo: [], redo: [], newColor: '#257de0', newParent: null, sidebar: true, rendering: false };
const P = () => state.projects.find(p => p.id === state.projectId);
const snap = () => JSON.stringify(state.projects, (k, v) => (typeof k === 'string' && k[0] === '_') ? undefined : v);
function commit() { state.undo.push(snap()); if (state.undo.length > 80) state.undo.shift(); state.redo = []; }
function restore(s) { state.projects = JSON.parse(s); annotateAll(); const p = P(); if (!p) { state.projectId = null; state.view = 'home'; } else { if (state.selectedId && !findNode(p.tasks, state.selectedId)) state.selectedId = null; if (state.focusId && !findNode(p.tasks, state.focusId)) state.focusId = null; } state.editingId = null; }
function undo() { if (!state.undo.length) return; state.redo.push(snap()); restore(state.undo.pop()); showToast('Undone'); render(); }
function redo() { if (!state.redo.length) return; state.undo.push(snap()); restore(state.redo.pop()); showToast('Redone'); render(); }
let toastTimer;
function showToast(msg, canUndo = false) { state.toast = { msg, canUndo }; clearTimeout(toastTimer); toastTimer = setTimeout(() => { state.toast = null; renderOverlays(); }, 6000); renderOverlays(); }

/* ---------- commands (each has an inverse via commit()/undo) ---------- */
function toggle(id) {
  const f = locate(id); if (!f) return; const t = f.t; commit();     // the task may belong to a subproject of the open project
  if (!t.subtasks.length) { t.done = !t.done; t.completedAt = t.done ? nowIso() : null; render(); return; }
  const complete = isComplete(t); let n = 0;             // ticking a branch ticks every leaf under it; unticking a complete one reopens them all
  (function walk(ts) { for (const x of ts) { if (x.subtasks.length) walk(x.subtasks); else if (x.done === complete) { x.done = !complete; x.completedAt = x.done ? nowIso() : null; n++; } } })(t.subtasks);
  render(); showToast(`${complete ? 'Reopened' : 'Marked'} ${n} task${n === 1 ? '' : 's'}${complete ? '' : ' done'}`, true);
}
function reopenIfDoneLeaf(t, becauseOf) {
  if (!t.subtasks.length && t.done && !(becauseOf && isComplete(becauseOf))) { t.done = false; t.completedAt = null; showToast(`“${t.title || 'Untitled'}” reopened because it now has an open subtask.`); }
}
function addAfter(id, asChild) {
  const p = P(), f = findNode(p.tasks, id); if (!f) return; commit(); const nt = newTask();
  if (asChild) { reopenIfDoneLeaf(f.t, null); f.t.subtasks.push(nt); f.t.collapsed = false; } else f.list.splice(f.index + 1, 0, nt);
  state.selectedId = nt.id; state.editingId = nt.id; render();
}
function addTop() {
  const p = P(); commit(); const nt = newTask(); const root = state.focusId ? findNode(p.tasks, state.focusId)?.t : null;
  (root ? root.subtasks : p.tasks).push(nt); if (root) root.collapsed = false;
  state.selectedId = nt.id; state.editingId = nt.id; render();
}
function indent(id) {
  const p = P(), f = findNode(p.tasks, id); if (!f || f.index === 0) return; commit();
  const prev = f.list[f.index - 1]; reopenIfDoneLeaf(prev, f.t); f.list.splice(f.index, 1); prev.subtasks.push(f.t); prev.collapsed = false; render();
}
function outdent(id) {
  const p = P(), f = findNode(p.tasks, id); if (!f || !f.parent || f.parent.id === state.focusId) return; commit();
  const pf = findNode(p.tasks, f.parent.id); f.list.splice(f.index, 1); pf.list.splice(pf.index + 1, 0, f.t); render();
}
function move(id, dir) {
  const p = P(), f = findNode(p.tasks, id); if (!f) return; const j = f.index + dir; if (j < 0 || j >= f.list.length) return; commit();
  [f.list[f.index], f.list[j]] = [f.list[j], f.list[f.index]]; render();
}
function removeTask(id, edit) {
  const p = P(), f = findNode(p.tasks, id); if (!f) return; const rows = visibleRows(p), ix = rows.findIndex(r => r.t.id === id); const n = f.t._total || 0;
  commit(); f.list.splice(f.index, 1);
  const next = rows[ix - 1] || rows[ix + 1]; state.selectedId = next && next.t.id !== id ? next.t.id : null; state.editingId = edit && state.selectedId ? state.selectedId : null;
  if (state.focusId === id) state.focusId = null; render();
  if (f.t.subtasks.length) showToast(`Deleted “${f.t.title}” and ${n} task${n === 1 ? '' : 's'}`, true);
}
function finishEdit() {
  const id = state.editingId; if (!id) return; state.editingId = null; const p = P(), f = p && findNode(p.tasks, id);
  if (f && !f.t.title.trim()) { f.list.splice(f.index, 1); if (state.selectedId === id) state.selectedId = null; }
  render();
}
function zoomTo(id) { state.focusId = id; state.selectedId = null; state.query = ''; state.view = 'outline'; render(); }
function newProject(parent = null) { state.newColor = '#257de0'; state.newParent = parent; openModal('new'); }
/** Show / hide the sidebar (like the Claude app). Remembered between visits. */
function setSidebar(open, persist = true) {
  state.sidebar = open; document.body.dataset.sidebar = open ? 'open' : 'closed';
  const b = $('#sbtoggle'); b.setAttribute('aria-expanded', String(open)); b.setAttribute('aria-label', open ? 'Hide sidebar' : 'Show sidebar'); b.title = (open ? 'Hide' : 'Show') + ' sidebar (⌘\\)';
  if (!open && $('#sidebar').contains(document.activeElement)) b.focus();
  if (persist) { try { localStorage.setItem('tally.sidebar', open ? 'open' : 'closed'); } catch { /* storage unavailable: fine */ } }
  if (state.view === 'dashboard') requestAnimationFrame(drawBurn);
}
const toggleSidebar = () => setSidebar(!state.sidebar);
function gotoTask(pid, id) {
  state.projectId = pid; state.view = 'outline'; state.focusId = null; state.query = ''; const p = P();
  (pathTo(p.tasks, id) || []).slice(0, -1).forEach(a => a.collapsed = false); state.selectedId = id; render();
  const el = $(`.row[data-id="${id}"]`); el && el.scrollIntoView({ block: 'center' });
}
function setView(v) { if (!P()) return; state.view = v; state.editingId = null; render(); }
function openProject(id, view = 'outline') {
  state.projectId = id; state.view = view; state.selectedId = null; state.focusId = null; state.query = ''; state.editingId = null;
  render();
}
function createProject(f) {
  commit(); const parent = f.parent ? state.projects.find(x => x.id === f.parent) : null;
  const p = { id: 'p' + (++_n), parentId: parent ? parent.id : null, collapsed: false, name: f.name.trim(), shortDescription: f.sd.trim(), longDescription: f.ld.trim(), color: state.newColor, dueDate: f.due || null, createdAt: TODAY, status: 'active', tasks: [] };
  if (parent) parent.collapsed = false;
  state.projects.push(p); state.projectId = p.id; state.view = 'outline'; state.modal = null; state.focusId = null; state.query = '';
  const t = newTask(); p.tasks.push(t); state.selectedId = t.id; state.editingId = t.id; render();
}

/* ---------- derived views ---------- */
function visibleRows(p) {
  const q = state.query.trim().toLowerCase(), rows = [], root = state.focusId ? findNode(p.tasks, state.focusId)?.t : null;
  const hit = t => (t.title + ' ' + t.shortDescription + ' ' + t.tags.join(' ')).toLowerCase().includes(q);
  const any = t => hit(t) || t.subtasks.some(any);
  (function walk(ts, d) { for (const t of ts) { if (q && !any(t)) continue; rows.push({ t, depth: d }); if (t.subtasks.length && (q || !t.collapsed)) walk(t.subtasks, d + 1); } })(root ? root.subtasks : p.tasks, 0);
  return rows;
}
function metrics(p) {
  const m = { overdue: [], soon: [], upNext: [], recent: [] };
  eachTask(p, t => { if (!isComplete(t) && t._total && t.dueDate) { const n = dayDiff(TODAY, t.dueDate); if (n < 0) m.overdue.push(t); else if (n <= 7) m.soon.push(t); } });
  for (const sec of sectionsOf(p)) { const first = sec.kind === 'project' ? firstOpenInProject(sec.proj) : firstOpenIn([sec.task]); if (first) m.upNext.push({ t: first, sec }); }
  const late = x => (x.t.dueDate && dayDiff(TODAY, x.t.dueDate) < 0 ? 0 : 1);
  m.upNext.sort((a, b) => late(a) - late(b));                       // overdue first, otherwise outline order
  const done = []; eachLeaf(p, (t, s) => { if (t.done && t.completedAt) done.push({ t, s }); });
  m.recent = done.sort((a, b) => b.t.completedAt.localeCompare(a.t.completedAt)).slice(0, 5);
  m.last28 = done.filter(x => { const d = dayDiff(x.t.completedAt, TODAY); return d >= 0 && d <= 28; }).length;
  return m;
}
function burnup(p) {
  const start = p.createdAt.slice(0, 10), n = dayDiff(start, TODAY), scope = Array(n + 1).fill(0), done = Array(n + 1).fill(0);
  eachLeaf(p, t => {
    const c = Math.max(0, dayDiff(start, (t.createdAt || start).slice(0, 10)));
    for (let i = c; i <= n; i++) scope[i]++;
    if (t.done && t.completedAt) { const d = Math.max(c, dayDiff(start, t.completedAt.slice(0, 10))); for (let i = d; i <= n; i++) done[i]++; }
  });
  return { start, n, scope, done };
}

/* ---------- export / import ---------- */
function exportObj(p) {
  const conv = t => {
    const o = { id: t.id, title: t.title };
    if (t.shortDescription) o.shortDescription = t.shortDescription; if (t.description) o.description = t.description;
    if (t.subtasks.length) o.subtasks = t.subtasks.map(conv); else { o.done = t.done; if (t.done && t.completedAt) o.completedAt = t.completedAt; }
    if (t.dueDate) o.dueDate = t.dueDate; if (t.priority !== 'none') o.priority = t.priority; if (t.tags.length) o.tags = t.tags;
    o.createdAt = t.createdAt.length === 10 ? t.createdAt + 'T09:00:00Z' : t.createdAt; return o;
  };
  const proj = q => {
    const o = { name: q.name }; if (q.shortDescription) o.shortDescription = q.shortDescription; if (q.longDescription) o.longDescription = q.longDescription;
    o.status = q.status; if (q.color) o.color = q.color; if (q.dueDate) o.dueDate = q.dueDate; o.createdAt = q.createdAt + 'T09:00:00Z'; o.tasks = q.tasks.map(conv);
    const kids = childProjects(q.id); if (kids.length) o.subprojects = kids.map(proj); return o;
  };
  return { schemaVersion: 1, project: proj(p) };
}
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
function exportCurrent() {
  const p = P(); if (!p) return; const text = JSON.stringify(exportObj(p), null, 2);
  if (window.top !== window.self) { copy(text, `JSON for “${p.name}”`); return; }       // sandboxed preview frames block downloads, so copy instead
  download(p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.tally.json', text); showToast(`Exported “${p.name}” as JSON`);
}

const LIM = { files: 5e6, tasks: 20000, depthWarn: 32, depthErr: 64 };
function validateImport(text) {
  const out = { errors: [], warnings: [], stats: { projects: 0, tasks: 0, leaves: 0, depth: 0 }, built: [] };
  const err = (path, msg) => out.errors.push({ path, msg }), warn = (path, msg) => out.warnings.push({ path, msg });
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v), DATE = /^\d{4}-\d{2}-\d{2}$/;
  if (text.length > LIM.files) { err('(file)', 'File is larger than 5 MB'); return out; }
  let json; try { json = JSON.parse(text); } catch (e) { err('(file)', 'Not valid JSON. ' + e.message); return out; }
  if (!isObj(json)) { err('(root)', 'The top level must be an object'); return out; }
  if (json.schemaVersion === undefined) err('/schemaVersion', 'required'); else if (json.schemaVersion !== 1) err('/schemaVersion', json.schemaVersion > 1 ? 'This file needs a newer version of the app' : 'Unsupported schemaVersion');
  Object.keys(json).filter(k => !['$schema', 'schemaVersion', 'project', 'projects'].includes(k)).forEach(k => warn('/' + k, 'Unknown property, ignored'));
  let list = [];
  if (json.project !== undefined && json.projects !== undefined) err('(root)', 'Use either "project" or "projects", not both');
  else if (isObj(json.project)) list = [['/project', json.project]];
  else if (Array.isArray(json.projects) && json.projects.length) list = json.projects.map((p, i) => ['/projects/' + i, p]);
  else err('(root)', 'Expected a "project" object or a "projects" array');
  const str = (v, path, max, req) => { if (v === undefined) { if (req) err(path, 'required'); return ''; } if (typeof v !== 'string') { err(path, 'must be a string'); return ''; } if (req && !v.trim()) err(path, 'must not be empty'); if (v.length > max) err(path, `is ${v.length} characters; the limit is ${max}`); return v; };
  const date = (v, path) => { if (v === undefined) return null; if (typeof v !== 'string' || !DATE.test(v)) { err(path, 'must be a date like 2027-03-31'); return null; } return v; };
  const dt = (v, path) => { if (v === undefined) return null; if (typeof v !== 'string' || isNaN(Date.parse(v))) { err(path, 'must be an ISO date-time'); return null; } return v; };
  const ids = new Set(); let warnedDepth = false, warnedPD = false;
  const task = (t, path, depth) => {
    out.stats.tasks++; out.stats.depth = Math.max(out.stats.depth, depth);
    if (depth > LIM.depthWarn && !warnedDepth) { warnedDepth = true; (depth > LIM.depthErr ? err : warn)(path, `Nesting is ${depth} levels deep`); }
    if (!isObj(t)) { err(path, 'must be an object'); return null; }
    Object.keys(t).filter(k => !['id', 'title', 'shortDescription', 'description', 'done', 'dueDate', 'priority', 'tags', 'createdAt', 'completedAt', 'subtasks'].includes(k)).forEach(k => warn(path + '/' + k, 'Unknown property, ignored'));
    if (t.id !== undefined) { if (typeof t.id !== 'string') err(path + '/id', 'must be a string'); else if (ids.has(t.id)) err(path + '/id', `duplicate id "${t.id}"`); else ids.add(t.id); }
    const o = newTask({ createdAt: (dt(t.createdAt, path + '/createdAt') || TODAY + 'T09:00:00Z').slice(0, 10) });
    o.title = str(t.title, path + '/title', 200, true); o.shortDescription = str(t.shortDescription, path + '/shortDescription', 200); o.description = str(t.description, path + '/description', 10000);
    o.dueDate = date(t.dueDate, path + '/dueDate');
    if (t.priority !== undefined) { if (!(t.priority in PR)) err(path + '/priority', 'must be none, low, medium or high'); else o.priority = t.priority; }
    if (t.tags !== undefined) { if (!Array.isArray(t.tags) || t.tags.some(x => typeof x !== 'string' || !x || x.length > 40)) err(path + '/tags', 'must be a list of short strings'); else o.tags = [...new Set(t.tags)]; }
    if (t.subtasks !== undefined && !Array.isArray(t.subtasks)) err(path + '/subtasks', 'must be an array');
    const kids = Array.isArray(t.subtasks) ? t.subtasks : [];
    if (t.done !== undefined && typeof t.done !== 'boolean') err(path + '/done', 'must be true or false');
    if (kids.length) { if (t.done !== undefined) warn(path + '/done', 'Ignored: a task with subtasks is done when all its subtasks are'); if (t.completedAt !== undefined) warn(path + '/completedAt', 'Ignored on a task with subtasks'); o.subtasks = kids.map((k, i) => task(k, `${path}/subtasks/${i}`, depth + 1)).filter(Boolean); }
    else { out.stats.leaves++; o.done = t.done === true; const c = dt(t.completedAt, path + '/completedAt'); if (o.done) o.completedAt = c || nowIso(); else if (t.completedAt !== undefined) warn(path + '/completedAt', 'Ignored on an open task'); }
    if (out.stats.tasks > LIM.tasks && !out.errors.some(e => e.msg.includes('20,000'))) err('(file)', 'More than 20,000 tasks');
    return o;
  };
  const proj = (p, path, parentId, depth) => {
    if (!isObj(p)) { err(path, 'must be an object'); return; } out.stats.projects++;
    if (depth > 32) { err(path, `Projects are nested ${depth} levels deep; the limit is 32`); return; }
    if (depth > 8 && !warnedPD) { warnedPD = true; warn(path, `Projects are nested ${depth} levels deep`); }
    Object.keys(p).filter(k => !['id', 'name', 'shortDescription', 'longDescription', 'status', 'color', 'dueDate', 'createdAt', 'tasks', 'subprojects'].includes(k)).forEach(k => warn(path + '/' + k, 'Unknown property, ignored'));
    const np = { id: 'p' + (++_n), parentId, collapsed: false, name: str(p.name, path + '/name', 120, true), shortDescription: str(p.shortDescription, path + '/shortDescription', 200), longDescription: str(p.longDescription, path + '/longDescription', 20000), status: 'active', color: '#257de0', dueDate: date(p.dueDate, path + '/dueDate'), createdAt: (dt(p.createdAt, path + '/createdAt') || TODAY + 'T09:00:00Z').slice(0, 10), tasks: [] };
    if (p.status !== undefined) { if (!['active', 'paused', 'archived'].includes(p.status)) err(path + '/status', 'must be active, paused or archived'); else np.status = p.status; }
    if (p.color !== undefined) { if (typeof p.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(p.color)) err(path + '/color', 'must be a hex colour like #2F5BEA'); else np.color = p.color; }
    if (p.tasks !== undefined && !Array.isArray(p.tasks)) err(path + '/tasks', 'must be an array');
    np.tasks = (Array.isArray(p.tasks) ? p.tasks : []).map((t, i) => task(t, `${path}/tasks/${i}`, 1)).filter(Boolean); out.built.push(np);
    if (p.subprojects !== undefined) { if (!Array.isArray(p.subprojects)) err(path + '/subprojects', 'must be an array'); else p.subprojects.forEach((sp, i) => proj(sp, `${path}/subprojects/${i}`, np.id, depth + 1)); }
  };
  list.forEach(([path, p]) => proj(p, path, null, 1));
  return out;
}
function doImport() {
  const r = validateImport(state.importText); if (r.errors.length) return; commit();
  r.built.forEach(p => { annotate(p.tasks); state.projects.push(p); }); const first = r.built[0];
  state.modal = null; state.projectId = first.id; state.view = 'outline'; state.selectedId = null; state.focusId = null; state.query = ''; render();
  showToast(`Imported “${first.name}”${r.built.length > 1 ? ` with ${r.built.length - 1} more project${r.built.length === 2 ? '' : 's'}` : ''}`, true);
}
const TEMPLATE = '{\n  "schemaVersion": 1,\n  "project": {\n    "name": "Pack for trip",\n    "shortDescription": "Everything before the flight.",\n    "tasks": [\n      { "title": "Passport", "done": true },\n      { "title": "Clothes", "subtasks": [ { "title": "Socks" }, { "title": "Jacket", "priority": "high" } ] }\n    ]\n  }\n}\n';
const AI_PROMPT = 'Create a project plan as JSON that follows the attached JSON Schema (schemaVersion 1). Use project.name, shortDescription and longDescription. Break the work into top-level tasks with nested "subtasks" as deep as is useful. Give every task a "title"; add "shortDescription" and "description" only where they help. Leave "done" as false. Output only the JSON.';
const BAD_EXAMPLE = '{\n  "schemaVersion": 1,\n  "project": {\n    "name": "Plan the offsite",\n    "tasks": [\n      { "title": "Venue", "done": true, "subtasks": [ { "title": "Shortlist 3 venues" }, { "shortDescription": "forgot the title" } ] },\n      { "title": "Catering", "priority": "urgent", "dueDate": "12/31/2026", "colour": "red" }\n    ]\n  }\n}\n';
async function copy(text, label) { try { await navigator.clipboard.writeText(text); showToast(label + ' copied'); } catch { showToast('Could not copy. Select the text and copy it manually.'); } }

/* ---------- small renderers ---------- */
const md = s => {
  const inl = x => x.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>'); let out = '', list = false;     // raw HTML is escaped first: no HTML in Markdown, ever
  for (const l of esc(s).split('\n')) { const li = /^\s*[-*]\s+(.*)$/.exec(l); if (li) { if (!list) { out += '<ul>'; list = true; } out += `<li>${inl(li[1])}</li>`; } else { if (list) { out += '</ul>'; list = false; } if (l.trim()) out += `<p>${inl(l)}</p>`; } }
  return out + (list ? '</ul>' : '');
};
const pctOf = (d, t) => t ? Math.round(100 * d / t) : 0;
function dueChip(t) {
  if (!t.dueDate) return ''; const open = !isComplete(t) && !(t.done && !t.subtasks.length), n = dayDiff(TODAY, t.dueDate);
  if (open && n < 0) return `<span class="chip over">${ic('alert', 12)}Overdue ${-n}d</span>`;
  if (open && n <= 7) return `<span class="chip soon">${ic('clock', 12)}${fmt(t.dueDate)} · ${n === 0 ? 'today' : n + 'd'}</span>`;
  return `<span class="chip">${fmt(t.dueDate)}</span>`;
}
function rowHtml({ t, depth }) {
  const branch = t.subtasks.length > 0, complete = isComplete(t), sel = state.selectedId === t.id, edit = state.editingId === t.id, pct = t._total ? t._done / t._total : 0;
  const checked = branch ? (complete ? 'true' : t._done ? 'mixed' : 'false') : String(t.done);
  const box = branch
    ? `<button class="check branch ${complete ? 'on' : ''}" role="checkbox" aria-checked="${checked}" aria-label="Mark all of “${esc(t.title)}” ${complete ? 'open' : 'done'}" data-act="toggle" data-id="${t.id}">${ring(pct, 20, 2.6)}<svg class="tick" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${P_.check}</svg></button>`
    : `<button class="check ${t.done ? 'on' : ''}" role="checkbox" aria-checked="${checked}" aria-label="Done: ${esc(t.title)}" data-act="toggle" data-id="${t.id}"><svg class="tick" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${P_.check}</svg></button>`;
  return `<div class="row ${sel ? 'sel' : ''} ${edit ? 'editing' : ''} ${(branch ? complete : t.done) ? 'done' : ''}" role="treeitem" aria-level="${depth + 1}" ${branch ? `aria-expanded="${!t.collapsed || !!state.query}"` : ''} aria-selected="${sel}" data-act="select" data-id="${t.id}">
    <span class="handle" title="Drag to reorder (designed, not wired in this prototype)">${ic('grip', 14)}</span>
    <span class="guides" style="--d:${Math.min(depth, 8)}"></span>
    ${branch ? `<button class="chev" aria-expanded="${!t.collapsed}" aria-label="${t.collapsed ? 'Expand' : 'Collapse'} “${esc(t.title)}”" data-act="chev" data-id="${t.id}">${ic('chevron', 14)}</button>` : '<span class="chev none"></span>'}
    ${box}
    <div class="tt">${edit ? `<input class="title-input" value="${esc(t.title)}" placeholder="Task title" aria-label="Task title" data-edit="${t.id}" maxlength="200">` : `<span class="title">${esc(t.title) || '<span style="color:var(--ink-2)">Untitled</span>'}</span>`}${t.shortDescription ? `<span class="sdesc">${esc(t.shortDescription)}</span>` : ''}</div>
    <div class="meta">${t.tags.slice(0, 2).map(g => `<span class="tag">#${esc(g)}</span>`).join('')}${dueChip(t)}${branch ? `<span class="count" title="${t._done} of ${t._total} tasks done">${t._done}/${t._total}</span>` : ''}${t.priority !== 'none' ? prioIc(t.priority) : ''}</div>
  </div>`;
}
const progressLine = (p, label) => `<div class="pbar"><span class="pct">${p._total ? pctOf(p._done, p._total) + '%' : '–'}</span><div class="bar" role="progressbar" aria-label="${esc(label)} progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctOf(p._done, p._total)}"><i style="width:${pctOf(p._done, p._total)}%"></i></div><span class="count">${p._total ? `${p._done} of ${p._total} tasks` : 'No tasks yet'}</span></div>`;

/* ---------- render: sidebar / toolbar ---------- */
function renderSidebar() {
  const all = flatProjects().map(x => x.p), cur = p => p.id === state.projectId && state.view !== 'home';
  $('#sidebar').innerHTML = `<div class="sb-inner"><div class="sb-top"><span class="brand"><i>${ic('logo', 14)}</i>Tally</span></div>
  <button class="nav" data-act="home" ${state.view === 'home' ? 'aria-current="page"' : ''}>${ic('home')}Home</button>
  <button class="nav" data-act="palette">${ic('search')}Search<span class="kbd">⌘K</span></button>
  <div class="sb-label">Projects<button data-act="new" aria-label="New project" title="New project (⌘N)">${ic('plus', 14)}</button></div>
  <div role="list" aria-label="Projects">${all.map(p => `<button class="nav" role="listitem" data-act="open" data-id="${p.id}" title="${esc(projectPath(p).map(a => a.name).join(' › '))}" ${cur(p) ? 'aria-current="page"' : ''}><span class="pdot" style="background:${esc(p.color)}"></span><span class="pname">${esc(p.name)}</span><span class="ppct">${p._total ? pctOf(p._done, p._total) + '%' : ''}</span></button>`).join('') || '<div style="padding:6px 10px;color:var(--ink-2);font-size:13px">No projects yet.</div>'}</div>
  <div class="sb-foot"><button class="nav" data-act="import">${ic('upload')}Import JSON…<span class="kbd">⌘⇧I</span></button><button class="nav" data-act="shortcuts">${ic('keys')}Keyboard shortcuts<span class="kbd">?</span></button></div></div>`;
}
function renderToolbar() {
  const p = P(), tb = $('#toolbar'), search = `<button class="searchpill" data-act="palette" aria-label="Search or jump to">${ic('search', 14)}<span class="txt">Search or jump to…</span><span class="kbd">⌘K</span></button>`;
  if (state.view === 'home' || !p) { tb.innerHTML = `<div class="tb-title"><span class="t">Projects</span></div><span class="sp"></span>${search}<button class="btn" data-act="import">${ic('upload', 14)}<span class="bt">Import JSON</span></button><button class="btn primary" data-act="new">${ic('plus', 14)}<span class="bt">New project</span></button>`; return; }
  const crumbs = projectPath(p).slice(0, -1).map(a => `<button class="tbcrumb" data-act="open" data-id="${a.id}" data-keep="1">${esc(a.name)}</button><span class="sep" aria-hidden="true">›</span>`).join('');
  tb.innerHTML = `<div class="tb-title">${crumbs}<span class="pdot" style="background:${esc(p.color)}"></span><span class="t">${esc(p.name)}</span></div>
    <div class="tabs" role="tablist"><button role="tab" aria-selected="${state.view === 'outline'}" data-act="view" data-v="outline">${ic('outline', 14)}Outline</button><button role="tab" aria-selected="${state.view === 'dashboard'}" data-act="view" data-v="dashboard">${ic('chart', 14)}Dashboard</button></div>
    <span class="sp"></span>${search}<button class="btn" data-act="export">${ic('download', 14)}<span class="bt">Export</span></button>
    ${state.view === 'outline' ? `<button class="btn sq" data-act="inspector" aria-pressed="${state.inspector}" aria-label="Toggle inspector" title="Toggle inspector (⌘⌥I)">${ic('inspector')}</button>` : ''}`;
}

/* ---------- render: content ---------- */
function homeHtml() {
  const tops = childProjects(null);
  if (!tops.length) return `<div class="empty">${ic('outline', 36)}<h2>Plan something</h2><p>A project is a tree of tasks. Tick them off and every branch shows its own progress.</p><div class="acts"><button class="btn primary" data-act="new">${ic('plus', 14)}New project</button><button class="btn" data-act="import">${ic('upload', 14)}Import JSON</button></div><p style="font-size:12.5px">Tip: drop a .json file anywhere on this window.</p></div>`;
  let od = 0, wk = 0; tops.forEach(p => { const m = metrics(p); od += m.overdue.length; eachLeaf(p, t => { if (t.done && t.completedAt && dayDiff(t.completedAt, TODAY) <= 6) wk++; }); });
  const act = tops.filter(p => p.status === 'active').length;
  const nsub = p => { let n = 0; (function c(q) { for (const k of childProjects(q.id)) { n++; c(k); } })(p); return n; };
  return `<div class="home-head"><h1>Projects</h1><div class="hstats"><div class="stat"><b>${act}</b><span>Active projects</span></div><div class="stat"><b>${wk}</b><span>Tasks done this week</span></div><div class="stat over"><b>${od}</b><span>${ic('alert', 13)}Overdue</span></div></div></div>
  <div class="pgrid">${tops.map(p => `<button class="pcard" data-act="open" data-id="${p.id}"><div class="top"><div class="ringwrap">${ring(p._total ? p._done / p._total : 0, 60, 6)}<span class="lab">${p._total ? pctOf(p._done, p._total) + '%' : '–'}</span></div><div><h2><span class="pdot" style="background:${esc(p.color)}"></span>${esc(p.name)}</h2><p class="sd">${esc(p.shortDescription) || '&nbsp;'}</p></div></div>
    <div class="strip" aria-hidden="true">${sectionsOf(p).map(s => `<i style="flex:${s._total || 1}"><b style="display:block;width:${pctOf(s._done, s._total)}%"></b></i>`).join('')}</div>
    <div class="pfoot"><span>${p._done} of ${p._total} tasks${nsub(p) ? ` · ${nsub(p)} subproject${nsub(p) === 1 ? '' : 's'}` : ''}</span><span>${p.dueDate ? 'Due ' + fmtY(p.dueDate) : 'No due date'}</span></div></button>`).join('')}
    <button class="pcard new" data-act="new">${ic('plus', 22)}<b style="color:var(--ink)">New project</b><span style="font-size:13px">or drop a JSON file to import</span></button></div>`;
}
function projectHeader(p) {
  const f = state.focusId ? findNode(p.tasks, state.focusId) : null;
  if (f) { const path = pathTo(p.tasks, f.t.id); return `<div class="ph"><div class="crumbs"><button data-act="zoom" data-id="">${esc(p.name)}</button>${path.slice(0, -1).map(a => `<span>›</span><button data-act="zoom" data-id="${a.id}">${esc(a.title)}</button>`).join('')}</div><h1>${esc(f.t.title)}</h1>${f.t.shortDescription ? `<p class="short">${esc(f.t.shortDescription)}</p>` : ''}${progressLine(f.t, f.t.title)}</div>`; }
  return `<div class="ph"><h1>${esc(p.name)}</h1>${p.shortDescription ? `<p class="short">${esc(p.shortDescription)}</p>` : ''}${p.longDescription ? `<details class="about"><summary>About this project</summary><div class="md">${md(p.longDescription)}</div></details>` : ''}${progressLine(p, p.name)}</div>`;
}
function treeHtml(p) {
  const rows = visibleRows(p);
  if (!p.tasks.length && !state.focusId) return `<div class="empty">${ic('outline', 36)}<h2>Type your first task</h2><p>Press <span class="kbd">Enter</span> for a new task, <span class="kbd">Tab</span> to make it a subtask. Nest as deep as you like.</p><div class="acts"><button class="btn primary" data-act="addtop">${ic('plus', 14)}Add task</button><button class="btn" data-act="import">${ic('upload', 14)}Import JSON</button></div></div>`;
  return `<div class="tree" role="tree" aria-label="Tasks">${rows.map(rowHtml).join('') || '<p style="color:var(--ink-2)">No tasks match your filter.</p>'}</div><button class="addrow" data-act="addtop">${ic('plus', 14)}Add task<span class="kbd">Enter</span></button>`;
}
function subprojectsHtml(p) {
  const kids = childProjects(p.id); if (!kids.length || state.focusId) return '';
  return `<div class="subs"><div class="subs-h">Subprojects</div>${kids.map(c => `<button class="subrow" data-act="open" data-id="${c.id}"><span class="pdot" style="background:${esc(c.color)}"></span><span class="n">${esc(c.name)}</span><span class="bar" aria-hidden="true"><i style="width:${pctOf(c._done, c._total)}%"></i></span><span class="count">${c._done}/${c._total}</span><span class="count dd">${c.dueDate ? fmt(c.dueDate) : ''}</span></button>`).join('')}</div>${p.tasks.length ? '<div class="subs-h" style="margin:4px 0 6px">Tasks in this project</div>' : ''}`;
}
function outlineHtml(p) { return `${projectHeader(p)}${subprojectsHtml(p)}<div class="bar-row">${state.focusId ? '<span></span>' : `<button class="btn ghost" data-act="newsub" data-id="${p.id}">${ic('plus', 14)}Add subproject</button>`}<label class="filter">${ic('search', 14)}<input data-field="query" placeholder="Filter tasks…" value="${esc(state.query)}" aria-label="Filter tasks"></label></div><div id="tree-wrap">${treeHtml(p)}</div>`; }
function dashHtml(p) {
  if (!p._total) return `<div class="empty">${ic('chart', 36)}<h2>Nothing to track yet</h2><p>Add tasks in the outline and this dashboard fills in by itself.</p><div class="acts"><button class="btn primary" data-act="view" data-v="outline">Open outline</button></div></div>`;
  const m = metrics(p), pct = pctOf(p._done, p._total), left = p.dueDate ? dayDiff(TODAY, p.dueDate) : null, rem = p._total - p._done;
  const li = (t, extra, act = 'goto') => `<div class="li"><button class="check ${t.done ? 'on' : ''}" role="checkbox" aria-checked="${t.done}" aria-label="Done: ${esc(t.title)}" data-act="toggle" data-id="${t.id}"><svg class="tick" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${P_.check}</svg></button><button class="tx" style="text-align:left" data-act="goto" data-id="${t.id}"><b>${esc(t.title)}</b><small>${extra}</small></button>${dueChip(t)}</div>`;
  const first = a => a[0] ? `data-act="goto" data-id="${a[0].id}"` : 'disabled';
  return `<div class="ph" style="margin-bottom:16px"><h1>${esc(p.name)}</h1>${p.shortDescription ? `<p class="short">${esc(p.shortDescription)}</p>` : ''}</div><div class="dash">
  <section class="card c-hero" aria-label="Overall progress"><div class="hero">${ring(p._done / p._total, 176, 14)}<span class="big">${pct}%</span></div><div class="hero-sub">${p._done} of ${p._total} tasks done</div><div class="hero-sub2">${left === null ? 'No due date' : left >= 0 ? `Due ${fmtY(p.dueDate)} · ${left} days left` : `Was due ${fmtY(p.dueDate)}`}</div></section>
  <div class="stack c-right"><section class="card c-strip" aria-label="Status"><h3>Status</h3><div class="stats4"><div class="stat"><b>${p._done}</b><span>Done</span></div><div class="stat"><b>${rem}</b><span>Remaining</span></div><button class="stat over" ${first(m.overdue)}><b>${m.overdue.length}</b><span>${ic('alert', 13)}Overdue</span></button><button class="stat soon" ${first(m.soon)}><b>${m.soon.length}</b><span>${ic('clock', 13)}Due in 7 days</span></button></div></section>
  <section class="card c-sections"><h3>Progress by section</h3>${sectionsOf(p).map(s => `<button class="secrow" data-act="${s.kind === 'project' ? 'open' : 'zoom'}" ${s.kind === 'project' ? 'data-keep="1"' : ''} data-id="${s.id}" aria-label="${esc(s.title)}: ${s._done} of ${s._total} done"><span class="n">${esc(s.title)}</span><span class="bar" aria-hidden="true"><i style="width:${pctOf(s._done, s._total)}%"></i></span><span class="count">${s._done}/${s._total}</span></button>`).join('')}</section></div>
  <section class="card c-burn"><h3>Burn-up</h3><div class="legend"><span><i style="background:var(--s1)"></i>Done</span><span><i style="background:var(--s2)"></i>Total scope</span></div><div class="chart" id="burn"></div><div class="pace" id="pace"></div><div id="burn-table"></div></section>
  <div class="stack c-side"><section class="card c-next"><h3>Up next</h3>${m.upNext.slice(0, 5).map(x => li(x.t, esc(x.sec.title))).join('') || '<p style="color:var(--ink-2)">Everything is done.</p>'}</section>
  <section class="card c-recent"><h3>Recently completed</h3>${m.recent.map(x => `<div class="li hov"><span class="check on" aria-hidden="true"><svg class="tick" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${P_.check}</svg></span><span class="tx"><b>${esc(x.t.title)}</b><small>${esc(stitle(x.s))}</small></span><span class="when">${rel(x.t.completedAt)}</span></div>`).join('') || '<p style="color:var(--ink-2)">Nothing ticked yet.</p>'}</section></div></div>`;
}
function drawBurn() {
  const host = $('#burn'), p = P(); if (!host || !p) return;
  const b = burnup(p); if (b.n < 1) { host.innerHTML = '<p style="color:var(--ink-2)">Not enough history yet.</p>'; return; }
  const W = Math.max(host.clientWidth, 300), H = 250, m = { l: 34, r: 78, t: 12, b: 28 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
  const yMax = Math.ceil(Math.max(...b.scope) * 1.12 / 5) * 5, x = i => m.l + iw * i / b.n, y = v => m.t + ih * (1 - v / yMax);
  const path = a => { let d = `M${x(0).toFixed(1)} ${y(a[0]).toFixed(1)}`; for (let i = 1; i <= b.n; i++) if (a[i] !== a[i - 1]) d += ` H${x(i).toFixed(1)} V${y(a[i]).toFixed(1)}`; return d + ` H${x(b.n).toFixed(1)}`; };
  let g = ''; for (let v = 0; v <= yMax; v += 10) g += `<line class="${v ? 'gl' : 'axl'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tk" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  for (let i = 0; i <= b.n; i += 7) if (i === 0 || b.n - i >= 8) g += `<text class="tk" x="${x(i)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : 'middle'}">${fmt(addDays(b.start, i))}</text>`;
  g += `<text class="tk" x="${x(b.n)}" y="${H - 8}" text-anchor="end">${fmt(TODAY)}</text>`;
  const sN = b.scope[b.n], dN = b.done[b.n], close = Math.abs(y(sN) - y(dN)) < 16;
  host.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Burn-up chart. On ${fmt(TODAY)}, ${dN} of ${sN} tasks are done. Scope grew from ${b.scope[0]} to ${sN} tasks since ${fmt(b.start)}.">${g}
    <path class="ln s2" d="${path(b.scope)}"/><path class="ln s1" d="${path(b.done)}"/>
    <line id="cx" class="cross" y1="${m.t}" y2="${m.t + ih}" style="display:none"/><circle id="cd1" class="dot s1" r="5" style="display:none"/><circle id="cd2" class="dot s2" r="5" style="display:none"/>
    <circle class="dot s2" cx="${x(b.n)}" cy="${y(sN)}" r="5"/><circle class="dot s1" cx="${x(b.n)}" cy="${y(dN)}" r="5"/>
    ${close ? '' : `<text class="lbl-end" x="${x(b.n) + 12}" y="${y(sN) + 4}">Scope ${sN}</text>`}<text class="lbl-end" x="${x(b.n) + 12}" y="${y(dN) + 4}">Done ${dN}</text>
    <rect id="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent"/></svg><div class="tip" id="tip" style="display:none"></div>`;
  const hit = $('#hit'), tip = $('#tip'), cx = $('#cx'), d1 = $('#cd1'), d2 = $('#cd2');
  hit.addEventListener('mousemove', e => {
    const r = hit.getBoundingClientRect(), i = Math.max(0, Math.min(b.n, Math.round((e.clientX - r.left) / r.width * b.n))), date = addDays(b.start, i);
    cx.setAttribute('x1', x(i)); cx.setAttribute('x2', x(i)); d1.setAttribute('cx', x(i)); d1.setAttribute('cy', y(b.done[i])); d2.setAttribute('cx', x(i)); d2.setAttribute('cy', y(b.scope[i]));
    [cx, d1, d2].forEach(n => n.style.display = '');
    tip.innerHTML = `<b>${fmtY(date)}</b><br><i style="background:var(--s1)"></i>Done ${b.done[i]}<br><i style="background:var(--s2)"></i>Scope ${b.scope[i]}<br>Remaining ${b.scope[i] - b.done[i]}`; tip.style.display = 'block';
    tip.style.top = (m.t + 6) + 'px'; tip.style.left = Math.min(x(i) + 14, W - 150) + 'px';
  });
  hit.addEventListener('mouseleave', () => { [cx, d1, d2, tip].forEach(n => n.style.display = 'none'); });
  const mt = metrics(p), rem = p._total - p._done, perWeek = mt.last28 / 4;
  $('#pace').textContent = b.n >= 14 && perWeek > 0 && rem > 0 ? `At the last-4-week pace (${perWeek.toFixed(1)} tasks a week) this finishes around ${fmtY(addDays(TODAY, Math.ceil(rem / perWeek * 7)))}${p.dueDate ? `; it is due ${fmtY(p.dueDate)}` : ''}. An estimate, not a promise.` : '';
  let rows = ''; for (let i = 0; i <= b.n; i += 7) rows += `<tr><td>${fmtY(addDays(b.start, i))}</td><td>${b.done[i]}</td><td>${b.scope[i]}</td><td>${b.scope[i] - b.done[i]}</td></tr>`; rows += `<tr><td>${fmtY(TODAY)}</td><td>${dN}</td><td>${sN}</td><td>${sN - dN}</td></tr>`;
  $('#burn-table').innerHTML = `<details class="tbl"><summary>View as table</summary><table><thead><tr><th>Date</th><th>Done</th><th>Scope</th><th>Remaining</th></tr></thead><tbody>${rows}</tbody></table></details>`;
}
function renderContent() {
  const p = P(), pane = $('#pane'); const keepScroll = pane.scrollTop;
  pane.innerHTML = state.view === 'home' || !p ? homeHtml() : state.view === 'dashboard' ? dashHtml(p) : outlineHtml(p); pane.scrollTop = keepScroll;
}
function renderTree() { const p = P(), w = $('#tree-wrap'); if (p && w) w.innerHTML = treeHtml(p); }
function renderInspector() {
  const el = $('#inspector'), p = P(), show = state.view === 'outline' && state.inspector && p; el.style.display = show ? '' : 'none'; if (!show) return;
  const f = state.selectedId && findNode(p.tasks, state.selectedId);
  if (!f) { el.innerHTML = `<div class="noinsp">${ic('inspector', 28)}<p>Select a task to see and edit its details.</p></div>`; return; }
  const t = f.t, path = pathTo(p.tasks, t.id).slice(0, -1), branch = t.subtasks.length > 0;
  el.innerHTML = `<div class="crumbs">${[p.name, ...path.map(a => a.title)].map(s => `<span>${esc(s)}</span>`).join('<span>›</span>')}</div>
  <div class="field"><label class="vh" for="f-title">Title</label><input id="f-title" class="in big" data-field="title" value="${esc(t.title)}" maxlength="200"></div>
  <div class="field"><label for="f-sd">Short description <span class="hint">one line</span></label><input id="f-sd" class="in" data-field="shortDescription" value="${esc(t.shortDescription)}" maxlength="200" placeholder="Shown under the title"></div>
  <div class="field"><label for="f-d">Description <span class="hint">Markdown</span></label><textarea id="f-d" class="in" rows="6" data-field="description" maxlength="10000" placeholder="Details, links, acceptance criteria…">${esc(t.description)}</textarea></div>
  <div class="row2"><div class="field"><label for="f-due">Due date</label><input id="f-due" class="in" type="date" data-field="dueDate" value="${t.dueDate || ''}"></div>
  <div class="field"><span class="lbl" id="prl">Priority</span><div class="seg2" role="group" aria-labelledby="prl">${['none', 'low', 'medium', 'high'].map(v => `<button data-act="prio" data-v="${v}" aria-pressed="${t.priority === v}" aria-label="${v}" title="${v}">${v === 'none' ? '–' : prioIc(v)}</button>`).join('')}</div></div></div>
  <div class="field"><label for="f-tag">Tags</label><div class="tagbox">${t.tags.map(g => `<span class="chip">#${esc(g)}<button data-act="rmtag" data-v="${esc(g)}" aria-label="Remove tag ${esc(g)}">${ic('x', 11)}</button></span>`).join('')}<input id="f-tag" data-field="newTag" placeholder="Add tag, press Enter" maxlength="40"></div></div>
  ${branch ? `<div class="field"><span class="lbl">Progress</span>${progressLine(t, t.title)}<ul class="kids">${t.subtasks.map(k => `<li><button data-act="select" data-id="${k.id}"><span class="check ${isComplete(k) ? 'on branch' : k.subtasks.length ? 'branch' : ''}" style="pointer-events:none;${k.subtasks.length && !isComplete(k) ? 'border:0' : ''}">${k.subtasks.length && !isComplete(k) ? ring(k._done / k._total, 20, 2.6) : ''}<svg class="tick" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${P_.check}</svg></span><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(k.title)}</span><span class="count">${k._done}/${k._total}</span></button></li>`).join('')}</ul></div>` : ''}
  <div class="minfo">Created ${fmt(t.createdAt)}${t.completedAt && t.done ? ' · Completed ' + fmt(t.completedAt) : ''}</div>
  <div class="iactions"><button class="btn" data-act="addchild" data-id="${t.id}">${ic('plus', 14)}Add subtask<span class="kbd" style="margin-left:auto">⌥↵</span></button><button class="btn" data-act="zoom" data-id="${t.id}">${ic('zoom', 14)}Focus on this task<span class="kbd" style="margin-left:auto">⌘→</span></button><button class="btn danger" data-act="delete" data-id="${t.id}">${ic('trash', 14)}Delete${branch ? ' with ' + (t._total) + ' tasks' : ''}<span class="kbd" style="margin-left:auto">⌫</span></button></div>`;
}

/* ---------- render: overlays ---------- */
const SHORTCUTS = [['New task below', 'Enter'], ['New subtask', '⌥↵'], ['Indent / outdent', 'Tab / ⇧Tab'], ['Toggle done', '⌘↵ · Space'], ['Edit title', 'Enter · double-click'], ['Stop editing', 'Esc'], ['Move selection', '↑ ↓'], ['Collapse / expand', '← →'], ['Reorder', '⌥↑ ⌥↓'], ['Focus on subtree', '⌘→'], ['Delete task', '⌫'], ['Undo / redo', '⌘Z / ⌘⇧Z'], ['Command palette', '⌘K'], ['Show / hide sidebar', '⌘\\'], ['New project', '⌘N (web: ⌥N)'], ['Import / export JSON', '⌘⇧I / ⌘⇧E'], ['Outline / dashboard', '⌘1 / ⌘2 (web: ⌥1 / ⌥2)']];
function palItems() {
  const q = state.pal.q.trim().toLowerCase(), p = P(), items = [], ok = s => !q || s.toLowerCase().includes(q);
  const cmds = [['New project…', '⌘N', () => newProject()], ['Toggle sidebar', '⌘\\', toggleSidebar], ['Import JSON…', '⌘⇧I', () => openModal('import')], ['Keyboard shortcuts', '?', () => openModal('shortcuts')], ['Toggle light / dark theme', '', () => setTheme(document.body.dataset.theme === 'dark' ? 'light' : 'dark')]];
  if (p) cmds.unshift(['New subproject in this project…', '', () => newProject(p.id)], ['Show dashboard', '⌘2', () => setView('dashboard')], ['Show outline', '⌘1', () => setView('outline')], ['Export this project as JSON', '⌘⇧E', exportCurrent], ['Toggle inspector', '⌘⌥I', () => { state.inspector = !state.inspector; render(); }]);
  cmds.filter(c => ok(c[0])).forEach(c => items.push({ g: 'Commands', t: c[0], k: c[1], run: c[2] }));
  flatProjects().filter(({ p: x }) => ok(x.name)).forEach(({ p: x }) => items.push({ g: 'Projects', t: x.name, s: [...projectPath(x).slice(0, -1).map(a => a.name), `${pctOf(x._done, x._total)}%`].join(' · '), run: () => openProject(x.id) }));
  if (q) { let n = 0; for (const x of state.projects) { eachOwnTask(x, (t, sec) => { if (n < 8 && t.title.toLowerCase().includes(q)) { n++; items.push({ g: 'Tasks', t: t.title, s: `${x.name} › ${sec.title}`, run: () => gotoTask(x.id, t.id) }); } }); } }
  return items;
}
function palHtml() {
  const items = state.pal.items = palItems(); let g = '', out = '';
  items.forEach((it, i) => { if (it.g !== g) { g = it.g; out += `<div class="pg">${g}</div>`; } out += `<button class="pi" role="option" aria-selected="${i === state.pal.i}" data-act="pal-run" data-i="${i}">${it.g === 'Projects' ? ic('outline', 14) : it.g === 'Tasks' ? ic('check', 14) : ic('search', 14)}<span>${esc(it.t)}</span>${it.s ? `<small>${esc(it.s)}</small>` : ''}${it.k ? `<span class="kbd">${it.k}</span>` : ''}</button>`; });
  return out || '<div class="pg">No results</div>';
}
function importResultHtml() {
  if (!state.importText.trim()) return `<div class="empty" style="padding:30px 10px">${ic('file', 30)}<p>Paste JSON, choose a file or drop one here. Nothing is imported until you confirm.</p></div>`;
  const r = state.importResult = validateImport(state.importText), ok = !r.errors.length;
  const head = ok ? `<div class="vr ok">${ic('check')}Ready to import · ${r.stats.projects} project${r.stats.projects === 1 ? '' : 's'} · ${r.stats.tasks} tasks (${r.stats.leaves} to tick) · depth ${r.stats.depth}${r.warnings.length ? ` · ${r.warnings.length} warning${r.warnings.length === 1 ? '' : 's'}` : ''}</div>` : `<div class="vr bad">${ic('alert')}${r.errors.length} error${r.errors.length === 1 ? '' : 's'}: fix these to import</div>`;
  const issues = `<ul class="issues">${r.errors.map(e => `<li>${ic('alert', 14, 'e')}<span><code>${esc(e.path)}</code> ${esc(e.msg)}</span></li>`).join('')}${r.warnings.map(e => `<li>${ic('alert', 14, 'w')}<span><code>${esc(e.path)}</code> ${esc(e.msg)}</span></li>`).join('')}</ul>`;
  let prev = ''; if (ok && r.built.length) { annotateList(r.built); const byId = new Map(r.built.map(x => [x.id, x])), depthOf = q => { let d = 0; for (let x = q; x.parentId; x = byId.get(x.parentId)) d++; return d; }; let n = 0; const row = (html, d) => { if (n++ < 40) prev += `<div style="padding-left:${d * 16}px">${html}</div>`; }; for (const q of r.built) { const d0 = depthOf(q); row(`<span class="pdot" style="background:${esc(q.color)}"></span><b>${esc(q.name)}</b><span class="cnt">${q._done}/${q._total}</span>`, d0); (function walk(ts, d) { for (const t of ts) { row(`${t.subtasks.length ? ic('chevron', 12) : '<span style="width:12px"></span>'}<span>${esc(t.title)}</span>${t.subtasks.length ? `<span class="cnt">${t._done}/${t._total}</span>` : ''}`, d); walk(t.subtasks, d + 1); } })(q.tasks, d0 + 1); } if (n > 40) prev += `<div style="color:var(--ink-2)">… ${n - 40} more rows</div>`; prev = `<div class="lbl" style="margin:6px 0">Preview</div><div class="prev">${prev}</div>`; }
  return head + issues + prev;
}
function renderOverlays() {
  const o = $('#overlays'), m = state.modal; let h = '';
  if (m === 'new') h = `<div class="scrim" data-act="scrim"><form class="modal" role="dialog" aria-modal="true" aria-labelledby="mt" id="newform"><div class="mh"><h2 id="mt">New project</h2><button class="btn ghost sq" type="button" data-act="close" aria-label="Close">${ic('x')}</button></div><div class="mb">
    <div class="field"><label for="n-name">Name <span class="hint">required</span></label><input id="n-name" class="in" name="name" maxlength="120" placeholder="e.g. Website redesign" required autocomplete="off"></div>
    <div class="field"><label for="n-sd">Short description <span class="hint">one line, shown on the project card</span></label><input id="n-sd" class="in" name="sd" maxlength="200" autocomplete="off"></div>
    <div class="field"><label for="n-ld">Long description <span class="hint">Markdown</span></label><textarea id="n-ld" class="in" name="ld" rows="4" maxlength="20000"></textarea></div>
    <div class="field"><label for="n-par">Parent project <span class="hint">optional: makes this a subproject</span></label><select id="n-par" class="in" name="parent"><option value="">None (top level)</option>${flatProjects().map(({ p, d }) => `<option value="${p.id}" ${state.newParent === p.id ? 'selected' : ''}>${'  '.repeat(d)}${esc(p.name)}</option>`).join('')}</select></div>
    <div class="row2"><div class="field"><label for="n-due">Due date <span class="hint">optional</span></label><input id="n-due" class="in" type="date" name="due"></div><div class="field"><span class="lbl" id="cl">Colour</span><div class="sw" role="group" aria-labelledby="cl">${['#257de0', '#00b894', '#f47230', '#6a4ce2', '#ee7fac'].map(c => `<button type="button" style="background:${c}" data-act="color" data-v="${c}" aria-pressed="${state.newColor === c}" aria-label="Colour ${c}">${state.newColor === c ? ic('check', 14) : ''}</button>`).join('')}</div></div></div></div>
    <div class="mf"><span class="l"><button class="btn ghost" type="button" data-act="import">${ic('upload', 14)}Import from JSON instead</button></span><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit" id="n-go" disabled>Create project</button></div></form></div>`;
  if (m === 'import') h = `<div class="scrim" data-act="scrim"><div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="mh"><h2 id="mt">Import from JSON</h2><button class="btn ghost sq" data-act="close" aria-label="Close">${ic('x')}</button></div><div class="mb"><div class="imp"><div>
    <label class="lbl" for="imp-t">JSON</label><textarea id="imp-t" class="in" data-field="importText" spellcheck="false" placeholder='{ "schemaVersion": 1, "project": { "name": "…", "tasks": [ … ] } }'>${esc(state.importText)}</textarea>
    <div class="drop">Drop a .json file here, or <label style="color:var(--link);cursor:pointer;text-decoration:underline">choose a file<input type="file" id="imp-f" accept=".json,application/json" style="display:none"></label></div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px"><button class="btn" data-act="load-valid">Valid example</button><button class="btn" data-act="load-bad">Example with problems</button><button class="btn ghost" data-act="copy-template">${ic('copy', 14)}Copy JSON template</button><button class="btn ghost" data-act="copy-prompt">${ic('copy', 14)}Copy AI prompt</button></div></div>
    <div id="imp-res" aria-live="polite">${importResultHtml()}</div></div></div>
    <div class="mf"><span class="l" style="color:var(--ink-2);font-size:12.5px">Creates a new project. Nothing is overwritten.</span><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="do-import" data-act="do-import" ${state.importResult && !state.importResult.errors.length && state.importText.trim() ? '' : 'disabled'}>Import project</button></div></div></div>`;
  if (m === 'palette') h = `<div class="scrim" data-act="scrim" style="padding-top:12vh"><div class="pal" role="dialog" aria-modal="true" aria-label="Command palette"><div class="pal-in">${ic('search')}<input id="pal-in" placeholder="Jump to a project or task, or run a command…" value="${esc(state.pal.q)}" aria-label="Search" autocomplete="off"></div><div id="pal-list" role="listbox">${palHtml()}</div></div></div>`;
  if (m === 'shortcuts') h = `<div class="scrim" data-act="scrim"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="mt"><div class="mh"><h2 id="mt">Keyboard shortcuts</h2><button class="btn ghost sq" data-act="close" aria-label="Close">${ic('x')}</button></div><div class="mb"><div class="sc-grid">${SHORTCUTS.map(s => `<div><span>${s[0]}</span><span class="kbd">${s[1]}</span></div>`).join('')}</div><p class="minfo">On the web, browsers reserve ⌘N and ⌘1–9, so the web build also binds ⌥N, ⌥1 and ⌥2. The Mac app uses the ⌘ versions through its native menu.</p></div></div></div>`;
  if (state.toast) h += `<div class="toast" role="status">${esc(state.toast.msg)}${state.toast.canUndo ? '<button data-act="undo">Undo</button>' : ''}</div>`;
  o.innerHTML = h;
}

/* ---------- render: everything ---------- */
function render() {
  state.rendering = true; annotateAll(); renderSidebar(); renderToolbar(); renderContent(); renderInspector(); renderOverlays();
  state.rendering = false; afterRender();
}
function afterRender() {
  if (state.view === 'dashboard') drawBurn();
  if (state.editingId) { const i = $('.title-input'); if (i) { i.focus(); const l = i.value.length; i.setSelectionRange(l, l); } }
  if (state.modal === 'new') { $('#n-name')?.focus(); }
  if (state.modal === 'palette') { const i = $('#pal-in'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  if (state.modal === 'import') { $('#imp-t')?.focus(); }
}
function openModal(m) { state.modal = m; if (m === 'palette') state.pal = { q: '', i: 0 }; if (m === 'import' && !state.importText) state.importResult = null; render(); }
function closeModal() { state.modal = null; render(); }
function setTheme(v) { document.body.dataset.theme = v; $$('#seg-theme button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); if (state.view === 'dashboard') drawBurn(); }
function setFrame(v) { document.body.dataset.frame = v; $$('#seg-frame button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); if (state.view === 'dashboard') requestAnimationFrame(drawBurn); }
function jump(v) {
  state.modal = null; state.editingId = null;
  if (['empty-home', 'empty-project'].includes(v)) { if (!state.undo.length || true) { state.projects = v === 'empty-home' ? [] : seed(); } }
  else if (!state.projects.length) state.projects = seed();
  if (v === 'empty-home') { state.projectId = null; state.view = 'home'; }
  else if (v === 'empty-project') { const p = { id: 'p' + (++_n), name: 'Untitled project', shortDescription: '', longDescription: '', color: '#257de0', dueDate: null, createdAt: TODAY, status: 'active', tasks: [] }; state.projects.push(p); state.projectId = p.id; state.view = 'outline'; }
  else if (v === 'home') state.view = 'home';
  else { const want = v === 'dashboard-parent' ? 'Q1 Launch' : 'Website Redesign'; if (!P() || P().name !== want) state.projectId = (state.projects.find(x => x.name === want) || state.projects[0]).id; if (['outline', 'dashboard', 'dashboard-parent'].includes(v)) state.view = v === 'outline' ? 'outline' : 'dashboard'; if (v === 'outline' && !(state.selectedId && findNode(P().tasks, state.selectedId))) { const p = P(); state.selectedId = p.tasks[0]?.subtasks[1]?.subtasks[2]?.id || p.tasks[0]?.id || null; } }
  state.focusId = v === 'outline' || v === 'dashboard' ? null : state.focusId; state.query = '';
  if (['new', 'import', 'palette', 'shortcuts'].includes(v)) { state.newParent = null; if (v === 'import') state.importText = ''; if (v === 'palette') state.pal = { q: '', i: 0 }; state.modal = v; if (v === 'import') state.importResult = null; if (!P()) state.view = 'home'; }
  render();
}
function resetDemo() { state.projects = seed(); state.projectId = state.projects[0].id; state.view = 'outline'; state.selectedId = null; state.focusId = null; state.editingId = null; state.query = ''; state.modal = null; state.undo = []; state.redo = []; state.toast = null; $('#screen').value = 'outline'; jump('outline'); }

/* ---------- events ---------- */
const mod = e => e.metaKey || e.ctrlKey;
$('#win').addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return; const a = el.dataset.act, id = el.dataset.id;
  if (a === 'scrim') { if (e.target === el) closeModal(); return; }
  if (a === 'select') { if (state.editingId && state.editingId !== id) { const keep = id; finishEdit(); state.selectedId = keep; render(); return; } state.selectedId = id; renderTreeKeep(); return; }
  if (a === 'toggle') { state.selectedId = id; e.stopPropagation(); toggle(id); return; }
  if (a === 'chev') { const t = findNode(P().tasks, id).t; t.collapsed = !t.collapsed; render(); return; }
  if (a === 'home') { state.view = 'home'; render(); return; }
  if (a === 'open') { state.modal = null; openProject(id, el.dataset.keep && state.view !== 'home' ? state.view : 'outline'); return; }
  if (a === 'newsub') { newProject(id); return; }
  if (a === 'view') { setView(el.dataset.v); return; }
  if (a === 'new') { newProject(); return; }
  if (a === 'import') { state.modal = null; openModal('import'); return; }
  if (a === 'export') { exportCurrent(); return; }
  if (a === 'palette') { openModal('palette'); return; }
  if (a === 'shortcuts') { openModal('shortcuts'); return; }
  if (a === 'close') { closeModal(); return; }
  if (a === 'inspector') { state.inspector = !state.inspector; render(); return; }
  if (a === 'addtop') { addTop(); return; }
  if (a === 'addchild') { addAfter(id, true); return; }
  if (a === 'delete') { removeTask(id); return; }
  if (a === 'zoom') { zoomTo(id || null); return; }
  if (a === 'goto') { const o = locate(id); if (o) gotoTask(o.p.id, id); return; }
  if (a === 'prio') { const t = findNode(P().tasks, state.selectedId).t; commit(); t.priority = el.dataset.v; render(); return; }
  if (a === 'rmtag') { const t = findNode(P().tasks, state.selectedId).t; commit(); t.tags = t.tags.filter(x => x !== el.dataset.v); render(); return; }
  if (a === 'color') { state.newColor = el.dataset.v; $$('.sw button').forEach(b => { b.setAttribute('aria-pressed', b.dataset.v === state.newColor); b.innerHTML = b.dataset.v === state.newColor ? ic('check', 14) : ''; }); return; }
  if (a === 'pal-run') { const it = state.pal.items[+el.dataset.i]; state.modal = null; it && it.run(); if (state.modal === null) render(); return; }
  if (a === 'load-valid') { state.importText = JSON.stringify(exportObj(state.projects.find(p => p.name === 'Q1 Launch') || childProjects(null)[0] || seed()[0]), null, 2); renderOverlays(); return; }
  if (a === 'load-bad') { state.importText = BAD_EXAMPLE; renderOverlays(); return; }
  if (a === 'copy-template') { copy(TEMPLATE, 'JSON template'); return; }
  if (a === 'copy-prompt') { copy(AI_PROMPT, 'AI prompt'); return; }
  if (a === 'do-import') { doImport(); return; }
  if (a === 'undo') { undo(); return; }
});
function renderTreeKeep() { render(); }
$('#win').addEventListener('dblclick', e => { const r = e.target.closest('.row'); if (r && !e.target.closest('button')) { state.selectedId = r.dataset.id; state.editingId = r.dataset.id; render(); } });
$('#win').addEventListener('input', e => {
  const t = e.target;
  if (t.matches('.title-input')) { const f = findNode(P().tasks, t.dataset.edit); f.t.title = t.value; const it = $('#f-title'); if (it) it.value = t.value; return; }
  if (t.id === 'n-name') { $('#n-go').disabled = !t.value.trim(); return; }
  if (t.id === 'pal-in') { state.pal.q = t.value; state.pal.i = 0; $('#pal-list').innerHTML = palHtml(); return; }
  if (t.id === 'imp-t') { state.importText = t.value; $('#imp-res').innerHTML = importResultHtml(); $('#do-import').disabled = !(state.importResult && !state.importResult.errors.length); return; }
  if (t.dataset.field === 'query') { state.query = t.value; renderTree(); return; }
  if (t.dataset.field && state.selectedId && P()) {
    const f = findNode(P().tasks, state.selectedId); if (!f || t.dataset.field === 'newTag') return;
    f.t[t.dataset.field] = t.dataset.field === 'dueDate' ? (t.value || null) : t.value; renderContent(); renderToolbar(); renderSidebar();
  }
});
$('#win').addEventListener('change', e => { if (e.target.id === 'imp-f') readFile(e.target.files[0]); });
$('#win').addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'newform') { const d = new FormData(e.target); if (String(d.get('name')).trim()) createProject({ name: d.get('name'), sd: d.get('sd'), ld: d.get('ld'), due: d.get('due'), parent: d.get('parent') }); } });
$('#win').addEventListener('focusout', e => { if (state.rendering) return; if (e.target.matches?.('.title-input') && state.editingId) setTimeout(() => { if (state.editingId && !document.activeElement?.matches('.title-input')) finishEdit(); }, 0); });

function readFile(f) { if (!f) return; const r = new FileReader(); r.onload = () => { state.importText = String(r.result); if (state.modal !== 'import') { state.modal = 'import'; render(); } else renderOverlays(); }; r.readAsText(f); }
let dragDepth = 0; const win = $('#win');
win.addEventListener('dragenter', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; if (!$('.dropov')) win.insertAdjacentHTML('beforeend', '<div class="dropov">Drop a .json file to import</div>'); } });
win.addEventListener('dragover', e => e.preventDefault());
win.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('.dropov')?.remove(); } });
win.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; $('.dropov')?.remove(); readFile(e.dataTransfer.files[0]); });

document.addEventListener('keydown', e => {
  const k = e.key, tgt = e.target.nodeType === 1 ? e.target : document.body, typing = tgt.matches('input,textarea,select'), editing = tgt.matches('.title-input'), p = P();
  if (mod(e) && k.toLowerCase() === 'k') { e.preventDefault(); state.modal === 'palette' ? closeModal() : openModal('palette'); return; }
  if (mod(e) && k === '\\') { e.preventDefault(); toggleSidebar(); return; }
  if (state.modal) {
    if (k === 'Escape') { e.preventDefault(); closeModal(); return; }
    if (state.modal === 'palette') {
      const n = state.pal.items?.length || 0;
      if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); state.pal.i = (state.pal.i + (k === 'ArrowDown' ? 1 : -1) + n) % (n || 1); $('#pal-list').innerHTML = palHtml(); $('#pal-list [aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }
      if (k === 'Enter') { e.preventDefault(); const it = state.pal.items[state.pal.i]; state.modal = null; it && it.run(); if (state.modal === null) render(); }
    }
    return;
  }
  const alt = e.altKey && !mod(e);
  if ((mod(e) && k === 'n') || (alt && k.toLowerCase() === 'n')) { e.preventDefault(); newProject(); return; }
  if (mod(e) && e.shiftKey && k.toLowerCase() === 'i') { e.preventDefault(); openModal('import'); return; }
  if (mod(e) && e.shiftKey && k.toLowerCase() === 'e') { e.preventDefault(); exportCurrent(); return; }
  if (((mod(e) && k === '1') || (alt && k === '1')) && p) { e.preventDefault(); setView('outline'); return; }
  if (((mod(e) && k === '2') || (alt && k === '2')) && p) { e.preventDefault(); setView('dashboard'); return; }
  if (mod(e) && e.altKey && k.toLowerCase() === 'i') { e.preventDefault(); state.inspector = !state.inspector; render(); return; }
  if (mod(e) && !typing && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (state.view !== 'outline' || !p) { if (k === '?' && !typing) { openModal('shortcuts'); } return; }
  if (editing) {
    const id = tgt.dataset.edit;
    if (k === 'Escape') { e.preventDefault(); finishEdit(); }
    else if (k === 'Enter' && mod(e)) { e.preventDefault(); toggle(id); }
    else if (k === 'Enter' && e.altKey) { e.preventDefault(); if (tgt.value.trim()) addAfter(id, true); }
    else if (k === 'Enter') { e.preventDefault(); if (!tgt.value.trim()) finishEdit(); else addAfter(id, false); }
    else if (k === 'Tab') { e.preventDefault(); e.shiftKey ? outdent(id) : indent(id); }
    else if (k === 'Backspace' && !tgt.value) { e.preventDefault(); removeTask(id, true); }
    else if (alt && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); move(id, k === 'ArrowUp' ? -1 : 1); }
    else if ((k === 'ArrowUp' || k === 'ArrowDown') && !e.shiftKey) { e.preventDefault(); const rows = visibleRows(p), i = rows.findIndex(r => r.t.id === id), n = rows[i + (k === 'ArrowUp' ? -1 : 1)]; if (n) { state.editingId = n.t.id; state.selectedId = n.t.id; render(); } }
    return;
  }
  if (typing) { if (k === 'Escape') tgt.blur(); else if (k === 'Enter' && tgt.dataset.field === 'newTag' && tgt.value.trim() && state.selectedId) { e.preventDefault(); const t = findNode(p.tasks, state.selectedId).t, v = tgt.value.trim().replace(/^#/, ''); if (!t.tags.includes(v)) { commit(); t.tags.push(v); } render(); $('#f-tag')?.focus(); } return; }
  const rows = visibleRows(p), i = rows.findIndex(r => r.t.id === state.selectedId), cur = rows[i]?.t, inTree = tgt === document.body || tgt.closest('.tree') || tgt.closest('.addrow');
  if (!inTree) return;
  const sel = id => { state.selectedId = id; render(); $(`.row[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }); };
  if (k === 'ArrowDown') { e.preventDefault(); const n = rows[i + 1] || rows[0]; n && sel(n.t.id); }
  else if (k === 'ArrowUp') { e.preventDefault(); const n = rows[i - 1] || rows[rows.length - 1]; n && sel(n.t.id); }
  else if (!cur) { if (k === 'Enter' && !rows.length) addTop(); else if (k === '?') openModal('shortcuts'); }
  else if (alt && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); move(cur.id, k === 'ArrowUp' ? -1 : 1); }
  else if (k === 'ArrowRight' && mod(e)) { e.preventDefault(); zoomTo(cur.id); }
  else if (k === 'ArrowLeft' && mod(e)) { e.preventDefault(); if (state.focusId) { const path = pathTo(p.tasks, state.focusId); zoomTo(path.length > 1 ? path[path.length - 2].id : null); } }
  else if (k === 'ArrowRight') { e.preventDefault(); if (cur.subtasks.length && cur.collapsed) { cur.collapsed = false; render(); } else if (cur.subtasks.length) sel(cur.subtasks[0].id); }
  else if (k === 'ArrowLeft') { e.preventDefault(); if (cur.subtasks.length && !cur.collapsed) { cur.collapsed = true; render(); } else { const par = findNode(p.tasks, cur.id).parent; if (par && par.id !== state.focusId) sel(par.id); } }
  else if (k === ' ' || (k === 'Enter' && mod(e))) { e.preventDefault(); toggle(cur.id); }
  else if (k === 'Enter' && e.altKey) { e.preventDefault(); addAfter(cur.id, true); }
  else if (k === 'Enter' || k.toLowerCase() === 'e') { e.preventDefault(); state.editingId = cur.id; render(); }
  else if (k === 'Tab') { e.preventDefault(); e.shiftKey ? outdent(cur.id) : indent(cur.id); }
  else if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); removeTask(cur.id); }
  else if (k === '?') { openModal('shortcuts'); }
  else if (k === 'Escape') { if (state.query) { state.query = ''; render(); } else if (state.focusId) zoomTo(null); }
});

$('#screen').addEventListener('change', e => jump(e.target.value));
$('#seg-theme').addEventListener('click', e => e.target.dataset.v && setTheme(e.target.dataset.v));
$('#seg-frame').addEventListener('click', e => e.target.dataset.v && setFrame(e.target.dataset.v));
$('#reset').addEventListener('click', resetDemo);
window.addEventListener('resize', () => { if (state.view === 'dashboard') drawBurn(); });
const qs = new URLSearchParams(location.search);
if (qs.get('theme')) setTheme(qs.get('theme')); if (qs.get('frame')) setFrame(qs.get('frame'));
$('#sbtoggle').innerHTML = ic('sidebar'); $('#sbtoggle').addEventListener('click', toggleSidebar);
let savedSidebar = null; try { savedSidebar = localStorage.getItem('tally.sidebar'); } catch { /* ignore */ }
setSidebar((qs.get('sidebar') || savedSidebar) !== 'closed', false);
$('.app').addEventListener('transitionend', e => { if (e.target === e.currentTarget && state.view === 'dashboard') drawBurn(); });
resetDemo(); if (qs.get('screen')) { $('#screen').value = qs.get('screen'); jump(qs.get('screen')); }
window.tally = { state, toggle, validateImport, parseOutline, annotate, exportObj, render, jump, metrics, burnup };   // handy for debugging in the console
