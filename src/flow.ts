/**
 * `createFlow()`: baut DOM, Store, Renderer, Interaktionen und Plugins zusammen (plan 1.3, FL-13).
 *
 * Diese Datei kennt die Folge-Features nicht: Interaktionen sind Module `(ctx) => cleanup` in `interaction/`,
 * Plugins hängen sich an `FlowContext` (context.ts). Folge-PRs ändern `flow.ts` nicht.
 */

import { effect, untracked } from '@preact/signals-core';
import { createContext } from './context.ts';
import { createEmitter } from './events.ts';
import { screenToFlow as toFlow, flowToScreen as toScreen } from './geometry/coords.ts';
import { connect } from './interaction/connect.ts';
import { drag } from './interaction/drag.ts';
import { hover } from './interaction/hover.ts';
import { deleteSelection, keyboard } from './interaction/keyboard.ts';
import { panzoom } from './interaction/panzoom.ts';
import { createPointerArbiter } from './interaction/pointer.ts';
import { select } from './interaction/select.ts';
import { createRegistry } from './registry.ts';
import { mountBackground } from './render/background.ts';
import { mountCulling } from './render/culling.ts';
import { mountEdgeLayer } from './render/edgeLayer.ts';
import { buildLayers } from './render/layers.ts';
import { mountNodeLayer, type NodeLayer } from './render/nodeLayer.ts';
import { mountOverlay } from './render/overlay.ts';
import { applyChanges } from './store/changes.ts';
import { fromJSON, toJSON } from './store/serialize.ts';
import { resolveEstimate, syncIndex } from './store/spatial.ts';
import {
  createStore,
  edgeHidden,
  getEdge,
  getEdges,
  getNode,
  getNodes,
  nodeHidden,
  setSelection as setStoreSelection,
} from './store/store.ts';
import type {
  ChangeOrigin,
  Flow,
  FlowChange,
  FlowEdge,
  FlowEventMap,
  FlowNode,
  FlowOptions,
  FlowPlugin,
  Interaction,
  Selection,
} from './types.ts';

/** Interaktionsmodule in Installationsreihenfolge. P5 bis P7 ersetzen nur ihre Datei. */
const INTERACTIONS: Interaction[] = [panzoom, drag, select, keyboard, connect, hover];

const asArray = <T>(v: T | T[]): T[] => (Array.isArray(v) ? v : [v]);

export function createFlow(container: HTMLElement, options: FlowOptions = {}): Flow {
  const emitter = createEmitter<FlowEventMap>();
  const registry = createRegistry(options);
  const store = createStore({ resolveEdgeType: (n) => registry.edgeType(n) });
  const layers = buildLayers(container, options);
  const pointer = createPointerArbiter(layers);
  const cleanups: (() => void)[] = [];
  const plugins = new Map<string, () => void>();
  let nodeLayer: NodeLayer | null = null;
  let destroyed = false;

  const sel = (): Selection => ({
    nodes: [...store.selectedNodeIds.peek()],
    edges: [...store.selectedEdgeIds.peek()],
  });

  const apply = (changes: FlowChange[], origin: ChangeOrigin = 'api') => {
    applyChanges(store, changes, {
      origin,
      // Veto nur fuer eigene Aenderungen; History/Remote werden nicht gefiltert.
      filterChanges: origin === 'user' || origin === 'api' ? options.filterChanges : undefined,
      emit: (set) => ctx.emit('changes', set),
    });
  };

  const flow: Flow = {
    container,
    getNodes: () => getNodes(store),
    getNode: (id) => getNode(store, id),
    getEdges: () => getEdges(store),
    getEdge: (id) => getEdge(store, id),
    getViewport: () => ({ ...store.viewport.peek() }),
    getSelection: sel,

    addNodes: (n) => apply(asArray<FlowNode>(n).map((node) => ({ type: 'node.add', node }))),
    updateNode: (id, patch) => apply([{ type: 'node.update', id, patch, prev: {} }]),
    updateNodeData(id, patch) {
      const cur = store.nodes.get(id)?.data.peek();
      apply([
        { type: 'node.update', id, patch: { data: { ...(cur as object), ...patch } }, prev: {} },
      ]);
    },
    removeNodes: (ids) =>
      apply(
        ids.flatMap((id): FlowChange[] => {
          const prev = getNode(store, id);
          return prev ? [{ type: 'node.remove', id, prev }] : [];
        }),
      ),
    addEdges: (e) => apply(asArray<FlowEdge>(e).map((edge) => ({ type: 'edge.add', edge }))),
    updateEdge: (id, patch) => apply([{ type: 'edge.update', id, patch, prev: {} }]),
    removeEdges: (ids) =>
      apply(
        ids.flatMap((id): FlowChange[] => {
          const prev = getEdge(store, id);
          return prev ? [{ type: 'edge.remove', id, prev }] : [];
        }),
      ),
    applyChanges: apply,
    // `selectionchange` kommt aus dem Effect unten, egal wer die Selektion setzt.
    // Verborgenes (FL-106) ist nicht auswaehlbar.
    setSelection: (s) =>
      void setStoreSelection(store, {
        nodes: s.nodes?.filter((id) => !untracked(() => nodeHidden(store, id))),
        edges: s.edges?.filter((id) => !untracked(() => edgeHidden(store, id))),
      }),

    setViewport: (v, o) => ctx.viewportApi.setViewport(v, o),
    zoomIn: () => ctx.viewportApi.zoomIn(),
    zoomOut: () => ctx.viewportApi.zoomOut(),
    zoomTo: (z) => ctx.viewportApi.zoomTo(z),
    fitView: (o) => ctx.viewportApi.fitView(o),
    ensureVisible: (id, o) => ctx.viewportApi.ensureVisible(id, o),
    screenToFlow: (p) => toFlow(p, store.viewport.peek()),
    flowToScreen: (p) => toScreen(p, store.viewport.peek()),

    deleteSelection: async () => (await deleteSelection(ctx)) === true,
    toJSON: () => toJSON(store),
    fromJSON(json) {
      // Handle-Pruefung gegen die Registry; die Nodes des Dokuments stehen noch nicht im Store.
      const raw = new Map<string, FlowNode>();
      const nodes = (json as { nodes?: unknown }).nodes;
      if (Array.isArray(nodes)) for (const n of nodes as FlowNode[]) if (n?.id) raw.set(n.id, n);
      const res = fromJSON(store, json, {
        handleExists: (nodeId, handleId, kind) => {
          const n = raw.get(nodeId);
          return !!n && registry.handlesOf(n).some((d) => d.id === handleId && d.kind === kind);
        },
        filterChanges: options.filterChanges,
        emit: (set) => ctx.emit('changes', set),
      });
      for (const d of res.dropped) {
        console.warn(`[flowit] fromJSON: ${d.kind} "${d.id}" verworfen (${d.reason})`);
      }
    },

    on: (name, cb) => emitter.on(name, cb),
    off: (name, cb) => emitter.off(name, cb),
    use(plugin: FlowPlugin) {
      if (plugins.has(plugin.name))
        throw new Error(`Flowit: Plugin "${plugin.name}" ist schon installiert`);
      const cleanup = plugin.install(flow, ctx);
      let done = false;
      const uninstall = () => {
        if (done) return;
        done = true;
        plugins.delete(plugin.name);
        cleanup?.();
      };
      plugins.set(plugin.name, uninstall);
      return uninstall;
    },
    registerNodeType: (name, t) => registry.registerNodeType(name, t),
    registerEdgeType: (name, t) => registry.registerEdgeType(name, t),
    setReadonly: (on) => {
      store.readonly.value = on;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      emitter.emit('destroy', flow);
      for (const u of [...plugins.values()].reverse()) u();
      for (const c of cleanups.reverse()) c();
      nodeLayer?.destroy();
      pointer.destroy();
      handle.destroy();
      emitter.clear();
      layers.root.remove();
    },
  };

  const handle = createContext({
    store,
    flow,
    options,
    layers,
    emitter,
    pointer: pointer.api,
    measureNode: (id) => nodeLayer?.measure(id),
    registry,
  });
  const ctx = handle.ctx;

  // Lokaler State: Viewport und Readonly vor dem ersten Rendern setzen.
  if (options.viewport) store.viewport.value = { ...options.viewport };
  store.readonly.value = options.readonly === true;

  // Spatial Index (FL-32): immer gepflegt, auch ohne Culling.
  cleanups.push(syncIndex(store, ctx.culling, resolveEstimate(options.estimatedNodeSize)));

  // Renderer
  const culling = mountCulling(ctx);
  const edgeLayer = mountEdgeLayer(ctx);
  cleanups.push(mountBackground(ctx), culling.destroy, edgeLayer.destroy, mountOverlay(ctx));
  nodeLayer = mountNodeLayer(ctx, registry);
  culling.attach(nodeLayer.port, edgeLayer.port);

  // Zustand als Klasse/ARIA und `selectionchange` aus dem Store.
  cleanups.push(
    effect(() => {
      const ro = store.readonly.value;
      layers.root.classList.toggle('is-readonly', ro);
      layers.root.setAttribute('aria-readonly', String(ro));
    }),
  );
  // Wird Ausgewaehltes verborgen (FL-106), faellt es aus der Auswahl.
  cleanups.push(
    effect(() => {
      const n = store.selectedNodeIds.value;
      const e = store.selectedEdgeIds.value;
      const keepN = n.filter((id) => !nodeHidden(store, id));
      const keepE = e.filter((id) => !edgeHidden(store, id));
      if (keepN.length !== n.length || keepE.length !== e.length)
        untracked(() => setStoreSelection(store, { nodes: keepN, edges: keepE }));
    }),
  );
  let lastSel = '';
  let firstSel = true;
  cleanups.push(
    effect(() => {
      const s = {
        nodes: [...store.selectedNodeIds.value],
        edges: [...store.selectedEdgeIds.value],
      };
      const key = JSON.stringify(s);
      if (firstSel) {
        firstSel = false;
        lastSel = key;
        return;
      }
      if (key === lastSel) return;
      lastSel = key;
      ctx.emit('selectionchange', s);
    }),
  );

  // Interaktionen und Plugins vor dem Laden der Daten: Decorators greifen dann schon beim ersten Render.
  for (const i of INTERACTIONS) cleanups.push(i(ctx));
  for (const p of options.plugins ?? []) flow.use(p);

  // Initialer Inhalt: kein `changes`-Event (kein Nutzereingriff), Edges mit unbekannten Handles bleiben erhalten.
  applyChanges(store, [
    ...(options.nodes ?? []).map((node): FlowChange => ({ type: 'node.add', node })),
    ...(options.edges ?? []).map((edge): FlowChange => ({ type: 'edge.add', edge })),
  ]);

  if (options.fitView) ctx.viewportApi.fitView(options.fitView === true ? {} : options.fitView);
  emitter.emit('init', flow);
  return flow;
}
