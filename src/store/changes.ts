/**
 * Changes anwenden und invertieren (plan 1.5, FL-15). DOM-frei.
 *
 * `applyChanges` ist die einzige Stelle, die das Dokument (Nodes/Edges) veraendert. Der Store ist die
 * Wahrheit: `prev`-Werte werden beim Anwenden aus dem Zustand gelesen, nicht aus der Eingabe uebernommen.
 *
 * Patch-Konvention: ein Schluessel mit Wert `undefined` setzt das Feld zurueck (`width`/`height` ->
 * ungemessen, `zIndex` -> 0, Flags -> `true`, Edge-Props -> entfernt). Fehlt der Schluessel, bleibt das Feld.
 * Ausnahme Edge-Endpunkte (FL-61): sie lassen sich nicht zuruecksetzen; nicht-String-Werte werden ignoriert.
 *
 * Endpunkt-Updates (`edge.update` mit `source`/`sourceHandle`/`target`/`targetHandle`, FL-61) haengen die Edge im
 * selben `EdgeState` um: `ends`-Signal (Pfad folgt), `edgesByNode`, und `edgeIds` wird neu gesetzt, damit
 * strukturelle Effects (Index, Handle-Markierung, Culling) die neuen Enden sehen. Fuer `origin` `user`/`api`
 * prueft vorher der per `setEdgeEndsCheck` hinterlegte Check (Connect-Regeln, gesetzt in context.ts).
 */

import type {
  ChangeOrigin,
  ChangeSet,
  Connection,
  EdgePatch,
  FlowChange,
  NodePatch,
  Store,
} from '../types.ts';
import {
  batch,
  createEdgeState,
  createNodeState,
  edgePropsOf,
  readEdge,
  readNode,
  setEdgeEnds,
} from './store.ts';

/**
 * Pruefung neuer Endpunkte bei `edge.update` (FL-61): `next` sind die vollstaendigen neuen Endpunkte, `edgeId` die
 * umgehaengte Edge (zaehlt selbst nicht als Dublette oder belegte Verbindung). `false` = Change verwerfen.
 */
export type EdgeEndsCheck = (next: Connection, edgeId: string) => boolean;

const endsChecks = new WeakMap<Store, EdgeEndsCheck>();

/**
 * Hinterlegt den Check fuer Endpunkt-Updates. Ohne Check prueft der Store nur, dass beide Nodes existieren.
 * Der Check laeuft nur fuer `origin` `user`/`api`; Undo (`history`) und `remote` stellen bekannte Zustaende her.
 */
export function setEdgeEndsCheck(store: Store, check: EdgeEndsCheck | undefined): void {
  if (check) endsChecks.set(store, check);
  else endsChecks.delete(store);
}

export interface ApplyOptions {
  /** Default: `'api'`. */
  origin?: ChangeOrigin;
  /** Default: `false`. */
  transient?: boolean;
  /**
   * Veto-Hook (FL-15): bekommt die Changes inklusive Kaskade und liefert die zu uebernehmenden.
   * Wird auch fuer `origin: 'history'`/`'remote'` aufgerufen; der Aufrufer entscheidet, ob er es uebergibt.
   */
  filterChanges?: (changes: FlowChange[]) => FlowChange[];
  /** Wird nach dem Anwenden mit dem tatsaechlich angewendeten ChangeSet aufgerufen (typisch `emit('changes')`). */
  emit?: (set: ChangeSet) => void;
}

/** Kehrt einen Change um (Undo). `prev` bleibt dabei erhalten. */
export function invertChange(c: FlowChange): FlowChange {
  switch (c.type) {
    case 'node.add':
      return { type: 'node.remove', id: c.node.id, prev: c.node };
    case 'node.remove':
      return { type: 'node.add', node: c.prev };
    case 'node.update':
      return { type: 'node.update', id: c.id, patch: c.prev, prev: c.patch };
    case 'edge.add':
      return { type: 'edge.remove', id: c.edge.id, prev: c.edge };
    case 'edge.remove':
      return { type: 'edge.add', edge: c.prev };
    case 'edge.update':
      return { type: 'edge.update', id: c.id, patch: c.prev, prev: c.patch };
  }
}

/** Kehrt eine ganze Liste um: Reihenfolge rueckwaerts, jeder Change invertiert. */
export function invertChanges(changes: readonly FlowChange[]): FlowChange[] {
  return changes.map(invertChange).reverse();
}

const NODE_KEYS = [
  'type',
  'position',
  'data',
  'width',
  'height',
  'zIndex',
  'draggable',
  'deletable',
  'connectable',
  'layout',
  'parentId',
  'hidden',
  'extent',
] as const;
const EDGE_KEYS = [
  'type',
  'label',
  'animated',
  'markerEnd',
  'data',
  'reconnectable',
  'hidden',
] as const;
const END_KEYS = ['source', 'sourceHandle', 'target', 'targetHandle'] as const;

function indexEdge(store: Store, e: { id: string; source: string; target: string }): void {
  for (const nid of [e.source, e.target]) {
    let set = store.edgesByNode.get(nid);
    if (!set) {
      set = new Set();
      store.edgesByNode.set(nid, set);
    }
    set.add(e.id);
  }
}

function unindexEdge(store: Store, e: { id: string; source: string; target: string }): void {
  for (const nid of [e.source, e.target]) {
    const set = store.edgesByNode.get(nid);
    if (!set) continue;
    set.delete(e.id);
    if (set.size === 0) store.edgesByNode.delete(nid);
  }
}

/**
 * Ergaenzt fehlende `edge.remove` vor jedem `node.remove` (Kaskade) und loescht `parentId` der Nodes, deren Eltern
 * entfernt werden und die selbst bleiben (FL-95, `node.update`; Undo stellt es mit dem Eltern-Node wieder her).
 */
function expandCascade(store: Store, changes: FlowChange[]): FlowChange[] {
  const removedEdges = new Set<string>();
  const removedNodes = new Set<string>();
  for (const c of changes) {
    if (c.type === 'edge.remove') removedEdges.add(c.id);
    else if (c.type === 'node.remove') removedNodes.add(c.id);
  }
  // Ein Durchlauf ueber die Nodes, nur wenn etwas entfernt wird: Kinder je entferntem Eltern-Node.
  const orphans = new Map<string, string[]>();
  if (removedNodes.size > 0) {
    for (const [id, s] of store.nodes) {
      const p = s.parentId;
      if (!p || !removedNodes.has(p) || removedNodes.has(id)) continue;
      const list = orphans.get(p);
      if (list) list.push(id);
      else orphans.set(p, [id]);
    }
  }
  // Enden, die ein frueheres `edge.update` derselben Liste umhaengt (Undo von „Einfuegen auf einer Edge“: die Edge
  // geht erst zurueck, dann faellt der Node). Ohne das wuerde die Kaskade nach dem Stand vor der Liste loeschen.
  const moved = new Map<string, { source: string; target: string }>();
  const out: FlowChange[] = [];
  for (const c of changes) {
    if (c.type === 'edge.update' && (c.patch.source || c.patch.target)) {
      const es = store.edges.get(c.id);
      const cur = moved.get(c.id) ?? (es ? es.ends.peek() : undefined);
      if (cur)
        moved.set(c.id, {
          source: c.patch.source || cur.source,
          target: c.patch.target || cur.target,
        });
    } else if (c.type === 'node.remove') {
      for (const kid of orphans.get(c.id) ?? []) {
        out.push({ type: 'node.update', id: kid, patch: { parentId: undefined }, prev: {} });
      }
      const ids = new Set(store.edgesByNode.get(c.id) ?? []);
      for (const [eid, ends] of moved)
        if (ends.source === c.id || ends.target === c.id) ids.add(eid);
      for (const eid of ids) {
        const es = store.edges.get(eid);
        const ends = moved.get(eid);
        if (ends && ends.source !== c.id && ends.target !== c.id) continue;
        if (es && !removedEdges.has(eid)) {
          removedEdges.add(eid);
          out.push({ type: 'edge.remove', id: eid, prev: readEdge(es) });
        }
      }
    }
    out.push(c);
  }
  return out;
}

function applyNodeUpdate(store: Store, id: string, patch: NodePatch): FlowChange | null {
  const s = store.nodes.get(id);
  if (!s) return null;
  const prev: NodePatch = {};
  const has = (k: keyof NodePatch) => Object.hasOwn(patch, k);

  // prev aus dem aktuellen Zustand
  const cur = readNode(s);
  const curFull = {
    ...cur,
    draggable: s.flags.peek().draggable,
    deletable: s.flags.peek().deletable,
    connectable: s.flags.peek().connectable,
    zIndex: s.zIndex.peek(),
    hidden: s.hidden.peek(),
  };
  for (const k of NODE_KEYS) {
    if (has(k)) (prev as Record<string, unknown>)[k] = curFull[k];
  }

  batch(() => {
    if (has('type') && patch.type !== undefined) s.type = patch.type;
    if (has('position') && patch.position) s.position.value = { ...patch.position };
    if (has('data')) s.data.value = patch.data;
    if (has('width') || has('height')) {
      const size = s.size.peek();
      const w = has('width') ? patch.width : size?.width;
      const h = has('height') ? patch.height : size?.height;
      s.size.value =
        typeof w === 'number' && typeof h === 'number' ? { width: w, height: h } : null;
    }
    if (has('zIndex')) s.zIndex.value = patch.zIndex ?? 0;
    if (has('hidden')) s.hidden.value = patch.hidden === true;
    if (has('extent')) {
      if (patch.extent === 'parent') s.extent = 'parent';
      else delete s.extent;
    }
    if (has('layout')) {
      if (patch.layout) s.layout = { ...patch.layout };
      else delete s.layout;
    }
    if (has('parentId')) {
      if (patch.parentId) s.parentId = patch.parentId;
      else delete s.parentId;
    }
    if (has('draggable') || has('deletable') || has('connectable')) {
      const f = s.flags.peek();
      s.flags.value = {
        draggable: has('draggable') ? patch.draggable !== false : f.draggable,
        deletable: has('deletable') ? patch.deletable !== false : f.deletable,
        connectable: has('connectable') ? patch.connectable !== false : f.connectable,
      };
    }
  });
  return { type: 'node.update', id, patch: { ...patch }, prev };
}

function applyEdgeUpdate(
  store: Store,
  id: string,
  patch: EdgePatch,
  check: EdgeEndsCheck | undefined,
): FlowChange | null {
  const s = store.edges.get(id);
  if (!s) return null;
  const cur = s.props.peek();
  const curEnds = s.ends.peek();
  const prev: EdgePatch = {};
  const applied: EdgePatch = { ...patch };

  // Endpunkte: nur nicht-leere Strings zaehlen (andere Werte fallen aus dem Patch);
  // ungueltige Enden verwerfen den ganzen Change.
  const nextEnds: Connection = { ...curEnds };
  let moved = false;
  for (const k of END_KEYS) {
    if (!Object.hasOwn(patch, k)) continue;
    const v = patch[k];
    if (typeof v !== 'string' || v === '') {
      delete applied[k];
      continue;
    }
    prev[k] = curEnds[k];
    if (v !== curEnds[k]) {
      nextEnds[k] = v;
      moved = true;
    }
  }
  if (moved) {
    if (!store.nodes.has(nextEnds.source) || !store.nodes.has(nextEnds.target)) return null;
    if (check && !check(nextEnds, id)) return null;
  }

  const next: Record<string, unknown> = { ...cur };
  for (const k of EDGE_KEYS) {
    if (!Object.hasOwn(patch, k)) continue;
    (prev as Record<string, unknown>)[k] = cur[k];
    const v = patch[k];
    if (v === undefined || (k === 'hidden' && !v)) delete next[k];
    else next[k] = v;
  }
  s.props.value = next as typeof cur;
  if (moved) {
    unindexEdge(store, { id, ...curEnds });
    setEdgeEnds(s, nextEnds);
    indexEdge(store, { id, ...nextEnds });
    // Gleicher Inhalt, neues Array: strukturelle Effects (Index, Handle-Markierung, Culling) laufen neu.
    store.edgeIds.value = [...store.edgeIds.peek()];
  }
  return { type: 'edge.update', id, patch: applied, prev };
}

/**
 * Wendet Changes atomar (in einem `batch`) auf den Store an.
 * Ungueltige Changes (unbekannte ID, doppelte ID, Edge auf fehlenden Node) werden uebersprungen.
 * Gibt das tatsaechlich angewendete ChangeSet (mit korrektem `prev`) zurueck, oder `null`, wenn nichts passiert ist.
 */
export function applyChanges(
  store: Store,
  changes: readonly FlowChange[],
  opts: ApplyOptions = {},
): ChangeSet | null {
  let list = expandCascade(store, [...changes]);
  if (opts.filterChanges) list = opts.filterChanges(list);
  const origin = opts.origin ?? 'api';
  const check = origin === 'user' || origin === 'api' ? endsChecks.get(store) : undefined;

  const applied: FlowChange[] = [];

  batch(() => {
    for (const c of list) {
      switch (c.type) {
        case 'node.add': {
          if (store.nodes.has(c.node.id)) break;
          store.nodes.set(c.node.id, createNodeState(c.node));
          store.nodeIds.value = [...store.nodeIds.peek(), c.node.id];
          applied.push({ type: 'node.add', node: structuredCloneSafe(c.node) });
          break;
        }
        case 'node.remove': {
          const s = store.nodes.get(c.id);
          if (!s) break;
          // Sicherheitsnetz: Edges, die erst waehrend des Anwendens entstanden sind.
          for (const eid of [...(store.edgesByNode.get(c.id) ?? [])]) {
            const es = store.edges.get(eid);
            if (es) removeEdge(store, es.id, applied);
          }
          const prev = readNode(s);
          store.nodes.delete(c.id);
          store.edgesByNode.delete(c.id);
          store.nodeIds.value = store.nodeIds.peek().filter((id) => id !== c.id);
          applied.push({ type: 'node.remove', id: c.id, prev });
          break;
        }
        case 'node.update': {
          const a = applyNodeUpdate(store, c.id, c.patch);
          if (a) applied.push(a);
          break;
        }
        case 'edge.add': {
          const e = c.edge;
          if (store.edges.has(e.id) || !store.nodes.has(e.source) || !store.nodes.has(e.target))
            break;
          store.edges.set(e.id, createEdgeState(e, store));
          indexEdge(store, e);
          store.edgeIds.value = [...store.edgeIds.peek(), e.id];
          applied.push({ type: 'edge.add', edge: { ...e, ...edgePropsOf(e) } });
          break;
        }
        case 'edge.remove':
          removeEdge(store, c.id, applied);
          break;
        case 'edge.update': {
          const a = applyEdgeUpdate(store, c.id, c.patch, check);
          if (a) applied.push(a);
          break;
        }
      }
    }
  });

  if (applied.length === 0) return null;
  const set: ChangeSet = {
    changes: applied,
    origin,
    transient: opts.transient ?? false,
  };
  opts.emit?.(set);
  return set;
}

function removeEdge(store: Store, id: string, applied: FlowChange[]): void {
  const s = store.edges.get(id);
  if (!s) return;
  const prev = readEdge(s);
  store.edges.delete(id);
  unindexEdge(store, s);
  store.edgeIds.value = store.edgeIds.peek().filter((e) => e !== id);
  applied.push({ type: 'edge.remove', id, prev });
}

/** Tiefe Kopie fuer das ChangeSet, damit spaetere Mutation durch Aufrufer es nicht veraendert. */
function structuredCloneSafe<T>(v: T): T {
  try {
    return structuredClone(v);
  } catch {
    return v;
  }
}
