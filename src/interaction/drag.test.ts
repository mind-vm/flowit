import { describe, expect, it, vi } from 'vitest';
import type { DragExpander, DragModifier, FlowContext, FlowNode } from '../types.ts';
import { expandDragIds, runModifiers, snapModifier } from './drag.ts';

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

describe('Drag-Expander', () => {
  const ctx = (expanders: DragExpander[]) =>
    ({
      dragExpanders: expanders,
      store: {
        nodes: new Map(
          ['a', 'b', 'c', 'fix'].map((id) => [
            id,
            { flags: { peek: () => ({ draggable: id !== 'fix' }) } },
          ]),
        ),
      },
    }) as unknown as FlowContext;

  it('ohne Expander bleibt die Menge', () => {
    expect(expandDragIds(['a'], ctx([]))).toEqual(['a']);
  });
  it('Expander erweitern die Menge, Duplikate und nicht ziehbare Nodes entfallen', () => {
    const addBC: DragExpander = () => ['b', 'c', 'fix', 'a'];
    expect(expandDragIds(['a'], ctx([addBC]))).toEqual(['a', 'b', 'c']);
  });
  it('spaetere Expander sehen die Zugaben der frueheren', () => {
    const first: DragExpander = () => ['b'];
    const second: DragExpander = (ids) => (ids.includes('b') ? ['c'] : []);
    expect(expandDragIds(['a'], ctx([first, second]))).toEqual(['a', 'b', 'c']);
  });
  it('ein werfender Expander bricht den Drag nicht ab', () => {
    const bad: DragExpander = () => {
      throw new Error('x');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(expandDragIds(['a'], ctx([bad]))).toEqual(['a']);
    spy.mockRestore();
  });
});
