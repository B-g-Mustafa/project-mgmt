# 03 · Data model, progress engine and JSON format

## 1. Entities

```
Project 1 ──── * Project         (parent_id; NULL = top level; subprojects to any depth)
Project 1 ──── * Task            Task 1 ──── * Task   (parent_id; NULL = top level of the project)
```

One `Task` table holds every level, and one `Project` table holds every project depth. "Subtask", "sub-subtask" and "subproject" are not types, only depth. A project's progress = its own tasks + all subprojects, recursively. Tags are a text array on the task (a join table is unnecessary and complicates sync).

> **Postgres (Supabase) version:** [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql) is the sync schema (text ULID ids, `client_updated_at` / `server_updated_at`, soft deletes, RLS). The SQLite DDL below is the Mac app's local store and mirrors it. TypeScript types: [`packages/core/src/types.ts`](../packages/core/src/types.ts).

## 2. SQLite schema (Mac app; web mirrors it in IndexedDB)

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);   -- schema_version, etc.

CREATE TABLE project (
  id                 TEXT PRIMARY KEY,                 -- ULID (sortable, no collisions)
  parent_id          TEXT REFERENCES project(id) ON DELETE CASCADE,   -- NULL = top-level project
  name               TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  short_description  TEXT NOT NULL DEFAULT '' CHECK (length(short_description) <= 200),
  long_description   TEXT NOT NULL DEFAULT '' CHECK (length(long_description) <= 20000),  -- Markdown
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  color              TEXT,                              -- '#RRGGBB'; NULL on a subproject = a shade of its parent's colour
  priority           INTEGER NOT NULL DEFAULT 0,        -- 0 none, 1 low (!), 2 medium (!!), 3 high (!!!)
  due_date           TEXT,                              -- 'YYYY-MM-DD'
  position           TEXT NOT NULL,                     -- fractional index among sibling projects
  created_at         TEXT NOT NULL,                     -- ISO 8601 UTC
  updated_at         TEXT NOT NULL,                     -- doubles as client_updated_at for sync
  deleted_at         TEXT                               -- tombstone (soft delete)
);

CREATE TABLE task (
  id                 TEXT PRIMARY KEY,
  project_id         TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  parent_id          TEXT REFERENCES task(id) ON DELETE CASCADE,   -- NULL = top level
  position           TEXT NOT NULL,                     -- fractional index among siblings
  title              TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  short_description  TEXT NOT NULL DEFAULT '' CHECK (length(short_description) <= 200),
  description        TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 10000),  -- Markdown
  done               INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),  -- authoritative for LEAVES only
  completed_at       TEXT,                              -- set when a leaf is ticked
  due_date           TEXT,
  priority           INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),  -- none/low/medium/high
  tags               TEXT NOT NULL DEFAULT '[]',        -- JSON array of strings (text[] in Postgres)
  collapsed          INTEGER NOT NULL DEFAULT 0,        -- UI state, per task
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  deleted_at         TEXT
);
CREATE INDEX task_children ON task(project_id, parent_id, position);
CREATE INDEX project_children ON project(parent_id, position);
```

Notes:
- **Progress is not stored.** It is derived on load (one O(n) pass) and kept up to date incrementally. Nothing can drift out of sync.
- The `done` column of a branch is ignored (and kept `0`).
- Subtree queries use a recursive CTE; at this scale a closure table is unnecessary.
- Ordering uses **fractional indexing** (a string key between two neighbours), so a move or insert writes **one row**, not every later sibling.

## 3. In-memory model (shared TypeScript `core` package)

```ts
type Task = {
  id: string; projectId: string; parentId: string | null; position: string;
  title: string; shortDescription: string; description: string;
  done: boolean; completedAt?: string; dueDate?: string;
  priority: 0 | 1 | 2 | 3; tags: string[]; collapsed: boolean;
  childIds: string[];                 // ordered, derived from position
  // derived, never persisted:
  leafTotal: number; leafDone: number;
};
// store = { projects: Map, tasks: Map<id, Task> } + per-project rootIds[]
```

## 4. Progress engine

**Definition.** For a task *t*:

```
leaf(t)        = t has no children
leafTotal(t)   = leaf(t) ? 1 : Σ leafTotal(child)
leafDone(t)    = leaf(t) ? (t.done ? 1 : 0) : Σ leafDone(child)
progress(t)    = leafTotal(t) == 0 ? undefined : leafDone(t) / leafTotal(t)
isDone(t)      = leafTotal(t) > 0 && leafDone(t) == leafTotal(t)
project.progress = Σ over root tasks, same formula     // "no tasks yet" when total = 0
```

Every leaf counts once, so ticking is the unit of progress and the number is easy to explain ("13 of 30 tasks done"). In counts like this, *tasks* means tickable leaves; a branch has no tick of its own, so it isn't counted again. The import preview shows both numbers: `42 tasks (30 to tick)`.

**Incremental update (the speed trick).** Toggling a leaf changes `leafDone` by ±1 on that leaf and **each ancestor**:

```ts
function setLeafDone(id, done) {
  const t = tasks.get(id); if (t.done === done) return;
  t.done = done; t.completedAt = done ? now() : undefined;
  const d = done ? +1 : -1;
  for (let a = t; a; a = a.parentId ? tasks.get(a.parentId) : null) a.leafDone += d;
  project(t.projectId).leafDone += d;
}   // O(depth), independent of project size
```

**Structural changes** (add, delete, move, indent) adjust `leafTotal`/`leafDone` along the old and new ancestor chains by the moved subtree's totals. Also O(depth). A full recompute (post-order, iterative) runs on load and import.

**Ticking a branch** (cascade): collect the subtree's leaves, set them all, one undoable "batch" action, one toast (`Marked 12 tasks done · Undo`). Unticking a complete branch unticks all its leaves.

**Edge cases**

| Case | Behaviour |
|---|---|
| Project with 0 tasks | Show "No tasks yet", never `0%` or `NaN` |
| Leaf becomes a branch (first child added) | Its own `done` is dropped. If it was done and the new child is open, it reopens (toast explains) |
| Branch loses its last child | It becomes a leaf again, starting not done |
| Move a done subtree under an open branch | Both chains update; the target branch becomes partial |
| Duplicate branch | Copies structure and states; new ids; new `createdAt` |
| Delete a branch | Totals of all ancestors drop by that subtree's totals; undoable |

**Worked example** (`schema/sample-project.json`)

| Section | Leaves done / total |
|---|---|
| Research & discovery | 6 / 7 |
| Design | 4 / 9 |
| Build | 3 / 10 |
| Launch | 0 / 4 |
| **Project** | **13 / 30 → 43%** |

Ticking *Hero component* (under Build → Frontend → Homepage) changes `Homepage 0/2 → 1/2`, `Frontend 1/5 → 2/5`, `Build 3/10 → 4/10`, project `13/30 → 14/30 (47%)`.

**Alternative weighting (not default).** *Equal per top-level section* gives (6/7 + 4/9 + 3/10 + 0/4) ÷ 4 = **40%** for the same data, versus 43% leaf-weighted. Leaf-weighted is the default because it matches "tasks done"; a per-project setting can add the alternative later without changing stored data.

**Dashboard metrics** (all derived, nothing extra stored)

| Metric | Definition |
|---|---|
| Done / Remaining | project `leafDone` / `leafTotal − leafDone` |
| Overdue | open tasks (leaf or branch) with `dueDate < today` |
| Due in 7 days | open tasks with `today ≤ dueDate ≤ today + 7` |
| Progress by section | `leafDone / leafTotal` for each root task |
| Burn-up "done" line | cumulative count of leaves by `completedAt` day |
| Burn-up "scope" line | cumulative count of leaves by `createdAt` day |
| Up next | first open leaf (pre-order) under each root task, overdue first |
| Pace estimate | `remaining ÷ (leaves completed in last 28 days ÷ 4)` weeks; only shown with ≥ 2 weeks of history |

Known limitation: deleted tasks vanish from the scope line, and an unticked task disappears from the "done" line (its `completedAt` is cleared). If exact history matters later, add an append-only `task_event` table.

## 5. JSON file format (v1)

Schema: [`schema/project.schema.json`](../schema/project.schema.json) (JSON Schema 2020-12). Example: [`schema/sample-project.json`](../schema/sample-project.json), 30 leaf tasks, depth 4, validated against the schema.

```jsonc
{
  "$schema": "./project.schema.json",     // optional; gives editor autocomplete
  "schemaVersion": 1,                      // required
  "project": {                             // or "projects": [ ... ] for several
    "name": "Website Redesign",            // required, ≤120
    "shortDescription": "…",               // ≤200
    "longDescription": "Markdown…",        // ≤20,000
    "status": "active",                    // active | paused | archived
    "color": "#2F5BEA",
    "priority": "high",
    "dueDate": "2027-03-31",               // YYYY-MM-DD
    "createdAt": "2026-11-02T09:00:00Z",
    "subprojects": [ /* same shape as a project, any depth; progress rolls up into this project */ ],
    "tasks": [
      {
        "title": "Design",                 // required, ≤200
        "shortDescription": "…",           // ≤200
        "description": "Markdown…",        // ≤10,000
        "done": false,                     // leaves only
        "dueDate": "2027-01-31",
        "priority": "high",                // none | low | medium | high
        "tags": ["design"],
        "completedAt": "2026-11-05T15:20:00Z",   // leaves only
        "subtasks": [ /* same shape, any depth */ ]
      }
    ]
  }
}
```

**Smallest valid file**

```json
{ "schemaVersion": 1, "project": { "name": "Pack for trip", "tasks": [ { "title": "Passport" }, { "title": "Clothes", "subtasks": [ { "title": "Socks" } ] } ] } }
```

### Import rules

| Situation | Result |
|---|---|
| Not valid JSON | **Error** with line and column |
| `schemaVersion` missing or > 1 | **Error**: "this file needs a newer version of the app" |
| Missing / empty `name` or `title`, wrong type, bad enum or date | **Error** with JSON Pointer, e.g. `/project/tasks/2/subtasks/0/title` |
| Both `project` and `projects` | **Error** |
| Duplicate `id` inside the file | **Error** |
| Text longer than the field limit | **Error** (never silently truncated) |
| File > 5 MB, > 20,000 tasks, task depth > 64, or project depth > 32 | **Error** |
| Task depth 33–64, project depth 9–32 | **Warning** |
| Unknown property | **Warning**, ignored |
| `done` on a task that has `subtasks` | **Warning**, ignored (derived) |
| `completedAt` on an open leaf | **Warning**, ignored |
| `done: true` without `completedAt` | OK; `completedAt` = import time |
| Missing `createdAt` | OK; = import time |

Lenient on content, strict on shape. The **JSON Schema is strict** (`additionalProperties: false`) so editors flag typos, while the **importer is lenient** about unknown extras so files from newer versions still open with warnings.

### Import / export procedure

**Import:** read file → parse (error position on failure) → validate with Ajv → walk the tree **iteratively** (no recursion limit problems) collecting counts, depth and warnings → show preview → on confirm, assign new ULIDs, generate fractional `position` keys, compute `leafTotal/leafDone`, write in **one transaction** → select the new project. Always creates a new project; never overwrites. A rolling local snapshot is taken first.

**Export:** serialise the tree in outline order. Parents omit `done` and `completedAt` (derived). Internal ids are written as `id` so a future "merge into existing project" can match on them. Importing an export yields an identical tree (ids aside).

**Versioning:** `schemaVersion` is an integer. Additive changes (new optional fields) don't bump it. A breaking change bumps it, and the importer ships a migration function per old version, covered by fixture files in `schema/fixtures/`.

### "Generate with AI" helper (tiny, v1)

A button copies this prompt plus the schema, so people can generate a valid file in any chatbot:

> Create a project plan as JSON that follows the attached JSON Schema (`schemaVersion` 1). Use `project.name`, `shortDescription`, `longDescription`. Break the work into top-level tasks with nested `subtasks` as deep as is useful. Give every task a `title`; add `shortDescription` and `description` only where they help. Leave `done` as `false`. Output only the JSON.

## 6. Test fixtures to write first

1. `minimal.json`, `sample-project.json` (valid)
2. `deep-nesting-40.json` (warning), `deep-nesting-70.json` (error)
3. `parent-done-ignored.json` (warning)
4. `bad-*.json`, one file per error row above
5. `large-20000.json` generated at test time (performance)
6. Round-trip test: sample → import → export → deep-equal ignoring ids
