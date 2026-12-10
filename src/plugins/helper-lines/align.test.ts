import { describe, expect, it } from 'vitest';
import { computeAlignment } from './align.ts';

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
