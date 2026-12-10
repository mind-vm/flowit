/**
 * Builder `graph()` / `createGraph()` (P31): FlowJSON aus Code erzeugen, ohne Editor und ohne DOM.
 *
 *   graph()
 *     .node('a', { label: 'Start' })
 *     .node('b', { label: 'Ende' })
 *     .edge('a:out', 'b:in')
 *     .toJSON();
 *
 * Fehlende Positionen ordnet `layout: 'layered'` an (Default, `layout: false` schaltet ab).
 */

import { layoutInput } from '../../layout/document.ts';
import { type LayoutDirection, type LayoutOptions, layoutGraph } from '../../layout/layered.ts';
import type {
  BlueprintColor,
  BlueprintField,
  BlueprintNodeData,
  BlueprintPin,
  FlowEdge,
  FlowJSON,
  FlowNode,
  NodeLayoutHints,
  Viewport,
  XY,
} from '../../types.ts';
import { type ValidateOptions, type ValidationResult, validate } from './validate.ts';

export type LayoutMode = 'layered' | false;

export interface GraphOptions {
  /** `'layered'` (Default) ordnet Nodes ohne Position an; `false` setzt sie auf 0/0. */
  layout?: LayoutMode;
  /** Laufrichtung des Layouts: `'LR'` (Default), `'RL'`, `'TB'`, `'BT'`. */
  direction?: LayoutDirection;
  /** Abstaende des Layouts. */
  spacing?: LayoutOptions;
}

/** Spezifikation eines Standard- oder beliebigen Nodes. */
export interface NodeSpec extends Partial<Omit<FlowNode, 'id' | 'position'>> {
  position?: XY;
  /** Kurzform fuer `data: { label }` am Default-Node. */
  label?: string;
}

/**
 * Pin-Kurzform: `'name:typ'` (z. B. `'then:exec'`, `'text:string'`) oder Objekt.
 * `field` zeigt am unverbundenen Eingang ein Inline-Feld, `value` ist dessen Startwert.
 */
export type PinSpec =
  | string
  | {
      id: string;
      type: string;
      label?: string;
      field?: BlueprintField['kind'];
      options?: string[];
      value?: string | number | boolean | null;
      maxConnections?: number;
    };

export interface BlueprintSpec {
  title: string;
  subtitle?: string;
  color?: BlueprintColor;
  icon?: string;
  /** Eingaenge (links). */
  inputs?: PinSpec[];
  /** Ausgaenge (rechts). */
  outputs?: PinSpec[];
  position?: XY;
  /** Node-Typ, Default `blueprint`. */
  type?: string;
  /** Layout-Hinweise (`rank`, `place`, `sameRank`, `fixed`, `order`). */
  layout?: NodeLayoutHints;
}

export interface EdgeSpec
  extends Partial<Omit<FlowEdge, 'source' | 'target' | 'sourceHandle' | 'targetHandle'>> {}

export interface GraphBuilder {
  /** `node(id, spec)`, oder `node(spec)` mit automatischer ID (`n1`, `n2`, ...). */
  node(id: string, spec?: NodeSpec): GraphBuilder;
  node(spec: NodeSpec & { id?: string }): GraphBuilder;
  /** Blueprint-Node mit Pin-Kurzformen. */
  blueprint(id: string | undefined, spec: BlueprintSpec): GraphBuilder;
  /** Kante von `'node:handle'` nach `'node:handle'`. Ohne Handle: `out` bzw. `in`. */
  edge(from: string, to: string, spec?: EdgeSpec): GraphBuilder;
  viewport(v: Partial<Viewport>): GraphBuilder;
  /** ID des zuletzt angelegten Nodes (praktisch bei automatischen IDs). */
  readonly last: string | undefined;
  toJSON(opts?: GraphOptions): FlowJSON;
  /** `validate(toJSON(), opts)`. */
  validate(opts?: ValidateOptions): ValidationResult;
}

function pin(
  p: PinSpec,
  kind: 'source' | 'target',
): { pin: BlueprintPin; field?: BlueprintField; value?: unknown } {
  if (typeof p === 'string') {
    const i = p.lastIndexOf(':');
    const id = i < 0 ? p : p.slice(0, i);
    const dataType = i < 0 ? 'any' : p.slice(i + 1);
    return {
      pin: {
        id,
        kind,
        side: kind === 'target' ? 'left' : 'right',
        dataType,
        label: dataType === 'exec' ? '' : id,
      },
    };
  }
  const out: BlueprintPin = {
    id: p.id,
    kind,
    side: kind === 'target' ? 'left' : 'right',
    dataType: p.type,
    label: p.label ?? (p.type === 'exec' ? '' : p.id),
  };
  if (p.maxConnections !== undefined) out.maxConnections = p.maxConnections;
  const res: ReturnType<typeof pin> = { pin: out };
  if (p.field && kind === 'target') {
    res.field = { pin: p.id, kind: p.field, ...(p.options ? { options: p.options } : {}) };
    if (p.value !== undefined) res.value = p.value;
  }
  return res;
}

function ref(s: string, fallback: string): [string, string] {
  const i = s.lastIndexOf(':');
  return i < 0 ? [s, fallback] : [s.slice(0, i), s.slice(i + 1)];
}

export function createGraph(options: GraphOptions = {}): GraphBuilder {
  const nodes: (Omit<FlowNode, 'position'> & { position?: XY })[] = [];
  const edges: FlowEdge[] = [];
  const ids = new Set<string>();
  let viewport: Viewport = { x: 0, y: 0, zoom: 1 };
  let counter = 0;
  let edgeCounter = 0;
  let last: string | undefined;

  const nextNodeId = () => {
    let id: string;
    do id = `n${++counter}`;
    while (ids.has(id));
    return id;
  };
  const nextEdgeId = () => {
    let id: string;
    do id = `e${++edgeCounter}`;
    while (edges.some((e) => e.id === id));
    return id;
  };

  const add = (
    id: string | undefined,
    n: Omit<FlowNode, 'id' | 'position'> & { position?: XY },
  ) => {
    const nid = id ?? nextNodeId();
    if (ids.has(nid)) throw new Error(`graph: duplicate node id "${nid}"`);
    ids.add(nid);
    nodes.push({ id: nid, ...n });
    last = nid;
  };

  const b: GraphBuilder = {
    node(a: string | (NodeSpec & { id?: string }), s?: NodeSpec) {
      const spec: NodeSpec & { id?: string } = typeof a === 'string' ? { ...s, id: a } : a;
      const { id, label, type, data, ...rest } = spec;
      add(id, {
        ...rest,
        type: type ?? 'default',
        data: data ?? (label !== undefined ? { label } : {}),
      });
      return b;
    },
    blueprint(id, spec) {
      const pins: BlueprintPin[] = [];
      const fields: BlueprintField[] = [];
      const values: Record<string, string | number | boolean | null> = {};
      for (const [list, kind] of [
        [spec.inputs ?? [], 'target'],
        [spec.outputs ?? [], 'source'],
      ] as const) {
        for (const p of list) {
          const r = pin(p, kind);
          pins.push(r.pin);
          if (r.field) fields.push(r.field);
          if (r.value !== undefined) values[r.pin.id] = r.value as string | number | boolean | null;
        }
      }
      const data: BlueprintNodeData = { title: spec.title, pins };
      if (spec.subtitle) data.subtitle = spec.subtitle;
      if (spec.color) data.color = spec.color;
      if (spec.icon) data.icon = spec.icon;
      if (fields.length) data.fields = fields;
      if (Object.keys(values).length) data.values = values;
      add(id, {
        type: spec.type ?? 'blueprint',
        data,
        ...(spec.position ? { position: spec.position } : {}),
        ...(spec.layout ? { layout: spec.layout } : {}),
      });
      return b;
    },
    edge(from, to, spec = {}) {
      const [source, sourceHandle] = ref(from, 'out');
      const [target, targetHandle] = ref(to, 'in');
      const id = spec.id ?? nextEdgeId();
      if (edges.some((e) => e.id === id)) throw new Error(`graph: duplicate edge id "${id}"`);
      edges.push({ ...spec, id, source, sourceHandle, target, targetHandle });
      return b;
    },
    viewport(v) {
      viewport = { ...viewport, ...v };
      return b;
    },
    get last() {
      return last;
    },
    toJSON(o = {}) {
      const mode = o.layout ?? options.layout ?? 'layered';
      const spacing = { ...options.spacing, ...o.spacing };
      const direction = o.direction ?? options.direction ?? spacing.direction;
      let pos = new Map<string, XY>();
      if (mode === 'layered' && nodes.some((n) => !n.position)) {
        // Ohne Positionen: kein Anker, keine Rahmen-Zuordnung; `layout.fixed` gilt nur mit Position.
        const input = layoutInput(
          nodes.map((n) => ({ ...n, position: n.position ?? { x: 0, y: 0 } })) as FlowNode[],
          edges,
          { positions: false },
        );
        for (const n of input.nodes) {
          const own = nodes.find((x) => x.id === n.id);
          if (own?.type === 'comment') n.frame = false;
          if (n.layout?.fixed && !own?.position) n.layout = { ...n.layout, fixed: false };
          if (n.layout?.fixed && own?.position) n.position = own.position;
        }
        pos = layoutGraph(input.nodes, input.edges, {
          ...spacing,
          ...(direction ? { direction } : {}),
        }).positions;
      }
      return {
        version: 1,
        nodes: nodes.map((n) => ({
          ...n,
          position: n.position ?? pos.get(n.id) ?? { x: 0, y: 0 },
        })) as FlowNode[],
        edges: edges.map((e) => ({ ...e })),
        viewport: { ...viewport },
      };
    },
    validate(o) {
      return validate(b.toJSON(), o);
    },
  };
  return b;
}

/** Kurzform von `createGraph`. */
export const graph = createGraph;
