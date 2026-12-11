import { describe, expect, it } from 'vitest';
import { createSpatialIndex } from '../geometry/spatial.ts';
import type { CullingApi, FlowEdge, FlowNode, NodeState, Store } from '../types.ts';
import { applyChanges } from './changes.ts';
import { EDGE_MARGIN, nodeRectOf, resolveEstimate, syncIndex } from './spatial.ts';
import { createStore } from './store.ts';

const node = (id: string, x: number, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 'default',
  position: { x, y: 0 },
  data: {},
  ...extra,
});
const edge = (id: string, source: string, target: string): FlowEdge => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
});

const must = (store: Store, id: string): NodeState => {
  const st = store.nodes.get(id);
  if (!st) throw new Error(`Node ${id} fehlt`);
  return st;
};

function setup() {
  const store = createStore();
  const culling = { nodes: createSpatialIndex(), edges: createSpatialIndex() } as CullingApi;
  const estimate = resolveEstimate(undefined);
  const stop = syncIndex(store, culling, estimate);
  return { store, culling, estimate, stop };
}

describe('syncIndex', () => {
  it('legt Node- und Edge-Rechtecke an (Schaetzung 150x40, Rand 40)', () => {
    const { store, culling } = setup();
    applyChanges(store, [
      { type: 'node.add', node: node('a', 0) },
      { type: 'node.add', node: node('b', 500) },
      { type: 'edge.add', edge: edge('e', 'a', 'b') },
    ]);
    expect(culling.nodes.get('a')).toEqual({ x: 0, y: 0, width: 150, height: 40 });
    expect(culling.edges.get('e')).toEqual({
      x: -EDGE_MARGIN,
      y: -EDGE_MARGIN,
      width: 650 + 2 * EDGE_MARGIN,
      height: 40 + 2 * EDGE_MARGIN,
    });
  });

  it('Positionsaenderung aktualisiert Node- und Edge-Rechteck', () => {
    const { store, culling } = setup();
    applyChanges(store, [
      { type: 'node.add', node: node('a', 0) },
      { type: 'node.add', node: node('b', 500) },
      { type: 'edge.add', edge: edge('e', 'a', 'b') },
    ]);
    must(store, 'b').position.value = { x: 2000, y: 300 };
    expect(culling.nodes.get('b')).toEqual({ x: 2000, y: 300, width: 150, height: 40 });
    const e = culling.edges.get('e');
    expect(e?.width).toBe(2150 + 2 * EDGE_MARGIN);
    expect(e?.height).toBe(340 + 2 * EDGE_MARGIN);
    expect(culling.edges.query({ x: 1900, y: 250, width: 100, height: 100 })).toEqual(['e']);
  });

  it('Messung ersetzt die Schaetzung, width/height aus den Daten gelten als Messung', () => {
    const { store, culling } = setup();
    applyChanges(store, [
      { type: 'node.add', node: node('a', 0) },
      { type: 'node.add', node: node('b', 0, { width: 80, height: 20 }) },
    ]);
    expect(culling.nodes.get('a')?.width).toBe(150);
    expect(culling.nodes.get('b')).toEqual({ x: 0, y: 0, width: 80, height: 20 });
    must(store, 'a').size.value = { width: 300, height: 100 };
    expect(culling.nodes.get('a')).toEqual({ x: 0, y: 0, width: 300, height: 100 });
  });

  it('node.remove entfernt Node und angrenzende Edges aus dem Index', () => {
    const { store, culling } = setup();
    applyChanges(store, [
      { type: 'node.add', node: node('a', 0) },
      { type: 'node.add', node: node('b', 500) },
      { type: 'edge.add', edge: edge('e', 'a', 'b') },
    ]);
    const prev = { ...node('a', 0) };
    applyChanges(store, [{ type: 'node.remove', id: 'a', prev }]);
    expect(culling.nodes.get('a')).toBeUndefined();
    expect(culling.edges.get('e')).toBeUndefined();
    expect(culling.nodes.size).toBe(1);
    expect(culling.edges.size).toBe(0);
  });

  it('Cleanup beendet die Pflege', () => {
    const { store, culling, stop } = setup();
    applyChanges(store, [{ type: 'node.add', node: node('a', 0) }]);
    stop();
    must(store, 'a').position.value = { x: 999, y: 0 };
    expect(culling.nodes.get('a')?.x).toBe(0);
  });
});

describe('nodeRectOf / resolveEstimate', () => {
  it('Schaetzung als Funktion je Node, unbekannte ID gibt null', () => {
    const store = createStore();
    applyChanges(store, [{ type: 'node.add', node: node('a', 5, { data: { big: true } }) }]);
    const est = resolveEstimate((n) =>
      (n.data as { big?: boolean }).big ? { width: 400, height: 300 } : { width: 1, height: 1 },
    );
    expect(nodeRectOf(store, est, 'a')).toEqual({ x: 5, y: 0, width: 400, height: 300 });
    expect(nodeRectOf(store, est, 'x')).toBeNull();
  });
});

describe('syncIndex: Endpunkt-Update (FL-61)', () => {
  it('aktualisiert das Edge-Rechteck nach dem Umhaengen', () => {
    const { store, culling, stop } = setup();
    applyChanges(store, [
      { type: 'node.add', node: node('a', 0) },
      { type: 'node.add', node: node('b', 200) },
      { type: 'node.add', node: node('c', 1000) },
      { type: 'edge.add', edge: edge('e1', 'a', 'b') },
    ]);
    expect(culling.edges.get('e1')?.width).toBe(350 + 2 * EDGE_MARGIN);
    applyChanges(store, [{ type: 'edge.update', id: 'e1', patch: { target: 'c' }, prev: {} }]);
    expect(culling.edges.get('e1')?.width).toBe(1150 + 2 * EDGE_MARGIN);
    // Danach folgt das Rechteck dem neuen Ziel-Node, nicht mehr dem alten.
    applyChanges(store, [
      { type: 'node.update', id: 'c', patch: { position: { x: 2000, y: 0 } }, prev: {} },
    ]);
    expect(culling.edges.get('e1')?.width).toBe(2150 + 2 * EDGE_MARGIN);
    stop();
  });
});
