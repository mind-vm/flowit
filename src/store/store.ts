/**
 * Store: Signal-Struktur nach plan 1.4. DOM-frei.
 * Dokumentaenderungen laufen ausschliesslich ueber `applyChanges` (changes.ts);
 * Selektion, Viewport und Messwerte sind lokaler State und werden hier direkt gesetzt.
 */

import { batch, computed, type Signal, signal } from '@preact/signals-core';
import { parallelInfo } from '../geometry/floating.ts';
import type {
  Connection,
  EdgeProps,
  EdgeState,
  EdgeType,
  FlowEdge,
  FlowNode,
  NodeFlags,
  NodeState,
  PathResult,
  Rect,
  RoutingContext,
  Side,
  Store,
} from '../types.ts';

export { batch };

export interface StoreOptions {
  /** Liefert den Edge-Typ zu einem Namen (`undefined` = Default). Ohne Angabe bleibt `path` `null`. */
  resolveEdgeType?: (name: string | undefined) => EdgeType;
}

const resolvers = new WeakMap<Store, NonNullable<StoreOptions['resolveEdgeType']>>();
const routings = new WeakMap<Store, RoutingContext>();

/**
 * Haengt einen Routing-Kontext (FL-65) an den Store; `EdgeState.path` reicht ihn an `EdgeType.path` weiter.
 * Der Kontext (context.ts) setzt ihn einmal beim Aufbau, vor dem ersten Inhalt.
 */
export function setRoutingContext(store: Store, ctx: RoutingContext | undefined): void {
  if (ctx) routings.set(store, ctx);
  else routings.delete(store);
}

export function createStore(opts: StoreOptions = {}): Store {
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

  const store: Store = {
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
    veiled: signal(new Set<string>()),
    redirects: signal(new Map<string, string>()),
  };
  if (opts.resolveEdgeType) resolvers.set(store, opts.resolveEdgeType);
  return store;
}

const flagsOf = (n: FlowNode): NodeFlags => ({
  draggable: n.draggable !== false,
  deletable: n.deletable !== false,
  connectable: n.connectable !== false,
});

/** Legt den NodeState zu einem `FlowNode` an (ohne ihn zu registrieren). */
export function createNodeState(n: FlowNode): NodeState {
  const st: NodeState = {
    id: n.id,
    type: n.type ?? 'default',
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
    hidden: signal(n.hidden === true),
  };
  if (n.layout) st.layout = { ...n.layout };
  if (n.parentId) st.parentId = n.parentId;
  if (n.extent === 'parent') st.extent = 'parent';
  return st;
}

export const edgePropsOf = (e: FlowEdge): EdgeProps => {
  const p: EdgeProps = {};
  if (e.type !== undefined) p.type = e.type;
  if (e.label !== undefined) p.label = e.label;
  if (e.animated !== undefined) p.animated = e.animated;
  if (e.markerEnd !== undefined) p.markerEnd = e.markerEnd;
  if (e.data !== undefined) p.data = e.data;
  if (e.reconnectable !== undefined) p.reconnectable = e.reconnectable;
  if (e.hidden) p.hidden = true;
  return p;
};

/** Mitte eines gemessenen Handles in Flow-Koordinaten, oder `null`, solange es nicht gemessen ist. */
function handlePoint(
  node: NodeState | undefined,
  handleId: string,
  kind: 'source' | 'target',
): { x: number; y: number; side: Side } | null {
  if (!node) return null;
  const hb = node.handles.value.find((x) => x.id === handleId && x.kind === kind);
  if (!hb) return null;
  const p = node.position.value;
  return { x: p.x + hb.x + hb.width / 2, y: p.y + hb.y + hb.height / 2, side: hb.side };
}

/** Hoehe der Kopfzeile eines Ersatz-Endpunkts (Rahmen, `--flowit-comment-head`), dort enden umgeleitete Edges. */
const PROXY_HEAD = 32;

/** Handle-Punkt, oder bei umgeleitetem Ende (FL-107) der Rand des Ersatz-Nodes auf Hoehe der Kopfzeile. */
function endPoint(
  store: Store,
  nodeId: string,
  handleId: string,
  kind: 'source' | 'target',
): { x: number; y: number; side: Side } | null {
  if (store.redirects.value.size === 0) return handlePoint(store.nodes.get(nodeId), handleId, kind);
  const to = endOf(store, nodeId);
  if (to === nodeId || to === null) return handlePoint(store.nodes.get(nodeId), handleId, kind);
  const p = store.nodes.get(to);
  if (!p) return null;
  const pos = p.position.value;
  const size = p.size.value ?? { width: 150, height: 40 };
  return kind === 'source'
    ? { x: pos.x + size.width, y: pos.y + PROXY_HEAD / 2, side: 'right' }
    : { x: pos.x, y: pos.y + PROXY_HEAD / 2, side: 'left' };
}

/** Rechteck eines Nodes fuer Floating Edges (liest Position und Groesse, also reaktiv); Groesse sonst geschaetzt. */
function floatingRect(store: Store, id: string): Rect | null {
  const st = store.nodes.get(id);
  if (!st) return null;
  const p = st.position.value;
  const size = st.size.value ?? routings.get(store)?.nodeRect(id) ?? { width: 150, height: 40 };
  return { x: p.x, y: p.y, width: size.width, height: size.height };
}

/**
 * Pfad einer Floating Edge (FL-109): Rand zu Rand der Nodes statt Handle zu Handle, mit Lage unter den parallelen
 * Edges desselben Paars. Liest `edgeIds` (Edges kommen und gehen) und `hidden` der Geschwister.
 */
function floatingInput(store: Store, id: string, c: Connection, type: EdgeType): PathResult | null {
  const visible = (nid: string) =>
    store.redirects.value.size === 0 ? nid : (endOf(store, nid) ?? nid);
  const sid = visible(c.source);
  const tid = visible(c.target);
  const sr = floatingRect(store, sid);
  const tr = floatingRect(store, tid);
  if (!sr || !tr) return null;
  store.edgeIds.value;
  const sibs: { id: string; source: string; target: string }[] = [];
  for (const eid of store.edgesByNode.get(c.source) ?? []) {
    const st = store.edges.get(eid);
    if (!st || (eid !== id && st.props.value.hidden === true)) continue;
    const ec = st.ends.value;
    sibs.push({ id: eid, source: ec.source, target: ec.target });
  }
  return type.path(
    {
      sourceX: sr.x + sr.width / 2,
      sourceY: sr.y + sr.height / 2,
      sourcePosition: 'right',
      targetX: tr.x + tr.width / 2,
      targetY: tr.y + tr.height / 2,
      targetPosition: 'left',
      source: sid,
      target: tid,
      sourceRect: sr,
      targetRect: tr,
      parallel: parallelInfo(id, c.source, c.target, sibs),
    },
    routings.get(store),
  );
}

/** Endpunkte einer Edge als `Connection` (ohne weitere Felder). */
export const endsOf = (e: Connection): Connection => ({
  source: e.source,
  sourceHandle: e.sourceHandle,
  target: e.target,
  targetHandle: e.targetHandle,
});

/**
 * Setzt die Endpunkte eines EdgeState (nur `changes.ts`, `edge.update`, FL-61): die Felder fuer Leser ohne
 * Subscription und das Signal `ends` fuer Pfad und Effects. Aufrufer pflegen `edgesByNode` und `edgeIds`.
 */
export function setEdgeEnds(s: EdgeState, next: Connection): void {
  const c = endsOf(next);
  Object.assign(s, c);
  (s.ends as Signal<Connection>).value = c;
}

/**
 * Legt den EdgeState an. `path` ist ein Computed aus Endpunkten (`ends`), Positionen und gemessenen
 * Handle-Bounds beider Nodes und dem Edge-Typ; `null`, solange nicht messbar (oder ohne `store`/Resolver).
 * Der Routing-Kontext des Stores (falls gesetzt) geht als zweites Argument an `EdgeType.path` (FL-65).
 */
export function createEdgeState(e: FlowEdge, store?: Store): EdgeState {
  const props = signal(edgePropsOf(e));
  const ends = signal(endsOf(e));
  const resolve = store ? resolvers.get(store) : undefined;
  const path = computed<PathResult | null>(() => {
    if (!store || !resolve) return null;
    const c = ends.value;
    const type = resolve(props.value.type);
    if (type.floating) return floatingInput(store, e.id, c, type);
    const s = endPoint(store, c.source, c.sourceHandle, 'source');
    const t = endPoint(store, c.target, c.targetHandle, 'target');
    if (!s || !t) return null;
    return type.path(
      {
        sourceX: s.x,
        sourceY: s.y,
        sourcePosition: s.side,
        targetX: t.x,
        targetY: t.y,
        targetPosition: t.side,
        source: c.source,
        target: c.target,
      },
      routings.get(store),
    );
  });
  return {
    id: e.id,
    ...ends.peek(),
    ends,
    props,
    selected: signal(e.selected === true),
    path,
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
  if (s.layout) n.layout = { ...s.layout };
  if (s.parentId) n.parentId = s.parentId;
  if (s.hidden.peek()) n.hidden = true;
  if (s.extent) n.extent = s.extent;
  return n;
}

/** Node verborgen (FL-106): `hidden` im Dokument oder per `ctx.visibility`. Liest Signale (reaktiv in Effects). */
export function nodeHidden(store: Store, id: string): boolean {
  return store.nodes.get(id)?.hidden.value === true || store.veiled.value.has(id);
}

/**
 * Sichtbarer Endpunkt fuer `id` (FL-107): `id` selbst, wenn sichtbar; sonst der aufgeloeste Ersatz-Endpunkt
 * (`store.redirects`), sonst `null`. Liest Signale.
 */
export function endOf(store: Store, id: string): string | null {
  const map = store.redirects.value;
  let cur = id;
  for (let i = 0; i < 16 && nodeHidden(store, cur); i++) {
    const next = map.get(cur);
    if (!next) return null;
    cur = next;
  }
  return nodeHidden(store, cur) ? null : cur;
}

/**
 * Edge verborgen (FL-106): selbst, per Grund oder ueber einen verborgenen Endpunkt ohne Ersatz; mit Ersatz-Endpunkten
 * auch, wenn beide Enden im selben Ersatz landen (Edge innerhalb eines eingeklappten Rahmens). Liest Signale.
 */
export function edgeHidden(store: Store, id: string): boolean {
  const e = store.edges.get(id);
  if (!e) return false;
  const c = e.ends.value;
  if (e.props.value.hidden === true || store.veiled.value.has(id)) return true;
  const a = endOf(store, c.source);
  const b = endOf(store, c.target);
  return !a || !b || (a === b && (a !== c.source || b !== c.target));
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
