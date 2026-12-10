import type { XY } from '../types.ts';

/** Rastet `value` auf das naechste Vielfache von `grid` ein. `grid <= 0` laesst den Wert unveraendert. */
export function snapToGrid(value: number, grid: number): number {
  if (!(grid > 0)) return value;
  return Math.round(value / grid) * grid;
}

/** Rastet einen Punkt auf das Raster `[gx, gy]` ein; `false` = kein Snap. */
export function snapPoint(p: XY, grid: readonly [number, number] | false): XY {
  if (!grid) return { x: p.x, y: p.y };
  return { x: snapToGrid(p.x, grid[0]), y: snapToGrid(p.y, grid[1]) };
}
