import { describe, expect, it } from 'vitest';
import { easeInOutCubic, lerpViewport, wheelPixels, wheelZoomFactor } from './panzoom.ts';

describe('panzoom helpers', () => {
  it('wheelPixels rechnet Zeilen und Seiten um', () => {
    expect(wheelPixels({ deltaX: 1, deltaY: 2, deltaMode: 0 })).toEqual({ x: 1, y: 2 });
    expect(wheelPixels({ deltaX: 0, deltaY: 2, deltaMode: 1 })).toEqual({ x: 0, y: 32 });
    expect(wheelPixels({ deltaX: 0, deltaY: 1, deltaMode: 2 })).toEqual({ x: 0, y: 400 });
  });
  it('wheelZoomFactor: nach oben scrollen zoomt rein, Pinch ist staerker', () => {
    expect(wheelZoomFactor(-100, false)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100, false)).toBeLessThan(1);
    expect(wheelZoomFactor(0, false)).toBe(1);
    expect(wheelZoomFactor(-5, true)).toBeGreaterThan(wheelZoomFactor(-5, false));
    expect(wheelZoomFactor(-1e6, false)).toBe(wheelZoomFactor(-100, false));
  });
  it('easeInOutCubic hat feste Enden', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
  });
  it('lerpViewport interpoliert Zoom geometrisch', () => {
    const a = { x: 0, y: 0, zoom: 1 };
    const b = { x: 100, y: 50, zoom: 4 };
    expect(lerpViewport(a, b, 0)).toEqual(a);
    const m = lerpViewport(a, b, 0.5);
    expect(m.x).toBe(50);
    expect(m.zoom).toBeCloseTo(2);
    expect(lerpViewport(a, b, 1).zoom).toBeCloseTo(4);
  });
});
