// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../../flow.ts';
import { parallelInfo } from '../../geometry/parallel.ts';
import { applyChanges } from '../../store/changes.ts';
import { createStore } from '../../store/store.ts';
import type { EdgePathInput, EdgeType, FlowEdge, FlowNode, Rect } from '../../types.ts';
import { borderPoint, floatingEdge, floatingEdges, floatingPath } from './index.ts';

const rect = (x: number, y: number, width = 100, height = 40): Rect => ({ x, y, width, height });
const input = (sr: Rect, tr: Rect, extra: Partial<EdgePathInput> = {}): EdgePathInput => ({
  sourceX: sr.x + sr.width / 2,
  sourceY: sr.y + sr.height / 2,
  sourcePosition: 'right',
  targetX: tr.x + tr.width / 2,
  targetY: tr.y + tr.height / 2,
  targetPosition: 'left',
  sourceRect: sr,
  targetRect: tr,
  source: 'a',
  target: 'b',
  ...extra,
});
/** Zahlen eines Pfads (`M x,y L x,y` bzw. `M x,y Q cx,cy x,y`). */
const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe('borderPoint', () => {
  it('trifft den Rand in Richtung des Strahls und nennt die Seite', () => {
    const r = rect(0, 0, 100, 40);
    expect(borderPoint(r, { x: 1, y: 0 })).toEqual({ x: 100, y: 20, side: 'right' });
    expect(borderPoint(r, { x: 0, y: -1 })).toEqual({ x: 50, y: 0, side: 'top' });
    expect(borderPoint(r, { x: -1, y: 0 }, 2)).toEqual({ x: -2, y: 20, side: 'left' });
    const diag = borderPoint(r, { x: 1, y: 1 });
    expect(diag.side).toBe('bottom');
    expect(diag.y).toBeCloseTo(40);
  });
});

describe('floatingPath', () => {
  it('gerade von Rand zu Rand, Labelpunkt in der Mitte', () => {
    const p = floatingPath(input(rect(0, 0), rect(300, 0)), { gap: 0 });
    expect(p.d).toBe('M 100,20 L 300,20');
    expect(p.labelX).toBe(200);
    expect(p.labelY).toBe(20);
  });

  it('folgt der Lage der Nodes, nicht den Handles (auch diagonal und rueckwaerts)', () => {
    const p = floatingPath(input(rect(300, 300), rect(0, 0)), { gap: 0 });
    const [x1, y1, x2, y2] = nums(p.d);
    // Start auf dem Rand der Quelle (oben links), Ende auf dem Rand des Ziels (unten rechts).
    expect(y1).toBeCloseTo(300);
    expect(x1).toBeGreaterThan(300);
    expect(y2).toBeCloseTo(40);
    expect(x2).toBeLessThan(100);
  });

  it('parallele Edges in Gegenrichtung liegen nicht aufeinander', () => {
    const a = rect(0, 0);
    const b = rect(300, 0);
    const edges = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'a' },
    ];
    const p1 = floatingPath(input(a, b, { parallel: parallelInfo('e1', 'a', 'b', edges) }));
    const p2 = floatingPath(
      input(b, a, { source: 'b', target: 'a', parallel: parallelInfo('e2', 'b', 'a', edges) }),
    );
    expect(p1.d).toContain(' Q ');
    expect(p2.d).toContain(' Q ');
    // Scheitel auf verschiedenen Seiten der Mittellinie y = 20.
    expect(Math.sign(p1.labelY - 20)).toBe(-Math.sign(p2.labelY - 20));
    expect(Math.abs(p1.labelY - p2.labelY)).toBeGreaterThan(20);
  });

  it('gebogen: beide Richtungen auf ihrer linken Seite, weitere Edges weiter aussen', () => {
    const t = floatingEdge({ curvature: 0.2, spread: 30 });
    const a = rect(0, 0);
    const b = rect(300, 0);
    const edges = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'a', target: 'b' },
      { id: 'e3', source: 'b', target: 'a' },
    ];
    const at = (id: string, s: string, tg: string) =>
      t.path(
        input(s === 'a' ? a : b, s === 'a' ? b : a, {
          source: s,
          target: tg,
          parallel: parallelInfo(id, s, tg, edges),
        }),
      ).labelY;
    const y1 = at('e1', 'a', 'b');
    const y2 = at('e2', 'a', 'b');
    const y3 = at('e3', 'b', 'a');
    // a -> b nach rechts: links = oben (kleineres y); b -> a: unten.
    expect(y1).toBeLessThan(20);
    expect(y2).toBeLessThan(y1);
    expect(y3).toBeGreaterThan(20);
  });

  it('Edge auf sich selbst: Schleife ausserhalb des Nodes', () => {
    const r = rect(0, 0);
    const p = floatingPath(input(r, r, { source: 'a', target: 'a' }));
    expect(p.d).toContain(' C ');
    expect(p.labelY).toBeLessThan(0);
    expect(p.labelX).toBeGreaterThan(100);
  });

  it('ohne Rechtecke: zwischen den Punkten (Connection-Line)', () => {
    const p = floatingPath({
      sourceX: 0,
      sourceY: 0,
      sourcePosition: 'right',
      targetX: 50,
      targetY: 0,
      targetPosition: 'left',
    });
    expect(p.d).toBe('M 2,0 L 48,0');
  });
});

describe('parallelInfo', () => {
  it('zaehlt beide Richtungen, ordnet nach ID, Spur auf die eigene Richtung bezogen', () => {
    const edges = [
      { id: 'e2', source: 'b', target: 'a' },
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'x', source: 'a', target: 'c' },
    ];
    expect(parallelInfo('e1', 'a', 'b', edges)).toEqual({
      index: 0,
      count: 2,
      lane: -0.5,
      same: 0,
      sameCount: 1,
    });
    expect(parallelInfo('e2', 'b', 'a', edges)).toMatchObject({ index: 1, lane: -0.5 });
    expect(parallelInfo('x', 'a', 'c', edges)).toMatchObject({ count: 1, lane: 0 });
  });
});

describe('Store: Floating Edges', () => {
  const node = (id: string, x: number): FlowNode => ({
    id,
    type: 'default',
    position: { x, y: 0 },
    data: {},
    width: 100,
    height: 40,
  });
  const edge = (id: string, source: string, target: string): FlowEdge => ({
    id,
    source,
    sourceHandle: 'out',
    target,
    targetHandle: 'in',
    type: 'floating',
  });
  const floating = floatingEdge();
  const plain: EdgeType = { path: () => ({ d: 'plain', labelX: 0, labelY: 0 }) };

  it('zeichnet ohne gemessene Handles und folgt Verschieben und neuen Geschwistern', () => {
    const store = createStore({ resolveEdgeType: (t) => (t === 'floating' ? floating : plain) });
    applyChanges(store, [
      { type: 'node.add', node: node('a', 0) },
      { type: 'node.add', node: node('b', 300) },
      { type: 'edge.add', edge: edge('e1', 'a', 'b') },
    ]);
    const e1 = store.edges.get('e1');
    expect(e1?.path.value?.d).toBe('M 102,20 L 298,20');
    applyChanges(store, [
      { type: 'node.update', id: 'b', patch: { position: { x: 400, y: 0 } }, prev: {} },
    ]);
    expect(e1?.path.value?.d).toBe('M 102,20 L 398,20');
    applyChanges(store, [{ type: 'edge.add', edge: edge('e2', 'b', 'a') }]);
    expect(e1?.path.value?.d).toContain(' Q ');
    applyChanges(store, [{ type: 'edge.update', id: 'e2', patch: { hidden: true }, prev: {} }]);
    expect(e1?.path.value?.d).toBe('M 102,20 L 398,20');
  });
});

describe('Plugin floatingEdges', () => {
  it('registriert floating und floating-curved; Pfade von Rand zu Rand', () => {
    const el = document.createElement('div');
    document.body.append(el);
    const flow = createFlow(el, { plugins: [floatingEdges()] });
    flow.addNodes([
      { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {}, width: 100, height: 40 },
      { id: 'b', type: 'default', position: { x: 300, y: 0 }, data: {}, width: 100, height: 40 },
    ]);
    flow.addEdges([
      {
        id: 'e',
        source: 'a',
        sourceHandle: 'out',
        target: 'b',
        targetHandle: 'in',
        type: 'floating',
      },
      {
        id: 'c',
        source: 'b',
        sourceHandle: 'out',
        target: 'a',
        targetHandle: 'in',
        type: 'floating-curved',
      },
    ]);
    const d = (id: string) =>
      el.querySelector(`.flowit-edge[data-id="${id}"] .flowit-edge-path`)?.getAttribute('d');
    // Zwei Edges zwischen a und b in Gegenrichtung: beide als Bogen (Q), nicht als Bezier (C) von Handles.
    expect(d('e')).toMatch(/^M -?[\d.]+,-?[\d.]+ Q /);
    expect(d('c')).toContain(' Q ');
    flow.destroy();
  });
});
