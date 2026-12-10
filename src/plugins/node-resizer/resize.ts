/** Resize-Rechnung (pure): neues Rechteck aus Startrechteck, Griffrichtung und Delta in Flow-Koordinaten. */

import type { Rect } from '../../types.ts';

export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface ResizeLimits {
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * Zieht die Kanten der Richtung `dir` um `dx`/`dy`. Die gegenueberliegende Kante bleibt stehen,
 * auch wenn `min`/`max` greifen (bei `w`/`n` wandert dann `x`/`y` mit).
 */
export function resizeRect(
  start: Rect,
  dir: ResizeDir,
  dx: number,
  dy: number,
  l: ResizeLimits,
): Rect {
  let { x, y, width, height } = start;
  if (dir.includes('e')) width = clamp(start.width + dx, l.minWidth, l.maxWidth);
  if (dir.includes('w')) {
    width = clamp(start.width - dx, l.minWidth, l.maxWidth);
    x = start.x + start.width - width;
  }
  if (dir.includes('s')) height = clamp(start.height + dy, l.minHeight, l.maxHeight);
  if (dir.includes('n')) {
    height = clamp(start.height - dy, l.minHeight, l.maxHeight);
    y = start.y + start.height - height;
  }
  return { x, y, width, height };
}
