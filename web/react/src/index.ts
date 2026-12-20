/**
 * React-Adapter fuer Flowit (Etappe 7, FL-97). Der Kern bleibt die Wahrheit: Das Dokument lebt im Flowit-Store,
 * React liest es ueber Events und Signale und aendert es ueber die Flow-API (Change-Objekte), nie ueber Props.
 */

export { FlowitProvider, useFlow, useSetFlow } from './context.tsx';
export {
  type ReactEdgeLabelOptions,
  type ReactEdgeLabelProps,
  reactEdgeLabel,
} from './edgeLabel.tsx';
export { Flowit, type FlowitProps } from './Flowit.tsx';
export {
  useFlowEvent,
  useFlowState,
  useHistoryState,
  useRunnerState,
  useSelection,
} from './hooks.ts';
export {
  type ItemStatus,
  type NodeConnectionsOptions,
  useEdgeId,
  useNodeConnections,
  useNodeData,
  useNodeId,
  useNodeStatus,
  useViewport,
} from './nodeHooks.ts';
export { type ReactNodeProps, type ReactNodeTypeOptions, reactNodeType } from './nodeType.tsx';
export { type RunCommandName, type StreamTransportOptions, streamTransport } from './transport.ts';
