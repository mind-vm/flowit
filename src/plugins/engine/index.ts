/**
 * Referenz-Engine als eigene Plugin-Datei (FL-73, P43): der Code liegt in `src/engine/` (wie Blueprint in
 * `src/blueprint/`); dieser Ordner sorgt nur dafuer, dass der Build `dist/plugins/engine.iife.js` erzeugt
 * (`Flowit.plugins.engine`). Kein `FlowPlugin`: die Engine laeuft ohne Editor, das Plugin `runner` verbindet beide.
 */
export {
  createEngine,
  cycleNodes,
  type Engine,
  type EngineContext,
  type EngineInputs,
  type EngineNodeType,
  type EngineOptions,
  type EngineRun,
  type EngineRunFn,
  type EngineRunOptions,
  type EngineRunState,
  execPins,
} from '../../engine/engine.ts';
export { isRunMessage } from '../../engine/protocol.ts';
