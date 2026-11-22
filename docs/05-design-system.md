# 05 · Design system and screens

Reference implementation: [`design/prototype/`](../design/prototype/) (`styles.css` holds every token below as a CSS variable).

## 1. Direction

*Calm, precise, quietly fast.* Things-like whitespace, Linear-like density and keyboard focus, one accent colour. **Progress is the only loud thing on screen**; everything else stays neutral so the blue fill is what the eye finds.

- **Blue = progress.** The same blue fills checkboxes, rings, bars and the "done" chart line, so one colour means one thing.
- **Status colours are reserved** (overdue, due soon) and always travel with an icon and a word, never colour alone.
- **Green is not used for progress.** It stays free as a status colour.
- Neutral surfaces, hairline borders, almost no shadows; shadow only on floating layers (dialogs, palette, tooltips, toast).

## 2. Colour tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--surface` | `#FFFFFF` | `#191919` | App background, cards, dialogs |
| `--sidebar` | `#F6F6F4` | `#141414` | Sidebar (Mac frame: translucent + blur) |
| `--plane` | `#F1F1EF` | `#0B0B0B` | Page behind the window (web frame) |
| `--ink` | `#191919` | `#EFEFEF` | Primary text |
| `--ink-2` | `#666666` | `#9C9C9C` | Secondary text, icons, labels |
| `--line` | `rgba(11,11,11,.10)` | `rgba(255,255,255,.10)` | Hairline borders |
| `--line-strong` | `#C2C2C2` | `#474747` | Input borders, strong dividers |
| `--grid` / `--axis` | `#E7E7E7` / `#C2C2C2` | `#303030` / `#474747` | Chart grid, indent guides / chart baseline |
| `--box` | `#8C8C8C` | `#8A8A8A` | Empty checkbox border |
| `--hover` / `--selected` | `rgba(11,11,11,.05)` / `rgba(37,125,224,.10)` | `rgba(255,255,255,.06)` / `rgba(51,140,237,.18)` | Row hover / selected row |
| `--accent` | `#1B64BE` | `#1B64BE` | Primary buttons (white text) |
| `--link` | `#1B64BE` | `#6AABF1` | Text links |
| `--focus` | `#257DE0` | `#338CED` | Focus rings, active inputs |
| `--s1` (progress / series 1) | `#257DE0` | `#338CED` | Fills, "Done" line |
| `--track` | `#CCE3FD` | `#1B3A63` | Unfilled part of rings and bars |
| `--s2` (series 2) | `#F47230` | `#E76624` | "Total scope" line only |
| `--crit` / `--warn` | `#DC3C3D` / `#FBB315` | same | Overdue / due soon (icon + label) |

Chart hues come from the validated categorical palette in the data-viz guidance; the blue/orange pair was checked with its validator in both themes (all checks pass; adjacent colour-blind ΔE ≈ 27 light / 28 dark, normal-vision ΔE 35 / 33). Orange is 2.88:1 on white, which that tool treats as *needs relief*; the burn-up provides it with a legend, direct end labels and a "View as table" option.

**Measured contrast** (WCAG 2.x): ink on surface 17.6:1 light / 15.3:1 dark · secondary ink 5.7:1 / 6.4:1 · white on primary button 5.8:1 · link 5.8:1 / 7.3:1 · empty-checkbox border 3.4:1 / 5.1:1 · progress blue vs surface 4.1:1 / 5.1:1. All text meets AA (4.5:1); all non-text UI meets 3:1.

## 3. Type, space, shape

| | Spec |
|---|---|
| Font | System UI stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui`. Mono: `ui-monospace, "SF Mono"`. No web fonts to load; matches the Mac app natively |
| Scale | 11 (kbd, section labels) · 12 / 12.5 (meta, short description) · 13 (UI controls) · **14 (rows, body)** · 15–17 (toolbar title, dialog title) · 25–28 (page titles, hero stats) · **48 (hero %)** |
| Weights | 400 body · 500–560 emphasis · 600–650 headings and numbers |
| Numerals | Proportional for large numbers. `tabular-nums` only where numbers align in a column (`6/7` counts, tables, axis ticks) |
| Grid | 4 px. Common gaps: 6, 8, 12, 16, 24 |
| Radii | 6 (chips, small controls) · 8 (buttons, inputs, rows) · 12–14 (cards, dialogs) |
| Row | 36 px min height (+18 px when a short description is shown). Indent step 22 px; indentation stops growing after depth 8, guides continue |
| Layout | Sidebar 248 (208 under 1180 px wide) · inspector 344 (300 under 1180) · outline column max 900 · dashboard max 1120 |

## 4. Components

| Component | States and notes |
|---|---|
| **Checkbox** (leaf) | empty · hover · done (blue fill, white tick). 20 px, 6 px radius. `role="checkbox"` |
| **Branch check** | A **mini ring** showing progress instead of a box: none · partial (arc) · complete (filled, tick). `aria-checked="mixed"` when partial. Clicking ticks or reopens the whole branch |
| **Row** | handle (hover) · chevron · check · title · short description · tags · due chip · `done/total` · priority. States: hover, selected (tint + 2 px blue edge), editing (focus ring), done (muted + strikethrough) |
| **Due chip** | neutral date · **soon** (≤7 days, amber tint, clock icon, "23 Dec · 4d") · **overdue** (red tint, warning icon, "Overdue 4d"). Hidden warning when the task is complete |
| **Priority** | Three-bar icon (1/2/3 bars filled). Shape, not colour, carries the level; `aria-label` says it in words |
| **Progress bar** | 8 px, fully rounded, blue on light-blue track. `role="progressbar"` with value |
| **Ring** | 60 px (cards, 6 px stroke, % inside) · 176 px (dashboard hero, 14 px stroke, 48 px %) |
| **Stat tile** | 28 px value + 13 px label; overdue and due-soon tiles carry their icon and are clickable |
| **Burn-up chart** | Step lines (data changes in jumps), 2 px, 8 px end dots with 2 px surface ring, end labels, hairline grid, hover crosshair + tooltip, legend, table view |
| **Dialog** | Centred over a dimmed window; focus moves in; `Esc` closes; primary action bottom-right |
| **Command palette** | Search field + grouped results (Commands, Projects, Tasks); `↑↓` `↵`; shortcut hints right-aligned |
| **Toast** | Bottom-centre, inverted colours, **Undo** for destructive or bulk actions, 6 s |
| **Empty states** | Icon + one sentence on what it is + the one primary action (+ key hint) |
| **Inspector** | Breadcrumb · title · short description · Markdown description · due date · priority · tags · branch progress with children · meta · actions |

### Sidebar: nesting and hiding

- **Nested projects:** the sidebar is a **flat list** (`role="list"`) of every project, subprojects included, with no indentation, chevrons or hover controls; the title tooltip shows the full path. A parent's percentage still includes all its subprojects. The hierarchy is shown inside the project instead: a **Subprojects** panel in the parent's outline, **Add subproject**, and a clickable path in the toolbar. (An earlier design showed a collapsible tree in the sidebar; it was removed at the owner's request.)
- **Show / hide:** one button (sidebar icon) at the top-left of the window, in the same place whether the sidebar is open or closed, next to the traffic lights in the Mac frame. The column animates between 248 px (208 px on narrow windows) and 0 in 220 ms; the contents keep their width while sliding, so nothing reflows. When closed, the sidebar is `visibility: hidden` (out of the tab order and invisible to screen readers), focus moves to the toggle, and the toolbar adds left padding so its content clears the button. Shortcut `⌘\`; the choice is remembered. Reduced-motion users get no animation.
- **Rolled-up views:** a parent project's outline shows a **Subprojects** panel (dot, name, bar, `n/m`, due) above its own tasks; its dashboard counts everything below it and lists subprojects as sections.

## 5. Web frame vs Mac frame

Same components; only the chrome differs (toggle in the prototype's top bar).

| | Web | Mac (Tauri window) |
|---|---|---|
| Window top | Browser address bar (not ours) | Traffic lights inset in the sidebar's top row; toolbar flush with the title bar |
| Sidebar | Solid `--sidebar` | Translucent with blur (vibrancy) |
| Menus | In-app only | Native menu bar mirrors the palette and shortcuts |
| New project / outline / dashboard keys | `⌥N` / `⌥1` / `⌥2` (browser reserves `⌘`) | `⌘N` / `⌘1` / `⌘2` |
| Files | Drag onto the page; picker | Drag onto the window or Dock icon; native Open/Save panels |

## 6. Accessibility

- Outline is a **flat ARIA tree**: `role="tree"`, rows `role="treeitem"` with `aria-level`, `aria-expanded`, `aria-selected`; checkboxes expose `true / false / mixed`.
- Every action is keyboard-reachable; focus ring is 2 px, offset 2 px, never removed.
- State is never colour-only: done = tick + strikethrough; overdue = icon + text; priority = bar count + label.
- Charts have a text alternative (`aria-label` summary) and a table view.
- Reduced motion: transitions are removed under `prefers-reduced-motion`.
- Markdown is escaped before formatting (no HTML in descriptions).

## 7. Screens in the prototype

Open `design/prototype/index.html` (or the published copy) and use **Jump to**, or add `?screen=` to the URL: `home` · `outline` · `dashboard` · `dashboard-parent` (rolled-up) · `new` · `import` · `palette` · `shortcuts` · `empty-home` · `empty-project`. Also `&theme=dark` and `&frame=mac`.

| # | Screen | What to look at |
|---|---|---|
| 1 | **Home** | Project cards with ring, section strip (one segment per top-level task), due date; portfolio stats |
| 2 | **Outline + inspector** (main screen) | Tick any task and watch every ancestor, the project bar, the sidebar % update. Try `Enter`, `Tab`, `⇧Tab`, `Space`, `←` `→`, `⌥↑` `⌥↓`, `⌘Z` |
| 3 | **Dashboard** | Ring, status, section bars (click = zoom into section), burn-up (hover), up next, recently completed |
| 4 | **New project** | Name required; `Create` opens the empty outline with the cursor in the first row |
| 5 | **Import JSON** | **Valid example** vs **Example with problems**; paste your own JSON; or drop a file anywhere |
| 6 | **Command palette** | `⌘K`; type `hero` to jump to a task |
| 7 | **Shortcuts sheet** | `?` |
| 8 | **Empty states** | No projects; new project with no tasks |

**Designed but not wired in the prototype:** drag-and-drop reordering (handle is visible), Markdown preview, due-date picker polish, persistence (a reload resets the demo), multi-project import preview, tag filtering, search highlighting. The progress engine, outline commands, undo/redo, burn-up maths and JSON validator **are real** and are the reference behaviour for `packages/core`.

## 8. Dashboard behaviours added in M3

- **Range:** the burn-up has an *All time / 30 days / 7 days* control above it. Values stay absolute (the lines keep their true height), only the window changes. Tick spacing adapts (every 2 days, weekly, or monthly). The finish estimate always uses the project's whole history, not the visible range.
- **Keyboard:** the chart is focusable. Left/Right step one day, Page Up/Down a week, Home/End the ends, Esc leaves. A polite live region announces each day ("13 Dec 2026: 12 of 30 tasks done, 18 remaining"), and the tooltip follows the focused day. A table view carries the same numbers.
- **Status:** a project is *active*, *paused* (stays visible, tagged) or *archived* (hidden from the sidebar and Home unless "Show archived" is on, and excluded from Home's overdue and "done this week" totals). Paused and archived projects show a banner with a one-click **Reactivate**. Archived subprojects still count toward their parent's progress.

## 9. Accessibility and polish added in M4

- **Automated audit:** every screen (home, outline with inspector, draft and edit rows, dashboard) and every dialog is checked with axe-core in the test suite. Colour contrast cannot be computed in jsdom, so it is verified by the measured ratios in section 2. Findings fixed: an empty `list` and `tree`, a button given the `listitem` role, content outside landmarks (the toolbar is now a labelled region), a skipped heading level, an unnamed listbox, and a draft row that was not a valid tree item.
- **Dialogs and the palette** trap Tab inside, focus their first field, and return focus to whatever opened them (found and fixed: the opener has to be remembered during the first render, because `autoFocus` moves focus before effects run).
- **Skip link:** the first Tab stop is "Skip to content".
- **Filters:** chips for Open, Overdue, High priority and the project's most-used tags, combined with the text filter; matches keep their ancestors visible and groups open while filtering; Esc clears everything; matched text is wrapped in `<mark>` (no regular expressions, so any text is safe).
- **Theme:** follows the operating system until the user picks one, then stays put.
- **Installable and offline:** manifest, icons (including a maskable one), and a service worker. The page loads network-first, built files cache-first; other origins (a Supabase server) and non-GET requests are never touched.
