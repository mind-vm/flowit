/**
 * Viewport-Culling (FL-31, FL-34): bestimmt je Frame, welche Nodes und Edges im DOM stehen, und ersetzt die Member
 * des Stubs in `ctx.culling` (P22).
 *
 * - `computeVisible` ist pur (Index, Sichtbereich, Ueberhang, Pins, bisheriger Zustand -> `show`/`hide`).
 * - Der Controller plant je rAF nach Viewport-, Struktur-, Selektions- oder Indexaenderung; hoechstens
 *   `mountsPerFrame` neue Nodes und Edges je Frame (das ist zugleich der gestueckelte Erstaufbau).
 * - Ohne wirksames Culling (`false`, oder `'auto'` unter der Schwelle) bleibt der Aufbau synchron wie bisher
 *   (ab 500 Nodes in Stuecken).
 * - Nie gecullt: selektierte, fokussierte, gezogene, per `pin()` gepinnte Nodes und der Start einer Verbindung.
 * - Verborgene Nodes und Edges (FL-106) werden nie gezeigt, auch nicht als Pin; gezeigte werden versteckt.
 */

import { computed, effect, signal, untracked } from '@preact/signals-core';
import { edgeHidden, nodeHidden } from '../store/store.ts';
import type { CullingApi, CullingOptions, FlowContext, Rect, SpatialIndex, XY } from '../types.ts';

export const DEFAULT_THRESHOLD = 1000;
export const DEFAULT_OVERSCAN = 0.1;
export const DEFAULT_MAX_HIDDEN = 3000;
export const DEFAULT_MOUNTS_PER_FRAME = 150;
/** Bis zu dieser Node-Zahl baut der Editor ohne Culling synchron auf. */
export const SYNC_LIMIT = 500;

/** Was der Node-Layer fuer das Culling koennen muss. */
export interface NodePort {
  /** Erzeugt oder zeigt Nodes (frisch erzeugte werden einmal gemessen). */
  show(ids: readonly string[]): void;
  /** Versteckt Nodes (`hidden`, ResizeObserver ab); Element und Zustand bleiben. */
  hide(ids: readonly string[]): void;
  /** Baut die aeltesten versteckten Nodes ab, bis hoechstens `max` uebrig sind. */
  trim(max: number): void;
}
/** Was der Edge-Layer koennen muss. */
export interface EdgePort {
  add(ids: readonly string[]): void;
  remove(ids: readonly string[]): void;
}

export interface Culling {
  attach(nodes: NodePort, edges: EdgePort): void;
  destroy(): void;
}

export interface ComputeVisibleInput {
  index: Pick<SpatialIndex, 'query' | 'get'>;
  /** Sichtbereich in Flow-Koordinaten. */
  view: Rect;
  /** Ueberhang je Seite als Anteil des Sichtbereichs. */
  overscan: number;
  /** Nie verstecken, immer zeigen. */
  pins?: ReadonlySet<string>;
  /** Aktuell gezeigte IDs. */
  prev: ReadonlySet<string>;
}

const grow = (r: Rect, f: number): Rect => ({
  x: r.x - r.width * f,
  y: r.y - r.height * f,
  width: r.width * (1 + 2 * f),
  height: r.height * (1 + 2 * f),
});

const hit = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Zeigen: alles im Sichtbereich plus Ueberhang, das noch nicht gezeigt ist (naechste zur Mitte zuerst).
 * Verstecken: Gezeigtes, das ausserhalb des doppelten Ueberhangs liegt (Hysterese) und kein Pin ist.
 */
export function computeVisible(i: ComputeVisibleInput): { show: string[]; hide: string[] } {
  const pins = i.pins;
  const cx = i.view.x + i.view.width / 2;
  const cy = i.view.y + i.view.height / 2;
  const scored: { id: string; d: number }[] = [];
  const seen = new Set<string>();
  const add = (id: string): void => {
    if (i.prev.has(id) || seen.has(id)) return;
    seen.add(id);
    const r = i.index.get(id);
    scored.push({ id, d: r ? (r.x + r.width / 2 - cx) ** 2 + (r.y + r.height / 2 - cy) ** 2 : 0 });
  };
  if (i.view.width > 0 && i.view.height > 0) {
    for (const id of i.index.query(grow(i.view, i.overscan))) add(id);
  }
  if (pins) for (const id of pins) add(id);
  scored.sort((a, b) => a.d - b.d);

  const keep = grow(i.view, i.overscan * 2);
  const hide: string[] = [];
  for (const id of i.prev) {
    if (pins?.has(id)) continue;
    const r = i.index.get(id);
    if (!r || !hit(r, keep)) hide.push(id);
  }
  return { show: scored.map((s) => s.id), hide };
}

/** Endpunkt-Nodes der Edges `edgeIds` (je Edge Quelle und Ziel), ohne Doppelte. */
export function endpointNodes(
  edgeIds: Iterable<string>,
  ends: (edgeId: string) => readonly [string, string] | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const id of edgeIds) {
    const e = ends(id);
    if (e) {
      out.add(e[0]);
      out.add(e[1]);
    }
  }
  return out;
}

type Mode = 'auto' | 'on' | 'off';
interface Config {
  mode: Mode;
  threshold: number;
  overscan: number;
  maxHidden: number;
  mountsPerFrame: number;
}

function resolveConfig(o: boolean | 'auto' | CullingOptions | undefined): Config {
  const base = {
    threshold: DEFAULT_THRESHOLD,
    overscan: DEFAULT_OVERSCAN,
    maxHidden: DEFAULT_MAX_HIDDEN,
    mountsPerFrame: DEFAULT_MOUNTS_PER_FRAME,
  };
  if (o === false) return { mode: 'off', ...base };
  if (o === true) return { mode: 'on', ...base };
  if (o && typeof o === 'object') {
    return {
      mode: 'auto',
      threshold: o.threshold ?? base.threshold,
      overscan: Math.max(0, o.overscan ?? base.overscan),
      maxHidden: Math.max(0, o.maxHidden ?? base.maxHidden),
      mountsPerFrame: Math.max(1, o.mountsPerFrame ?? base.mountsPerFrame),
    };
  }
  return { mode: 'auto', ...base };
}

type Writable<T> = { -readonly [K in keyof T]: T[K] };

/** Hinter dem Index-Objekt: jede Aenderung plant einen Culling-Durchlauf. */
function watched(inner: SpatialIndex, onChange: () => void): SpatialIndex {
  return {
    set(id, r) {
      inner.set(id, r);
      onChange();
    },
    remove(id) {
      inner.remove(id);
      onChange();
    },
    get: (id) => inner.get(id),
    query: (r, out) => inner.query(r, out),
    get size() {
      return inner.size;
    },
  };
}

export function mountCulling(ctx: FlowContext): Culling {
  const { store, layers } = ctx;
  const cfg = resolveConfig(ctx.options.culling);
  const api = ctx.culling as Writable<CullingApi>;
  const active = signal(cfg.mode === 'on');
  const mounted = signal<ReadonlySet<string>>(new Set());
  const pins = new Map<string, number>();
  const shownNodes = new Set<string>();
  const shownEdges = new Set<string>();
  // Zustandsobjekt je angezeigter ID: Remove+Add derselben ID (z. B. `fromJSON`) ersetzt den State; die ID
  // gilt dann als nicht mehr angezeigt, damit die Layer das Element neu anlegen.
  const seenNodeStates = new Map<string, unknown>();
  const seenEdgeStates = new Map<string, unknown>();
  const trackStates = (): void => {
    for (const id of shownNodes)
      if (!seenNodeStates.has(id)) seenNodeStates.set(id, store.nodes.get(id));
    for (const id of shownEdges)
      if (!seenEdgeStates.has(id)) seenEdgeStates.set(id, store.edges.get(id));
  };
  const dropReplaced = (): void => {
    for (const [id, st] of seenNodeStates)
      if (!shownNodes.has(id)) seenNodeStates.delete(id);
      else if (store.nodes.get(id) !== st) {
        shownNodes.delete(id);
        seenNodeStates.delete(id);
      }
    for (const [id, st] of seenEdgeStates)
      if (!shownEdges.has(id)) seenEdgeStates.delete(id);
      else if (store.edges.get(id) !== st) {
        shownEdges.delete(id);
        seenEdgeStates.delete(id);
      }
  };
  let nodes: NodePort | null = null;
  let edges: EdgePort | null = null;
  let raf = 0;
  let dirty = false;
  let emitted = false;
  let focusId: string | null = null;
  let focusEdgeId: string | null = null;
  let destroyed = false;

  const nodesIdx = api.nodes;
  const edgesIdx = api.edges;

  const schedule = (): void => {
    dirty = true;
    if (raf || destroyed || typeof requestAnimationFrame === 'undefined') return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (dirty) run();
    });
  };

  api.nodes = watched(nodesIdx, schedule);
  api.edges = watched(edgesIdx, schedule);
  api.active = active;
  api.mounted = mounted;
  api.pin = (id) => {
    pins.set(id, (pins.get(id) ?? 0) + 1);
    schedule();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = (pins.get(id) ?? 1) - 1;
      if (n <= 0) pins.delete(id);
      else pins.set(id, n);
      schedule();
    };
  };

  const isActive = (total: number): boolean =>
    cfg.mode === 'on' || (cfg.mode === 'auto' && total >= cfg.threshold);

  const edgeEnds = (id: string): readonly [string, string] | undefined => {
    const e = store.edges.get(id);
    return e ? [e.source, e.target] : undefined;
  };

  const viewRect = (): Rect => {
    const vp = store.viewport.peek();
    const z = vp.zoom || 1;
    return {
      x: -vp.x / z,
      y: -vp.y / z,
      width: layers.root.clientWidth / z,
      height: layers.root.clientHeight / z,
    };
  };

  const hiddenN = (id: string) => untracked(() => nodeHidden(store, id));
  const hiddenE = (id: string) => untracked(() => edgeHidden(store, id));
  const pinnedNodes = (): Set<string> => {
    const out = new Set<string>(store.selectedNodeIds.peek());
    for (const id of pins.keys()) out.add(id);
    if (focusId) out.add(focusId);
    const c = store.connection.peek();
    if (c) out.add(c.from.nodeId);
    for (const id of out) if (hiddenN(id)) out.delete(id);
    return out;
  };

  const publish = (): void => {
    const cur = mounted.peek();
    if (cur.size === shownNodes.size) {
      let same = true;
      for (const id of shownNodes)
        if (!cur.has(id)) {
          same = false;
          break;
        }
      if (same) return;
    }
    mounted.value = new Set(shownNodes);
  };

  const finish = (pending: boolean): void => {
    trackStates();
    publish();
    if (pending) {
      schedule();
      return;
    }
    if (!emitted) {
      emitted = true;
      // Per Microtask: Listener, die direkt nach `createFlow` haengen, sehen auch den synchronen Aufbau.
      queueMicrotask(() => {
        if (destroyed) return;
        ctx.emit('rendered', { mounted: shownNodes.size, total: store.nodeIds.peek().length });
      });
    }
  };

  function run(): void {
    dirty = false;
    if (!nodes || !edges || destroyed) return;
    const ids = store.nodeIds.peek();
    const act = isActive(ids.length);
    if (active.peek() !== act) active.value = act;
    const per = cfg.mountsPerFrame;

    if (!act) {
      // Altverhalten: alles gemountet. Bis SYNC_LIMIT Nodes in einem Zug, sonst gestueckelt.
      const budget = ids.length <= SYNC_LIMIT ? Number.POSITIVE_INFINITY : per;
      const missing: string[] = [];
      const gone: string[] = [];
      let open = 0;
      for (const id of ids) {
        if (hiddenN(id)) {
          if (shownNodes.has(id)) gone.push(id);
          continue;
        }
        if (shownNodes.has(id)) continue;
        if (missing.length >= budget) {
          open++;
          continue;
        }
        missing.push(id);
      }
      for (const id of gone) shownNodes.delete(id);
      for (const id of missing) shownNodes.add(id);
      nodes.hide(gone);
      nodes.show(missing);
      const eGone: string[] = [];
      const eMissing: string[] = [];
      for (const id of store.edgeIds.peek()) {
        if (hiddenE(id)) {
          if (shownEdges.has(id)) eGone.push(id);
        } else if (!shownEdges.has(id)) eMissing.push(id);
      }
      for (const id of eGone) shownEdges.delete(id);
      for (const id of eMissing) shownEdges.add(id);
      edges.remove(eGone);
      edges.add(eMissing);
      finish(open > 0);
      return;
    }

    const dragging = store.interaction.peek() === 'drag';
    const pinN = pinnedNodes();
    let pending = false;

    if (api.suppress.peek()) {
      // LOD `far`: nur Pins, keine Edges.
      const hide = [...shownNodes].filter((id) => !pinN.has(id));
      const show = [...pinN].filter((id) => !shownNodes.has(id) && store.nodes.has(id));
      for (const id of hide) shownNodes.delete(id);
      for (const id of show) shownNodes.add(id);
      nodes.hide(hide);
      nodes.show(show);
      nodes.trim(cfg.maxHidden);
      edges.remove([...shownEdges]);
      shownEdges.clear();
      finish(false);
      return;
    }

    const view = viewRect();
    const ev = computeVisible({
      index: edgesIdx,
      view,
      overscan: cfg.overscan,
      pins: new Set(
        [...store.selectedEdgeIds.peek(), ...(focusEdgeId ? [focusEdgeId] : [])].filter(
          (id) => !hiddenE(id),
        ),
      ),
      prev: shownEdges,
    });
    const eHide = dragging ? [] : ev.hide;
    const eShow = ev.show.filter((id) => store.edges.has(id) && !hiddenE(id));
    if (eShow.length > per) pending = true;
    const eAdd = eShow.slice(0, per);
    for (const id of eHide) shownEdges.delete(id);
    for (const id of eAdd) shownEdges.add(id);

    const required = endpointNodes(shownEdges, edgeEnds);
    const nv = computeVisible({
      index: nodesIdx,
      view,
      overscan: cfg.overscan,
      pins: pinN,
      prev: shownNodes,
    });
    const want = nv.show.filter((id) => store.nodes.has(id));
    const seen = new Set(want);
    for (const id of required) {
      if (!shownNodes.has(id) && !seen.has(id) && store.nodes.has(id) && !hiddenN(id)) {
        want.push(id);
        seen.add(id);
      }
    }
    if (want.length > per) pending = true;
    const nShow = want.slice(0, per);
    const nHide = dragging ? [] : nv.hide.filter((id) => !required.has(id));
    for (const id of nHide) shownNodes.delete(id);
    for (const id of nShow) shownNodes.add(id);

    nodes.hide(nHide);
    // Nodes vor Edges: die Edges finden beim Anlegen gemessene Handles.
    nodes.show(nShow);
    edges.remove(eHide);
    edges.add(eAdd);
    if (nHide.length > 0) nodes.trim(cfg.maxHidden);
    finish(pending);
  }

  // --- Ausloeser --------------------------------------------------------------------------------------------
  const stops: (() => void)[] = [];
  const connFrom = computed(() => store.connection.value?.from.nodeId ?? null);
  stops.push(
    effect(() => {
      store.viewport.value;
      store.selectedNodeIds.value;
      store.selectedEdgeIds.value;
      store.interaction.value;
      connFrom.value;
      api.suppress.value;
      untracked(schedule);
    }),
    effect(() => {
      const nIds = store.nodeIds.value;
      store.edgeIds.value;
      untracked(() => {
        const act = isActive(nIds.length);
        if (active.peek() !== act) active.value = act;
        // Entfernte Nodes/Edges aus dem eigenen Zustand nehmen (die Layer bauen sie selbst ab).
        for (const id of shownNodes) if (!store.nodes.has(id)) shownNodes.delete(id);
        for (const id of shownEdges) if (!store.edges.has(id)) shownEdges.delete(id);
        dropReplaced();
        // Synchroner Aufbau wie bisher, solange Culling nicht wirkt und der Flow klein ist.
        if (!act && nIds.length <= SYNC_LIMIT && nodes) run();
        else schedule();
      });
    }),
  );

  const onFocusIn = (e: FocusEvent): void => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('.flowit-node');
    const id = el?.dataset.id ?? null;
    if (id !== focusId) {
      focusId = id;
      schedule();
    }
  };
  const onFocusOut = (e: FocusEvent): void => {
    const to = (e.relatedTarget as Element | null)?.closest?.('.flowit-node');
    if (!to && focusId !== null) {
      focusId = null;
      schedule();
    }
  };
  // Fokus in einer Edge (Gruppe oder Label, z. B. Eingabe im Label): die Edge bleibt gemountet.
  const edgeOf = (t: EventTarget | null): string | null =>
    (t as Element | null)
      ?.closest?.<Element>('.flowit-edge, .flowit-edge-label')
      ?.getAttribute('data-id') ?? null;
  const onEdgeFocusIn = (e: FocusEvent): void => {
    const id = edgeOf(e.target);
    if (id !== focusEdgeId) {
      focusEdgeId = id;
      schedule();
    }
  };
  const onEdgeFocusOut = (e: FocusEvent): void => {
    if (edgeOf(e.relatedTarget) === null && focusEdgeId !== null) {
      focusEdgeId = null;
      schedule();
    }
  };
  layers.nodes.addEventListener('focusin', onFocusIn);
  layers.nodes.addEventListener('focusout', onFocusOut);
  for (const l of [layers.edges, layers.edgeLabels] as HTMLElement[]) {
    l.addEventListener('focusin', onEdgeFocusIn);
    l.addEventListener('focusout', onEdgeFocusOut);
  }
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => schedule());
  ro?.observe(layers.root);

  return {
    attach(n, e) {
      nodes = n;
      edges = e;
      // Leere oder noch nicht angelegte Flows: `rendered` trotzdem melden, sobald nichts mehr aussteht.
      queueMicrotask(() => {
        if (destroyed || emitted || raf !== 0 || dirty) return;
        run();
      });
      if (store.nodeIds.peek().length > 0) schedule();
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      for (const s of stops) s();
      layers.nodes.removeEventListener('focusin', onFocusIn);
      layers.nodes.removeEventListener('focusout', onFocusOut);
      for (const l of [layers.edges, layers.edgeLabels] as HTMLElement[]) {
        l.removeEventListener('focusin', onEdgeFocusIn);
        l.removeEventListener('focusout', onEdgeFocusOut);
      }
      ro?.disconnect();
    },
  };
}

export type { XY };
