'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Which way the row can still scroll; both false when everything fits */
interface ScrollEdges {
  back: boolean;
  forward: boolean;
}

/**
 * Moves a row to `left`, never past its ends: on an iPhone an animated scroll to a point outside the row
 * runs past the edge and stays there, with the items off the screen.
 */
export const scrollRowTo = (row: HTMLElement, left: number) => {
  const end = Math.max(0, row.scrollWidth - row.clientWidth);
  const target = Math.min(Math.max(0, left), end);
  if (Math.abs(target - row.scrollLeft) < 1) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  row.scrollTo({ left: target, behavior: reduced ? 'auto' : 'smooth' });
};

/** Arrows for a row that scrolls sideways: each one moves it by most of its width and switches off at its end */
export function useRowScroll<T extends HTMLElement>() {
  const rowRef = useRef<T>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ back: false, forward: false });

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    // 1px of slack: zoom and subpixel widths rarely land exactly on the end
    setEdges({ back: row.scrollLeft > 1, forward: row.scrollLeft + row.clientWidth < row.scrollWidth - 1 });
  }, []);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    measure();
    row.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    // The items too: they get wider when the font loads, or when the chosen one turns bold
    for (const item of row.children) observer.observe(item);
    return () => {
      row.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [measure]);

  const scroll = (direction: 1 | -1) => {
    const row = rowRef.current;
    if (row) scrollRowTo(row, row.scrollLeft + direction * row.clientWidth * 0.8);
  };

  return { rowRef, edges, scroll };
}
