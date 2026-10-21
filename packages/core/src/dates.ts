/** Calendar-day maths on YYYY-MM-DD strings (UTC, so no DST surprises). */
export const isRealDate = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const dayNumber = (iso: string): number =>
  Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
/** b minus a, in whole days. Accepts dates or date-times (time part ignored). */
export const dayDiff = (a: string, b: string): number => dayNumber(b.slice(0, 10)) - dayNumber(a.slice(0, 10));
export const addDays = (iso: string, n: number): string =>
  new Date((dayNumber(iso.slice(0, 10)) + n) * 86_400_000).toISOString().slice(0, 10);
/** Normalise any parseable timestamp to toISOString() form so string comparison is chronological. */
export const normIso = (s: string): string => new Date(s).toISOString();
