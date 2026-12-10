/**
 * FlowContext (plan 1.8): gemeinsamer Kontext mit allen Erweiterungspunkten.
 *
 * Die Typen stehen in `types.ts`; hier entsteht die Instanz. Folge-PRs aendern diese Datei nicht,
 * sondern registrieren sich an `ctx.pointer`, `ctx.gestures`, `ctx.keymap`, den Decorator-/Validator-Arrays
 * oder ersetzen Member von `ctx.viewportApi`.
 */

import type { Emitter } from './events.ts';
import { fitViewport, nodesBounds } from './geometry/bounds.ts';
import { clampZoom, zoomAt } from './geometry/coords.ts';
import { CORE, localeOf, translator } from './i18n.ts';
import type {
  Flow,
  FlowContext,
  FlowEventMap,
  FlowLayers,
  FlowOptions,
  KeyHandler,
  PointerApi,
  Store,
  ViewportApi,
} from './types.ts';

export interface ContextDeps {
  store: Store;
  flow: Flow;
  options: Readonly<FlowOptions>;
  layers: FlowLayers;
  emitter: Emitter<FlowEventMap>;
  pointer: PointerApi;
  measureNode: (id: string) => void;
}

const FORM = 'input, textarea, select, [contenteditable]';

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
      const nodes = c.flow.getNodes().filter((n) => !ids || ids.has(n.id));
      const bounds = nodesBounds(nodes);
      const s = size();
      if (!bounds || s.width === 0 || s.height === 0) return;
      const { min, max } = limits();
      api.setViewport(fitViewport(bounds, s, { minZoom: min, maxZoom: max, ...opts }), opts);
    },
  };
  return api;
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
  const locale = localeOf(layers.root, deps.options.locale);
  const t = translator(CORE, { locale, messages: deps.options.messages });

  const ctx: FlowContext = {
    store: deps.store,
    flow: deps.flow,
    options: deps.options,
    layers,
    emit: (name, payload) => emitter.emit(name, payload),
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
    measureNode: deps.measureNode,
    locale,
    t,
    announce(text) {
      // Wiederholte Ansage desselben Texts muss erneut gelesen werden: Zeichen anhaengen.
      lastAnnounce = text === lastAnnounce ? `${text} ` : text;
      layers.live.textContent = lastAnnounce;
    },
  };

  if (!deps.options.ariaLabel) layers.root.setAttribute('aria-label', t('editor'));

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
      keymap.clear();
    },
  };
}
