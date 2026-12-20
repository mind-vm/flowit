import { effect } from '@preact/signals-core';
import { describe, expect, it, vi } from 'vitest';
import type { ChangeSet, FlowChange, FlowEdge, FlowNode } from '../types.ts';
import { applyChanges, invertChanges, setEdgeEndsCheck } from './changes.ts';
import { fromJSON, parseFlowJSON, toJSON } from './serialize.ts';
import {
  batch,
  connectedEdgeIds,
  createStore,
  getEdge,
  getEdges,
  getNode,
  getNodes,
  setSelection,
} from './store.ts';

const node = (id: string, x = 0, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 'default',
  position: { x, y: 0 },
  data: { label: id },
  ...extra,
});
const edge = (id: string, source: string, target: string): FlowEdge => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
});

function setup() {
  const store = createStore();
  applyChanges(store, [
    { type: 'node.add', node: node('a') },
    { type: 'node.add', node: node('b', 100) },
    { type: 'node.add', node: node('c', 200) },
    { type: 'edge.add', edge: edge('e1', 'a', 'b') },
    { type: 'edge.add', edge: edge('e2', 'b', 'c') },
  ]);
  return store;
}

describe('applyChanges: Nodes und Edges', () => {
  it('fuegt Nodes und Edges hinzu und pflegt den Index', () => {
    const store = setup();
    expect(store.nodeIds.value).toEqual(['a', 'b', 'c']);
    expect(store.edgeIds.value).toEqual(['e1', 'e2']);
    expect(connectedEdgeIds(store, 'b').sort()).toEqual(['e1', 'e2']);
  });

  it('ueberspringt doppelte IDs, unbekannte Updates und Edges auf fehlende Nodes', () => {
    const store = setup();
    const set = applyChanges(store, [
      { type: 'node.add', node: node('a') },
      { type: 'edge.add', edge: edge('e9', 'a', 'zzz') },
      { type: 'node.update', id: 'zzz', patch: { zIndex: 1 }, prev: {} },
      { type: 'edge.remove', id: 'zzz', prev: edge('zzz', 'a', 'b') },
    ]);
    expect(set).toBeNull();
    expect(store.nodeIds.value).toHaveLength(3);
  });

  it('node.update setzt Felder und ermittelt prev aus dem Zustand', () => {
    const store = setup();
    const set = applyChanges(store, [
      {
        type: 'node.update',
        id: 'a',
        patch: { position: { x: 5, y: 6 }, zIndex: 3, draggable: false },
        prev: {},
      },
    ]);
    expect(store.nodes.get('a')?.position.value).toEqual({ x: 5, y: 6 });
    expect(store.nodes.get('a')?.zIndex.value).toBe(3);
    expect(store.nodes.get('a')?.flags.value.draggable).toBe(false);
    expect(set?.changes[0]).toMatchObject({
      type: 'node.update',
      prev: { position: { x: 0, y: 0 }, zIndex: 0, draggable: true },
    });
  });

  it('width/height setzen die Groesse, undefined setzt zurueck', () => {
    const store = setup();
    applyChanges(store, [
      { type: 'node.update', id: 'a', patch: { width: 10, height: 20 }, prev: {} },
    ]);
    expect(store.nodes.get('a')?.size.value).toEqual({ width: 10, height: 20 });
    applyChanges(store, [
      { type: 'node.update', id: 'a', patch: { width: undefined, height: undefined }, prev: {} },
    ]);
    expect(store.nodes.get('a')?.size.value).toBeNull();
  });

  it('node.update ersetzt data vollstaendig', () => {
    const store = setup();
    applyChanges(store, [{ type: 'node.update', id: 'a', patch: { data: { x: 1 } }, prev: {} }]);
    expect(getNode(store, 'a')?.data).toEqual({ x: 1 });
  });

  it('edge.update aendert Props, undefined entfernt sie', () => {
    const store = setup();
    const set = applyChanges(store, [
      { type: 'edge.update', id: 'e1', patch: { label: 'hi', animated: true }, prev: {} },
    ]);
    expect(getEdge(store, 'e1')).toMatchObject({ label: 'hi', animated: true });
    expect(set?.changes[0]).toMatchObject({ prev: { label: undefined, animated: undefined } });
    applyChanges(store, [{ type: 'edge.update', id: 'e1', patch: { label: undefined }, prev: {} }]);
    expect(getEdge(store, 'e1')?.label).toBeUndefined();
    expect(getEdge(store, 'e1')?.animated).toBe(true);
  });

  it('edge.remove entfernt Edge und Index', () => {
    const store = setup();
    applyChanges(store, [{ type: 'edge.remove', id: 'e1', prev: edge('e1', 'a', 'b') }]);
    expect(store.edgeIds.value).toEqual(['e2']);
    expect(store.edgesByNode.has('a')).toBe(false);
  });

  it('node.remove kaskadiert auf angrenzende Edges im selben ChangeSet, prev stimmt', () => {
    const store = setup();
    const set = applyChanges(store, [{ type: 'node.remove', id: 'b', prev: node('b') }]);
    expect(set?.changes.map((c) => c.type)).toEqual(['edge.remove', 'edge.remove', 'node.remove']);
    expect(store.nodeIds.value).toEqual(['a', 'c']);
    expect(store.edgeIds.value).toEqual([]);
    const rm = set?.changes.find((c) => c.type === 'node.remove');
    expect(rm).toMatchObject({ prev: { id: 'b', position: { x: 100, y: 0 } } });
  });

  it('Kaskade: bereits mitgelieferte edge.remove werden nicht doppelt erzeugt', () => {
    const store = setup();
    const set = applyChanges(store, [
      { type: 'edge.remove', id: 'e1', prev: edge('e1', 'a', 'b') },
      { type: 'node.remove', id: 'b', prev: node('b') },
    ]);
    expect(set?.changes.filter((c) => c.type === 'edge.remove')).toHaveLength(2);
  });

  it('Kaskade folgt edge.update frueher in derselben Liste (Undo von Einfuegen auf einer Edge)', () => {
    const store = setup();
    const set = applyChanges(store, [
      { type: 'edge.update', id: 'e1', patch: { target: 'c' }, prev: {} },
      { type: 'node.remove', id: 'b', prev: node('b') },
    ]);
    expect(store.edges.get('e1')?.ends.peek()).toMatchObject({ source: 'a', target: 'c' });
    expect(set?.changes.filter((c) => c.type === 'edge.remove').map((c) => c.id)).not.toContain(
      'e1',
    );
    // umgekehrt: eine Edge, die auf den Node umgehaengt wird, faellt mit ihm
    const store2 = setup();
    applyChanges(store2, [
      { type: 'edge.update', id: 'e1', patch: { target: 'c' }, prev: {} },
      { type: 'node.remove', id: 'c', prev: node('c') },
    ]);
    expect(store2.edges.has('e1')).toBe(false);
  });

  it('Self-Loop wird sauber entfernt', () => {
    const store = setup();
    applyChanges(store, [{ type: 'edge.add', edge: edge('loop', 'a', 'a') }]);
    applyChanges(store, [{ type: 'node.remove', id: 'a', prev: node('a') }]);
    expect(store.edges.has('loop')).toBe(false);
    expect([...store.edgesByNode.keys()].sort()).toEqual(['b', 'c']);
  });
});

describe('Changes: Optionen', () => {
  it('reicht origin/transient durch und emittiert das angewendete Set', () => {
    const store = setup();
    const emit = vi.fn<(s: ChangeSet) => void>();
    applyChanges(
      store,
      [{ type: 'node.update', id: 'a', patch: { position: { x: 1, y: 1 } }, prev: {} }],
      { origin: 'user', transient: true, emit },
    );
    expect(emit).toHaveBeenCalledOnce();
    expect(emit.mock.calls[0]?.[0]).toMatchObject({ origin: 'user', transient: true });
  });

  it('Default ist origin api, nicht transient', () => {
    const store = setup();
    const set = applyChanges(store, [{ type: 'node.add', node: node('x') }]);
    expect(set).toMatchObject({ origin: 'api', transient: false });
  });

  it('filterChanges kann veto einlegen und sieht die Kaskade', () => {
    const store = setup();
    const seen: string[] = [];
    const set = applyChanges(store, [{ type: 'node.remove', id: 'b', prev: node('b') }], {
      filterChanges: (cs) => {
        seen.push(...cs.map((c) => c.type));
        return [];
      },
    });
    expect(set).toBeNull();
    expect(seen).toEqual(['edge.remove', 'edge.remove', 'node.remove']);
    expect(store.nodeIds.value).toHaveLength(3);
  });

  it('kein emit, wenn nichts angewendet wurde', () => {
    const store = setup();
    const emit = vi.fn();
    applyChanges(store, [], { emit });
    expect(emit).not.toHaveBeenCalled();
  });
});

describe('invertChange', () => {
  // Reihenfolge ist nicht Teil des Vertrags: ein wiederhergestellter Node landet am Ende.
  const snapshot = (s: ReturnType<typeof createStore>) => {
    const j = toJSON(s);
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    return JSON.stringify({ ...j, nodes: j.nodes.sort(byId), edges: j.edges.sort(byId) });
  };

  it('stellt den Zustand nach jedem Change-Typ wieder her', () => {
    const cases: FlowChange[][] = [
      [{ type: 'node.add', node: node('n', 7) }],
      [{ type: 'node.remove', id: 'b', prev: node('b') }],
      [
        {
          type: 'node.update',
          id: 'a',
          patch: { position: { x: 9, y: 9 }, data: 5, width: 3, height: 4, draggable: false },
          prev: {},
        },
      ],
      [{ type: 'edge.add', edge: edge('e3', 'a', 'c') }],
      [{ type: 'edge.remove', id: 'e1', prev: edge('e1', 'a', 'b') }],
      [{ type: 'edge.update', id: 'e1', patch: { label: 'x', markerEnd: 'arrow' }, prev: {} }],
      [{ type: 'edge.update', id: 'e1', patch: { target: 'c', targetHandle: 'in2' }, prev: {} }],
    ];
    for (const changes of cases) {
      const store = setup();
      const before = snapshot(store);
      const set = applyChanges(store, changes);
      expect(set).not.toBeNull();
      expect(snapshot(store)).not.toBe(before);
      applyChanges(store, invertChanges(set?.changes ?? []));
      expect(snapshot(store)).toBe(before);
    }
  });
});

describe('Selektion und batch', () => {
  it('Selektions-Computeds folgen setSelection', () => {
    const store = setup();
    expect(setSelection(store, { nodes: ['b'], edges: ['e1'] })).toBe(true);
    expect(store.selectedNodeIds.value).toEqual(['b']);
    expect(store.selectedEdgeIds.value).toEqual(['e1']);
    expect(setSelection(store, { nodes: ['b'], edges: ['e1'] })).toBe(false);
    setSelection(store, {});
    expect(store.selectedNodeIds.value).toEqual([]);
  });

  it('Selektion wird nicht serialisiert', () => {
    const store = setup();
    setSelection(store, { nodes: ['a'] });
    expect(toJSON(store).nodes.every((n) => n.selected === undefined)).toBe(true);
  });

  it('batch loest Effects einmal aus', () => {
    const store = setup();
    const run = vi.fn();
    const dispose = effect(() => {
      store.nodeIds.value;
      store.edgeIds.value;
      store.nodes.get('a')?.position.value;
      run();
    });
    run.mockClear();
    applyChanges(store, [
      { type: 'node.add', node: node('x') },
      { type: 'node.add', node: node('y') },
      { type: 'edge.add', edge: edge('e8', 'x', 'y') },
      { type: 'node.update', id: 'a', patch: { position: { x: 1, y: 1 } }, prev: {} },
    ]);
    expect(run).toHaveBeenCalledTimes(1);
    run.mockClear();
    batch(() => {
      setSelection(store, { nodes: ['a'] });
      store.viewport.value = { x: 1, y: 1, zoom: 2 };
    });
    dispose();
  });
});

describe('Serialisierung', () => {
  it('toJSON(fromJSON(x)) = x (normalisiert)', () => {
    const store = createStore();
    const x = {
      version: 1 as const,
      nodes: [
        node('a', 0, { zIndex: 2, draggable: false }),
        node('b', 50, { width: 10, height: 20 }),
      ],
      edges: [{ ...edge('e', 'a', 'b'), label: 'L', animated: true }],
      viewport: { x: 3, y: 4, zoom: 1.5 },
    };
    const res = fromJSON(store, x);
    expect(res.dropped).toEqual([]);
    expect(toJSON(store)).toEqual(x);
    const store2 = createStore();
    fromJSON(store2, toJSON(store));
    expect(toJSON(store2)).toEqual(x);
  });

  it('normalisiert: selected und unbekannte Felder verschwinden, Defaults entfallen', () => {
    const store = createStore();
    fromJSON(store, {
      version: 1,
      nodes: [{ ...node('a'), selected: true, draggable: true, zIndex: 0, extra: 1 }],
      edges: [],
    });
    expect(toJSON(store).nodes[0]).toEqual(node('a'));
    expect(toJSON(store).viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('verwirft ungueltige Edges und Nodes und meldet sie', () => {
    const store = createStore();
    const res = fromJSON(
      store,
      {
        version: 1,
        nodes: [node('a'), node('b'), node('a'), { id: 'bad' }],
        edges: [
          edge('ok', 'a', 'b'),
          edge('missing', 'a', 'nope'),
          edge('ok', 'b', 'a'),
          { id: 'broken' },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
      { handleExists: (_n, h) => h !== 'ghost' },
    );
    expect(res.json.edges.map((e) => e.id)).toEqual(['ok']);
    expect(res.dropped.map((d) => `${d.kind}:${d.id}`)).toEqual([
      'node:a',
      'node:bad',
      'edge:missing',
      'edge:ok',
      'edge:broken',
    ]);
    expect(store.edgeIds.value).toEqual(['ok']);
  });

  it('verwirft Edges auf fehlende Handles', () => {
    const res = parseFlowJSON(
      { version: 1, nodes: [node('a'), node('b')], edges: [edge('e', 'a', 'b')] },
      { handleExists: (_n, h) => h === 'in' },
    );
    expect(res.dropped).toEqual([{ kind: 'edge', id: 'e', reason: 'Handle existiert nicht' }]);
  });

  it('falsche Version oder Struktur wirft', () => {
    const store = createStore();
    expect(() => fromJSON(store, { version: 2, nodes: [], edges: [] })).toThrow(/Version/);
    expect(() => fromJSON(store, { nodes: [], edges: [] })).toThrow(/Version/);
    expect(() => fromJSON(store, null)).toThrow();
    expect(() => fromJSON(store, { version: 1, nodes: 'x', edges: [] })).toThrow();
  });

  it('fromJSON ersetzt vorhandenen Inhalt in einem ChangeSet', () => {
    const store = setup();
    const emit = vi.fn<(s: ChangeSet) => void>();
    fromJSON(store, { version: 1, nodes: [node('z')], edges: [] }, { emit });
    expect(emit).toHaveBeenCalledOnce();
    expect(store.nodeIds.value).toEqual(['z']);
    expect(getNodes(store)).toHaveLength(1);
    expect(getEdges(store)).toHaveLength(0);
  });

  it('fromJSON mit gleichen IDs ersetzt statt zu duplizieren', () => {
    const store = setup();
    fromJSON(store, toJSON(store));
    expect(store.nodeIds.value).toEqual(['a', 'b', 'c']);
    expect(store.edgeIds.value).toEqual(['e1', 'e2']);
  });
  it('Nodes ohne type: toJSON schreibt "default", fromJSON verwirft sie nicht, Round-Trip ist stabil', () => {
    const store = createStore();
    const doc = {
      version: 1,
      nodes: [
        { id: 'a', position: { x: 1, y: 2 }, data: { label: 'A' } },
        { id: 'b', position: { x: 3, y: 4 }, data: { label: 'B' } },
      ],
      edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
    };
    const res = fromJSON(store, doc);
    expect(res.dropped).toEqual([]);
    expect(getNode(store, 'a')?.type).toBe('default');
    const j1 = toJSON(store);
    expect(j1.nodes.map((n) => n.type)).toEqual(['default', 'default']);
    const store2 = createStore();
    expect(fromJSON(store2, j1).dropped).toEqual([]);
    expect(toJSON(store2)).toEqual(j1);
    // Ein type, der kein String ist, bleibt ungueltig.
    expect(
      parseFlowJSON({ ...doc, edges: [], nodes: [{ ...doc.nodes[0], type: 5 }] }).dropped,
    ).toHaveLength(1);
  });

  it('Remove+Add derselben ID im ChangeSet erzeugt neue States und behaelt die ID', () => {
    const store = setup();
    const oldNode = store.nodes.get('a');
    const oldEdge = store.edges.get('e1');
    const set = fromJSON(
      store,
      {
        version: 1,
        nodes: [node('a', 50), node('b', 100)],
        edges: [edge('e1', 'a', 'b')],
      },
      {},
    ).changeSet;
    const types = set?.changes.map((c) => `${c.type}`) ?? [];
    expect(types).toContain('node.remove');
    expect(types).toContain('node.add');
    expect(store.nodes.get('a')).not.toBe(oldNode);
    expect(store.edges.get('e1')).not.toBe(oldEdge);
    expect(store.nodes.get('a')?.position.value).toEqual({ x: 50, y: 0 });
    expect(store.nodeIds.value).toEqual(['a', 'b']);
    expect(store.edgeIds.value).toEqual(['e1']);
    expect(connectedEdgeIds(store, 'a')).toEqual(['e1']);
  });
});

describe('edge.update mit Endpunkten (FL-61)', () => {
  const resolveEdgeType = () => ({
    path: (p: { sourceX: number; targetX: number; targetY: number }) => ({
      d: `M${p.sourceX} L${p.targetX},${p.targetY}`,
      labelX: 0,
      labelY: 0,
    }),
  });
  /** Store mit Resolver und gemessenen Handles (in links, out rechts, je 10x10). */
  function measured() {
    const store = createStore({ resolveEdgeType });
    applyChanges(store, [
      { type: 'node.add', node: node('a') },
      { type: 'node.add', node: node('b', 100) },
      { type: 'node.add', node: node('c', 200) },
      { type: 'edge.add', edge: edge('e1', 'a', 'b') },
    ]);
    for (const id of ['a', 'b', 'c']) {
      const st = store.nodes.get(id);
      if (!st) throw new Error(id);
      st.handles.value = [
        { id: 'in', kind: 'target', side: 'left', x: -5, y: 15, width: 10, height: 10 },
        { id: 'in2', kind: 'target', side: 'left', x: -5, y: 35, width: 10, height: 10 },
        { id: 'out', kind: 'source', side: 'right', x: 145, y: 15, width: 10, height: 10 },
      ];
    }
    return store;
  }

  it('haengt im selben EdgeState um: Pfad, edgesByNode, Endpunkte, prev', () => {
    const store = measured();
    const st = store.edges.get('e1');
    expect(st?.path.value?.d).toBe('M150 L100,20');
    const set = applyChanges(store, [
      { type: 'edge.update', id: 'e1', patch: { target: 'c', targetHandle: 'in2' }, prev: {} },
    ]);
    expect(set?.changes).toEqual([
      {
        type: 'edge.update',
        id: 'e1',
        patch: { target: 'c', targetHandle: 'in2' },
        prev: { target: 'b', targetHandle: 'in' },
      },
    ]);
    expect(store.edges.get('e1')).toBe(st);
    expect(st?.target).toBe('c');
    expect(st?.ends.value).toEqual({
      source: 'a',
      sourceHandle: 'out',
      target: 'c',
      targetHandle: 'in2',
    });
    expect(st?.path.value?.d).toBe('M150 L200,40');
    expect(connectedEdgeIds(store, 'b')).toEqual([]);
    expect(connectedEdgeIds(store, 'c')).toEqual(['e1']);
    expect(connectedEdgeIds(store, 'a')).toEqual(['e1']);
    expect(getEdge(store, 'e1')).toMatchObject({ target: 'c', targetHandle: 'in2' });
  });

  it('setzt edgeIds neu (gleicher Inhalt), damit strukturelle Effects laufen', () => {
    const store = measured();
    let runs = 0;
    const stop = effect(() => {
      store.edgeIds.value;
      runs++;
    });
    applyChanges(store, [{ type: 'edge.update', id: 'e1', patch: { label: 'x' }, prev: {} }]);
    expect(runs).toBe(1);
    applyChanges(store, [{ type: 'edge.update', id: 'e1', patch: { source: 'c' }, prev: {} }]);
    expect(runs).toBe(2);
    expect(store.edgeIds.value).toEqual(['e1']);
    stop();
  });

  it('verwirft Enden auf fehlende Nodes und ignoriert nicht-String-Werte', () => {
    const store = measured();
    expect(
      applyChanges(store, [
        { type: 'edge.update', id: 'e1', patch: { target: 'zzz', label: 'x' }, prev: {} },
      ]),
    ).toBeNull();
    expect(getEdge(store, 'e1')).toMatchObject({ target: 'b' });
    expect(getEdge(store, 'e1')?.label).toBeUndefined();
    const set = applyChanges(store, [
      { type: 'edge.update', id: 'e1', patch: { target: undefined, label: 'y' }, prev: {} },
    ]);
    expect(set?.changes[0]).toMatchObject({ patch: { label: 'y' }, prev: { label: undefined } });
    expect(getEdge(store, 'e1')?.target).toBe('b');
  });

  it('Undo stellt Endpunkte, Pfad und Index in einem Change wieder her', () => {
    const store = measured();
    const set = applyChanges(store, [
      {
        type: 'edge.update',
        id: 'e1',
        patch: { source: 'c', target: 'b', targetHandle: 'in2', label: 'neu' },
        prev: {},
      },
    ]);
    expect(set?.changes).toHaveLength(1);
    applyChanges(store, invertChanges(set?.changes ?? []), { origin: 'history' });
    expect(getEdge(store, 'e1')).toEqual(edge('e1', 'a', 'b'));
    expect(store.edges.get('e1')?.path.value?.d).toBe('M150 L100,20');
    expect(connectedEdgeIds(store, 'c')).toEqual([]);
  });

  it('Check aus setEdgeEndsCheck laeuft nur fuer user/api', () => {
    const store = measured();
    const calls: string[] = [];
    setEdgeEndsCheck(store, (c, id) => {
      calls.push(`${id}:${c.target}/${c.targetHandle}`);
      return c.targetHandle !== 'in2';
    });
    const patch = { target: 'c', targetHandle: 'in2' };
    expect(applyChanges(store, [{ type: 'edge.update', id: 'e1', patch, prev: {} }])).toBeNull();
    expect(calls).toEqual(['e1:c/in2']);
    // Gleiche Endpunkte (nur Label): kein Check.
    applyChanges(store, [{ type: 'edge.update', id: 'e1', patch: { label: 'l' }, prev: {} }]);
    expect(calls).toHaveLength(1);
    // History/Remote stellen bekannte Zustaende her: kein Check.
    expect(
      applyChanges(store, [{ type: 'edge.update', id: 'e1', patch, prev: {} }], {
        origin: 'history',
      }),
    ).not.toBeNull();
    expect(calls).toHaveLength(1);
    setEdgeEndsCheck(store, undefined);
  });

  it('toJSON/fromJSON nach dem Umhaengen', () => {
    const store = measured();
    applyChanges(store, [
      { type: 'edge.update', id: 'e1', patch: { target: 'c', reconnectable: false }, prev: {} },
    ]);
    const json = toJSON(store);
    expect(json.edges).toEqual([{ ...edge('e1', 'a', 'c'), reconnectable: false }]);
    const other = createStore();
    fromJSON(other, json);
    expect(toJSON(other)).toEqual(json);
    expect(connectedEdgeIds(other, 'c')).toEqual(['e1']);
  });
});

describe('parentId (FL-95, M7)', () => {
  it('uebersteht fromJSON/toJSON, node.add und node.update, Undo stellt zurueck', () => {
    const store = createStore();
    const json = {
      version: 1 as const,
      nodes: [
        { id: 'f', type: 'comment', position: { x: 0, y: 0 }, data: {} },
        node('a', 0, { parentId: 'f' }),
        node('b', 0, { parentId: '' }),
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
    fromJSON(store, json);
    expect(getNode(store, 'a')?.parentId).toBe('f');
    expect(getNode(store, 'b')).not.toHaveProperty('parentId');
    expect(toJSON(store).nodes.map((n) => n.parentId)).toEqual([undefined, 'f', undefined]);

    applyChanges(store, [{ type: 'node.add', node: node('c', 0, { parentId: 'f' }) }]);
    expect(getNode(store, 'c')?.parentId).toBe('f');

    const set = applyChanges(store, [
      { type: 'node.update', id: 'a', patch: { parentId: undefined }, prev: {} },
      { type: 'node.update', id: 'b', patch: { parentId: 'f' }, prev: {} },
    ]) as ChangeSet;
    expect(getNode(store, 'a')).not.toHaveProperty('parentId');
    expect(getNode(store, 'b')?.parentId).toBe('f');
    applyChanges(store, invertChanges(set.changes));
    expect(getNode(store, 'a')?.parentId).toBe('f');
    expect(getNode(store, 'b')).not.toHaveProperty('parentId');

    const other = createStore();
    fromJSON(other, toJSON(store));
    expect(toJSON(other)).toEqual(toJSON(store));
  });

  it('Entfernen des Eltern-Nodes loescht parentId der bleibenden Mitglieder, Undo stellt beides her', () => {
    const store = createStore();
    applyChanges(store, [
      { type: 'node.add', node: { id: 'f', type: 'comment', position: { x: 0, y: 0 }, data: {} } },
      { type: 'node.add', node: node('a', 0, { parentId: 'f' }) },
      { type: 'node.add', node: node('b', 0, { parentId: 'f' }) },
      { type: 'node.add', node: node('c', 0, { parentId: 'x' }) },
    ]);
    const set = applyChanges(store, [
      { type: 'node.remove', id: 'f', prev: getNode(store, 'f') as FlowNode },
      { type: 'node.remove', id: 'b', prev: getNode(store, 'b') as FlowNode },
    ]) as ChangeSet;
    expect(getNode(store, 'a')).not.toHaveProperty('parentId');
    expect(getNode(store, 'c')?.parentId).toBe('x');
    expect(set.changes.map((c) => `${c.type}:${'id' in c ? c.id : ''}`)).toEqual([
      'node.update:a',
      'node.remove:f',
      'node.remove:b',
    ]);
    applyChanges(store, invertChanges(set.changes));
    expect(getNode(store, 'a')?.parentId).toBe('f');
    expect(getNode(store, 'b')?.parentId).toBe('f');
    expect(
      getNodes(store)
        .map((n) => n.id)
        .sort(),
    ).toEqual(['a', 'b', 'c', 'f']);
  });
});
