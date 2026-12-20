/** Serialisierung (`toJSON`/`fromJSON`, FL-27). DOM-frei. */

import type {
  ChangeOrigin,
  ChangeSet,
  FlowChange,
  FlowEdge,
  FlowJSON,
  FlowNode,
  Store,
} from '../types.ts';
import { type ApplyOptions, applyChanges } from './changes.ts';
import { batch, getEdges, getNodes } from './store.ts';

/** Ein beim Laden verworfener Eintrag. */
export interface DroppedItem {
  kind: 'node' | 'edge';
  id: string;
  reason: string;
}

export interface FromJSONOptions {
  /** Default: `'api'`. */
  origin?: ChangeOrigin;
  /** Prueft, ob ein Handle an einem Node existiert (Registry kennt P4). Ohne Angabe nur Node-Pruefung. */
  handleExists?: (nodeId: string, handleId: string, kind: 'source' | 'target') => boolean;
  filterChanges?: ApplyOptions['filterChanges'];
  emit?: ApplyOptions['emit'];
}

export interface FromJSONResult {
  /** Normalisiertes Dokument, wie es geladen wurde. */
  json: FlowJSON;
  /** Angewendetes ChangeSet (Entfernen des alten + Hinzufuegen des neuen Inhalts); `null`, wenn nichts geaendert. */
  changeSet: ChangeSet | null;
  dropped: DroppedItem[];
}

/** Fehlender `type` bedeutet den Default-Node-Typ (`'default'`, wie `DEFAULT_NODE_TYPE` der Registry). */
const DEFAULT_TYPE = 'default';

const clone = <T>(v: T): T => {
  try {
    return structuredClone(v);
  } catch {
    return v;
  }
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function normalizeNode(n: FlowNode): FlowNode {
  const out: FlowNode = {
    id: n.id,
    type: n.type ?? DEFAULT_TYPE,
    position: { x: n.position.x, y: n.position.y },
    data: clone(n.data),
  };
  if (isNum(n.width) && isNum(n.height)) {
    out.width = n.width;
    out.height = n.height;
  }
  if (n.draggable === false) out.draggable = false;
  if (n.deletable === false) out.deletable = false;
  if (n.connectable === false) out.connectable = false;
  if (isNum(n.zIndex) && n.zIndex !== 0) out.zIndex = n.zIndex;
  if (isObj(n.layout) && Object.keys(n.layout).length > 0) out.layout = { ...n.layout };
  if (isStr(n.parentId)) out.parentId = n.parentId;
  if (n.hidden === true) out.hidden = true;
  if (n.extent === 'parent') out.extent = 'parent';
  return out;
}

function normalizeEdge(e: FlowEdge): FlowEdge {
  const out: FlowEdge = {
    id: e.id,
    source: e.source,
    sourceHandle: e.sourceHandle,
    target: e.target,
    targetHandle: e.targetHandle,
  };
  if (e.type !== undefined) out.type = e.type;
  if (e.label !== undefined) out.label = e.label;
  if (e.animated !== undefined) out.animated = e.animated;
  if (e.markerEnd !== undefined) out.markerEnd = e.markerEnd;
  if (e.data !== undefined) out.data = clone(e.data);
  if (e.reconnectable === false) out.reconnectable = false;
  if (e.hidden === true) out.hidden = true;
  return out;
}

/** Aktuellen Store als `FlowJSON` lesen. Selektion ist lokaler State und wird nicht serialisiert. */
export function toJSON(store: Store): FlowJSON {
  return {
    version: 1,
    nodes: getNodes(store).map(normalizeNode),
    edges: getEdges(store).map(normalizeEdge),
    viewport: { ...store.viewport.peek() },
  };
}

/**
 * Prueft und normalisiert ein unbekanntes Objekt zu `FlowJSON`.
 * Wirft bei falscher Version oder Struktur; ungueltige Nodes/Edges werden verworfen und gemeldet.
 */
export function parseFlowJSON(
  input: unknown,
  opts: Pick<FromJSONOptions, 'handleExists'> = {},
): { json: FlowJSON; dropped: DroppedItem[] } {
  if (!isObj(input)) throw new Error('Flowit: ungueltiges Dokument (kein Objekt)');
  if (input.version !== 1) {
    throw new Error(
      `Flowit: nicht unterstuetzte Dokument-Version ${String(input.version)} (erwartet 1)`,
    );
  }
  if (!Array.isArray(input.nodes) || !Array.isArray(input.edges)) {
    throw new Error('Flowit: ungueltiges Dokument (nodes/edges muessen Arrays sein)');
  }

  const dropped: DroppedItem[] = [];
  const nodes: FlowNode[] = [];
  const nodeIds = new Set<string>();

  for (const raw of input.nodes as unknown[]) {
    const id = isObj(raw) && typeof raw.id === 'string' ? raw.id : '';
    if (
      !isObj(raw) ||
      !isStr(raw.id) ||
      !(raw.type === undefined || isStr(raw.type)) ||
      !isObj(raw.position) ||
      !isNum(raw.position.x) ||
      !isNum(raw.position.y)
    ) {
      dropped.push({ kind: 'node', id, reason: 'ungueltige Node-Struktur' });
      continue;
    }
    if (nodeIds.has(raw.id)) {
      dropped.push({ kind: 'node', id: raw.id, reason: 'doppelte ID' });
      continue;
    }
    nodeIds.add(raw.id);
    nodes.push(normalizeNode(raw as unknown as FlowNode));
  }

  const edges: FlowEdge[] = [];
  const edgeIds = new Set<string>();
  for (const raw of input.edges as unknown[]) {
    const id = isObj(raw) && typeof raw.id === 'string' ? raw.id : '';
    if (
      !isObj(raw) ||
      !isStr(raw.id) ||
      !isStr(raw.source) ||
      !isStr(raw.target) ||
      !isStr(raw.sourceHandle) ||
      !isStr(raw.targetHandle)
    ) {
      dropped.push({ kind: 'edge', id, reason: 'ungueltige Edge-Struktur' });
      continue;
    }
    const e = raw as unknown as FlowEdge;
    if (edgeIds.has(e.id)) {
      dropped.push({ kind: 'edge', id: e.id, reason: 'doppelte ID' });
      continue;
    }
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) {
      dropped.push({ kind: 'edge', id: e.id, reason: 'Node existiert nicht' });
      continue;
    }
    if (
      opts.handleExists &&
      (!opts.handleExists(e.source, e.sourceHandle, 'source') ||
        !opts.handleExists(e.target, e.targetHandle, 'target'))
    ) {
      dropped.push({ kind: 'edge', id: e.id, reason: 'Handle existiert nicht' });
      continue;
    }
    edgeIds.add(e.id);
    edges.push(normalizeEdge(e));
  }

  const vp = isObj(input.viewport) ? input.viewport : {};
  const viewport = {
    x: isNum(vp.x) ? vp.x : 0,
    y: isNum(vp.y) ? vp.y : 0,
    zoom: isNum(vp.zoom) && vp.zoom > 0 ? vp.zoom : 1,
  };

  return { json: { version: 1, nodes, edges, viewport }, dropped };
}

/**
 * Ersetzt den Inhalt des Stores durch das Dokument (ein ChangeSet, ein `batch`).
 * Selektion wird zurueckgesetzt, der Viewport uebernommen. Wirft bei falscher Version.
 */
export function fromJSON(store: Store, input: unknown, opts: FromJSONOptions = {}): FromJSONResult {
  const { json, dropped } = parseFlowJSON(input, opts);
  let changeSet: ChangeSet | null = null;
  batch(() => {
    const changes: FlowChange[] = [
      ...store.nodeIds.peek().map(
        (id): FlowChange => ({
          type: 'node.remove',
          id,
          prev: { id, type: '', position: { x: 0, y: 0 }, data: null },
        }),
      ),
      ...json.nodes.map((node): FlowChange => ({ type: 'node.add', node })),
      ...json.edges.map((edge): FlowChange => ({ type: 'edge.add', edge })),
    ];
    store.viewport.value = json.viewport;
    changeSet = applyChanges(store, changes, {
      origin: opts.origin ?? 'api',
      filterChanges: opts.filterChanges,
      emit: opts.emit,
    });
  });
  return { json, changeSet, dropped };
}
