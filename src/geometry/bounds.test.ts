import { describe, expect, it } from 'vitest';
import { fitViewport, nodesBounds, rectContains, rectsIntersect } from './bounds.ts';
import { flowToScreen } from './coords.ts';

describe('nodesBounds', () => {
  it('liefert null fuer leere Liste', () => {
    expect(nodesBounds([])).toBeNull();
  });

  it('umschliesst alle Nodes', () => {
    const b = nodesBounds([
      { position: { x: 0, y: 0 }, width: 100, height: 50 },
      { position: { x: 200, y: -30 }, width: 40, height: 40 },
    ]);
    expect(b).toEqual({ x: 0, y: -30, width: 240, height: 80 });
  });

  it('nutzt Fallback fuer ungemessene Nodes', () => {
    const b = nodesBounds([{ position: { x: 10, y: 10 } }], { width: 150, height: 40 });
    expect(b).toEqual({ x: 10, y: 10, width: 150, height: 40 });
  });
});

describe('fitViewport', () => {
  const size = { width: 1000, height: 500 };

  it('zentriert und beruecksichtigt Padding', () => {
    const vp = fitViewport({ x: 0, y: 0, width: 400, height: 200 }, size, { padding: 0.1 });
    // verfuegbar 800x400 -> Zoom 2 in beide Richtungen
    expect(vp.zoom).toBeCloseTo(2, 10);
    const c = flowToScreen({ x: 200, y: 100 }, vp);
    expect(c.x).toBeCloseTo(500, 10);
    expect(c.y).toBeCloseTo(250, 10);
  });

  it('Default-Rand mindestens 64 px, hoechstens 25 %', () => {
    const phone = fitViewport({ x: 0, y: 0, width: 100, height: 100 }, { width: 390, height: 844 });
    // Breite: 390 - 2*64 = 262 -> Zoom 2.62 (statt 3.12 bei 10 %)
    expect(phone.zoom).toBeCloseTo(2.62, 10);
    const tiny = fitViewport({ x: 0, y: 0, width: 100, height: 100 }, { width: 100, height: 100 });
    expect(tiny.zoom).toBeCloseTo(0.5, 10);
  });

  it('waehlt die engere Achse', () => {
    const vp = fitViewport({ x: 0, y: 0, width: 100, height: 400 }, size, { padding: 0 });
    expect(vp.zoom).toBeCloseTo(500 / 400, 10);
  });

  it('klemmt auf minZoom/maxZoom', () => {
    const tiny = fitViewport({ x: 0, y: 0, width: 1, height: 1 }, size, { maxZoom: 3 });
    expect(tiny.zoom).toBe(3);
    const huge = fitViewport({ x: 0, y: 0, width: 1e6, height: 1e6 }, size, { minZoom: 0.2 });
    expect(huge.zoom).toBe(0.2);
  });

  it('kommt mit Null-Groesse zurecht', () => {
    const vp = fitViewport({ x: 50, y: 50, width: 0, height: 0 }, size);
    expect(vp.zoom).toBe(4);
    const c = flowToScreen({ x: 50, y: 50 }, vp);
    expect(c.x).toBeCloseTo(500, 10);
    expect(c.y).toBeCloseTo(250, 10);
  });
});

describe('Rechteck-Tests', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 };
  it('rectsIntersect', () => {
    expect(rectsIntersect(a, { x: 50, y: 50, width: 100, height: 100 })).toBe(true);
    expect(rectsIntersect(a, { x: 100, y: 0, width: 10, height: 10 })).toBe(false);
    expect(rectsIntersect(a, { x: 200, y: 200, width: 10, height: 10 })).toBe(false);
  });
  it('rectContains', () => {
    expect(rectContains(a, { x: 10, y: 10, width: 20, height: 20 })).toBe(true);
    expect(rectContains(a, a)).toBe(true);
    expect(rectContains(a, { x: 90, y: 90, width: 20, height: 20 })).toBe(false);
  });
});
