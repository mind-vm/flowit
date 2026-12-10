import { describe, expect, it } from 'vitest';
import type { EdgePathInput, Side } from '../types.ts';
import { bezierPath, smoothStepPath, stepPath, straightPath } from './paths.ts';

const base: EdgePathInput = {
  sourceX: 0,
  sourceY: 0,
  sourcePosition: 'right',
  targetX: 200,
  targetY: 100,
  targetPosition: 'left',
};

/** Alle Zahlenpaare `x,y` aus dem Pfad. */
function points(d: string): Array<[number, number]> {
  return [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(
    (m) => [Number(m[1]), Number(m[2])] as [number, number],
  );
}

describe('straightPath', () => {
  it('verbindet Start und Ende, Label in der Mitte', () => {
    const r = straightPath(base);
    expect(r.d).toBe('M 0,0 L 200,100');
    expect(r.labelX).toBe(100);
    expect(r.labelY).toBe(50);
  });
});

describe('bezierPath', () => {
  it('startet und endet an den Handles, Label in der Mitte (symmetrisch)', () => {
    const r = bezierPath(base);
    expect(r.d.startsWith('M 0,0 C ')).toBe(true);
    expect(r.d.endsWith(' 200,100')).toBe(true);
    expect(r.labelX).toBeCloseTo(100, 5);
    expect(r.labelY).toBeCloseTo(50, 5);
  });

  it('Kontrollpunkte folgen den Seiten (right -> left: x-Richtung)', () => {
    const [, c1, c2] = points(bezierPath(base).d);
    expect(c1?.[0]).toBeGreaterThan(0);
    expect(c1?.[1]).toBe(0);
    expect(c2?.[0]).toBeLessThan(200);
    expect(c2?.[1]).toBe(100);
  });

  it('vertikale Seiten (bottom -> top) bewegen die Kontrollpunkte in y', () => {
    const r = bezierPath({ ...base, sourcePosition: 'bottom', targetPosition: 'top' });
    const [, c1, c2] = points(r.d);
    expect(c1?.[0]).toBe(0);
    expect(c1?.[1]).toBeGreaterThan(0);
    expect(c2?.[0]).toBe(200);
    expect(c2?.[1]).toBeLessThan(100);
  });

  it('Rueckwaerts-Verbindung bleibt endlich', () => {
    const r = bezierPath({ ...base, targetX: -200 });
    expect(r.d).not.toContain('NaN');
    expect(Number.isFinite(r.labelX)).toBe(true);
  });

  it('curvature veraendert den Pfad', () => {
    const back = { ...base, targetX: -200 };
    expect(bezierPath({ ...back, curvature: 0.5 }).d).not.toBe(bezierPath(back).d);
  });
});

describe('stepPath / smoothStepPath', () => {
  it('Standard right -> left: Z-Form mit Knick in der Mitte', () => {
    const r = stepPath(base);
    expect(r.d).toBe('M 0,0 L 100,0 L 100,100 L 200,100');
    expect(r.labelX).toBeCloseTo(100, 5);
    expect(r.labelY).toBeCloseTo(50, 5);
  });

  it('smoothstep rundet die Ecken mit Quadratkurven und endet am Ziel', () => {
    const r = smoothStepPath(base);
    expect(r.d.startsWith('M 0,0')).toBe(true);
    expect(r.d).toContain(' Q ');
    expect(r.d.endsWith(' 200,100')).toBe(true);
  });

  it('borderRadius 0 entspricht step', () => {
    expect(smoothStepPath({ ...base, borderRadius: 0 }).d).toBe(stepPath(base).d);
  });

  it('Radius wird auf die halbe Segmentlaenge begrenzt', () => {
    const r = smoothStepPath({ ...base, targetY: 4, borderRadius: 50 });
    expect(r.d).not.toContain('NaN');
    // Segment 0->4 in y ist kurz: Kurvenstart/-ende liegen innerhalb [0, 4]
    for (const [, y] of points(r.d)) expect(y).toBeGreaterThanOrEqual(0);
    for (const [, y] of points(r.d)) expect(y).toBeLessThanOrEqual(4);
  });

  it('Rueckwaerts-Verbindung (Ziel links der Quelle) umgeht per Offset', () => {
    const r = stepPath({ ...base, targetX: -100 });
    expect(r.d).toBe('M 0,0 L 20,0 L 20,50 L -120,50 L -120,100 L -100,100');
  });

  it('gleiche Seite (right -> right) bildet eine U-Form ausserhalb', () => {
    const r = stepPath({ ...base, targetPosition: 'right' });
    expect(r.d).toBe('M 0,0 L 220,0 L 220,100 L 200,100');
  });

  it('gemischt (right -> top): ein Knick', () => {
    const r = stepPath({ ...base, targetPosition: 'top' });
    expect(r.d).toBe('M 0,0 L 200,0 L 200,100');
    expect(r.labelX).toBeCloseTo(150, 5);
    expect(r.labelY).toBe(0);
  });

  it('vertikal (bottom -> top): Knick bei halber Hoehe', () => {
    const r = stepPath({ ...base, sourcePosition: 'bottom', targetPosition: 'top' });
    expect(r.d).toBe('M 0,0 L 0,50 L 200,50 L 200,100');
  });

  it('Start und Ende stimmen fuer alle 16 Seitenkombinationen', () => {
    const sides: Side[] = ['top', 'right', 'bottom', 'left'];
    for (const sp of sides) {
      for (const tp of sides) {
        for (const fn of [bezierPath, stepPath, smoothStepPath, straightPath]) {
          const r = fn({ ...base, sourcePosition: sp, targetPosition: tp });
          const pts = points(r.d);
          expect(pts[0]).toEqual([0, 0]);
          expect(pts[pts.length - 1]).toEqual([200, 100]);
          expect(r.d).not.toContain('NaN');
          expect(Number.isFinite(r.labelX) && Number.isFinite(r.labelY)).toBe(true);
        }
      }
    }
  });
});
