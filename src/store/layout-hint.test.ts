import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { fromJSON, toJSON } from './serialize.ts';
import { createStore, getNode } from './store.ts';

const doc = {
  version: 1,
  nodes: [
    {
      id: 'a',
      type: 'default',
      position: { x: 0, y: 0 },
      data: {},
      layout: { rank: 'last', fixed: true },
    },
  ],
  edges: [],
};

describe('node.layout (P33)', () => {
  it('bleibt bei fromJSON/toJSON erhalten', () => {
    const s = createStore();
    fromJSON(s, doc);
    expect(getNode(s, 'a')?.layout).toEqual({ rank: 'last', fixed: true });
    expect(toJSON(s).nodes[0]?.layout).toEqual({ rank: 'last', fixed: true });
  });

  it('node.update setzt und entfernt Hinweise, prev erlaubt Undo', () => {
    const s = createStore();
    fromJSON(s, doc);
    const set = applyChanges(s, [
      { type: 'node.update', id: 'a', patch: { layout: { order: 2 } }, prev: {} },
    ]);
    expect(getNode(s, 'a')?.layout).toEqual({ order: 2 });
    const prev = set?.changes[0];
    expect(prev?.type === 'node.update' && prev.prev.layout).toEqual({ rank: 'last', fixed: true });
    applyChanges(s, [{ type: 'node.update', id: 'a', patch: { layout: undefined }, prev: {} }]);
    expect(getNode(s, 'a')?.layout).toBeUndefined();
  });
});
