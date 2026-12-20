/**
 * Viewport-Grenzen (FL-108, `FlowOptions.translateExtent`): der sichtbare Ausschnitt bleibt im Rechteck; ist er groesser
 * als das Rechteck, steht das Rechteck mittig. `'content'` = Rahmen aller sichtbaren Nodes plus halbe Flaeche als Rand.
 */

import type { FlowContext, Rect, Size, Viewport } from '../types.ts';

/** Rahmen der sichtbaren Nodes (optional nur `only`) aus dem Store (FL-35, auch ungemessene); `null` ohne Nodes. */
export function visibleBounds(ctx: FlowContext, only?: ReadonlySet<string> | null): Rect | null {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = x0;
  let x1 = -x0;
  let y1 = -x0;
  for (const id of ctx.store.nodeIds.peek()) {
    if ((only && !only.has(id)) || ctx.visibility.isHidden(id, 'node')) continue;
    const r = ctx.culling.nodeRect(id);
    if (!r) continue;
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return x0 > x1 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Viewport so verschieben, dass der Ausschnitt (`view` in Screen-Pixeln) in `extent` (Flow-Koordinaten) liegt. */
export function clampToExtent(vp: Viewport, extent: Rect, view: Size): Viewport {
  const z = vp.zoom;
  const axis = (pos: number, start: number, len: number, v: number): number =>
    len * z <= v
      ? v / 2 - (start + len / 2) * z
      : Math.min(0 - start * z, Math.max(v - (start + len) * z, pos));
  const x = axis(vp.x, extent.x, extent.width, view.width);
  const y = axis(vp.y, extent.y, extent.height, view.height);
  return x === vp.x && y === vp.y ? vp : { x, y, zoom: z };
}

/** Grenzrechteck fuer den Viewport mit Zoom `zoom`, oder `null` ohne Grenze. `'content'`: O(n) je Aufruf. */
export function viewportExtent(ctx: FlowContext, zoom: number, view: Size): Rect | null {
  const te = ctx.options.translateExtent;
  if (te !== 'content') {
    if (!te) return null;
    const [[x0, y0], [x1, y1]] = te;
    return {
      x: Math.min(x0, x1),
      y: Math.min(y0, y1),
      width: Math.abs(x1 - x0),
      height: Math.abs(y1 - y0),
    };
  }
  const b = visibleBounds(ctx);
  const mx = view.width / 2 / zoom;
  const my = view.height / 2 / zoom;
  return b && { x: b.x - mx, y: b.y - my, width: b.width + 2 * mx, height: b.height + 2 * my };
}

/** Viewport auf `translateExtent` begrenzen (ohne Option, ohne Groesse des Containers: unveraendert). */
export function constrainViewport(ctx: FlowContext, vp: Viewport): Viewport {
  const { clientWidth: width, clientHeight: height } = ctx.layers.root;
  const view = { width, height };
  const extent =
    ctx.options.translateExtent && width && height && viewportExtent(ctx, vp.zoom, view);
  return extent ? clampToExtent(vp, extent, view) : vp;
}
