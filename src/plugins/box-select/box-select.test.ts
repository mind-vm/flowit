import { describe, expect, it } from 'vitest';
import { nodesInBox, rectFrom } from './index.ts';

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
});
