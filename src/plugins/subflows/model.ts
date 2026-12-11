/**
 * Plugin `subflows` (P42, FL-68): reine Logik ohne DOM. Pins aus dem Unter-Flow ableiten, Pins an Subflow-Nodes
 * angleichen (entfallene Pins: angrenzende Edges entfernen), Zyklen im Pfad erkennen.
 */

import type { FlowChange, FlowEdge, FlowJSON, FlowNode, HandleDef } from '../../types.ts';

/** Ein Pin eines Subflow-Ein-/Ausgangs (im Unter-Flow) bzw. eines Subflow-Nodes (im Eltern-Flow). */
export interface SubflowPin {
  id: string;
  /** Am Subflow-Node: `target` = Eingang (links), `source` = Ausgang (rechts). */
  kind: 'source' | 'target';
  label?: string;
  /** Pin-Typ (Blueprint, z. B. `'exec'`, `'number'`); wird durchgereicht. */
  dataType?: string;
}

/** `data` eines Nodes vom Typ `subflow`. `pins` pflegt das Plugin (zwischengespeichert aus dem Unter-Flow). */
export interface SubflowNodeData {
  flowId: string;
  label?: string;
  color?: string;
  icon?: string;
  pins?: SubflowPin[];
}

/** `data` von `subflow-input`/`subflow-output`: ein Pin (`label`, `dataType`) oder mehrere (`pins`). */
export interface SubflowPortData {
  label?: string;
  dataType?: string;
  color?: string;
  pins?: { id: string; label?: string; dataType?: string }[];
}

export const SUBFLOW = 'subflow';
export const INPUT = 'subflow-input';
export const OUTPUT = 'subflow-output';

type Port = { inner: string; outer: string; label?: string; dataType?: string };

/**
 * Pins eines Ein-/Ausgangs-Nodes. `inner` = Handle-ID im Unter-Flow, `outer` = Pin-ID am Subflow-Node:
 * ohne `data.pins` ein Pin (`out` bzw. `in`, aussen die Node-ID), sonst je Eintrag dessen `id` (innen und aussen).
 */
export function portsOf(node: Pick<FlowNode, 'id' | 'type' | 'data'>): Port[] {
  const d = (node.data ?? {}) as SubflowPortData;
  if (Array.isArray(d.pins))
    return d.pins.map((p) => ({ inner: p.id, outer: p.id, label: p.label, dataType: p.dataType }));
  return [
    {
      inner: node.type === INPUT ? 'out' : 'in',
      outer: node.id,
      label: d.label,
      dataType: d.dataType,
    },
  ];
}

const clean = (p: SubflowPin): SubflowPin => {
  const out: SubflowPin = { id: p.id, kind: p.kind };
  if (p.label !== undefined) out.label = p.label;
  if (p.dataType !== undefined) out.dataType = p.dataType;
  return out;
};

/** Pins eines Subflow-Nodes aus dem Unter-Flow: Eingaenge, dann Ausgaenge, je von oben nach unten; IDs eindeutig. */
export function derivePins(json: Pick<FlowJSON, 'nodes'>): SubflowPin[] {
  const pins: SubflowPin[] = [];
  const seen = new Set<string>();
  for (const [type, kind] of [
    [INPUT, 'target'],
    [OUTPUT, 'source'],
  ] as const) {
    const nodes = json.nodes
      .filter((n) => n.type === type)
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    for (const n of nodes)
      for (const p of portsOf(n)) {
        if (seen.has(p.outer)) {
          console.warn(`[flowit] subflows: Pin "${p.outer}" doppelt, ignoriert`);
          continue;
        }
        seen.add(p.outer);
        pins.push(clean({ id: p.outer, kind, label: p.label, dataType: p.dataType }));
      }
  }
  return pins;
}

/** Handles eines Pins; Kardinalitaet wie im Blueprint (Exec-Ausgang und Daten-Eingang je eine Verbindung). */
export function pinHandle(p: SubflowPin, side: 'left' | 'right'): HandleDef {
  const def: HandleDef = { id: p.id, kind: p.kind, side };
  if (p.label !== undefined) def.label = p.label;
  if (p.dataType !== undefined) {
    def.dataType = p.dataType;
    if ((p.kind === 'source') === (p.dataType === 'exec')) def.maxConnections = 1;
  }
  return def;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/**
 * Changes, die alle Subflow-Nodes mit `flowId` auf `pins` bringen: `node.update` (data.pins) und `edge.remove`
 * fuer Edges an entfallenen Pins (oder an Pins, deren Richtung wechselte). Leer, wenn alles stimmt.
 */
export function pinChanges(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  flowId: string,
  pins: SubflowPin[],
): FlowChange[] {
  const out: FlowChange[] = [];
  const ids = new Set<string>();
  for (const n of nodes) {
    const d = n.data as SubflowNodeData | undefined;
    if (n.type !== SUBFLOW || d?.flowId !== flowId || same(d.pins, pins)) continue;
    ids.add(n.id);
    out.push({ type: 'node.update', id: n.id, patch: { data: { ...d, pins } }, prev: { data: d } });
  }
  const has = (id: string, h: string, kind: SubflowPin['kind']) =>
    !ids.has(id) || pins.some((p) => p.id === h && p.kind === kind);
  for (const e of edges)
    if (!has(e.source, e.sourceHandle, 'source') || !has(e.target, e.targetHandle, 'target'))
      out.unshift({ type: 'edge.remove', id: e.id, prev: e });
  return out;
}

/** Wendet `pinChanges` auf ein FlowJSON an (ohne Store); `removed` = IDs entfernter Edges. */
export function applyPins(
  json: FlowJSON,
  flowId: string,
  pins: SubflowPin[],
): { json: FlowJSON; changed: boolean; removed: string[] } {
  const changes = pinChanges(json.nodes, json.edges, flowId, pins);
  const removed = changes.flatMap((c) => (c.type === 'edge.remove' ? [c.id] : []));
  const data = new Map(
    changes.flatMap((c) => (c.type === 'node.update' ? [[c.id, c.patch.data] as const] : [])),
  );
  return {
    changed: changes.length > 0,
    removed,
    json: {
      ...json,
      nodes: json.nodes.map((n) => (data.has(n.id) ? { ...n, data: data.get(n.id) } : n)),
      edges: json.edges.filter((e) => !removed.includes(e.id)),
    },
  };
}

/** Zyklus: `flowId` steht schon im Pfad (A enthaelt B enthaelt A). */
export const isCycle = (path: readonly string[], flowId: string): boolean => path.includes(flowId);
