import { describe, expect, it } from 'vitest';
import { buildPaths, centerViewport, minimapToFlow, minimapViewBox, viewRect } from './layout.ts';

describe('minimap layout', () => {
  it('viewRect rechnet den Viewport in Flow-Koordinaten um', () => {
    expect(viewRect({ x: -100, y: -50, zoom: 2 }, { width: 400, height: 200 })).toEqual({
      x: 50,
      y: 25,
      width: 200,
      height: 100,
    });
  });

  it('viewBox umschliesst Inhalt und Viewport im Seitenverhaeltnis der Box', () => {
    const vb = minimapViewBox(
      { x: 0, y: 0, width: 1000, height: 100 },
      { x: 0, y: 0, width: 200, height: 100 },
      { width: 200, height: 150 },
      0,
    );
    expect(vb.width / vb.height).toBeCloseTo(200 / 150);
    expect(vb.x).toBeLessThanOrEqual(0);
    expect(vb.x + vb.width).toBeGreaterThanOrEqual(1000);
  });

  it('ohne Nodes zeigt die viewBox den Viewport', () => {
    const vb = minimapViewBox(
      null,
      { x: 10, y: 20, width: 200, height: 150 },
      { width: 200, height: 150 },
      0,
    );
    expect(vb).toEqual({ x: 10, y: 20, width: 200, height: 150 });
  });

  it('Klick in die Mitte der Karte trifft die Mitte der viewBox; centerViewport zentriert', () => {
    const vb = { x: 100, y: 0, width: 400, height: 300 };
    const p = minimapToFlow({ x: 100, y: 75 }, vb, { width: 200, height: 150 });
    expect(p).toEqual({ x: 300, y: 150 });
    const vp = centerViewport(p, 2, { width: 800, height: 600 });
    expect(vp).toEqual({ x: -200, y: 0, zoom: 2 });
  });

  it('buildPaths: ein Pfad je Farbe, Selektion eigen und zuletzt, Grenzen stimmen', () => {
    const r = (x: number, y: number) => ({ x, y, width: 10, height: 5 });
    const { groups, bounds } = buildPaths([
      { rect: r(0, 0), color: '', selected: false },
      { rect: r(20, 10), color: 'red', selected: false },
      { rect: r(40, 20), color: '', selected: false },
      { rect: r(60, 30), color: '', selected: true },
    ]);
    expect(groups.map((g) => [g.color, g.selected])).toEqual([
      ['', false],
      ['red', false],
      ['', true],
    ]);
    expect(groups[0]?.d).toBe('M0 0h10v5h-10zM40 20h10v5h-10z');
    expect(bounds).toEqual({ x: 0, y: 0, width: 70, height: 35 });
  });

  it('buildPaths ohne Nodes: keine Gruppen, keine Grenzen', () => {
    expect(buildPaths([])).toEqual({ groups: [], bounds: null });
  });
});
