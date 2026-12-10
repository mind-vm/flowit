import type { FlowContext } from '../types.ts';

/**
 * Overlay-Layer (`ctx.layers.overlay`, Screen-Koordinaten). P4: leer.
 * P7 fuellt diese Datei (Connection-Line), P12 nutzt den Layer fuer die Selektionsbox.
 */
export function mountOverlay(_ctx: FlowContext): () => void {
  return () => {};
}
