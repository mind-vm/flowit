/**
 * Store: Signal-Struktur nach plan 1.4. DOM-frei.
 * Dokumentaenderungen laufen ausschliesslich ueber `applyChanges` (changes.ts);
 * Selektion, Viewport und Messwerte sind lokaler State und werden hier direkt gesetzt.
 */

import { batch, computed, signal } from '@preact/signals-core';
import type {
  EdgeProps,
  EdgeState,
  FlowEdge,
  FlowNode,
  NodeFlags,
  NodeState,
  Store,
} from '../types.ts';

export { batch };

export function createStore(): Store {
  const nodes = new Map<string, NodeState>();
  const edges = new Map<string, EdgeState>();
  const nodeIds = signal<readonly string[]>([]);
  const edgeIds = signal<readonly string[]>([]);

  const selectedNodeIds = computed(() =>
    nodeIds.value.filter((id) => nodes.get(id)?.selected.value),
  );
  const selectedEdgeIds = computed(() =>
    edgeIds.value.filter((id) => edges.get(id)?.selected.value),
  );

  return {
    nodeIds,
    nodes,
    edgeIds,
    edges,
    edgesByNode: new Map(),
    viewport: signal({ x: 0, y: 0, zoom: 1 }),
    selectedNodeIds,
    selectedEdgeIds,
    connection: signal(null),
    interaction: signal('idle'),
    readonly: signal(false),
  };
}

const flagsOf = (n: FlowNode): NodeFlags => ({
  draggable: n.draggable !== false,
  deletable: n.deletable !== false,
  connectable: n.connectable !== false,
});

/** Legt den NodeState zu einem `FlowNode` an (ohne ihn zu registrieren). */
export function createNodeState(n: FlowNode): NodeState {
  return {
    id: n.id,
    type: n.type,
    position: signal({ x: n.position.x, y: n.position.y }),
    data: signal(n.data),
    size:
      typeof n.width === 'number' && typeof n.height === 'number'
        ? signal({ width: n.width, height: n.height })
        : signal(null),
    selected: signal(n.selected === true),
    zIndex: signal(n.zIndex ?? 0),
    flags: signal(flagsOf(n)),
    handles: signal([]),
  };
}

export const edgePropsOf = (e: FlowEdge): EdgeProps => {
  const p: EdgeProps = {};
  if (e.type !== undefined) p.type = e.type;
  if (e.label !== undefined) p.label = e.label;
  if (e.animated !== undefined) p.animated = e.animated;
  if (e.markerEnd !== undefined) p.markerEnd = e.markerEnd;
  if (e.data !== undefined) p.data = e.data;
  return p;
};

/**
 * Legt den EdgeState an. `path` ist hier ein Platzhalter (`null`); P4 ersetzt ihn durch das Computed
 * aus Positionen und Handle-Bounds (braucht Messung).
 */
export function createEdgeState(e: FlowEdge): EdgeState {
  return {
    id: e.id,
    source: e.source,
    sourceHandle: e.sourceHandle,
    target: e.target,
    targetHandle: e.targetHandle,
    props: signal(edgePropsOf(e)),
    selected: signal(e.selected === true),
    path: computed(() => null),
  };
}

/** Aktuellen Zustand eines Nodes als `FlowNode` lesen (ohne Signal-Subscription). */
export function readNode(s: NodeState): FlowNode {
  const f = s.flags.peek();
  const size = s.size.peek();
  const n: FlowNode = {
    id: s.id,
    type: s.type,
    position: { ...s.position.peek() },
    data: s.data.peek(),
  };
  if (size) {
    n.width = size.width;
    n.height = size.height;
  }
  if (s.selected.peek()) n.selected = true;
  if (!f.draggable) n.draggable = false;
  if (!f.deletable) n.deletable = false;
  if (!f.connectable) n.connectable = false;
  const z = s.zIndex.peek();
  if (z !== 0) n.zIndex = z;
  return n;
}

/** Aktuellen Zustand einer Edge als `FlowEdge` lesen. */
export function readEdge(s: EdgeState): FlowEdge {
  const e: FlowEdge = {
    id: s.id,
    source: s.source,
    sourceHandle: s.sourceHandle,
    target: s.target,
    targetHandle: s.targetHandle,
    ...s.props.peek(),
  };
  if (s.selected.peek()) e.selected = true;
  return e;
}

export const getNode = (store: Store, id: string): FlowNode | undefined => {
  const s = store.nodes.get(id);
  return s ? readNode(s) : undefined;
};

export const getEdge = (store: Store, id: string): FlowEdge | undefined => {
  const s = store.edges.get(id);
  return s ? readEdge(s) : undefined;
};

/** Alle Nodes in Einfuegereihenfolge. */
export const getNodes = (store: Store): FlowNode[] =>
  store.nodeIds.peek().flatMap((id) => {
    const s = store.nodes.get(id);
    return s ? [readNode(s)] : [];
  });

/** Alle Edges in Einfuegereihenfolge. */
export const getEdges = (store: Store): FlowEdge[] =>
  store.edgeIds.peek().flatMap((id) => {
    const s = store.edges.get(id);
    return s ? [readEdge(s)] : [];
  });

/** IDs der Edges, die an einem Node haengen. */
export const connectedEdgeIds = (store: Store, nodeId: string): string[] => [
  ...(store.edgesByNode.get(nodeId) ?? []),
];

/**
 * Setzt die Selektion (lokaler State, kein Change). Gibt `true` zurueck, wenn sich etwas geaendert hat.
 * Aufrufer loesen danach `selectionchange` aus.
 */
export function setSelection(
  store: Store,
  sel: { nodes?: readonly string[]; edges?: readonly string[] },
): boolean {
  const n = new Set(sel.nodes ?? []);
  const e = new Set(sel.edges ?? []);
  let changed = false;
  batch(() => {
    for (const [id, s] of store.nodes) {
      const want = n.has(id);
      if (s.selected.peek() !== want) {
        s.selected.value = want;
        changed = true;
      }
    }
    for (const [id, s] of store.edges) {
      const want = e.has(id);
      if (s.selected.peek() !== want) {
        s.selected.value = want;
        changed = true;
      }
    }
  });
  return changed;
}

export const clearSelection = (store: Store): boolean => setSelection(store, {});
