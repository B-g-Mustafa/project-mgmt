import type { Priority } from '@pace/core';

const P: Record<string, string> = {
  chevron: '<path d="M6 4l4 4-4 4"/>', check: '<path d="M3.5 8.5l3 3 6-7"/>', plus: '<path d="M8 3v10M3 8h10"/>',
  home: '<path d="M2.5 7.5L8 3l5.5 4.5V13H2.5z"/>', search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
  upload: '<path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10"/>', download: '<path d="M8 3v8M4.5 7.5L8 11l3.5-3.5M3 13h10"/>',
  inspector: '<rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M10 3v10"/>', sidebar: '<rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M6.5 3v10"/>',
  outline: '<path d="M3 4h10M6 8h7M9 12h4"/>', chart: '<path d="M3 13V3M3 13h10M6.5 10V8M9.5 10V5M12.5 10V7"/>',
  grip: '<path d="M6 4v.01M10 4v.01M6 8v.01M10 8v.01M6 12v.01M10 12v.01" stroke-width="2"/>',
  clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.5l2 1.5"/>', alert: '<path d="M8 2.5l6 10.5H2z"/><path d="M8 7v3M8 11.6v.01"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>', trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  zoom: '<path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3"/>', keys: '<rect x="2" y="4" width="12" height="8" rx="2"/><path d="M5 7h.01M8 7h.01M11 7h.01M5.5 10h5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="2"/><path d="M10.5 5.5V4a1.5 1.5 0 00-1.5-1.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5"/>',
  file: '<path d="M4 2.5h5l3 3V13a.5.5 0 01-.5.5h-7.5A.5.5 0 013.5 13V3z"/><path d="M9 2.5v3h3"/>',
  logo: '<path d="M3.5 8.5l3 3 6-7"/>', sun: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M12.6 3.4l-1 1M4.4 11.6l-1 1"/>',
  checkcircle: '<circle cx="8" cy="8" r="6"/><path d="M5.2 8.3l2 2 3.7-4.2"/>',
  edit: '<path d="M3 13l1-3.5L11 2.5l2.5 2.5-7 7z"/>', moon: '<path d="M13 9.5A5.5 5.5 0 116.5 3a4.5 4.5 0 006.5 6.5z"/>', cloud: '<path d="M4.5 12.5a3 3 0 01-.3-6 4 4 0 017.6 1A2.5 2.5 0 0111.5 12.5z"/>',
};
export type IconName = keyof typeof P;

export function Icon({ name, size = 16, className = '' }: { name: IconName; size?: number; className?: string }) {
  return <svg className={`ic ${className}`} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[name] ?? '' }} />;
}

const PRIORITY = ['none', 'low', 'medium', 'high'] as const;
export const priorityName = (p: Priority): string => PRIORITY[p];
export function PrioIcon({ level }: { level: Priority }) {
  return (
    <svg className="ic prio" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" role="img" aria-label={`${PRIORITY[level]} priority`}>
      {[4, 8, 12].map((x, i) => <path key={x} d={`M${x} 13V${11 - i * 3}`} opacity={i < level ? 1 : 0.25} />)}
    </svg>
  );
}

export function Ring({ value, size, stroke }: { value: number; size: number; stroke: number }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, h = size / 2;
  return (
    <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="rt" cx={h} cy={h} r={r} fill="none" strokeWidth={stroke} />
      {value > 0 && <circle className="rf" cx={h} cy={h} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(c * value).toFixed(2)} ${c.toFixed(2)}`} transform={`rotate(-90 ${h} ${h})`} />}
    </svg>
  );
}
