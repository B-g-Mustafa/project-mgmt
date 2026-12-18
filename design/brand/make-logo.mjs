#!/usr/bin/env node
// Writes the three logo masters in this folder from one drawing, so they never drift apart.
//   node design/brand/make-logo.mjs   (then: npm run icons)
//
// The mark: a near-black tile, two hard-edged colour wedges coming in from opposite corners, an inset black block,
// and a white P with a tick in its bowl (traced from the chosen artwork). The wedges only peek out around the block.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The P-with-a-tick, traced from the artwork by trace-mark.py (mark-path.txt: first line is the artwork's size, then the path).
// Fitted into the black block and centred on the tile. Pure white, as the old lettering was.
const [size, d] = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'mark-path.txt'), 'utf8').trim().split('\n');
const nums = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map(m => +m[0]);
const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
const MARK = { d, k: 296 / (x1 - x0), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };   // 296 px wide inside the 368 px block

const art = () => `
<defs>
<linearGradient id="wa" x1="0" y1="1" x2="1" y2="0.2"><stop offset="0" stop-color="#7B3DFF"/><stop offset=".55" stop-color="#2F6BFF"/><stop offset="1" stop-color="#1FD6F5"/></linearGradient>
<linearGradient id="wb" x1="1" y1="0" x2="0" y2="0.9"><stop offset="0" stop-color="#FFE12E"/><stop offset=".5" stop-color="#8CE04B"/><stop offset="1" stop-color="#14D58C"/></linearGradient>
</defs>
<path d="M0 232 L356 512 H0 Z" fill="url(#wa)"/>
<path d="M156 0 H512 V280 Z" fill="url(#wb)"/>
<rect x="72" y="72" width="368" height="368" fill="#0A0C11"/>
<g transform="translate(${256 - MARK.cx * MARK.k} ${256 - MARK.cy * MARK.k}) scale(${MARK.k})"><path fill="#fff" d="${MARK.d}"/></g>`;

const out = (name, body) => writeFileSync(join(dirname(fileURLToPath(import.meta.url)), name), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}\n</svg>\n`);
const tile = (rx, inner) => `\n<defs><clipPath id="t"><rect width="512" height="512" rx="${rx}"/></clipPath></defs>\n<rect width="512" height="512" rx="${rx}" fill="#0A0C11"/>\n<g clip-path="url(#t)">${inner}\n</g>`;

out('pace-logo.svg', tile(116, art()));                       // rounded: favicon, sidebar, PWA and Mac icons
out('pace-logo-square.svg', tile(0, art()));                  // no rounding: Apple rounds it itself
out('pace-logo-maskable.svg', `\n<rect width="512" height="512" fill="#0A0C11"/>\n<g transform="translate(51.2 51.2) scale(.8)">${tile(116, art())}\n</g>`);   // art inside the 80% safe zone, for adaptive icons
console.log('logo masters written');
