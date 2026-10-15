# 01 · Research: what existing tools do, and where the gap is

> Working title for the product: **Tally** (placeholder, easy to rename).
> Research date: December 2026. Method: web search across vendor docs, community forums, changelogs and reviews for 12 tools.
> **Caveat:** many claims below come from community posts and reviews, not official docs. They are marked *(community)* or *(review)*. Re-verify anything before quoting it publicly.

---

## 1. Summary

1. **Personal to-do apps are calm but flat.** Things 3 has the best design but no real nesting and no collaboration. Todoist nests only 4 levels deep and (from what I found) has no project-level progress bar.
2. **Team PM tools nest, but progress roll-up is weak.** Asana documents a 5-level subtask cap and users report no percentage roll-up. ClickUp's "Progress (Auto)" counts only direct children, one level deep. Notion can do it, but you assemble it yourself with rollup properties.
3. **Outliners nest infinitely but don't track progress.** Workflowy and Dynalist let you zoom into any branch, which is great UX, but I found no built-in percent-complete roll-ups.
4. **Linear is the benchmark for speed and keyboard UX**: command menu, mnemonic shortcuts, sub-issues, and project status that rolls up from issues.
5. **The gap is the product**: *unlimited nesting + automatic recursive progress + keyboard-first outline editing + open JSON in/out, in a small local-first app.*

---

## 2. Tool-by-tool

| Tool | Type | Worth copying | Gap / lesson |
|---|---|---|---|
| **Things 3** | Personal to-do (Apple only) | Calm visual design, Projects with *Headings*, uncluttered lists, one-time purchase | Reviewers note it has no nesting and no collaboration. It sacrifices function for cleanliness. |
| **Todoist** | To-do + light PM | Fast capture, board view, cross-platform | Four indent levels max (official help). 300 active tasks per project incl. sub-tasks (official). No built-in project progress bar found. |
| **OmniFocus** | GTD power tool | Deep nesting, saved perspectives | Dense and complex. Reviewers say "when you need something more, OmniFocus will handle it", but it's heavy for a small tool. |
| **Linear** | Issue tracking | Speed, **⌘K command menu** (context-aware), **mnemonic shortcuts** (S = status, P = priority), searchable shortcut help (`?`), sub-issues created inline, project progress rolled up from issues | Engineering-specific vocabulary. Sub-issue depth isn't the focus. |
| **Asana** | Work management | Dependencies, portfolios, polished dashboards | Docs quote **max 5 levels** of subtasks *(community)*. Users report **no % complete roll-up** from subtasks and dashboard counts that exclude subtasks *(community)*. |
| **ClickUp** | All-in-one | Rich dashboards, "Progress (Auto)" field | Auto-progress rolls up **one level only**; nested subtasks excluded *(feedback board)*. Feature bloat. |
| **Notion** | Docs + databases | Flexible: rollup "Percent checked" + Bar display gives a progress bar | You build it yourself; nested sub-items need care; reviewers report slowness on large databases. |
| **Trello** | Kanban | Simplicity, ID-linked JSON export (lists → cards → checklists) | Kanban-only limits growth; checklists are one level; Atlassian states exported JSON/CSV can't be imported back to recreate a board. |
| **Basecamp** | Simple PM | **Hill Charts**: uphill (figuring it out) vs downhill (executing) | Movement-based, not tick-based. Interesting v2 idea, wrong fit for tick-driven progress. |
| **Workflowy / Dynalist** | Outliners | **Infinite nesting**, zoom into any branch, keyboard-only editing | No built-in progress roll-up found; no real dashboards. |
| **Jira** | Enterprise | Epic → story → subtask hierarchy | Heavy, admin-driven, slow for personal use. |
| **Taskade** | Outliner + PM | Same list as outline, board or mind map | Shows demand for multiple views of one tree (later phase). |

---

## 3. Feature matrix (what matters for *this* product)

`✔` yes · `~` partial · `✖` no · `?` not verified

| | Unlimited depth | Auto % roll-up at every level | Keyboard outline editing | JSON import *and* export | Local-first / offline |
|---|:-:|:-:|:-:|:-:|:-:|
| Things 3 | ✖ | ✖ | ~ | ✖ | ✔ |
| Todoist | ✖ (4) | ✖ | ✔ | ~ | ✖ |
| Asana | ✖ (5) | ✖ | ~ | ~ | ✖ |
| ClickUp | ~ | ~ (1 level) | ~ | ~ | ✖ |
| Notion | ~ | ~ (manual) | ~ | ~ | ✖ |
| Linear | ~ | ~ (project level) | ✔ | ~ | ✔ (feels local) |
| Workflowy | ✔ | ✖ | ✔ | ~ | ~ |
| **Tally (target)** | **✔** | **✔** | **✔** | **✔ (round-trips)** | **✔** |

---

## 4. Design principles we take from the research

| # | Principle | Learned from |
|---|---|---|
| 1 | **One recursive node type.** A "task", "subtask" and "sub-subtask" are the same object at different depths. No hard depth cap in data. | Workflowy (infinite), contrast with Asana's 5 and Todoist's 4 |
| 2 | **Progress is derived, never typed.** Every parent shows `done / total` and a bar computed from its leaves. | The gap in ClickUp, Asana, Todoist |
| 3 | **Keyboard-first.** `Enter` new sibling, `Tab` / `⇧Tab` indent/outdent, `⌘K` palette, mnemonic keys, searchable shortcut sheet. | Linear, Workflowy |
| 4 | **Zoom into any branch.** Click a task's bullet to focus on its subtree with breadcrumbs. | Workflowy |
| 5 | **Calm by default.** Generous whitespace, one accent colour, details hidden until needed. | Things 3 |
| 6 | **Dashboard answers one question: "where am I and what's next?"** Few widgets, no vanity charts. | ClickUp / OpenProject dashboard guidance (one question per dashboard, limit visual noise) |
| 7 | **Instant.** No spinners; all data local; updates are incremental (O(depth) per tick). | Linear's local-data feel; local-first architecture write-ups |
| 8 | **Open format.** Same JSON schema for import and export; files round-trip. | Trello's non-importable export is the anti-pattern |
| 9 | **Plan for big trees.** Todoist caps a project at 300 active tasks; we should comfortably handle thousands via virtualised rendering. | Todoist limits |

---

## 5. Deliberately out of scope for v1

Collaboration / comments / permissions, Gantt and dependencies, time tracking, custom fields, automations, integrations. They're what make Jira, ClickUp and Asana heavy. They can come later; none are needed to deliver the core promise.

---

## 6. Platform research (web + Mac)

| Option | Pros | Cons |
|---|---|---|
| **Tauri 2 wrapping the web UI** | One UI codebase for web + Mac; uses the system WebKit so bundles are small (a third-party test measured ~3 MB vs ~85 MB for Electron); real `.app`, native menus, native file dialogs, bundled SQLite plugin | UI is still web-rendered (not AppKit/SwiftUI controls); needs a little Rust |
| **Electron** | Most mature, huge ecosystem, same web UI | Ships Chromium: large bundle and memory footprint |
| **SwiftUI native** | Most native feel, lowest memory, best OS integration, easy App Store review | Apple-only, **second codebase** to build and keep in sync with the web app |

**Recommendation:** Tauri 2 for v1. The two stable contracts, the **JSON schema** and the **SQLite schema**, are deliberately UI-independent, so a SwiftUI client can be added later without migrating data.

**Storage:** IndexedDB is the practical floor for a web app; SQLite compiled to WASM on OPFS is the "ceiling" and needs a Web Worker. For v1, IndexedDB on web and a real SQLite file on Mac, behind one repository interface. Sync, if ever added, should use an existing library (CRDT or replication-based) rather than a hand-rolled algorithm.

---

## Sources

**Tool comparisons**
- [ClickUp: best PM software roundup](https://clickup.com/learn/topic/project-management/tools/) (vendor, biased)
- [DEV: best PM tools in 2026, 15 tested](https://dev.to/alexdevson/best-project-management-tools-in-2026-i-tested-15-so-you-dont-have-to-3l14)
- [DEV: Todoist vs Things 3 (2026)](https://dev.to/juan_diegoisazaa_5362a/todoist-vs-things-3-which-to-do-app-wins-in-2026-47df)
- [The Sweet Setup: Things vs Todoist vs OmniFocus](https://thesweetsetup.com/articles/comparison-best-gtd-apps-things-todoist-omnifocus/)
- [Asian Efficiency: Things 3 review](https://www.asianefficiency.com/task-management/things-3-review/)
- [Macdrifter: Things 3 from an OmniFocus user](https://www.macdrifter.com/2018/02/things-3-from-an-omnifocus-and-taskpaper-user.html)

**Linear**
- [Linear: keyboard-first features](https://linear.app/features/level-up)
- [Linear changelog: new command menu](https://linear.app/changelog/2019-12-18-new-command-menu)
- [Linear changelog: faster sub-issue creation](https://linear.app/changelog/2022-10-13-faster-sub-issue-creation)
- [Linear changelog: keyboard shortcuts help](https://linear.app/changelog/2021-03-25-keyboard-shortcuts-help)
- [DEV: why Linear feels fast](https://dev.to/0xgosu/why-linear-feels-fast-local-data-small-updates-and-product-discipline-1m53)
- [Blake Crosley: Linear design guide](https://blakecrosley.com/guides/design/linear) (third-party)

**Nesting and progress roll-up**
- [Asana forum: subtask documentation / 5-level limit](https://forum.asana.com/t/update-subtasks-documention-which-incorrectly-references-subtask-limit/1028823)
- [Asana forum: % complete with nested subtasks](https://forum.asana.com/t/is-it-possible-to-see-what-percent-of-the-task-was-completed-if-it-has-many-subtasks-nested-inside/183174/2)
- [ClickUp feedback: Progress (Auto) should roll up nested subtasks](https://feedback.clickup.com/feature-requests/p/progress-auto-should-roll-up-nested-subtasks)
- [Todoist: usage limits](https://www.todoist.com/help/account-and-billing/plans/usage-limits-in-todoist-e5rcSY)
- [Todoist: use sub-tasks](https://www.todoist.com/help/todoist/features/use-sub-tasks-in-todoist-kMamDo)
- [Notion VIP: calculate and visualize progress](https://uno.notion.vip/calculate-and-visualize-progress)
- [Notion VIP: progress bar formulas](https://notion.vip/notion-formulas-create-a-progress-bar)

**Outliners, Basecamp, Trello**
- [Unito: Dynalist vs Workflowy](https://unito.io/blog/dynalist-vs-workflowy/)
- [Taskade: best outliner apps](https://www.taskade.com/blog/best-ai-outliners.md)
- [Basecamp Hill Charts explained](https://onlinetoolguides.com/basecamp-hill-charts/)
- [Atlassian: making sense of Trello's JSON export](https://support.atlassian.com/trello/docs/making-sense-of-trellos-json-export/)
- [Atlassian: exporting data from Trello](https://support.atlassian.com/trello/docs/exporting-data-from-trello/)

**Dashboards**
- [OpenProject: project dashboards](https://www.openproject.org/blog/project-dashboards/)
- [ClickUp: dashboard examples](https://clickup.com/blog/dashboard-examples-in-clickup/)

**Platform and storage**
- [Tauri 2: the new default for cross-platform desktop](https://vanja.io/tauri-2-new-default/)
- [Better Stack: Tauri vs Electron vs others](https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/)
- [DEV: why we chose SwiftUI over Electron](https://dev.to/nic_luther_e29bc02b683c55/why-we-chose-swiftui-over-electron-for-our-mac-app-3gkj)
- [Tauri SQL plugin (npm)](https://www.npmjs.com/package/@tauri-apps/plugin-sql)
- [Smashing Magazine: architecture of local-first web development](https://smashingmagazine.com/2026/05/architecture-local-first-web-development/)
- [OpenReplay: local-first PWA architecture](https://blog.openreplay.com/local-first-pwa-architecture/)
- [Turso: building local-first apps](https://turso.tech/blog/building-local-first-apps-the-complete-guide-to-offline-first-database-sync)
