/** Reine Geometrie der MiniMap (DOM-frei, testbar). */

import type { Rect, Size, Viewport, XY } from '../../types.ts';

/** Sichtbarer Flow-Bereich des Viewports in Flow-Koordinaten. */
export function viewRect(vp: Viewport, size: Size): Rect {
  return {
    x: -vp.x / vp.zoom,
    y: -vp.y / vp.zoom,
    width: size.width / vp.zoom,
    height: size.height / vp.zoom,
  };
}

/**
 * viewBox der MiniMap: umschliesst `content` und `view`, mit Rand `padding` (Anteil), zentriert und
 * auf das Seitenverhaeltnis `box` gebracht, damit Flow-Einheiten in x und y gleich skalieren.
 */
export function minimapViewBox(content: Rect | null, view: Rect, box: Size, padding = 0.1): Rect {
  const minX = Math.min(content?.x ?? view.x, view.x);
  const minY = Math.min(content?.y ?? view.y, view.y);
  const maxX = Math.max(content ? content.x + content.width : 0, view.x + view.width);
  const maxY = Math.max(content ? content.y + content.height : 0, view.y + view.height);
  let w = Math.max(maxX - minX, 1);
  let h = Math.max(maxY - minY, 1);
  const cx = minX + w / 2;
  const cy = minY + h / 2;
  const ratio = box.width / box.height;
  if (w / h < ratio) w = h * ratio;
  else h = w / ratio;
  w *= 1 + 2 * padding;
  h *= 1 + 2 * padding;
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/** Punkt in MiniMap-Pixeln (relativ zur Karte) nach Flow-Koordinaten. */
export function minimapToFlow(p: XY, vb: Rect, box: Size): XY {
  return { x: vb.x + (p.x / box.width) * vb.width, y: vb.y + (p.y / box.height) * vb.height };
}

/** Viewport, der den Flow-Punkt `c` in der Mitte eines Containers der Groesse `size` zeigt. */
export function centerViewport(c: XY, zoom: number, size: Size): Viewport {
  return { x: size.width / 2 - c.x * zoom, y: size.height / 2 - c.y * zoom, zoom };
}

/** Pfad (even-odd): ganze viewBox minus Viewport-Rechteck. */
export function maskPath(vb: Rect, v: Rect): string {
  const r = (a: Rect) => `M${a.x} ${a.y}h${a.width}v${a.height}h${-a.width}z`;
  return `${r(vb)}${r(v)}`;
}

/** Ein Node fuer den Sammelpfad. `color` ist `''` fuer den Default. */
export interface PathItem {
  rect: Rect;
  color: string;
  selected: boolean;
}

/** Ein Sammelpfad: alle Rechtecke gleicher Farbe (und gleichen Selektionszustands) in einem `d`. */
export interface PathGroup {
  color: string;
  selected: boolean;
  d: string;
}

const num = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * Fasst Nodes zu Sammelpfaden zusammen: ein Pfad je Farbe, Selektion als eigener Pfad je Farbe (zuletzt, damit
 * sie oben liegt). Die Reihenfolge der Gruppen ist stabil (erstes Auftreten, selektierte nach den normalen).
 * Gibt zusaetzlich die Gesamtgrenzen zurueck (`null` ohne Nodes).
 */
export function buildPaths(items: Iterable<PathItem>): {
  groups: PathGroup[];
  bounds: Rect | null;
} {
  const plain = new Map<string, string[]>();
  const picked = new Map<string, string[]>();
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  let any = false;
  for (const { rect: r, color, selected } of items) {
    any = true;
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
    const map = selected ? picked : plain;
    let parts = map.get(color);
    if (!parts) {
      parts = [];
      map.set(color, parts);
    }
    parts.push(`M${num(r.x)} ${num(r.y)}h${num(r.width)}v${num(r.height)}h${num(-r.width)}z`);
  }
  const groups: PathGroup[] = [];
  for (const [color, parts] of plain) groups.push({ color, selected: false, d: parts.join('') });
  for (const [color, parts] of picked) groups.push({ color, selected: true, d: parts.join('') });
  return { groups, bounds: any ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null };
}
