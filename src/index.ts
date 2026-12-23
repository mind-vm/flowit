/**
 * Oeffentliche ESM-Exporte des Cores. Plugins unter `src/plugins/<name>/` werden vom Build
 * automatisch an `dist/flowit.js` angehaengt und stehen hier nicht.
 */

export type { RunMessage, RunMessageType } from './engine/protocol.ts';
export { createFlow } from './flow.ts';
export * from './geometry/bounds.ts';
export * from './geometry/coords.ts';
export {
  borderPoint,
  type FloatingEdgeOptions,
  floatingEdge,
  floatingPath,
  parallelInfo,
} from './geometry/floating.ts';
export * from './geometry/paths.ts';
export * from './geometry/snap.ts';
export { edgePath } from './registry.ts';
export { h, svg } from './render/dom.ts';
export type * from './types.ts';
export { version } from './version.ts';
export { defineFlowitEditor, FlowitEditorElement } from './wc/flowit-editor.ts';
