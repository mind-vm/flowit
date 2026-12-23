/**
 * Node- und Edge-Type-Registry (plan 1.2). DOM-frei bis auf den Default-Node-Renderer.
 */

import { signal } from '@preact/signals-core';
import { floatingEdge } from './geometry/floating.ts';
import { bezierPath, smoothStepPath, stepPath, straightPath } from './geometry/paths.ts';
import { h } from './render/dom.ts';
import type { EdgeType, FlowNode, FlowOptions, HandleDef, NodeType } from './types.ts';

export const DEFAULT_NODE_TYPE = 'default';

const labelOf = (data: unknown): string => {
  const l = (data as { label?: unknown } | null | undefined)?.label;
  return l === undefined || l === null ? '' : String(l);
};

/** Default-Node: Titel aus `data.label` (per `textContent`), Handles links (`in`) und rechts (`out`). */
export const defaultNodeType: NodeType<{ label?: unknown }> = {
  render(node, el) {
    el.append(h('div', { class: 'flowit-node-title' }, labelOf(node.data)));
  },
  update(node, el) {
    const title = el.querySelector('.flowit-node-title');
    if (title) title.textContent = labelOf(node.data);
  },
  handles: [
    { id: 'in', kind: 'target', side: 'left' },
    { id: 'out', kind: 'source', side: 'right' },
  ],
};

export const builtinEdgeTypes: Record<string, EdgeType> = {
  bezier: { path: bezierPath },
  straight: { path: straightPath },
  step: { path: stepPath },
  smoothstep: { path: smoothStepPath },
  floating: floatingEdge(),
  'floating-curved': floatingEdge({ curvature: 0.12 }),
};

/**
 * Pfad eines eingebauten Edge-Typs, zum Kombinieren mit eigenem Label (FL-104):
 * `edgeTypes: { cond: { ...edgePath('smoothstep'), label: condLabel } }`.
 */
export function edgePath(
  name: 'bezier' | 'straight' | 'step' | 'smoothstep' | 'floating' | 'floating-curved',
): Pick<EdgeType, 'path' | 'floating'> {
  const t = builtinEdgeTypes[name] ?? { path: bezierPath };
  return t.floating ? { path: t.path, floating: true } : { path: t.path };
}

export interface Registry {
  /** Registriert einen Node-Typ (ersetzt einen vorhandenen) und benachrichtigt Beobachter. */
  registerNodeType(name: string, t: NodeType<any>): void;
  /** Unbekannte Typen fallen auf den Default-Node zurueck (mit Warnung). */
  nodeType(name: string): NodeType<any>;
  /** Registrierter Node-Typ oder `undefined` (ohne Fallback, ohne Warnung); Grundlage von `ctx.nodeType`. */
  getNodeType(name: string): NodeType<any> | undefined;
  /** Registrierter Edge-Typ oder `undefined` (ohne Fallback, nicht reaktiv); Grundlage von `ctx.edgeType`. */
  getEdgeType(name: string): EdgeType | undefined;
  /** Registriert einen Edge-Typ (ersetzt einen vorhandenen); Pfade, die `edgeType` gelesen haben, rechnen neu. */
  registerEdgeType(name: string, t: EdgeType): void;
  /** Edge-Typ nach Name; `undefined` = `defaultEdgeType`; unbekannt = bezier. Reaktiv auf `registerEdgeType`. */
  edgeType(name: string | undefined): EdgeType;
  handlesOf(node: FlowNode): HandleDef[];
  /** Beobachter fuer nachtraeglich registrierte Node-Typen. */
  onNodeTypeChange(cb: (name: string) => void): () => void;
}

export function createRegistry(options: FlowOptions = {}): Registry {
  const nodeTypes = new Map<string, NodeType<any>>([[DEFAULT_NODE_TYPE, defaultNodeType]]);
  for (const [k, v] of Object.entries(options.nodeTypes ?? {})) nodeTypes.set(k, v);
  const edgeTypes = new Map<string, EdgeType>(Object.entries(builtinEdgeTypes));
  for (const [k, v] of Object.entries(options.edgeTypes ?? {})) edgeTypes.set(k, v);
  const defaultEdge = options.defaultEdgeType ?? 'bezier';
  const listeners = new Set<(name: string) => void>();
  const warned = new Set<string>();
  const bezier: EdgeType = { path: bezierPath };
  // Zaehlt Registrierungen; der Pfad-Computed jeder Edge liest ihn mit (nachtraeglich registrierte Typen greifen).
  const edgeVersion = signal(0);

  const nodeType = (name: string): NodeType<any> => {
    const t = nodeTypes.get(name);
    if (t) return t;
    if (!warned.has(name)) {
      warned.add(name);
      console.warn(`[flowit] Unbekannter Node-Typ "${name}", Default-Node wird verwendet`);
    }
    return defaultNodeType;
  };

  const registry: Registry = {
    getNodeType: (name) => nodeTypes.get(name),
    getEdgeType: (name) => edgeTypes.get(name),
    registerNodeType(name, t) {
      nodeTypes.set(name, t);
      warned.delete(name);
      for (const cb of [...listeners]) cb(name);
    },
    nodeType,
    registerEdgeType(name, t) {
      edgeTypes.set(name, t);
      edgeVersion.value++;
    },
    edgeType(name) {
      edgeVersion.value;
      return edgeTypes.get(name ?? defaultEdge) ?? edgeTypes.get(defaultEdge) ?? bezier;
    },
    handlesOf(node) {
      const hs = nodeType(node.type).handles;
      return (typeof hs === 'function' ? hs(node) : hs) ?? [];
    },
    onNodeTypeChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return registry;
}
