import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyBetween } from 'fractional-indexing';
import { describe, expect, it } from 'vitest';
import { normIso } from '../src';

// These two files are ALSO read by the Swift port's tests (ios/TallyKit). If one language changes behaviour, the other fails.
const dir = join(__dirname, '../../../schema/fixtures');
const read = <T>(f: string): T => JSON.parse(readFileSync(join(dir, f), 'utf8')) as T;

describe('shared fixtures for the Swift port', () => {
  it('order-keys.json is what fractional-indexing really returns', () => {
    const f = read<{ between: Array<{ a: string | null; b: string | null; expect: string }>; invalid: Array<{ a: string; b: string | null }> }>('order-keys.json');
    expect(f.between.length).toBeGreaterThan(500);
    for (const c of f.between) expect(generateKeyBetween(c.a, c.b), JSON.stringify(c)).toBe(c.expect);
    for (const c of f.invalid) expect(() => generateKeyBetween(c.a, c.b), JSON.stringify(c)).toThrow();
  });

  it('timestamps.json is what normIso really returns', () => {
    const f = read<{ cases: Array<{ input: string; expect: string | null }> }>('timestamps.json');
    for (const c of f.cases) {
      if (c.expect === null) expect(() => normIso(c.input), c.input).toThrow();
      else expect(normIso(c.input), c.input).toBe(c.expect);
    }
  });
});
