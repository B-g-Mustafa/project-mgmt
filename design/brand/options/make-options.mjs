#!/usr/bin/env node
// Five logo directions for Pace, plus a contact sheet. Nothing here is used by the app until one is chosen.
//   node design/brand/options/make-options.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = dirname(fileURLToPath(import.meta.url));

// The shared idea: a bold "P" whose bowl carries a tick, because tasks get ticked and the progress rolls up.
const P = 'M150 108 H300 A102 102 0 0 1 300 312 H228 V404 H150 Z';       // solid geometric P (stem + half-round bowl)
const TICK = 'M262 210 L296 244 L356 172';                               // the tick, centred in the bowl
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}\n</svg>\n`;
const clip = (id, rx) => `<clipPath id="${id}"><rect width="512" height="512" rx="${rx}"/></clipPath>`;

const options = {
  // A: closest to the reference: dark tile, corner colour, a P with a tick, the name under it
  A: svg(`
<defs>${clip('c', 116)}
<linearGradient id="g1" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#8A3DFF"/><stop offset="1" stop-color="#1FD6F5"/></linearGradient>
<linearGradient id="g2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E8F73A"/><stop offset="1" stop-color="#19D58A"/></linearGradient>
<linearGradient id="pf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#C9CFFF"/></linearGradient></defs>
<rect width="512" height="512" rx="116" fill="#07080F"/>
<g clip-path="url(#c)"><path d="M0 214 L220 512 H0 Z" fill="url(#g1)"/><path d="M292 0 H512 V300 Z" fill="url(#g2)"/><rect x="70" y="70" width="372" height="372" fill="#07080F"/></g>
<g transform="translate(57 14) scale(.72)"><path d="${P}" fill="url(#pf)"/><path d="${TICK}" fill="none" stroke="#07080F" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/></g>
<text x="256" y="404" text-anchor="middle" font-family="Avenir Next, Avenir, Helvetica Neue, Arial" font-weight="700" font-size="92" fill="#fff" letter-spacing="-1">Pace</text>`),

  // B: the P on one clean gradient. No wordmark, no wedges: the simplest and most "app icon".
  B: svg(`
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2FA8FF"/><stop offset=".55" stop-color="#4B5BFF"/><stop offset="1" stop-color="#7B3DFF"/></linearGradient></defs>
<rect width="512" height="512" rx="116" fill="url(#g)"/>
<path d="${P}" fill="#fff"/><path d="${TICK}" fill="none" stroke="#4B5BFF" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/>`),

  // C: progress ring: the bowl of the P is a ring that is three-quarters full, with the tick in the middle
  C: svg(`
<defs><linearGradient id="r" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#19D58A"/><stop offset="1" stop-color="#2FC8FF"/></linearGradient></defs>
<rect width="512" height="512" rx="116" fill="#0B1020"/>
<rect x="116" y="104" width="74" height="304" rx="37" fill="#fff"/>
<circle cx="294" cy="216" r="92" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="46"/>
<circle cx="294" cy="216" r="92" fill="none" stroke="url(#r)" stroke-width="46" stroke-linecap="round" stroke-dasharray="434 578" transform="rotate(-90 294 216)"/>
<path d="M266 218 L288 241 L326 193" fill="none" stroke="#fff" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>`),

  // D: light tile, navy P, green tick: calm and clean, sits well beside Apple's own icons
  D: svg(`
<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#E9EEF8"/></linearGradient></defs>
<rect width="512" height="512" rx="116" fill="url(#bg)"/><rect x="3" y="3" width="506" height="506" rx="113" fill="none" stroke="#C9D3E6" stroke-width="3"/>
<path d="${P}" fill="#141B45"/><path d="${TICK}" fill="none" stroke="#2BD38B" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>`),

  // E: forward motion: the P leans into it, with speed lines. "Pace" as in speed.
  E: svg(`
<defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0E46D9"/><stop offset="1" stop-color="#19D4C6"/></linearGradient></defs>
<rect width="512" height="512" rx="116" fill="url(#g)"/>
<g fill="#fff"><rect x="62" y="176" width="92" height="30" rx="15" fill-opacity=".55"/><rect x="40" y="241" width="114" height="30" rx="15" fill-opacity=".8"/><rect x="82" y="306" width="72" height="30" rx="15" fill-opacity=".4"/></g>
<g transform="translate(70 0) skewX(-10)"><path d="M178 108 H318 A102 102 0 0 1 318 312 H246 V404 H178 Z" fill="#fff"/><path d="M280 210 L314 244 L374 172" fill="none" stroke="#1B63E6" stroke-width="34" stroke-linecap="round" stroke-linejoin="round"/></g>`),
};

for (const [k, v] of Object.entries(options)) writeFileSync(join(dir, `option-${k}.svg`), v);

// contact sheet: each option at 360 px on a light and a dark ground, with its letter
const uniq = (k, t) => t.replace(/id="(\w+)"/g, `id="${k}-$1"`).replace(/url\(#(\w+)\)/g, `url(#${k}-$1)`);
const tile = (k, x, y, bg) => `<rect x="${x - 20}" y="${y - 20}" width="400" height="${bg === 'dark' ? 400 : 400}" fill="${bg === 'dark' ? '#1b1b1f' : '#f1f1ef'}"/><svg x="${x}" y="${y}" width="360" height="360" viewBox="0 0 512 512">${uniq(k, options[k].replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, ''))}</svg>`;
let sheet = '', i = 0;
for (const k of Object.keys(options)) { sheet += tile(k, 20 + i * 400, 20, 'light') + tile(k, 20 + i * 400, 440, 'dark') + `<text x="${200 + i * 400}" y="870" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial" font-weight="700" font-size="44" fill="#222">${k}</text>`; i++; }
writeFileSync(join(dir, 'sheet.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2020 900" width="2020" height="900"><rect width="2020" height="900" fill="#fff"/>${sheet}</svg>\n`);
console.log('options written');
