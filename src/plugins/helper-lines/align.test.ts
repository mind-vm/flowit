import { describe, expect, it } from 'vitest';
import { createSpatialIndex } from '../../geometry/spatial.ts';
import { candidateRect, computeAlignment } from './align.ts';

const r = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

describe('computeAlignment', () => {
  it('rastet die linke Kante an der linken Kante eines anderen Nodes ein', () => {
    const a = computeAlignment(r(103, 300), [r(100, 0)], 6);
    expect(a.dx).toBe(-3);
    expect(a.dy).toBe(0);
  });

  it('liefert die senkrechte Linie ueber beide Nodes', () => {
    const a = computeAlignment(r(204, 300), [r(100, 0)], 6);
    // linke Kante 204 -> rechte Kante des anderen (200)
    expect(a.dx).toBe(-4);
    expect(a.vLines).toEqual([{ pos: 200, from: 0, to: 350 }]);
  });

  it('richtet Mitten aus', () => {
    const a = computeAlignment(r(14, 200, 60, 50), [r(0, 0, 100, 50)], 6);
    // Mitte 44 -> 50
    expect(a.dx).toBe(6);
    expect(a.vLines).toEqual([{ pos: 50, from: 0, to: 250 }]);
  });

  it('liefert waagerechte Linien fuer y', () => {
    const a = computeAlignment(r(500, 3, 100, 30), [r(0, 0)], 6);
    expect(a.dy).toBe(-3);
    expect(a.hLines).toEqual([{ pos: 0, from: 0, to: 600 }]);
  });

  it('greift nicht ausserhalb der Toleranz', () => {
    const a = computeAlignment(r(120, 300), [r(0, 0)], 6);
    expect(a).toEqual({ dx: 0, dy: 0, vLines: [], hLines: [] });
  });

  it('waehlt die kleinste Abweichung', () => {
    const a = computeAlignment(r(103, 300), [r(100, 0), r(105, 0)], 6);
    expect(a.dx).toBe(2);
  });

  it('fasst mehrere Nodes auf derselben Linie zusammen', () => {
    const a = computeAlignment(r(0, 300), [r(0, 0, 80), r(0, 100, 60)], 6);
    expect(a.vLines).toEqual([{ pos: 0, from: 0, to: 350 }]);
  });
});

describe('candidateRect', () => {
  it('vereinigt Node und Sichtbereich plus Toleranz', () => {
    expect(candidateRect(r(10, 10), r(0, 0, 500, 300), 6)).toEqual({
      x: -6,
      y: -6,
      width: 512,
      height: 312,
    });
    expect(candidateRect(r(10, 10, 20, 20), null, 5)).toEqual({
      x: 5,
      y: 5,
      width: 30,
      height: 30,
    });
  });

  it('Index-Kandidaten ergeben dieselbe Ausrichtung wie alle Nodes, solange das Ziel sichtbar ist', () => {
    let seed = 3;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const all = Array.from({ length: 3000 }, () => r(rnd() * 8000, rnd() * 8000, 80, 40));
    const index = createSpatialIndex();
    all.forEach((n, i) => {
      index.set(`n${i}`, n);
    });
    const view = r(1000, 1000, 1200, 800);
    for (let q = 0; q < 50; q++) {
      const mine = r(1000 + rnd() * 1100, 1000 + rnd() * 700);
      const near = index
        .query(candidateRect(mine, view, 6))
        .map((id) => index.get(id))
        .filter((x): x is NonNullable<typeof x> => !!x);
      const visible = all.filter(
        (n) =>
          n.x < 2200 + 6 && n.x + n.width > 1000 - 6 && n.y < 1800 + 6 && n.y + n.height > 1000 - 6,
      );
      const a = computeAlignment(mine, near, 6);
      const b = computeAlignment(mine, visible, 6);
      expect([a.dx, a.dy]).toEqual([b.dx, b.dy]);
    }
  });
});
