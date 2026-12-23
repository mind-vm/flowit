/**
 * Plugin-artiger Export `format` (P31): FlowJSON pruefen (`validate`) und aus Code erzeugen (`graph`).
 * Haengt nicht am Core-Bundle (Core-Budget unberuehrt); `src/iife.ts` hebt die Funktionen zusaetzlich auf
 * `Flowit.validate` / `Flowit.graph` / `Flowit.createGraph`.
 */

export { type LayoutInputOptions, layoutInput } from '../../layout/document.ts';
export {
  estimateSize,
  type LayoutDirection,
  type LayoutEdge,
  type LayoutNode,
  type LayoutOptions,
  type LayoutResult,
  type LayoutWarning,
  type LayoutWarningCode,
  layoutGraph,
  layoutLayered,
} from '../../layout/layered.ts';
export {
  type LayoutAlgorithm,
  layoutNetwork,
  type NetworkLayoutOptions,
} from '../../layout/network.ts';
export {
  type BlueprintSpec,
  createGraph,
  type EdgeSpec,
  type GraphBuilder,
  type GraphOptions,
  graph,
  type NodeSpec,
  type PinSpec,
} from './builder.ts';
export {
  type ValidateNodeType,
  type ValidateOptions,
  type ValidationCode,
  type ValidationError,
  type ValidationResult,
  validate,
} from './validate.ts';
