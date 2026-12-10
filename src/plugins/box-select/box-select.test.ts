import { describe, expect, it } from 'vitest';
import { createSpatialIndex } from '../../geometry/spatial.ts';
import { nodesInBox, nodesInBoxIndexed, rectFrom } from './index.ts';

const nodes = [
  { id: 'a', position: { x: 0, y: 0 }, width: 100, height: 50 },
  { id: 'b', position: { x: 200, y: 0 }, width: 100, height: 50 },
];

describe('box-select', () => {
  it('rectFrom normalisiert die Richtung', () => {
    expect(rectFrom({ x: 10, y: 20 }, { x: 0, y: 5 })).toEqual({
      x: 0,
      y: 5,
      width: 10,
      height: 15,
    });
  });
  it('partial waehlt beruehrte Nodes, full nur umschlossene', () => {
    const box = { x: -10, y: -10, width: 150, height: 40 };
    expect(nodesInBox(nodes, box, 'partial')).toEqual(['a']);
    expect(nodesInBox(nodes, box, 'full')).toEqual([]);
    expect(nodesInBox(nodes, { x: -10, y: -10, width: 330, height: 100 }, 'full')).toEqual([
      'a',
      'b',
    ]);
  });

  it('Index-Abfrage entspricht der Brute-Force-Auswahl (partial und full)', () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const index = createSpatialIndex();
    const list: {
      id: string;
      position: { x: number; y: number };
      width: number;
      height: number;
    }[] = [];
    for (let i = 0; i < 2000; i++) {
      const n = {
        id: `n${i}`,
        position: { x: rnd() * 5000 - 500, y: rnd() * 5000 - 500 },
        width: 20 + rnd() * 200,
        height: 20 + rnd() * 100,
      };
      list.push(n);
      index.set(n.id, { ...n.position, width: n.width, height: n.height });
    }
    for (let q = 0; q < 100; q++) {
      const box = {
        x: rnd() * 4000,
        y: rnd() * 4000,
        width: 10 + rnd() * 1500,
        height: 10 + rnd() * 1500,
      };
      for (const mode of ['partial', 'full'] as const) {
        const a = nodesInBoxIndexed(index, box, mode).sort();
        const b = nodesInBox(list, box, mode).sort();
        expect(a).toEqual(b);
      }
    }
  });
});
