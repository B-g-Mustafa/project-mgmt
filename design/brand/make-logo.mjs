#!/usr/bin/env node
// Writes the three logo masters in this folder from one drawing, so they never drift apart.
//   node design/brand/make-logo.mjs   (then: npm run icons)
//
// The mark: a near-black tile, two hard-edged colour wedges coming in from opposite corners, an inset black block,
// and bold white "PA" with an underscore bar. The wedges only peek out around the block, in the manner of the
// JetBrains product icons. Letters are drawn as strokes, so no font is needed.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const art = () => `
<defs>
<linearGradient id="wa" x1="0" y1="1" x2="1" y2="0.2"><stop offset="0" stop-color="#7B3DFF"/><stop offset=".55" stop-color="#2F6BFF"/><stop offset="1" stop-color="#1FD6F5"/></linearGradient>
<linearGradient id="wb" x1="1" y1="0" x2="0" y2="0.9"><stop offset="0" stop-color="#FFE12E"/><stop offset=".5" stop-color="#8CE04B"/><stop offset="1" stop-color="#14D58C"/></linearGradient>
</defs>
<path d="M0 232 L356 512 H0 Z" fill="url(#wa)"/>
<path d="M156 0 H512 V280 Z" fill="url(#wb)"/>
<rect x="72" y="72" width="368" height="368" fill="#0A0C11"/>
<g fill="none" stroke="#fff" stroke-width="36" stroke-linejoin="miter" stroke-linecap="butt">
<path d="M136 318 V158 H198 A47 47 0 0 1 198 252 H136"/>
</g>
<path fill="#fff" fill-rule="evenodd" d="M252 318 L296 158 H336 L380 318 H342 L333 284 H299 L290 318 Z M306 252 H326 L316 208 Z"/>
<rect x="136" y="368" width="116" height="28" fill="#fff"/>`;

const out = (name, body) => writeFileSync(join(dirname(fileURLToPath(import.meta.url)), name), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}\n</svg>\n`);
const tile = (rx, inner) => `\n<defs><clipPath id="t"><rect width="512" height="512" rx="${rx}"/></clipPath></defs>\n<rect width="512" height="512" rx="${rx}" fill="#0A0C11"/>\n<g clip-path="url(#t)">${inner}\n</g>`;

out('pace-logo.svg', tile(116, art()));                       // rounded: favicon, sidebar, PWA and Mac icons
out('pace-logo-square.svg', tile(0, art()));                  // no rounding: Apple rounds it itself
out('pace-logo-maskable.svg', `\n<rect width="512" height="512" fill="#0A0C11"/>\n<g transform="translate(51.2 51.2) scale(.8)">${tile(116, art())}\n</g>`);   // art inside the 80% safe zone, for adaptive icons
console.log('logo masters written');
