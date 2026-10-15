# 02 · Product spec

> Working title: **Tally** (placeholder). Status: draft for review, v0.1.

## 1. Vision

A small, fast project tracker where **a project is a tree of tasks you tick off, and the progress of every branch is worked out for you**.

Create a project by typing it with the keyboard, clicking it together with the mouse, or dropping in a JSON file. Then tick tasks and watch every parent, and the project dashboard, update instantly.

**Who it's for (v1):** one person managing their own projects: side projects, client work, study plans, renovations, launches. No accounts, no teams.

**Principles:** (see [research](01-research.md) §4) one recursive task type · progress is derived, never typed · keyboard-first · calm by default · instant and local · open JSON format.

---

## 2. Concepts and vocabulary

| Term | Meaning |
|---|---|
| **Project** | Container for tasks. Has a **name**, a **short description** (one line) and a **long description** (Markdown). **Projects nest**: a project can hold subprojects, to any depth, and its progress includes all of them. |
| **Subproject** | A project whose parent is another project. Same type, different depth. |
| **Task** | One item in the tree. Has a **title** (the line you tick), a **short description** (one line under the title) and a **description** (Markdown, medium-long). |
| **Subtask / sub-subtask…** | Just a task whose parent is another task. The UI says "subtask" but the data has one type. No depth limit. |
| **Leaf** | A task with no subtasks. **Only leaves have a tick that you control.** |
| **Branch** | A task with at least one subtask. Its state is derived from its leaves. |
| **Progress** | `done leaves ÷ total leaves` in a subtree. Shown as `3/7` and a bar on every branch, and as a ring on the project. |

**Counting rule:** in counts such as "13 of 30 tasks", *tasks* means **tickable leaves**. A branch has no tick of its own, so it isn't counted again. The import preview shows both numbers, e.g. `42 tasks (30 to tick)`.
| **Focus** | Zooming the outline so one task's subtree is the whole view (breadcrumbs show the path). |

> **Assumption to confirm:** you described tasks as having "a short description and a medium-long description". I've given each task a required **title** plus those two optional fields, so every row has something short to show and tick. If you'd rather the short description *be* the title, the data model collapses by one field.

---

## 3. Scope

### In v1 (MVP)

1. Create / edit / delete / archive projects (manually). **Projects nest** (subprojects at any depth, shown as a tree in the sidebar; a parent's progress rolls up its subprojects).
1a. **Collapsible sidebar**: hide and show it with a button or `⌘\`, animated, remembered between visits.
2. **Import** a project from a JSON file (file picker, drag-and-drop, or paste) with validation and preview.
3. **Export** a project to the same JSON format (round-trips).
4. **Outline editor**: unlimited-depth tree with keyboard and mouse editing, drag to reorder / re-parent, collapse, focus.
5. **Task inspector**: title, short description, Markdown description, due date, priority, tags.
6. **Automatic progress** on every branch and on the project.
7. **Dashboard** per project, plus a **Home** view with all projects.
8. **Command palette** (⌘K) and search.
9. Undo / redo, light and dark themes, offline, local persistence.
10. Web app and Mac app from one UI codebase.
11. **Optional cloud sync** through Supabase and a **minimal iOS app** to track progress and tick tasks on the go. Apps stay local-first and work offline. See [06 · sync and iOS](06-sync-and-ios.md).

### Not in v1 (parked)

Teams / sharing / comments · per-field conflict resolution · reminders and notifications · recurring tasks · board / calendar / timeline views · attachments · time tracking · integrations · AI features (a "copy prompt to generate a project JSON" helper is in v1 because it's tiny).

---

## 4. User stories and acceptance criteria

### US-1 Create a project by hand
*As a user I can create a project from the keyboard in a few seconds.*
- `⌘N` (or **+ New project**) opens a dialog: **Name** (required, ≤120), **Short description** (≤200), **Long description** (Markdown), optional colour and due date.
- `Create` opens the empty project with the cursor already in the first task row.
- Cancel / `Esc` discards. Empty name disables `Create` and shows an inline hint.

### US-2 Build the task tree
- `Enter` adds a sibling below. `Tab` makes the row a subtask of the row above. `⇧Tab` outdents. `⌥↵` adds a child directly.
- Drag the handle to reorder or re-parent; a drop indicator shows where it will land and at which depth.
- Nesting to at least 32 levels works. The UI caps *indentation* visually past depth 8 (thin guides, no further shift) so long titles stay readable.
- Pasting multi-line text creates one task per line; leading tabs or 2/4 spaces become nesting.

### US-3 Tick tasks, progress follows
- Ticking a **leaf** updates its ancestors' `n/m` and bars, the project ring and the dashboard **in the same frame** (target <16 ms for a 10,000-task project).
- Ticking a **branch** ticks every descendant leaf. Unticking a complete branch unticks all of them. A toast shows `Marked 12 tasks done · Undo`.
- A branch with all leaves done shows as done automatically; un-ticking any one leaf makes it partial again.
- Adding a first subtask to a **done** leaf makes it a branch with one open child, so it **reopens**. A toast explains why.

### US-4 Import from JSON
- Entry points: `⌘⇧I`, **Import JSON…**, drag a `.json` file anywhere on the window, or paste into the dialog.
- The dialog validates before importing and shows: `1 project · 42 tasks (30 to tick) · depth 4 · 2 warnings`, a collapsible preview of the tree, and a list of errors/warnings with a JSON path (`/project/tasks/2/subtasks/0/title: required`).
- Errors block import. Warnings (ignored `done` on a branch, unknown fields, depth > 32) don't.
- **Import** creates a *new* project (never overwrites). The import is one undoable action.
- A **Copy JSON template** and **Copy AI prompt** button help people generate a valid file elsewhere.
- Format details: [03 · data model](03-data-model-and-json.md).

### US-5 Export
- `⌘⇧E` / **Export JSON…** saves `<project-name>.tally.json`. Exporting then importing gives an identical tree (names, order, descriptions, done states, dates, tags).

### US-6 Dashboard
- Per-project dashboard with the widgets in §6, all computed from the task tree.
- Clicking a branch bar jumps to that branch in the outline; clicking an "Up next" or "Overdue" item opens it in the inspector.

### US-7 Find things fast
- `⌘K` opens the palette: jump to any project or task (fuzzy), run commands (New project, Import, Export, Toggle theme, Show dashboard…). Commands relevant to the current view are listed first.
- `⌘F` searches the current project and filters the outline, keeping ancestors of matches visible.

### US-9 Nested projects
- The sidebar is a **flat list of every project** (subprojects included, no indentation); hovering an entry shows its full path (`Q1 Launch › Website Redesign`). Nesting lives in the project itself: a parent's outline has a **Subprojects** panel, **Add subproject** creates one, the New project dialog has a **Parent project** field, and the toolbar shows a clickable path.
- A parent's ring, `n/m` and dashboard include every task in its subprojects at any depth. Ticking a task inside a subproject updates the subproject, the parent and every ancestor at once.
- The parent's outline lists its subprojects (ring, `n/m`, due date) above its own tasks. The dashboard's "Progress by section" lists subprojects and own top-level tasks together; clicking a subproject opens it.
- The toolbar shows the path (`Q1 Launch › Website Redesign`); each ancestor is clickable.
- Limits: 32 levels of projects, 64 levels of tasks, so every project can always be exported and re-imported. JSON uses `subprojects`.

### US-10 Show and hide the sidebar
- A button at the top-left of the window (next to the traffic lights in the Mac app) and `⌘\` toggle the sidebar. It slides closed completely, the content grows, and the toolbar makes room for the button. The choice is remembered. Closed means hidden from keyboard and screen readers too.

### US-11 Sync and iOS
- Signing in is optional. When signed in, changes sync between web, Mac and iOS; offline edits sync when back online. See [06](06-sync-and-ios.md).
- iOS (minimal): sign in, nested project list with progress, task tree with ticking, task detail, dashboard, quick add, sync status.

### US-8 It just works offline
- Everything works with no network. Data is saved on every change; closing the tab or app never loses work. No account, no telemetry.

---

## 5. Outline editor: interaction spec

Two modes, like Linear and Vim-ish list UIs: **editing** (cursor in a title) and **navigating** (a row is selected, nothing is being typed).

| Action | Shortcut | Mode |
|---|---|---|
| New sibling below | `Enter` | editing |
| New subtask (child) | `⌥↵` | both |
| Indent / outdent | `Tab` / `⇧Tab` | both |
| Toggle done | `⌘↵` · `Space` | editing · navigating |
| Leave editing → navigate | `Esc` | editing |
| Edit title | `Enter` · `E` | navigating |
| Move selection | `↑` `↓` | navigating |
| Collapse / expand | `←` `→` | navigating |
| Reorder among siblings | `⌥↑` `⌥↓` | both |
| Focus on subtree / back out | `⌘→` / `⌘←` (or click the bullet) | both |
| Set due date · priority · tags | `D` · `P` · `T` | navigating |
| Delete task (with undo toast) | `⌫` | navigating |
| Show / hide inspector | `⌘⌥I` | any |
| Dashboard / outline | `⌘2` / `⌘1` | any |
| Command palette | `⌘K` | any |
| Show / hide sidebar | `⌘\` | any |
| Search in project | `⌘F` | any |
| New project · Import · Export | `⌘N` · `⌘⇧I` · `⌘⇧E` | any |
| Undo / redo | `⌘Z` / `⌘⇧Z` | any |
| Shortcut sheet | `?` | navigating |

On Windows / Linux browsers, `⌘` maps to `Ctrl`. **Browsers reserve some combinations** (`⌘N` new window, `⌘1`–`⌘9` switch tab, `⌘T`, `⌘W`) and web pages cannot override them reliably, so the **web build also binds `⌥N`, `⌥1` and `⌥2`** for new project / outline / dashboard. The Mac app uses the `⌘` versions through its native menu. Everything is also reachable from the `⌘K` palette.

**Row anatomy (left → right):** drag handle (on hover) · disclosure chevron (if branch) · checkbox (leaf) or mini progress ring (branch) · title · tags · due chip · `done/total` for branches · priority flag. Short description sits on a second, muted line.

---

## 6. Dashboard spec

Principle: **one question: "where am I, and what's next?"** Six widgets, no more.

| # | Widget | Content | Source |
|---|---|---|---|
| 1 | **Overall progress** | Large ring with %, `done of total tasks`, days to due date | leaf counts |
| 2 | **Status strip** | Done · Remaining · Overdue · Due in 7 days (four numbers) | leaf `done`, `dueDate` |
| 3 | **Progress by section** | One bar per top-level task: done/remaining segments, `n/m`. Click to jump | per-branch roll-up |
| 4 | **Burn-up** | Cumulative tasks completed over time vs. total scope line. Scope changes are visible, so scope creep shows | `completedAt`, `createdAt` |
| 5 | **Up next** | First open leaf in each top-level section, in outline order, overdue first | tree order |
| 6 | **Recently completed** | Last 5 ticked tasks with relative time | `completedAt` |

Optional line under the burn-up once there's ≥2 weeks of data: *"At the last-4-week pace, done by ~14 Mar"*. It's shown as an estimate with its basis, never a promise.

**Home** shows project cards (name, short description, ring, `n/m`, due date, mini section bars) and a global strip: active projects, tasks done this week, overdue across projects.

---

## 7. Screens to design

| # | Screen | Prototype |
|---|---|---|
| 1 | Home: all projects | ✔ |
| 2 | Project: outline + inspector | ✔ (main screen) |
| 3 | Project: dashboard | ✔ |
| 4 | New project dialog | ✔ |
| 5 | Import JSON dialog (validate + preview + errors) | ✔ |
| 6 | Command palette | ✔ |
| 7 | Empty states (no projects, empty project) | ✔ |
| 8 | Mac window chrome variant (sidebar, toolbar, traffic lights) | ✔ toggle |
| 9 | Dark theme | ✔ toggle |

See [05 · design system](05-design-system.md) and `design/prototype/`.

---

## 8. Non-functional requirements

- **Performance:** open a 10,000-task project in <300 ms; tick in <16 ms; scroll at 60 fps (virtualised rows).
- **Accessibility:** tree semantics (`role="tree"`, `aria-level`, `aria-expanded`), every action reachable by keyboard, focus rings, WCAG AA contrast, state is never colour-only, respects reduced motion.
- **Privacy:** data stays on the device; no accounts; no analytics in v1.
- **Data safety:** autosave on every change; one-click JSON export as backup; a rolling local snapshot before each import and each bulk operation.
- **Platforms:** current Safari / Chrome / Firefox / Edge; macOS 13+ for the Mac app (to be confirmed at build time).

---

## 9. Open questions for you

1. **Title vs short description**: OK with title + short + long on tasks (see §2)?
2. **Progress weighting:** default is *every leaf counts equally*. A branch with 20 leaves outweighs one with 2. Alternative: each top-level section counts equally. I recommend leaf-weighted, with a per-project switch later.
3. **Mac app:** Tauri (shared UI, small, recommended) or fully native SwiftUI (second codebase)? See [04 · architecture](04-architecture.md).
4. **Name:** keep "Tally" or pick another?
5. ~~Sync?~~ **Answered:** yes, through Supabase, plus a minimal iOS app. The new questions are in [06](06-sync-and-ios.md) §10.
