/**
 * FlowContext (plan 1.8): gemeinsamer Kontext mit allen Erweiterungspunkten.
 *
 * Die Typen stehen in `types.ts`; hier entsteht die Instanz. Folge-PRs aendern diese Datei nicht,
 * sondern registrieren sich an `ctx.pointer`, `ctx.gestures`, `ctx.keymap`, den Decorator-/Validator-Arrays
 * oder ersetzen Member von `ctx.viewportApi`.
 *
 * Etappe 3 (P38): `ctx.routing` (FL-65) haengt am Store und erreicht so `EdgeType.path`; der Check fuer
 * Endpunkt-Updates (FL-61) nutzt `checkConnection` aus `interaction/connect.ts` (dieselben Regeln wie beim Verbinden).
 * Overlay-Griffe fuer Reconnect (P39) brauchen keinen eigenen Punkt: `layers.overlay` und `store.connection` genuegen.
 * Dokumenttausch fuer Subflows (P42) laeuft ueber `flow.fromJSON`: ein ChangeSet, Plugins und Kontext bleiben
 * installiert, Node-/Edge-States und ihre Elemente werden neu aufgebaut, der Viewport kommt aus dem JSON, `history`
 * leert sich. Ein eigener Hook ist dafuer nicht noetig.
 */

import { batch, computed, effect, signal, untracked } from '@preact/signals-core';
import { type Emitter, emitSingles } from './events.ts';
import { fitViewport } from './geometry/bounds.ts';
import { clampZoom, zoomAt } from './geometry/coords.ts';
import { createSpatialIndex } from './geometry/spatial.ts';
import { CORE, localeOf, translator } from './i18n.ts';
import { checkConnection } from './interaction/connect.ts';
import type { Registry } from './registry.ts';
import { setEdgeEndsCheck } from './store/changes.ts';
import { nodeRectOf, resolveEstimate } from './store/spatial.ts';
import { edgeHidden, nodeHidden, setRoutingContext } from './store/store.ts';
import type {
  ChangeSet,
  CullingApi,
  Flow,
  FlowContext,
  FlowEventMap,
  FlowLayers,
  FlowOptions,
  KeyHandler,
  PointerApi,
  Rect,
  RoutingContext,
  Store,
  ViewportApi,
  Visibility,
} from './types.ts';

export interface ContextDeps {
  store: Store;
  flow: Flow;
  options: Readonly<FlowOptions>;
  layers: FlowLayers;
  emitter: Emitter<FlowEventMap>;
  pointer: PointerApi;
  measureNode: (id: string) => void;
  /** Registry der Node- und Edge-Typen (`ctx.nodeType`, `ctx.edgeType`); fehlt sie, liefern beide `undefined`. */
  registry?: Registry;
}

// Interaktiver Label-Inhalt (FL-104): Enter/Leertaste/Entf gehoeren dem Element, nicht der Keymap.
const FORM = 'input, textarea, select, [contenteditable], .flowit-edge-label-interactive';

/** Normalisiert ein KeyboardEvent zu `Mod+Alt+Shift+<key>` (Einzelbuchstaben klein). */
export function keyOf(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): string {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'Mod+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${k}`;
}

/** Zeigt, ob der Tastaturfokus in einem Eingabeelement liegt (dann laufen keine Keymap-Handler). */
export const inFormField = (t: EventTarget | null): boolean =>
  t instanceof Element && t.closest(FORM) !== null;

/** `ctx.visibility` (FL-106): Gruende je Menge, `store.veiled` ist ihre Vereinigung. */
function createVisibility(store: Store): Visibility {
  const reasons = new Map<string, { ids: Set<string>; proxy?: string }>();
  const publish = () => {
    const all = new Set<string>();
    const map = new Map<string, string>();
    for (const r of reasons.values())
      for (const id of r.ids) {
        all.add(id);
        if (r.proxy && r.proxy !== id) map.set(id, r.proxy);
      }
    batch(() => {
      store.veiled.value = all;
      if (map.size > 0 || store.redirects.peek().size > 0) store.redirects.value = map;
    });
  };
  return {
    hide(reason, ids, opts) {
      reasons.set(reason, { ids: new Set(ids), ...(opts?.proxy ? { proxy: opts.proxy } : {}) });
      publish();
    },
    show(reason) {
      if (reasons.delete(reason)) publish();
    },
    isHidden: (id, kind) =>
      untracked(() =>
        kind === 'edge' || (!kind && !store.nodes.has(id))
          ? edgeHidden(store, id)
          : nodeHidden(store, id),
      ),
  };
}

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

type MountCb = (id: string, el: HTMLElement) => void;

/**
 * Culling-Stub (P22): Indizes werden gepflegt (`syncIndex` in flow.ts), `active` ist `false`, `mounted` = alle
 * Nodes, `pin` merkt nur, `suppress` ohne Wirkung. P23 ersetzt die Member in `render/culling.ts`.
 */
function stubCulling(store: Store, options: Readonly<FlowOptions>): CullingApi {
  const estimate = resolveEstimate(options.estimatedNodeSize);
  const mountCbs = new Set<MountCb>();
  const unmountCbs = new Set<MountCb>();
  const pins = new Map<string, number>();
  const on = (set: Set<MountCb>, cb: MountCb) => {
    set.add(cb);
    return () => void set.delete(cb);
  };
  const fire = (set: Set<MountCb>, id: string, el: HTMLElement) => {
    for (const cb of [...set]) {
      try {
        cb(id, el);
      } catch (err) {
        console.error('[flowit] Fehler in culling.onMount/onUnmount', err);
      }
    }
  };
  return {
    nodes: createSpatialIndex(),
    edges: createSpatialIndex(),
    nodeRect: (id) => nodeRectOf(store, estimate, id),
    active: signal(false),
    mounted: computed<ReadonlySet<string>>(() => new Set(store.nodeIds.value)),
    suppress: signal(false),
    pin(id) {
      pins.set(id, (pins.get(id) ?? 0) + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        const n = (pins.get(id) ?? 1) - 1;
        if (n <= 0) pins.delete(id);
        else pins.set(id, n);
      };
    },
    onMount: (cb) => on(mountCbs, cb),
    onUnmount: (cb) => on(unmountCbs, cb),
    emitMount: (id, el) => fire(mountCbs, id, el),
    emitUnmount: (id, el) => fire(unmountCbs, id, el),
  };
}

/** Default-Viewport-Operationen: synchron, ohne Animation. P5 ersetzt Member. */
function defaultViewportApi(ctx: () => FlowContext): ViewportApi {
  const size = () => ({
    width: ctx().layers.root.clientWidth,
    height: ctx().layers.root.clientHeight,
  });
  const limits = () => {
    const o = ctx().options;
    return { min: o.minZoom ?? 0.1, max: o.maxZoom ?? 4 };
  };
  const api: ViewportApi = {
    setViewport(v, _opts) {
      const c = ctx();
      const { min, max } = limits();
      c.store.viewport.value = { x: v.x, y: v.y, zoom: clampZoom(v.zoom, min, max) };
      const vp = c.store.viewport.peek();
      c.emit('viewportchange', vp);
      c.emit('viewportchangeend', vp);
    },
    zoomTo(z) {
      const c = ctx();
      const { min, max } = limits();
      const s = size();
      api.setViewport(
        zoomAt(c.store.viewport.peek(), z, { x: s.width / 2, y: s.height / 2 }, min, max),
      );
    },
    zoomIn() {
      api.zoomTo(ctx().store.viewport.peek().zoom * 1.2);
    },
    zoomOut() {
      api.zoomTo(ctx().store.viewport.peek().zoom / 1.2);
    },
    fitView(opts = {}) {
      const c = ctx();
      const ids = opts.nodes ? new Set(opts.nodes) : null;
      // Rechtecke aus dem Store (FL-35): ungemessene Nodes zaehlen mit der Schaetzung.
      let bounds: Rect | null = null;
      for (const id of c.store.nodeIds.peek()) {
        if (ids && !ids.has(id)) continue;
        if (c.visibility.isHidden(id, 'node')) continue;
        const r = c.culling.nodeRect(id);
        if (!r) continue;
        bounds = bounds ? union(bounds, r) : r;
      }
      const s = size();
      if (!bounds || s.width === 0 || s.height === 0) return;
      const { min, max } = limits();
      api.setViewport(fitViewport(bounds, s, { minZoom: min, maxZoom: max, ...opts }), opts);
    },
    ensureVisible(id, opts = {}) {
      const c = ctx();
      const r = c.culling.nodeRect(id);
      if (!r) return;
      // Der Node-Layer ist bei aktivem Culling (P23) ueber `culling.pin` bzw. den Sichtbereich zu mounten.
      const s = size();
      const vp = c.store.viewport.peek();
      const pad = opts.padding ?? 24;
      // Minimaler Pan je Achse in Screen-Pixeln; passt der Node nicht hinein, bleibt seine linke/obere Kante sichtbar.
      const pan = (pos: number, len: number, view: number): number => {
        if (pos < pad) return pad - pos;
        if (pos + len > view - pad) return Math.max(view - pad - (pos + len), pad - pos);
        return 0;
      };
      const dx = pan(vp.x + r.x * vp.zoom, r.width * vp.zoom, s.width);
      const dy = pan(vp.y + r.y * vp.zoom, r.height * vp.zoom, s.height);
      if (dx !== 0 || dy !== 0)
        api.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }, opts);
      if (opts.focus) focusNode(c, id);
    },
  };
  return api;
}

/**
 * Fokussiert einen Node. Ist er (Culling, P24) noch nicht gemountet, wird er gepinnt, bis der Node-Layer ihn zeigt;
 * danach haelt der Fokus-Pin des Cullings ihn.
 */
function focusNode(c: FlowContext, id: string): void {
  const tryFocus = (): boolean => {
    const el = c.layers.nodes.querySelector<HTMLElement>(
      `.flowit-node[data-id="${CSS.escape(id)}"]`,
    );
    if (!el || el.hidden) return false;
    el.focus({ preventScroll: true });
    return true;
  };
  if (tryFocus() || !c.store.nodes.has(id)) return;
  const unpin = c.culling.pin(id);
  let stop = (): void => {};
  const done = (): void => {
    clearTimeout(timer);
    stop();
    unpin();
  };
  const timer = setTimeout(done, 2000);
  stop = effect(() => {
    if (!c.culling.mounted.value.has(id)) return;
    untracked(() => {
      if (tryFocus()) queueMicrotask(done);
    });
  });
}

/** Routing-Kontext (FL-65) ueber den Spatial Index; liest `ctx.culling` spaet, weil P23 dessen Member ersetzt. */
function createRouting(ctx: () => FlowContext): RoutingContext {
  return {
    obstacles(area) {
      const idx = ctx().culling.nodes;
      return idx.query(area).flatMap((id) => {
        const rect = idx.get(id);
        return rect ? [{ id, rect }] : [];
      });
    },
    nodeRect: (id) => ctx().culling.nodeRect(id) ?? undefined,
  };
}

export interface ContextHandle {
  ctx: FlowContext;
  /** Entfernt Listener des Kontexts (Keymap). */
  destroy(): void;
}

export function createContext(deps: ContextDeps): ContextHandle {
  const { layers, emitter } = deps;
  const keymap = new Map<string, KeyHandler[]>();
  let lastAnnounce = '';
  let ready = false;
  const locale = localeOf(layers.root, deps.options.locale);
  const t = translator(CORE, { locale, messages: deps.options.messages });
  const registry = deps.registry;

  const ctx: FlowContext = {
    store: deps.store,
    flow: deps.flow,
    options: deps.options,
    layers,
    emit(name, payload) {
      emitter.emit(name, payload);
      // Einzel-Events (P35) folgen auf `changes`, egal wer es ausloest (API, Drag, Resizer, History).
      if (name === 'changes') emitSingles(emitter.emit, deps.flow, payload as ChangeSet);
      else if (name === 'rendered' && !ready) {
        ready = true;
        emitter.emit('ready', payload as FlowEventMap['rendered']);
      }
    },
    collect: (name, payload) => emitter.collect(name, payload),
    hasListeners: (name) => emitter.has(name),
    gestures: {
      register: (g) =>
        deps.pointer.register({
          id: g.id,
          priority: g.priority,
          targets: ['pane'],
          start: (e) => g.start(e),
        }),
    },
    dragModifiers: [],
    dragExpanders: [],
    culling: stubCulling(deps.store, deps.options),
    connectionValidators: [],
    edgeDecorators: [],
    handleDecorators: [],
    keymap: {
      register(key, handler) {
        const list = keymap.get(key) ?? [];
        list.push(handler);
        keymap.set(key, list);
        return () => {
          const i = list.indexOf(handler);
          if (i >= 0) list.splice(i, 1);
        };
      },
    },
    pointer: deps.pointer,
    viewportApi: defaultViewportApi(() => ctx),
    routing: createRouting(() => ctx),
    nodeType: (name) => registry?.getNodeType(name),
    edgeType: (name) => registry?.getEdgeType(name),
    measureNode: deps.measureNode,
    visibility: createVisibility(deps.store),
    locale,
    t,
    announce(text) {
      // Wiederholte Ansage desselben Texts muss erneut gelesen werden: Zeichen anhaengen.
      lastAnnounce = text === lastAnnounce ? `${text} ` : text;
      layers.live.textContent = lastAnnounce;
    },
  };

  if (!deps.options.ariaLabel) layers.root.setAttribute('aria-label', t('editor'));

  // Store-Haken (Etappe 3): Routing-Kontext fuer `EdgeType.path`, Connect-Regeln fuer Endpunkt-Updates.
  setRoutingContext(deps.store, ctx.routing);
  setEdgeEndsCheck(deps.store, (c, edgeId) => {
    const r = checkConnection(ctx, c, { edgeId });
    // `replace` (replaceOnMax) wuerde andere Edges entfernen; das muss der Aufrufer im selben ChangeSet tun.
    if (r.ok && r.replace.length === 0) return true;
    console.warn(`[flowit] edge.update "${edgeId}" verworfen: ${r.code ?? 'max'}`);
    return false;
  });

  // Keymap-Dispatch: nur bei Fokus im Container und nicht in Eingabeelementen; spaeter registrierte Handler zuerst.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || inFormField(e.target)) return;
    const list = keymap.get(keyOf(e));
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.(e, ctx)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
  };
  layers.root.addEventListener('keydown', onKeyDown);

  return {
    ctx,
    destroy() {
      layers.root.removeEventListener('keydown', onKeyDown);
      setEdgeEndsCheck(deps.store, undefined);
      setRoutingContext(deps.store, undefined);
      keymap.clear();
    },
  };
}
