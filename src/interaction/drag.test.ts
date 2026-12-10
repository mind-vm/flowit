import { describe, expect, it } from 'vitest';
import type { DragModifier, FlowContext, FlowNode } from '../types.ts';
import { runModifiers, snapModifier } from './drag.ts';

const node = { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {} } as FlowNode;
const ctxWith = (grid: [number, number] | false) =>
  ({ options: { snapToGrid: grid } }) as unknown as FlowContext;

describe('Modifier-Kette', () => {
  it('Snap rastet ein, ohne Raster unveraendert', () => {
    expect(snapModifier({ x: 13, y: 27 }, node, ctxWith([20, 20]))).toEqual({ x: 20, y: 20 });
    expect(snapModifier({ x: 13, y: 27 }, node, ctxWith(false))).toEqual({ x: 13, y: 27 });
  });
  it('Modifier laufen der Reihe nach, jeder sieht das Ergebnis des vorigen', () => {
    const add: DragModifier = (p) => ({ x: p.x + 1, y: p.y });
    const dbl: DragModifier = (p) => ({ x: p.x * 2, y: p.y });
    expect(runModifiers([add, dbl], { x: 1, y: 0 }, node, ctxWith(false))).toEqual({ x: 4, y: 0 });
    expect(runModifiers([dbl, add], { x: 1, y: 0 }, node, ctxWith(false))).toEqual({ x: 3, y: 0 });
  });
});
