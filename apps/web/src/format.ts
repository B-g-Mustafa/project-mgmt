import { dayDiff } from '@tally/core';
import { isNative, saveTextFileNative } from './native';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmt = (iso: string): string => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`;
export const fmtY = (iso: string): string => `${fmt(iso)} ${iso.slice(0, 4)}`;
export const pct = (done: number, total: number): number => (total ? Math.round((100 * done) / total) : 0);

/** Today as YYYY-MM-DD in the user's own calendar (not UTC). */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const rel = (iso: string, now: string): string => { const n = dayDiff(iso, now); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };

export const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Tiny Markdown (bold, code, lists, paragraphs). Everything is escaped FIRST, so raw HTML in a description can never run. */
export function md(src: string): string {
  const inline = (x: string) => x.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>');
  let out = '', list = false;
  for (const line of esc(src).split('\n')) {
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) { if (!list) { out += '<ul>'; list = true; } out += `<li>${inline(li[1]!)}</li>`; }
    else { if (list) { out += '</ul>'; list = false; } if (line.trim()) out += `<p>${inline(line)}</p>`; }
  }
  return out + (list ? '</ul>' : '');
}

/** Save text as a file: the browser's download, or a native save panel in the Mac app. Resolves false if the user cancelled. */
export async function download(name: string, text: string): Promise<boolean> {
  if (isNative()) return saveTextFileNative(name, text);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}
export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
