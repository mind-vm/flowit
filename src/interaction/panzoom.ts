import type { Interaction } from '../types.ts';

/**
 * Stub (P5 fuellt nur diese Datei). Signatur: `(ctx: FlowContext) => cleanup`.
 * Anbindung ueber `ctx.pointer`, `ctx.gestures`, `ctx.keymap`, `ctx.dragModifiers` usw. (plan 1.8);
 * `flow.ts` bleibt unveraendert.
 */
export const panzoom: Interaction = (_ctx) => {
  return () => {};
};
