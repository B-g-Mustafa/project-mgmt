import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface VItem { key: string; est: number }
export const VIRTUAL_THRESHOLD = 300;     // below this many rows everything is rendered (simple, and find-in-page works)
const OVERSCAN = 600;                      // px rendered above and below the viewport

/**
 * Windowing for a long list inside a scrolling parent (`.pane`). Only rows near the viewport are mounted; the rest is
 * two spacers. Row heights are exact once a row has been seen (ResizeObserver), estimated before that.
 * `listRef` is the element holding the rows. Every row must carry `data-id` equal to its item key.
 */
export function useVirtual(items: VItem[], enabled: boolean, listRef: RefObject<HTMLElement>) {
  const heights = useRef(new Map<string, number>());
  const scroller = useRef<HTMLElement | null>(null);
  const [view, setView] = useState({ top: 0, h: 800, listTop: 0 });
  const [, bump] = useState(0);

  const measureView = useCallback(() => {
    const s = scroller.current, l = listRef.current; if (!s || !l) return;
    const listTop = l.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop;
    setView(v => (v.top === s.scrollTop && v.h === (s.clientHeight || 800) && v.listTop === listTop ? v : { top: s.scrollTop, h: s.clientHeight || 800, listTop }));
  }, [listRef]);

  useEffect(() => {
    if (!enabled) return;
    const s = (scroller.current = listRef.current?.closest('.pane') as HTMLElement | null); if (!s) return;
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measureView); };
    s.addEventListener('scroll', onScroll, { passive: true });
    measureView();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureView) : null;
    ro?.observe(s);
    return () => { s.removeEventListener('scroll', onScroll); ro?.disconnect(); cancelAnimationFrame(raf); };
  }, [enabled, listRef, measureView]);

  // learn real row heights
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    if (!enabled || typeof ResizeObserver === 'undefined') return;
    let pending = 0;
    observer.current = new ResizeObserver(entries => {
      let changed = false;
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.id; if (!id) continue;
        const h = Math.round(e.borderBoxSize?.[0]?.blockSize ?? (e.target as HTMLElement).offsetHeight);
        if (h > 0 && heights.current.get(id) !== h) { heights.current.set(id, h); changed = true; }
      }
      if (changed) { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => bump(n => n + 1)); }
    });
    return () => { observer.current?.disconnect(); observer.current = null; cancelAnimationFrame(pending); };
  }, [enabled]);
  useLayoutEffect(() => {
    if (!enabled || !observer.current) return;
    listRef.current?.querySelectorAll<HTMLElement>(':scope > [data-id]').forEach(el => observer.current!.observe(el));
  });

  if (!enabled) return { start: 0, end: items.length, topPad: 0, bottomPad: 0, scrollToKey: (_k: string) => {} };

  const off = new Float64Array(items.length + 1);
  for (let i = 0; i < items.length; i++) off[i + 1] = off[i]! + (heights.current.get(items[i]!.key) ?? items[i]!.est);
  const lo = view.top - view.listTop - OVERSCAN, hi = view.top - view.listTop + view.h + OVERSCAN;
  let a = 0, b = items.length;                       // first row whose bottom edge is below `lo`
  while (a < b) { const m = (a + b) >> 1; if (off[m + 1]! <= lo) a = m + 1; else b = m; }
  const start = a;
  let end = start; while (end < items.length && off[end]! < hi) end++;

  const scrollToKey = (key: string) => {
    const s = scroller.current; const i = items.findIndex(x => x.key === key); if (!s || i < 0) return;
    const top = view.listTop + off[i]!, bottom = top + (heights.current.get(key) ?? items[i]!.est);
    if (top < s.scrollTop + 8) s.scrollTop = Math.max(0, top - 60);
    else if (bottom > s.scrollTop + (s.clientHeight || 800) - 8) s.scrollTop = bottom - (s.clientHeight || 800) + 60;
    else return;
    measureView();                                 // do not wait for the scroll event: mount the target row now
  };
  return { start, end, topPad: off[start]!, bottomPad: off[items.length]! - off[end]!, scrollToKey };
}
