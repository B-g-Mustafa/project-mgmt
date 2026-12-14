import type { Pace } from '@pace/store';

/** The colour of a project with nothing set anywhere above it. */
export const DEFAULT_PROJECT_COLOR = 'var(--s1)';

const hexToHsl = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
};
const hslToHex = (h: number, s: number, l: number): string => {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
};

/**
 * A shade of the same colour for a subproject: same hue, a step lighter for each level of nesting (or darker, if the
 * colour is already pale), and a small extra step by position among its siblings so neighbours can be told apart.
 */
export function colourVariant(hex: string, depth: number, siblingIndex = 0): string {
  const [h, s, l] = hexToHsl(hex);
  const step = 0.11 * depth + 0.045 * (siblingIndex % 3);
  const nl = l > 0.62 ? l - step : l + step;
  return hslToHex(h, Math.max(0, s * (1 - 0.06 * depth)), Math.min(0.88, Math.max(0.2, nl)));
}

/**
 * The colour to draw for a project. Its own if it has one; otherwise a variant of the nearest ancestor that does,
 * so a green project's subprojects are shades of green until you give one its own colour.
 */
export function projectColor(pace: Pace, id: string): string {
  const path = pace.projectPath(id);
  for (let i = path.length - 1; i >= 0; i--) {
    const c = path[i]!.color;
    if (!c) continue;
    if (i === path.length - 1) return c;
    const self = path[path.length - 1]!;
    const siblings = pace.workspace.subprojects(self.parentId);
    return colourVariant(c, path.length - 1 - i, Math.max(0, siblings.findIndex(s => s.id === id)));
  }
  return DEFAULT_PROJECT_COLOR;
}
