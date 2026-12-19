/**
 * Reroute-Knoten (`bp-reroute`, FL-41): ein Kreis in Pin-Farbe mit einem Ein- und einem Ausgang festen Typs,
 * uebereinander in der Mitte. Doppelklick auf eine Blueprint-Edge (`edgedblclick`) fuegt ihn am Klickpunkt ein;
 * `insertReroute` ist die gleiche Operation fuer Palette und Hosts. Kardinalitaet und Zyklenpruefung laufen
 * unveraendert ueber die Blueprint-Regeln, denn ein Reroute ist ein normaler Node mit getypten Pins.
 *
 * Gilt nur, wenn `options.reroute !== false`. Der Pin-Typ wird bei der Erzeugung vom Quell-Pin uebernommen,
 * es gibt keine dynamische Typ-Weitergabe.
 */

import { type Tables, type Translate, translator } from '../i18n.ts';
import { createId } from '../ids.ts';
import { h } from '../render/dom.ts';
import type {
  BlueprintNodeData,
  BlueprintOptions,
  ChangeOrigin,
  Flow,
  FlowChange,
  FlowContext,
  FlowEdge,
  FlowNode,
  NodeType,
  XY,
} from '../types.ts';
import { blueprintHandles } from './node.ts';
import { createPinRegistry, EXEC, type PinRegistry, pinColor, pinLabel } from './pinTypes.ts';

/** Node-Typ der Umleitung. */
export const REROUTE_TYPE = 'bp-reroute';
/** Pin-IDs der Umleitung. */
export const REROUTE_IN = 'in';
export const REROUTE_OUT = 'out';
/** Kantenlaenge des Node-Elements (Kreis 14 px plus Greifrand), in Flow-Pixeln. */
export const REROUTE_SIZE = 22;

const RR: Tables = {
  en: { 'rr.label': 'Reroute ({type})' },
  de: { 'rr.label': 'Umleitung ({type})' },
};

/** Pin-Typ eines Handles aus den Node-Daten; `undefined` ohne Blueprint-Pins. */
/** Beschriftung je Flow (lokalisiert), gesetzt von `installReroute`. */
const labelers = new WeakMap<object, (dataType: string) => string>();

function pinTypeOf(node: FlowNode | undefined, handleId: string): string | undefined {
  const pins = (node?.data as Partial<BlueprintNodeData> | undefined)?.pins;
  return Array.isArray(pins) ? pins.find((p) => p.id === handleId)?.dataType : undefined;
}

export interface RerouteSpec {
  /** Node-ID, Pin-Typ und Position (linke obere Ecke) des neuen Reroute. */
  nodeId: string;
  dataType: string;
  at: XY;
  /** Beschriftung fuer Screenreader (`data.label`, vom Core als `aria-label` genutzt). */
  label?: string;
}

/**
 * Pure: die Changes fuer das Einfuegen (`edge.remove`, `node.add`, 2x `edge.add`), in dieser Reihenfolge.
 * Die neuen Edges erben alle Felder der alten ausser ID, Endpunkten und Beschriftung.
 */
export function rerouteChanges(
  edge: FlowEdge,
  spec: RerouteSpec,
  ids: [string, string],
): FlowChange[] {
  const { id: _id, label: _label, ...rest } = edge;
  const node: FlowNode<BlueprintNodeData> = {
    id: spec.nodeId,
    type: REROUTE_TYPE,
    position: { x: spec.at.x, y: spec.at.y },
    data: {
      title: '',
      ...(spec.label ? { label: spec.label } : {}),
      pins: [
        { id: REROUTE_IN, kind: 'target', side: 'left', dataType: spec.dataType },
        { id: REROUTE_OUT, kind: 'source', side: 'right', dataType: spec.dataType },
      ],
    },
  };
  return [
    { type: 'edge.remove', id: edge.id, prev: edge },
    { type: 'node.add', node },
    {
      type: 'edge.add',
      edge: { ...rest, id: ids[0], target: spec.nodeId, targetHandle: REROUTE_IN },
    },
    {
      type: 'edge.add',
      edge: { ...rest, id: ids[1], source: spec.nodeId, sourceHandle: REROUTE_OUT },
    },
  ];
}

export interface InsertRerouteOptions {
  /** ID-Generator; Default `createId`. */
  generateId?: () => string;
  /** Default `'user'` (ein Undo-Schritt in `history`). */
  origin?: ChangeOrigin;
}

/**
 * Fuegt einen Reroute mit seiner Mitte bei `at` (Flow-Koordinaten) in die Edge ein, als ein ChangeSet.
 * Der Pin-Typ ist der des Quell-Pins. Liefert die Node-ID, oder `null`, wenn die Edge fehlt oder keine
 * Blueprint-Edge ist (Quell-Pin ohne Typ). Der Node-Typ `bp-reroute` muss registriert sein (`blueprint()`).
 */
export function insertReroute(
  flow: Flow,
  edgeId: string,
  at: XY,
  options: InsertRerouteOptions = {},
): string | null {
  const edge = flow.getEdge(edgeId);
  if (!edge) return null;
  const dataType = pinTypeOf(flow.getNode(edge.source), edge.sourceHandle);
  if (dataType === undefined) return null;
  const gen = options.generateId ?? createId;
  const nodeId = gen();
  const half = REROUTE_SIZE / 2;
  flow.applyChanges(
    rerouteChanges(
      edge,
      {
        nodeId,
        dataType,
        at: { x: at.x - half, y: at.y - half },
        label: labelers.get(flow)?.(dataType) ?? `Reroute (${dataType})`,
      },
      [gen(), gen()],
    ),
    options.origin ?? 'user',
  );
  return flow.getNode(nodeId) ? nodeId : null;
}

function rerouteNodeType(reg: PinRegistry): NodeType<BlueprintNodeData> {
  const decorate = (node: Readonly<FlowNode<BlueprintNodeData>>, el: HTMLElement) => {
    const type = pinTypeOf(node as FlowNode, REROUTE_OUT) ?? 'any';
    el.style.setProperty('--flowit-pin-color', pinColor(reg, type));
    el.dataset.pin = type === EXEC ? 'exec' : 'data';
  };
  return {
    className: 'flowit-reroute',
    handles: blueprintHandles,
    render(node, el, ctx) {
      decorate(node, el);
      // Beide Handles in der Mitte, der Ausgang oben (Ziehen aus der Mitte startet eine Verbindung).
      el.replaceChildren(
        h('span', { class: 'flowit-reroute-dot', 'aria-hidden': 'true' }),
        ctx.handle(REROUTE_IN),
        ctx.handle(REROUTE_OUT),
      );
    },
    update(node, el) {
      decorate(node, el);
    },
  };
}

export function installReroute(
  ctx: FlowContext,
  options: BlueprintOptions,
  tr: Translate,
): () => void {
  if (options.reroute === false) return () => {};
  const { flow } = ctx;
  const reg = createPinRegistry(options.pinTypes, tr('bp.exec'));
  const rr = translator(RR, { locale: ctx.locale, messages: ctx.options.messages });
  flow.registerNodeType(REROUTE_TYPE, rerouteNodeType(reg));
  labelers.set(flow, (t) => rr('rr.label', { type: pinLabel(reg, t) }));
  const generateId = ctx.options.generateId;
  return flow.on('edgedblclick', ({ edge, position }) => {
    // Eine Strukturaenderung: im Nur-Lese-Modus nichts einfuegen (M6). `insertReroute` aus Code bleibt dem Host.
    if (ctx.store.readonly.peek()) return;
    const id = insertReroute(flow, edge.id, position, generateId ? { generateId } : {});
    if (id) flow.setSelection({ nodes: [id] });
  });
}
