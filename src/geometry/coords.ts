import type { Viewport, XY } from '../types.ts';

/**
 * Screen-Koordinaten (relativ zum Container) nach Flow-Koordinaten.
 * Inverse zu {@link flowToScreen}.
 */
export function screenToFlow(p: XY, vp: Viewport): XY {
  return { x: (p.x - vp.x) / vp.zoom, y: (p.y - vp.y) / vp.zoom };
}

/** Flow-Koordinaten nach Screen-Koordinaten (relativ zum Container). */
export function flowToScreen(p: XY, vp: Viewport): XY {
  return { x: p.x * vp.zoom + vp.x, y: p.y * vp.zoom + vp.y };
}

/** Begrenzt `zoom` auf `[min, max]`. */
export function clampZoom(zoom: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, zoom));
}

/**
 * Neuer Viewport mit Zoom `zoom` (geklemmt auf `[min, max]`), bei dem der Flow-Punkt unter
 * dem Screen-Punkt `at` unter dem Cursor stehen bleibt.
 */
export function zoomAt(vp: Viewport, zoom: number, at: XY, min = 0.1, max = 4): Viewport {
  const z = clampZoom(zoom, min, max);
  const flow = screenToFlow(at, vp);
  return { x: at.x - flow.x * z, y: at.y - flow.y * z, zoom: z };
}

/** Verschiebt den Viewport um `dx`/`dy` Screen-Pixel. */
export function panBy(vp: Viewport, dx: number, dy: number): Viewport {
  return { x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom };
}
