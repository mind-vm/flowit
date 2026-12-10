import type { FitViewOptions, Rect, Size, Viewport, XY } from '../types.ts';
import { clampZoom } from './coords.ts';

export type { Rect };

/** Minimale Node-Form, die `nodesBounds` braucht (passt auf `FlowNode`). */
export interface BoundsNode {
  position: XY;
  width?: number | undefined;
  height?: number | undefined;
}

/**
 * Umschliessendes Rechteck aller Nodes in Flow-Koordinaten.
 * Nodes ohne gemessene Groesse zaehlen mit `fallback` (Default 0x0). Leere Liste: `null`.
 */
export function nodesBounds(
  nodes: readonly BoundsNode[],
  fallback: Size = { width: 0, height: 0 },
): Rect | null {
  if (nodes.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const n of nodes) {
    const w = n.width ?? fallback.width;
    const h = n.height ?? fallback.height;
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + w);
    maxY = Math.max(maxY, n.position.y + h);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Viewport, der `bounds` in einen Container der Groesse `size` einpasst und zentriert.
 * `padding` ist der Rand je Seite als Anteil der Containergroesse (Default 10 %, mindestens 64 px);
 * der Zoom wird auf `[minZoom, maxZoom]` (Default 0.1 / 4) geklemmt.
 */
export function fitViewport(bounds: Rect, size: Size, opts: FitViewOptions = {}): Viewport {
  // Ohne explizites `padding`: 10 % der Groesse, mindestens 64 px (hoechstens 25 %), damit Controls/MiniMap
  // in den Ecken (ca. 12 px Abstand + 34 px Breite) nach fitView keinen Node verdecken, auch auf dem Handy.
  const pad = (dim: number) =>
    opts.padding !== undefined ? dim * opts.padding : Math.max(dim * 0.1, Math.min(64, dim * 0.25));
  const minZoom = opts.minZoom ?? 0.1;
  const maxZoom = opts.maxZoom ?? 4;
  const availW = size.width - 2 * pad(size.width);
  const availH = size.height - 2 * pad(size.height);
  const zx = bounds.width > 0 ? availW / bounds.width : Number.POSITIVE_INFINITY;
  const zy = bounds.height > 0 ? availH / bounds.height : Number.POSITIVE_INFINITY;
  const zoom = clampZoom(Math.min(zx, zy), minZoom, maxZoom);
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return { x: size.width / 2 - cx * zoom, y: size.height / 2 - cy * zoom, zoom };
}

/** Ueberlappen sich die Rechtecke? Beruehren der Kanten zaehlt nicht. */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Liegt `inner` vollstaendig in `outer`? (Kanten duerfen zusammenfallen.) */
export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
