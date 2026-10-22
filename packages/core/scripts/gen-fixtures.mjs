// Generates schema/fixtures/*. Run: npm run fixtures (in packages/core).
// The fixtures are language-neutral: the Swift (iOS) port is tested against the same files and manifest.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../../schema/fixtures');
mkdirSync(out, { recursive: true });
const manifest = [];
const put = (file, content, meta) => {
  writeFileSync(join(out, file), typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  manifest.push({ file, ...meta });
};
const f = (project, extra = {}) => ({ schemaVersion: 1, project, ...extra });

// schema: does the strict JSON Schema accept it? (null = not applicable)
put('minimal.json', f({ name: 'Pack for trip', tasks: [{ title: 'Passport' }, { title: 'Clothes', subtasks: [{ title: 'Socks' }] }] }),
  { valid: true, schema: true, stats: { projects: 1, tasks: 3, leaves: 2, taskDepth: 2, projectDepth: 1 } });

put('nested-projects.json', f({
  name: 'Q1 Launch', shortDescription: 'Everything for the launch.',
  tasks: [{ title: 'Kick-off meeting', done: true, completedAt: '2026-12-01T10:00:00Z' }],
  subprojects: [
    { name: 'Website', tasks: [{ title: 'Design', subtasks: [{ title: 'Wireframes', done: true }, { title: 'Visuals' }] }, { title: 'Build' }] },
    { name: 'Talk', subprojects: [{ name: 'Slides', tasks: [{ title: 'Outline', done: true }, { title: 'Draft' }] }] },
  ],
}), { valid: true, schema: true, stats: { projects: 4, tasks: 7, leaves: 6, taskDepth: 2, projectDepth: 3 } });

put('parent-done-ignored.json', f({ name: 'P', tasks: [{ title: 'Branch', done: true, subtasks: [{ title: 'Leaf' }] }] }),
  { valid: true, schema: true, warnings: ['/project/tasks/0/done'] });
put('done-without-completed-at.json', f({ name: 'P', tasks: [{ title: 'Leaf', done: true }] }), { valid: true, schema: true });
put('completed-at-on-open-leaf.json', f({ name: 'P', tasks: [{ title: 'Leaf', completedAt: '2026-12-01T10:00:00Z' }] }),
  { valid: true, schema: true, warnings: ['/project/tasks/0/completedAt'] });
put('unknown-property.json', f({ name: 'P', colour: 'red', tasks: [{ title: 'T', estimate: 3 }] }),
  { valid: true, schema: false, warnings: ['/project/colour', '/project/tasks/0/estimate'] });

const chain = (n) => { let t = { title: 'leaf' }; for (let i = n - 1; i >= 1; i--) t = { title: `level ${i}`, subtasks: [t] }; return t; };
put('deep-nesting-40.json', f({ name: 'Deep', tasks: [chain(40)] }), { valid: true, schema: true, warnings: ['/project/tasks/0' + '/subtasks/0'.repeat(32)], stats: { taskDepth: 40, leaves: 1 } });
put('deep-nesting-70.json', f({ name: 'Deeper', tasks: [chain(70)] }), { valid: false, schema: true, errors: ['/project/tasks/0' + '/subtasks/0'.repeat(64)] });

put('bad-syntax.json', '{ "schemaVersion": 1, "project": { "name": "x", }', { valid: false, schema: null, errors: ['(file)'] });
put('bad-no-version.json', { project: { name: 'x' } }, { valid: false, schema: false, errors: ['/schemaVersion'] });
put('bad-newer-version.json', { schemaVersion: 2, project: { name: 'x' } }, { valid: false, schema: false, errors: ['/schemaVersion'] });
put('bad-no-name.json', f({ tasks: [] }), { valid: false, schema: false, errors: ['/project/name'] });
put('bad-empty-name.json', f({ name: '   ' }), { valid: false, schema: true, errors: ['/project/name'] });
put('bad-missing-title.json', f({ name: 'x', tasks: [{ title: 'a', subtasks: [{ shortDescription: 'no title' }] }] }), { valid: false, schema: false, errors: ['/project/tasks/0/subtasks/0/title'] });
put('bad-priority.json', f({ name: 'x', tasks: [{ title: 'a', priority: 'urgent' }] }), { valid: false, schema: false, errors: ['/project/tasks/0/priority'] });
put('bad-date-format.json', f({ name: 'x', tasks: [{ title: 'a', dueDate: '12/31/2026' }] }), { valid: false, schema: false, errors: ['/project/tasks/0/dueDate'] });
put('bad-date-not-real.json', f({ name: 'x', tasks: [{ title: 'a', dueDate: '2026-02-31' }] }), { valid: false, schema: true, errors: ['/project/tasks/0/dueDate'] });
put('bad-both-keys.json', { schemaVersion: 1, project: { name: 'a' }, projects: [{ name: 'b' }] }, { valid: false, schema: false, errors: ['(root)'] });
put('bad-duplicate-id.json', f({ name: 'x', tasks: [{ id: 'a', title: '1' }, { id: 'a', title: '2' }] }), { valid: false, schema: true, errors: ['/project/tasks/1/id'] });
put('bad-title-too-long.json', f({ name: 'x', tasks: [{ title: 'y'.repeat(201) }] }), { valid: false, schema: false, errors: ['/project/tasks/0/title'] });
put('bad-subtasks-not-array.json', f({ name: 'x', tasks: [{ title: 'a', subtasks: 'nope' }] }), { valid: false, schema: false, errors: ['/project/tasks/0/subtasks'] });
put('bad-subprojects-not-array.json', f({ name: 'x', subprojects: {} }), { valid: false, schema: false, errors: ['/project/subprojects'] });

writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// Engine conformance: any implementation (TypeScript, Swift) must reproduce these counts. [done, total]
writeFileSync(join(out, 'engine-cases.json'), JSON.stringify({
  fixture: '../sample-project.json',
  note: 'Titles are unique within the sample. "project" is the project total; other keys are task titles.',
  initial: { project: [13, 30], 'Research & discovery': [6, 7], Design: [4, 9], Build: [3, 10], Launch: [0, 4], Frontend: [1, 5] },
  steps: [
    { op: 'toggle', title: 'Hero component', expect: { project: [14, 30], Build: [4, 10], Frontend: [2, 5] } },
    { op: 'toggle', title: 'Frontend', expect: { project: [17, 30], Build: [7, 10], Frontend: [5, 5] } },
    { op: 'toggle', title: 'Frontend', expect: { project: [12, 30], Build: [2, 10], Frontend: [0, 5] } },
  ],
}, null, 2) + '\n');
console.log(`wrote ${manifest.length} fixtures + manifest + engine-cases to ${out}`);
