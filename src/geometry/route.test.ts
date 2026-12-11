import { describe, expect, it } from 'vitest';
import type { Rect, XY } from '../types.ts';
import {
  labelPoint,
  polylinePath,
  type RouteRequest,
  route,
  segmentsOf,
  simplify,
} from './route.ts';

/** Zwei Nodes 100x40: Quelle links (rechter Handle), Ziel rechts (linker Handle). */
const A: Rect = { x: 0, y: 0, width: 100, height: 40 };
const B: Rect = { x: 400, y: 0, width: 100, height: 40 };
const base: RouteRequest = {
  source: { x: 100, y: 20 },
  sourceSide: 'right',
  target: { x: 400, y: 20 },
  targetSide: 'left',
  obstacles: [A, B],
};

const bends = (p: XY[]) => p.length - 2;

/** Schneidet ein Segment das Innere des Rechtecks (Rand zaehlt nicht)? */
function crosses(points: XY[], r: Rect): boolean {
  return segmentsOf(points).some(([x1, y1, x2, y2]) => {
    const lx = Math.min(x1, x2);
    const hx = Math.max(x1, x2);
    const ly = Math.min(y1, y2);
    const hy = Math.max(y1, y2);
    return lx < r.x + r.width && hx > r.x && ly < r.y + r.height && hy > r.y;
  });
}

const orthogonal = (p: XY[]) => segmentsOf(p).every(([x1, y1, x2, y2]) => x1 === x2 || y1 === y2);

describe('route', () => {
  it('nimmt den geraden Weg ohne Hindernis dazwischen', () => {
    expect(route(base)).toEqual([
      { x: 100, y: 20 },
      { x: 400, y: 20 },
    ]);
  });

  it('weicht einem Node zwischen Quelle und Ziel aus', () => {
    const C: Rect = { x: 200, y: -20, width: 100, height: 80 };
    const p = route({ ...base, obstacles: [A, B, C] });
    expect(p).not.toBeNull();
    const pts = p as XY[];
    expect(orthogonal(pts)).toBe(true);
    expect(crosses(pts, C)).toBe(false);
    expect(pts[0]).toEqual(base.source);
    expect(pts[pts.length - 1]).toEqual(base.target);
  });

  it('haelt den Abstand (padding) zu Hindernissen', () => {
    const C: Rect = { x: 200, y: -20, width: 100, height: 80 };
    const pts = route({ ...base, obstacles: [A, B, C], padding: 30 }) as XY[];
    const grown = { x: 170, y: -50, width: 160, height: 140 };
    expect(crosses(pts, grown)).toBe(false);
  });

  it('weicht mehreren Nodes aus', () => {
    const obs: Rect[] = [
      A,
      B,
      { x: 160, y: -40, width: 60, height: 120 },
      { x: 280, y: -100, width: 60, height: 160 },
    ];
    const pts = route({ ...base, obstacles: obs }) as XY[];
    expect(pts).not.toBeNull();
    expect(orthogonal(pts)).toBe(true);
    for (const r of obs.slice(2)) expect(crosses(pts, r)).toBe(false);
  });

  it('verlaesst den Handle in Seitenrichtung und laeuft um den eigenen Node herum', () => {
    // Ziel liegt links von der Quelle, Quelle zeigt nach rechts.
    const pts = route({
      source: { x: 500, y: 20 },
      sourceSide: 'right',
      target: { x: 0, y: 20 },
      targetSide: 'left',
      obstacles: [A, B],
    }) as XY[];
    expect(pts[1]).toEqual({ x: 516, y: 20 });
    expect(pts[pts.length - 2]).toEqual({ x: -16, y: 20 });
    expect(crosses(pts, A)).toBe(false);
    expect(crosses(pts, B)).toBe(false);
  });

  it('minimiert Knicke: ein L statt Treppe', () => {
    const pts = route({
      source: { x: 100, y: 20 },
      sourceSide: 'right',
      target: { x: 450, y: 300 },
      targetSide: 'top',
      obstacles: [A, { x: 400, y: 300, width: 100, height: 40 }],
    }) as XY[];
    expect(bends(pts)).toBe(1);
    expect(pts[1]).toEqual({ x: 450, y: 20 });
  });

  it('hoehere Knickkosten nehmen einen laengeren Weg mit weniger Knicken', () => {
    // Ein schmales Hindernis knapp unter der Geraden: um es herum entweder kurz (4 Knicke) oder weit.
    const req: RouteRequest = {
      ...base,
      obstacles: [A, B, { x: 240, y: 10, width: 20, height: 200 }],
    };
    const cheap = route({ ...req, bendPenalty: 0 }) as XY[];
    const dear = route({ ...req, bendPenalty: 500 }) as XY[];
    expect(bends(dear)).toBeLessThanOrEqual(bends(cheap));
  });

  it('liefert null, wenn das Ziel eingeschlossen ist', () => {
    const wall = (x: number, y: number, w: number, h: number): Rect => ({
      x,
      y,
      width: w,
      height: h,
    });
    const pts = route({
      ...base,
      // Ring um das Ziel (mit Abstand, damit der Austrittspunkt frei bleibt)
      obstacles: [
        A,
        B,
        wall(340, -80, 220, 20),
        wall(340, 100, 220, 20),
        wall(340, -80, 20, 200),
        wall(540, -80, 20, 200),
      ],
    });
    expect(pts).toBeNull();
  });

  it('faechert parallele Edges mit spread auf', () => {
    const first = route(base) as XY[];
    const second = route({ ...base, taken: segmentsOf(first), spread: 8 }) as XY[];
    expect(second).not.toEqual(first);
    // Das mittlere Stueck liegt auf einer Nebenspur
    expect(second.some((p) => p.y === 12 || p.y === 28)).toBe(true);
  });

  it('belegte Segmente anderer Linien kosten nichts, Ueberlappung auf derselben Linie schon', () => {
    const first = route(base) as XY[];
    // Gleiche Linie, aber ausserhalb des Weges (links der Quelle) und auf einer anderen Linie: kein Aufschlag
    const elsewhere = route({
      ...base,
      spread: 8,
      taken: [
        [-300, 20, -100, 20],
        [100, 60, 400, 60],
        [250, -100, 250, -50],
      ],
    });
    expect(elsewhere).toEqual(first);
    // Teilweise Ueberlappung auf derselben Linie: Nebenspur
    const partly = route({ ...base, spread: 8, taken: [[130, 20, 370, 20]] }) as XY[];
    expect(partly).not.toEqual(first);
  });

  it('dichtes Raster mit vielen belegten Segmenten: rechtwinklig, ohne Node zu kreuzen', () => {
    // 25 Zeilen x 3 Spalten wie in der Lastprobe; die Edge laeuft von unten links nach oben rechts.
    const obstacles: Rect[] = [];
    for (let c = 0; c < 3; c++)
      for (let r = 0; r < 25; r++)
        obstacles.push({ x: c * 220, y: r * 110, width: 140, height: 38 });
    const taken: [number, number, number, number][] = [];
    for (let k = 0; k < 200; k++) {
      const y = (k % 25) * 110 + 19;
      taken.push([140, y, 180 + (k % 7), y], [180 + (k % 7), y, 180 + (k % 7), y + 110]);
    }
    const req: RouteRequest = {
      source: { x: 140, y: 24 * 110 + 19 },
      sourceSide: 'right',
      target: { x: 440, y: 19 },
      targetSide: 'left',
      obstacles,
      taken,
      spread: 6,
    };
    const pts = route(req) as XY[];
    expect(pts[0]).toEqual(req.source);
    expect(pts[pts.length - 1]).toEqual(req.target);
    expect(orthogonal(pts)).toBe(true);
    for (const o of obstacles) expect(crosses(pts, o)).toBe(false);
  });
});

describe('Hilfen', () => {
  it('simplify entfernt doppelte und kollineare Punkte', () => {
    expect(
      simplify([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 10 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
    ]);
  });

  it('labelPoint liegt mittig auf dem laengsten Segment', () => {
    expect(
      labelPoint([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 100 },
        { x: 20, y: 100 },
      ]),
    ).toEqual({ x: 10, y: 50 });
  });

  it('polylinePath: eckig bei Radius 0, abgerundet sonst', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
    ];
    expect(polylinePath(pts, 0)).toBe('M 0,0 L 50,0 L 50,50');
    expect(polylinePath(pts, 8)).toBe('M 0,0 L 42,0 Q 50,0 50,8 L 50,50');
  });
});
