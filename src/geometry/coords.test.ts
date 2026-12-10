import { describe, expect, it } from 'vitest';
import { clampZoom, flowToScreen, panBy, screenToFlow, zoomAt } from './coords.ts';

const vp = { x: 40, y: -20, zoom: 2 };

describe('coords', () => {
  it('screenToFlow und flowToScreen sind zueinander invers', () => {
    const p = { x: 123.5, y: -77.25 };
    const back = screenToFlow(flowToScreen(p, vp), vp);
    expect(back.x).toBeCloseTo(p.x, 10);
    expect(back.y).toBeCloseTo(p.y, 10);
    const q = flowToScreen(screenToFlow(p, vp), vp);
    expect(q.x).toBeCloseTo(p.x, 10);
    expect(q.y).toBeCloseTo(p.y, 10);
  });

  it('rechnet konkrete Werte korrekt', () => {
    expect(screenToFlow({ x: 140, y: 80 }, vp)).toEqual({ x: 50, y: 50 });
    expect(flowToScreen({ x: 50, y: 50 }, vp)).toEqual({ x: 140, y: 80 });
  });

  it('clampZoom begrenzt auf [min, max]', () => {
    expect(clampZoom(0.01, 0.1, 4)).toBe(0.1);
    expect(clampZoom(9, 0.1, 4)).toBe(4);
    expect(clampZoom(1.5, 0.1, 4)).toBe(1.5);
  });

  it('zoomAt haelt den Flow-Punkt unter dem Cursor fest', () => {
    const at = { x: 300, y: 200 };
    const before = screenToFlow(at, vp);
    for (const z of [0.5, 1, 3.3]) {
      const next = zoomAt(vp, z, at);
      expect(next.zoom).toBe(z);
      const after = screenToFlow(at, next);
      expect(after.x).toBeCloseTo(before.x, 10);
      expect(after.y).toBeCloseTo(before.y, 10);
    }
  });

  it('zoomAt klemmt den Zoom und haelt den Punkt auch dann fest', () => {
    const at = { x: 10, y: 10 };
    const before = screenToFlow(at, vp);
    const next = zoomAt(vp, 100, at, 0.5, 3);
    expect(next.zoom).toBe(3);
    const after = screenToFlow(at, next);
    expect(after.x).toBeCloseTo(before.x, 10);
    expect(after.y).toBeCloseTo(before.y, 10);
  });

  it('panBy verschiebt in Screen-Pixeln', () => {
    expect(panBy(vp, 5, -5)).toEqual({ x: 45, y: -25, zoom: 2 });
  });
});
