import { describe, expect, it } from 'vitest';
import type { Rect } from '../types.ts';
import { createSpatialIndex } from './spatial.ts';

const R = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const sorted = (a: string[]) => [...a].sort();

describe('createSpatialIndex', () => {
  it('set, get, query, remove', () => {
    const ix = createSpatialIndex();
    ix.set('a', R(10, 10, 50, 50));
    ix.set('b', R(1000, 1000, 50, 50));
    expect(ix.size).toBe(2);
    expect(ix.get('a')).toEqual(R(10, 10, 50, 50));
    expect(ix.query(R(0, 0, 100, 100))).toEqual(['a']);
    expect(sorted(ix.query(R(0, 0, 2000, 2000)))).toEqual(['a', 'b']);
    ix.remove('a');
    expect(ix.get('a')).toBeUndefined();
    expect(ix.query(R(0, 0, 100, 100))).toEqual([]);
    expect(ix.size).toBe(1);
    ix.remove('unbekannt');
  });

  it('Update verschiebt das Rechteck ueber Zellgrenzen', () => {
    const ix = createSpatialIndex({ cell: 100 });
    ix.set('a', R(0, 0, 10, 10));
    ix.set('a', R(500, 500, 10, 10));
    expect(ix.size).toBe(1);
    expect(ix.query(R(0, 0, 50, 50))).toEqual([]);
    expect(ix.query(R(490, 490, 30, 30))).toEqual(['a']);
    // innerhalb derselben Zelle
    ix.set('a', R(520, 520, 10, 10));
    expect(ix.query(R(490, 490, 20, 20))).toEqual([]);
    expect(ix.query(R(515, 515, 20, 20))).toEqual(['a']);
  });

  it('Rechtecke ueber Zellgrenzen werden nur einmal geliefert', () => {
    const ix = createSpatialIndex({ cell: 100 });
    ix.set('a', R(90, 90, 30, 30));
    expect(ix.query(R(0, 0, 1000, 1000))).toEqual(['a']);
    expect(ix.query(R(95, 95, 2, 2))).toEqual(['a']);
  });

  it('Beruehren der Kanten zaehlt nicht', () => {
    const ix = createSpatialIndex({ cell: 100 });
    ix.set('a', R(0, 0, 100, 100));
    expect(ix.query(R(100, 0, 50, 50))).toEqual([]);
    expect(ix.query(R(99, 0, 50, 50))).toEqual(['a']);
  });

  it('grosse Elemente liegen in der Zusatzliste und werden gefunden', () => {
    const ix = createSpatialIndex({ cell: 10, bigCells: 4 });
    ix.set('long', R(0, 0, 10_000, 5));
    ix.set('small', R(5000, 0, 5, 5));
    expect(sorted(ix.query(R(4990, 0, 30, 30)))).toEqual(['long', 'small']);
    expect(ix.query(R(20_000, 0, 10, 10))).toEqual([]);
    ix.set('long', R(0, 0, 5, 5));
    expect(ix.query(R(4990, 0, 30, 30))).toEqual(['small']);
    ix.set('long', R(0, 0, 10_000, 5));
    ix.remove('long');
    expect(ix.query(R(0, 0, 100, 100))).toEqual([]);
  });

  it('negative Koordinaten', () => {
    const ix = createSpatialIndex({ cell: 100 });
    ix.set('a', R(-250, -130, 40, 40));
    ix.set('b', R(-10, -10, 20, 20));
    expect(ix.query(R(-300, -200, 100, 100))).toEqual(['a']);
    expect(ix.query(R(-5, -5, 10, 10))).toEqual(['b']);
  });

  it('query nutzt und leert `out`', () => {
    const ix = createSpatialIndex();
    ix.set('a', R(0, 0, 10, 10));
    const out = ['x', 'y'];
    expect(ix.query(R(0, 0, 5, 5), out)).toBe(out);
    expect(out).toEqual(['a']);
  });

  it('10.000 Zufallsrechtecke x 200 Abfragen wie Brute-Force', () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const ix = createSpatialIndex();
    const all = new Map<string, Rect>();
    for (let i = 0; i < 10_000; i++) {
      // Mischung: kleine Nodes, einige lange Edges, negative Bereiche
      const long = i % 200 === 0;
      const r = R(
        rnd() * 40_000 - 10_000,
        rnd() * 40_000 - 10_000,
        long ? 3000 + rnd() * 20_000 : 20 + rnd() * 300,
        20 + rnd() * 200,
      );
      all.set(`r${i}`, r);
      ix.set(`r${i}`, r);
    }
    for (let i = 0; i < 1000; i++) {
      const id = `r${Math.floor(rnd() * 10_000)}`;
      if (i % 3 === 0) {
        ix.remove(id);
        all.delete(id);
      } else {
        const r = R(rnd() * 30_000, rnd() * 30_000, 50 + rnd() * 100, 50 + rnd() * 100);
        ix.set(id, r);
        all.set(id, r);
      }
    }
    expect(ix.size).toBe(all.size);
    for (let q = 0; q < 200; q++) {
      const w = q % 10 === 0 ? 60_000 : 200 + rnd() * 3000;
      const query = R(rnd() * 40_000 - 10_000, rnd() * 40_000 - 10_000, w, w * (0.5 + rnd()));
      const expected = [...all]
        .filter(
          ([, r]) =>
            r.x < query.x + query.width &&
            query.x < r.x + r.width &&
            r.y < query.y + query.height &&
            query.y < r.y + r.height,
        )
        .map(([id]) => id);
      expect(sorted(ix.query(query))).toEqual(sorted(expected));
    }
  });
});
