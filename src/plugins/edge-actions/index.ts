/**
 * Plugin edge-actions (P69, FL-104): Knoepfe am Labelpunkt einer Edge, „Schritt einfuegen“ und optional „Entfernen“.
 *
 * Sichtbar an der Edge unter dem Zeiger (mit kurzer Nachlaufzeit, damit man den Knopf erreicht) und an der einzigen
 * ausgewaehlten Edge (Touch, Tastatur). Liegt im Label-Layer (Flow-Koordinaten aus `EdgeState.path`, folgt Pan
 * und Zoom ohne Listener, LOD blendet sie mit den Labels aus) als interaktiver Inhalt (FL-104: kein Pan, keine
 * Auswahl, keine Tastenkuerzel). Hat die Edge ein Label, rueckt die Leiste darunter. Nicht im Nur-Lese-Modus.
 *
 * „Einfuegen“ loest `edgeinsert` aus; der Host ruft `flow.insertOnEdge(edgeId, node)` (additiv am Flow, wie
 * `setNodeStatus`) oder die gleichnamige Funktion. Im Blueprint-Modus oeffnet die Palette ihr Suchmenue selbst.
 */

import { effect, signal } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { createId } from '../../ids.ts';
import { h } from '../../render/dom.ts';
import type {
  Flow,
  FlowChange,
  FlowContext,
  FlowEdge,
  FlowNode,
  FlowPlugin,
  HandleDef,
} from '../../types.ts';

const TEXTS = {
  en: {
    'edgeActions.label': 'Edge actions',
    'edgeActions.insert': 'Insert step',
    'edgeActions.remove': 'Remove connection',
  },
  de: {
    'edgeActions.label': 'Kanten-Aktionen',
    'edgeActions.insert': 'Schritt einfügen',
    'edgeActions.remove': 'Verbindung entfernen',
  },
};

export interface EdgeActionsOptions {
  /** Knopf „Schritt einfuegen“ (Event `edgeinsert`). Default `true`. */
  insert?: boolean;
  /** Knopf „Verbindung entfernen“. Default `false`. */
  remove?: boolean;
  /** Pro Edge abschaltbar. */
  filter?: (edge: FlowEdge) => boolean;
  /** Nachlaufzeit nach dem Verlassen der Edge in ms. Default 300. */
  hideDelay?: number;
}

export interface InsertOnEdgeOptions {
  /** Eingang des neuen Nodes; Default: erster Eingang mit dem `dataType` des Quell-Handles, sonst der erste. */
  targetHandle?: string;
  /** Ausgang des neuen Nodes; Default: erster Ausgang mit dem `dataType` des Ziel-Handles, sonst der erste. */
  sourceHandle?: string;
}

export interface EdgeActionsApi {
  /**
   * Legt `node` an und schaltet ihn in die Edge: die Edge endet am neuen Node (behaelt ID, `data`, Status), eine
   * zweite Edge fuehrt vom neuen Node zum alten Ziel (gleicher `type`, `markerEnd`, `animated`). Ein ChangeSet, ein
   * Undo-Schritt. Ohne `node.position` sitzt der Node mittig am Labelpunkt. Liefert die ID der zweiten Edge,
   * `null`, wenn die Edge fehlt oder der Node keinen Eingang hat (dann wird nichts geaendert).
   */
  insertOnEdge(
    edgeId: string,
    node: Omit<FlowNode, 'position'> & { position?: FlowNode['position'] },
    opts?: InsertOnEdgeOptions,
  ): string | null;
}

export type FlowWithEdgeActions = Flow & EdgeActionsApi;

const handleDefs = (ctx: FlowContext, node: FlowNode): HandleDef[] => {
  const hs = ctx.nodeType(node.type)?.handles;
  return (typeof hs === 'function' ? hs(node) : hs) ?? [];
};

const pick = (defs: HandleDef[], kind: 'source' | 'target', dataType: string | undefined) => {
  const all = defs.filter((d) => d.kind === kind);
  return (dataType ? all.find((d) => d.dataType === dataType) : undefined) ?? all[0];
};

/** Kern von `flow.insertOnEdge` (siehe `EdgeActionsApi`). */
export function insertOnEdge(
  ctx: FlowContext,
  edgeId: string,
  input: Omit<FlowNode, 'position'> & { position?: FlowNode['position'] },
  opts: InsertOnEdgeOptions = {},
): string | null {
  const { flow, store } = ctx;
  const e = flow.getEdge(edgeId);
  if (!e) return null;
  const typeOf = (nodeId: string, handleId: string) =>
    store.nodes
      .get(nodeId)
      ?.handles.peek()
      .find((x) => x.id === handleId)?.dataType;
  let position = input.position;
  if (!position) {
    const p = store.edges.get(edgeId)?.path.peek();
    const est = ctx.options.estimatedNodeSize;
    const size =
      typeof est === 'function'
        ? est({ ...input, position: { x: 0, y: 0 } } as FlowNode)
        : (est ?? { width: 150, height: 40 });
    const w = input.width ?? size.width;
    const hh = input.height ?? size.height;
    position = p ? { x: p.labelX - w / 2, y: p.labelY - hh / 2 } : { x: 0, y: 0 };
  }
  const node = { ...input, position } as FlowNode;
  const defs = handleDefs(ctx, node);
  const inH = opts.targetHandle ?? pick(defs, 'target', typeOf(e.source, e.sourceHandle))?.id;
  if (!inH) return null;
  const outH = opts.sourceHandle ?? pick(defs, 'source', typeOf(e.target, e.targetHandle))?.id;
  const gen = ctx.options.generateId ?? createId;
  const changes: FlowChange[] = [
    { type: 'node.add', node },
    { type: 'edge.update', id: edgeId, patch: { target: node.id, targetHandle: inH }, prev: {} },
  ];
  let second: string | null = null;
  if (outH) {
    second = gen();
    const edge: FlowEdge = {
      id: second,
      source: node.id,
      sourceHandle: outH,
      target: e.target,
      targetHandle: e.targetHandle,
    };
    if (e.type !== undefined) edge.type = e.type;
    if (e.markerEnd !== undefined) edge.markerEnd = e.markerEnd;
    if (e.animated !== undefined) edge.animated = e.animated;
    changes.push({ type: 'edge.add', edge });
  }
  flow.applyChanges(changes, 'user');
  if (!flow.getNode(node.id)) return null;
  return second && flow.getEdge(second) ? second : null;
}

export function edgeActions(options: EdgeActionsOptions = {}): FlowPlugin & EdgeActionsApi {
  let ctxRef: FlowContext | null = null;
  const api: EdgeActionsApi = {
    insertOnEdge: (id, node, opts) => (ctxRef ? insertOnEdge(ctxRef, id, node, opts) : null),
  };
  return {
    name: 'edge-actions',
    ...api,
    install(flow, ctx) {
      ctxRef = ctx;
      Object.assign(flow, api);
      const off = mount(ctx, options);
      return () => {
        off();
        ctxRef = null;
        delete (flow as Partial<FlowWithEdgeActions>).insertOnEdge;
      };
    },
  };
}

function mount(ctx: FlowContext, options: EdgeActionsOptions): () => void {
  const { store, layers, flow } = ctx;
  const t = translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages });
  const hovered = signal<string | null>(null);
  const inBar = signal(false);
  let timer = 0;

  const btn = (cls: string, text: string, title: string, run: (e: MouseEvent) => void) => {
    const b = h(
      'button',
      { type: 'button', class: `flowit-edge-action ${cls}`, title, 'aria-label': title },
      text,
    );
    b.addEventListener('click', run);
    return b;
  };
  const current = () => (active.peek() ? flow.getEdge(active.peek() as string) : undefined);
  const buttons: HTMLElement[] = [];
  if (options.insert !== false)
    buttons.push(
      btn('is-insert', '+', t('edgeActions.insert'), (event) => {
        const edge = current();
        const p = edge && store.edges.get(edge.id)?.path.peek();
        if (!edge || !p) return;
        ctx.emit('edgeinsert', { edge, position: { x: p.labelX, y: p.labelY }, event });
      }),
    );
  if (options.remove)
    buttons.push(
      btn('is-remove', '×', t('edgeActions.remove'), () => {
        const edge = current();
        if (edge) flow.removeEdges([edge.id]);
        hovered.value = null;
      }),
    );
  const bar = h(
    'div',
    {
      class: 'flowit-edge-actions flowit-edge-label-interactive',
      role: 'toolbar',
      'aria-label': t('edgeActions.label'),
    },
    ...buttons,
  );
  bar.hidden = true;
  bar.addEventListener('pointerenter', () => {
    inBar.value = true;
  });
  bar.addEventListener('pointerleave', () => {
    inBar.value = false;
  });
  layers.edgeLabels.append(bar);

  const hideSoon = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!inBar.peek()) hovered.value = null;
    }, options.hideDelay ?? 300);
  };
  const offs = [
    flow.on('edgemouseenter', ({ id }) => {
      window.clearTimeout(timer);
      hovered.value = id;
    }),
    flow.on('edgemouseleave', hideSoon),
  ];
  const onBarLeave = () => hideSoon();
  bar.addEventListener('pointerleave', onBarLeave);

  const active = signal<string | null>(null);
  const stopActive = effect(() => {
    const sel = store.selectedEdgeIds.value;
    const hov = inBar.value ? active.peek() : hovered.value;
    const id =
      hov ?? (sel.length === 1 && store.selectedNodeIds.value.length === 0 ? sel[0] : null);
    const edge = id ? flow.getEdge(id) : undefined;
    active.value =
      edge && !store.readonly.value && (options.filter?.(edge) ?? true) ? (id as string) : null;
  });

  const stopPos = effect(() => {
    const id = active.value;
    const st = id ? store.edges.get(id) : undefined;
    const p = st?.path.value;
    if (!st || !p) {
      bar.hidden = true;
      return;
    }
    const lab = layers.edgeLabels.querySelector<HTMLElement>(
      `.flowit-edge-label[data-id="${CSS.escape(st.id)}"]`,
    );
    const below = lab && !lab.hidden ? lab.offsetHeight / 2 + 4 : 0;
    bar.style.transform = `translate(${p.labelX}px, ${p.labelY + below}px) translate(-50%, ${below ? '0' : '-50%'})`;
    bar.hidden = false;
  });

  return () => {
    window.clearTimeout(timer);
    for (const off of offs) off();
    stopActive();
    stopPos();
    bar.remove();
  };
}
