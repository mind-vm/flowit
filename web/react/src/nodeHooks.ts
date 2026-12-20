import type { Flow, FlowEdge, Viewport } from '@mind-vm/flowit';
import { useContext } from 'react';
import { useFlow } from './context.tsx';
import { useFlowState } from './hooks.ts';
import { EdgeSlot, NodeSlot } from './nodeContext.ts';

/** Status eines Nodes oder einer Edge (Plugin `status`); ohne Plugin `idle`. */
export interface ItemStatus {
  status: string;
  message?: string;
  progress?: number;
  badge?: string;
}

const IDLE: ItemStatus = { status: 'idle' };
const ORIGIN: Viewport = { x: 0, y: 0, zoom: 1 };
const NONE: FlowEdge[] = [];

/** Flow aus dem Argument, sonst aus dem umgebenden React-Node/-Label, sonst aus `<FlowitProvider>`. */
const useAnyFlow = (flow?: Flow | null): Flow | null => {
  const node = useContext(NodeSlot);
  const edge = useContext(EdgeSlot);
  const shared = useFlow();
  return flow ?? node?.flow ?? edge?.flow ?? shared;
};

/** ID des Nodes, in dessen `reactNodeType`-Komponente der Aufruf steht; sonst `null`. */
export function useNodeId(): string | null {
  return useContext(NodeSlot)?.id ?? null;
}

/** ID der Edge, in deren `reactEdgeLabel`-Komponente der Aufruf steht; sonst `null`. */
export function useEdgeId(): string | null {
  return useContext(EdgeSlot)?.id ?? null;
}

/**
 * `data` eines Nodes, neu bei jeder Aenderung (Event `changes`). Ohne `id` der umgebende React-Node. Ohne Node
 * `undefined`.
 */
export function useNodeData<T = unknown>(id?: string, flow?: Flow | null): T | undefined {
  const own = useNodeId();
  const f = useAnyFlow(flow);
  const nid = id ?? own;
  return useFlowState(f, (fl) => (nid ? (fl.getNode(nid)?.data as T) : undefined), undefined, [
    'changes',
  ]);
}

/** Laufstatus eines Nodes oder einer Edge (Plugin `status`, Event `statuschange`); Default der umgebende Node. */
export function useNodeStatus(id?: string, flow?: Flow | null): ItemStatus {
  const own = useNodeId();
  const f = useAnyFlow(flow);
  const nid = id ?? own;
  return useFlowState(
    f,
    (fl) => {
      const get = (fl as Flow & { getStatus?: (i: string) => ItemStatus }).getStatus;
      return nid && get ? get(nid) : IDLE;
    },
    IDLE,
    ['statuschange', 'changes'],
  );
}

export interface NodeConnectionsOptions {
  /** `'source'`: Edges, die am Node beginnen; `'target'`: die dort enden. Default beide. */
  kind?: 'source' | 'target';
  /** Nur Edges an diesem Handle (mit `kind`: Handle auf dieser Seite). */
  handle?: string;
}

/** Edges eines Nodes (neu bei `changes`); Default der umgebende React-Node. */
export function useNodeConnections(
  id?: string,
  opts: NodeConnectionsOptions = {},
  flow?: Flow | null,
): FlowEdge[] {
  const own = useNodeId();
  const f = useAnyFlow(flow);
  const nid = id ?? own;
  const { kind, handle } = opts;
  return useFlowState(
    f,
    (fl) => {
      if (!nid) return NONE;
      return fl.getEdges().filter((e) => {
        const asSource = e.source === nid && (handle === undefined || e.sourceHandle === handle);
        const asTarget = e.target === nid && (handle === undefined || e.targetHandle === handle);
        return kind === 'source' ? asSource : kind === 'target' ? asTarget : asSource || asTarget;
      });
    },
    NONE,
    ['changes'],
  );
}

/** Aktueller Viewport (`viewportchange`); ohne Flow `{ x: 0, y: 0, zoom: 1 }`. */
export function useViewport(flow?: Flow | null): Viewport {
  const f = useAnyFlow(flow);
  return useFlowState(f, (fl) => fl.getViewport(), ORIGIN, ['viewportchange']);
}
