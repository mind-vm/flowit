import { describe, expect, it } from 'vitest';
import { snapPoint, snapToGrid } from './snap.ts';

describe('snap', () => {
  it('snapToGrid rastet auf Vielfache ein', () => {
    expect(snapToGrid(14, 10)).toBe(10);
    expect(snapToGrid(16, 10)).toBe(20);
    expect(snapToGrid(7, 0)).toBe(7);
  });

  it('snapPoint nutzt getrennte Rasterweiten', () => {
    expect(snapPoint({ x: 13, y: 27 }, [10, 25])).toEqual({ x: 10, y: 25 });
  });

  it('snapPoint ohne Raster gibt den Punkt unveraendert zurueck', () => {
    const p = { x: 1.234, y: 5.678 };
    expect(snapPoint(p, false)).toEqual(p);
  });
});
