import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProjectFile } from '../src';

const root = join(__dirname, '../../..');

describe('example files and the README example', () => {
  for (const f of readdirSync(join(root, 'schema/examples')).filter(n => n.endsWith('.json'))) {
    it(`schema/examples/${f} imports with no errors and no warnings`, () => {
      const r = parseProjectFile(readFileSync(join(root, 'schema/examples', f), 'utf8'));
      expect(r.errors).toEqual([]); expect(r.warnings).toEqual([]);
      expect(r.stats.tasks).toBeGreaterThan(5);
    });
  }

  it('the example JSON shown in the README (the one an AI is asked to imitate) is valid', () => {
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    const m = /<!-- llm-example-start -->\s*```json\n([\s\S]*?)\n```\s*<!-- llm-example-end -->/.exec(readme);
    expect(m, 'README example block not found').toBeTruthy();
    const r = parseProjectFile(m![1]!);
    expect(r.errors).toEqual([]); expect(r.warnings).toEqual([]);
    expect(r.stats.leaves).toBeGreaterThan(4);
  });

  it('the sample project has subprojects and nesting beyond one level (it is a good test of the format)', () => {
    const r = parseProjectFile(readFileSync(join(root, 'schema/examples/product-launch.json'), 'utf8'));
    expect(r.stats.projectDepth).toBeGreaterThanOrEqual(2); expect(r.stats.taskDepth).toBeGreaterThanOrEqual(3);
  });
});
