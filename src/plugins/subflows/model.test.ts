import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowJSON, FlowNode } from '../../types.ts';
import { applyPins, derivePins, isCycle, pinChanges, pinHandle, portsOf } from './model.ts';

const node = (id: string, type: string, y: number, data: unknown = {}): FlowNode => ({
  id,
  type,
  position: { x: 0, y },
  data,
});
const edge = (id: string, s: string, sh: string, t: string, th: string): FlowEdge => ({
  id,
  source: s,
  sourceHandle: sh,
  target: t,
  targetHandle: th,
});
const doc = (nodes: FlowNode[], edges: FlowEdge[] = []): FlowJSON => ({
  version: 1,
  nodes,
  edges,
  viewport: { x: 0, y: 0, zoom: 1 },
});

describe('portsOf', () => {
  it('ein Pin ohne data.pins: innen out/in, aussen die Node-ID', () => {
    expect(portsOf(node('a', 'subflow-input', 0, { label: 'A', dataType: 'number' }))).toEqual([
      { inner: 'out', outer: 'a', label: 'A', dataType: 'number' },
    ]);
    expect(portsOf(node('b', 'subflow-output', 0))[0]).toMatchObject({ inner: 'in', outer: 'b' });
  });
  it('mehrere Pins ueber data.pins', () => {
    const p = portsOf(
      node('e', 'subflow-input', 0, { pins: [{ id: 'run', dataType: 'exec' }, { id: 'x' }] }),
    );
    expect(p.map((x) => x.outer)).toEqual(['run', 'x']);
  });
});

describe('derivePins', () => {
  it('Eingaenge, dann Ausgaenge, je nach y sortiert; andere Nodes ignoriert', () => {
    const pins = derivePins(
      doc([
        node('o', 'subflow-output', 0, { label: 'Ergebnis' }),
        node('i2', 'subflow-input', 50, { label: 'B' }),
        node('i1', 'subflow-input', 10, { label: 'A', dataType: 'exec' }),
        node('x', 'default', 0),
      ]),
    );
    expect(pins).toEqual([
      { id: 'i1', kind: 'target', label: 'A', dataType: 'exec' },
      { id: 'i2', kind: 'target', label: 'B' },
      { id: 'o', kind: 'source', label: 'Ergebnis' },
    ]);
  });
  it('doppelte Pin-IDs werden ignoriert', () => {
    const pins = derivePins(
      doc([
        node('a', 'subflow-input', 0, { pins: [{ id: 'p' }] }),
        node('b', 'subflow-output', 0, { pins: [{ id: 'p' }] }),
      ]),
    );
    expect(pins).toHaveLength(1);
  });
});

describe('pinHandle', () => {
  it('Exec-Ausgang und Daten-Eingang je eine Verbindung', () => {
    expect(pinHandle({ id: 'a', kind: 'source', dataType: 'exec' }, 'right').maxConnections).toBe(
      1,
    );
    expect(pinHandle({ id: 'a', kind: 'target', dataType: 'number' }, 'left').maxConnections).toBe(
      1,
    );
    expect(pinHandle({ id: 'a', kind: 'target', dataType: 'exec' }, 'left').maxConnections).toBe(
      undefined,
    );
    expect(pinHandle({ id: 'a', kind: 'target' }, 'left')).toEqual({
      id: 'a',
      kind: 'target',
      side: 'left',
    });
  });
});

describe('pinChanges / applyPins', () => {
  const parent = doc(
    [
      node('s', 'subflow', 0, {
        flowId: 'F',
        pins: [
          { id: 'i1', kind: 'target' },
          { id: 'o', kind: 'source' },
        ],
      }),
      node('t', 'subflow', 0, { flowId: 'G', pins: [] }),
      node('a', 'default', 0),
    ],
    [
      edge('e1', 'a', 'out', 's', 'i1'),
      edge('e2', 's', 'o', 'a', 'in'),
      edge('e3', 'a', 'out', 't', 'x'),
    ],
  );

  it('keine Changes, wenn die Pins stimmen', () => {
    expect(
      pinChanges(parent.nodes, parent.edges, 'F', [
        { id: 'i1', kind: 'target' },
        { id: 'o', kind: 'source' },
      ]),
    ).toEqual([]);
  });

  it('entfallener Pin: node.update und edge.remove (Edge zuerst)', () => {
    const ch = pinChanges(parent.nodes, parent.edges, 'F', [{ id: 'o', kind: 'source' }]);
    expect(ch.map((c) => c.type)).toEqual(['edge.remove', 'node.update']);
    expect(ch[0]).toMatchObject({ id: 'e1' });
  });

  it('Richtungswechsel eines Pins entfernt die Edge', () => {
    const ch = pinChanges(parent.nodes, parent.edges, 'F', [
      { id: 'i1', kind: 'target' },
      { id: 'o', kind: 'target' },
    ]);
    expect(ch.filter((c) => c.type === 'edge.remove').map((c) => (c as { id: string }).id)).toEqual(
      ['e2'],
    );
  });

  it('applyPins aendert nur Nodes mit derselben flowId', () => {
    const r = applyPins(parent, 'F', [{ id: 'i1', kind: 'target', label: 'neu' }]);
    expect(r.changed).toBe(true);
    expect(r.removed).toEqual(['e2']);
    expect(r.json.edges.map((e) => e.id)).toEqual(['e1', 'e3']);
    expect(((r.json.nodes[0] as FlowNode).data as { pins: unknown[] }).pins).toEqual([
      { id: 'i1', kind: 'target', label: 'neu' },
    ]);
    expect(r.json.nodes[1]).toBe(parent.nodes[1]);
    expect(parent.edges).toHaveLength(3);
  });
});

describe('isCycle', () => {
  it('erkennt Flow-IDs im Pfad', () => {
    expect(isCycle(['root', 'A', 'B'], 'A')).toBe(true);
    expect(isCycle(['root', 'A'], 'B')).toBe(false);
  });
});
