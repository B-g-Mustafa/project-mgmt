import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The component tests run without CSS, so a stylesheet that quietly loses a rule would pass them all.
// This pins the rules that layout depends on, after a truncated edit once dropped the nested-sidebar styles.
const css = readFileSync(join(__dirname, '../src/styles.css'), 'utf8');

describe('stylesheet keeps the rules the layout relies on', () => {
  it.each([
    ['sidebar project rows are a flex row, so the chevron sits beside the name', /\.plist \.prow\s*\{[^}]*display:\s*flex/],
    ['the chevron and its placeholder have a fixed width in the row', /\.prow \.chev,\s*\.prow \.chev-gap\s*\{[^}]*width:\s*18px/],
    ['priority marks are styled for all three levels', /\.pmark\.p1[\s\S]*\.pmark\.p2[\s\S]*\.pmark\.p3/],
    ['the "Match parent" colour option is styled', /\.sw \.auto\s*\{/],
    ['the sidebar sync row is styled', /\.syncrow\s*\{/],
    ['the sidebar header leaves room for the toggle', /\.sb-top\s*\{\s*padding-left:\s*calc\(var\(--bl\)/],
    ['the Mac window moves the toggle clear of the traffic lights, and back in full screen', /data-frame="mac"\]\s*#root\s*\{[^}]*--bl:\s*84px[\s\S]*data-fullscreen="true"\]\s*#root\s*\{[^}]*--bl:\s*14px/],
  ])('%s', (_what, re) => expect(css).toMatch(re));
});
