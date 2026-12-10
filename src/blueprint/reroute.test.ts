import { describe, expect, it } from 'vitest';
import type { FlowEdge } from '../types.ts';
import { blueprintHandles } from './node.ts';
import { REROUTE_TYPE, rerouteChanges } from './reroute.ts';

const edge: FlowEdge = {
  id: 'e1',
  source: 'a',
  sourceHandle: 'out',
  target: 'b',
  targetHandle: 'in',
  label: 'x',
  animated: true,
};

describe('rerouteChanges', () => {
  const changes = (dataType: string) =>
    rerouteChanges(edge, { nodeId: 'r', dataType, at: { x: 10, y: 20 } }, ['n1', 'n2']);

  it('liefert edge.remove, node.add und zwei edge.add in einem Satz', () => {
    expect(changes('string').map((c) => c.type)).toEqual([
      'edge.remove',
      'node.add',
      'edge.add',
      'edge.add',
    ]);
  });

  it('Edges laufen a -> r.in und r.out -> b, erben Felder, verlieren das Label', () => {
    const [, , c1, c2] = changes('string');
    expect(c1).toMatchObject({
      type: 'edge.add',
      edge: {
        id: 'n1',
        source: 'a',
        sourceHandle: 'out',
        target: 'r',
        targetHandle: 'in',
        animated: true,
      },
    });
    expect(c2).toMatchObject({
      type: 'edge.add',
      edge: { id: 'n2', source: 'r', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
    });
    expect(c1 && 'edge' in c1 && c1.edge.label).toBeUndefined();
  });

  it('Node hat Typ bp-reroute, Position und zwei Pins gleichen Typs', () => {
    const add = changes('number')[1];
    if (add?.type !== 'node.add') throw new Error('node.add erwartet');
    expect(add.node.type).toBe(REROUTE_TYPE);
    expect(add.node.position).toEqual({ x: 10, y: 20 });
    expect(add.node.data).toMatchObject({
      pins: [
        { id: 'in', kind: 'target', dataType: 'number' },
        { id: 'out', kind: 'source', dataType: 'number' },
      ],
    });
  });

  it('Kardinalitaet: Exec-Ausgang 1, Exec-Eingang offen, Daten-Eingang 1, Daten-Ausgang offen', () => {
    const max = (t: string) => {
      const add = changes(t)[1];
      if (add?.type !== 'node.add') throw new Error();
      return Object.fromEntries(
        blueprintHandles(add.node as never).map((h) => [h.id, h.maxConnections]),
      );
    };
    expect(max('exec')).toEqual({ in: undefined, out: 1 });
    expect(max('string')).toEqual({ in: 1, out: undefined });
  });
});
