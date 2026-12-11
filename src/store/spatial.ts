/**
 * Index-Pflege (FL-32, FL-35): haelt die Rechtecke aller Nodes und Edges im Spatial Index aktuell. DOM-frei.
 *
 * Node-Rechteck = gemessene Groesse, sonst `width/height` aus den Node-Daten (steckt im `size`-Signal),
 * sonst `estimatedNodeSize`. Edge-Rechteck = Vereinigung beider Node-Rechtecke plus Rand (Kurvenbauch).
 */

import { effect, untracked } from '@preact/signals-core';
import type { CullingApi, FlowNode, Rect, Size, Store } from '../types.ts';
import { readNode } from './store.ts';

/** Rand der Edge-Rechtecke in Flow-Pixeln. */
export const EDGE_MARGIN = 40;
export const DEFAULT_NODE_SIZE: Size = { width: 150, height: 40 };

export type SizeEstimate = (node: FlowNode) => Size;

/** Macht aus `FlowOptions.estimatedNodeSize` eine Funktion. */
export function resolveEstimate(opt: Size | SizeEstimate | undefined): SizeEstimate {
  if (typeof opt === 'function') return opt;
  const s = opt ?? DEFAULT_NODE_SIZE;
  return () => s;
}

/** Rechteck eines Nodes aus dem Store (ohne Subscription), `null` bei unbekannter ID. */
export function nodeRectOf(store: Store, estimate: SizeEstimate, id: string): Rect | null {
  const st = store.nodes.get(id);
  if (!st) return null;
  const p = st.position.peek();
  const size = st.size.peek() ?? estimate(readNode(st));
  return { x: p.x, y: p.y, width: size.width, height: size.height };
}

const unionRect = (a: Rect, b: Rect, margin: number): Rect => {
  const x0 = Math.min(a.x, b.x) - margin;
  const y0 = Math.min(a.y, b.y) - margin;
  const x1 = Math.max(a.x + a.width, b.x + b.width) + margin;
  const y1 = Math.max(a.y + a.height, b.y + b.height) + margin;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

/**
 * Verdrahtet den Index mit dem Store. Je Node ein Effect (Position, Groesse); er aktualisiert auch die
 * Rechtecke der angrenzenden Edges. Edges werden ueber `edgeIds` angelegt und entfernt.
 * Liefert den Cleanup.
 */
export function syncIndex(store: Store, culling: CullingApi, estimate: SizeEstimate): () => void {
  const rectOf = (id: string) => nodeRectOf(store, estimate, id);
  const nodeStops = new Map<string, () => void>();
  /** Bekannte Edges mit ihren Endpunkt-Nodes (Endpunkt-Updates, FL-61, setzen `edgeIds` neu). */
  const edgeKnown = new Map<string, [string, string]>();

  const updateEdge = (eid: string): void => {
    const e = store.edges.get(eid);
    const a = e ? rectOf(e.source) : null;
    const b = e ? rectOf(e.target) : null;
    if (!a || !b) return;
    culling.edges.set(eid, unionRect(a, b, EDGE_MARGIN));
  };

  const addNode = (id: string): void => {
    const st = store.nodes.get(id);
    if (!st) return;
    nodeStops.set(
      id,
      effect(() => {
        // Abhaengigkeiten: Position und Groesse.
        st.position.value;
        st.size.value;
        untracked(() => {
          const r = rectOf(id);
          if (r) culling.nodes.set(id, r);
          for (const eid of store.edgesByNode.get(id) ?? []) updateEdge(eid);
        });
      }),
    );
  };

  const stopNodes = effect(() => {
    const ids = store.nodeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      for (const [id, stop] of [...nodeStops]) {
        if (keep.has(id)) continue;
        stop();
        nodeStops.delete(id);
        culling.nodes.remove(id);
      }
      for (const id of ids) if (!nodeStops.has(id)) addNode(id);
    });
  });

  const stopEdges = effect(() => {
    const ids = store.edgeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      for (const id of [...edgeKnown.keys()]) {
        if (keep.has(id)) continue;
        edgeKnown.delete(id);
        culling.edges.remove(id);
      }
      for (const id of ids) {
        const e = store.edges.get(id);
        if (!e) continue;
        const old = edgeKnown.get(id);
        if (old && old[0] === e.source && old[1] === e.target) continue;
        edgeKnown.set(id, [e.source, e.target]);
        updateEdge(id);
      }
    });
  });

  return () => {
    stopNodes();
    stopEdges();
    for (const stop of nodeStops.values()) stop();
    nodeStops.clear();
    edgeKnown.clear();
  };
}
