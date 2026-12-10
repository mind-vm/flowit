import { describe, expect, it } from 'vitest';
import type { ChangeSet, FlowNode } from '../types.ts';
import { defaultNodeLabel, describeChanges } from './live.ts';

const node = (id: string, label?: string): FlowNode => ({
  id,
  type: 'default',
  position: { x: 0, y: 0 },
  data: label ? { label } : {},
});
const nodes = new Map([
  ['a', node('a', 'Alpha')],
  ['b', node('b')],
]);
const lookup = (id: string) => nodes.get(id);
const set = (changes: ChangeSet['changes'], over: Partial<ChangeSet> = {}): ChangeSet => ({
  changes,
  origin: 'user',
  transient: false,
  ...over,
});

describe('a11y/live', () => {
  it('Label: data.label, sonst ID', () => {
    expect(defaultNodeLabel(node('a', 'Alpha'))).toBe('Alpha');
    expect(defaultNodeLabel(node('b'))).toBe('b');
  });

  it('sagt Verschieben, Verbinden und Loeschen an', () => {
    const move = set([
      { type: 'node.update', id: 'a', patch: { position: { x: 10.4, y: 20 } }, prev: {} },
    ]);
    expect(describeChanges(move, defaultNodeLabel, lookup)).toBe('Alpha verschoben nach 10, 20');
    const conn = set([
      {
        type: 'edge.add',
        edge: { id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
      },
    ]);
    expect(describeChanges(conn, defaultNodeLabel, lookup)).toBe('Verbunden: Alpha mit b');
    const del = set([
      {
        type: 'edge.remove',
        id: 'e',
        prev: { id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
      },
      { type: 'node.remove', id: 'a', prev: node('a', 'Alpha') },
    ]);
    expect(describeChanges(del, defaultNodeLabel, lookup)).toBe('Gelöscht: Alpha, 1 Verbindung');
  });

  it('ignoriert transiente und fremde Aenderungen', () => {
    const c = [{ type: 'node.remove' as const, id: 'a', prev: node('a') }];
    expect(describeChanges(set(c, { transient: true }), defaultNodeLabel, lookup)).toBe('');
    expect(describeChanges(set(c, { origin: 'api' }), defaultNodeLabel, lookup)).toBe('');
  });
});
