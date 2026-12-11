/**
 * Plugin export: reine Hilfen ohne DOM (Bereich, Rechtecke, Handle-Schaetzung, Farben, Textkuerzung).
 */

import type { HandleBounds, HandleDef, Rect, Side, Viewport } from '../../types.ts';

/** Vereinigung zweier Rechtecke; `null` zaehlt als leer. */
export const union = (a: Rect | null, b: Rect): Rect => {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

/** Rechteck um `pad` je Seite vergroessert (leer: 0x0 am Ursprung). */
export const grow = (r: Rect | null, pad: number): Rect =>
  r
    ? { x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad }
    : { x: -pad, y: -pad, width: 2 * pad, height: 2 * pad };

/** Sichtbarer Ausschnitt in Flow-Koordinaten. */
export const viewRect = (vp: Viewport, width: number, height: number): Rect => ({
  x: -vp.x / vp.zoom,
  y: -vp.y / vp.zoom,
  width: width / vp.zoom,
  height: height / vp.zoom,
});

/** Handle mit Mittelpunkt relativ zur linken oberen Ecke des Nodes. */
export interface HandlePoint {
  id: string;
  kind: 'source' | 'target';
  side: Side;
  dataType?: string | undefined;
  x: number;
  y: number;
}

/** Gemessene Handles (Rechteck) als Mittelpunkte. */
export const measured = (hs: readonly HandleBounds[]): HandlePoint[] =>
  hs.map((b) => ({ ...b, x: b.x + b.width / 2, y: b.y + b.height / 2 }));

/** Blueprint-Masse (CSS `blueprint.css`): Abstand bis zur ersten Pin-Mitte und Zeilenhoehe in px. */
export const BP_ROW = 32;
export const bpHeader = (fontSize: number, subtitle: boolean): number =>
  21 + fontSize * 1.2 + (subtitle ? 14.4 : 0);

/**
 * Geschaetzte Handle-Mitten eines nie gemessenen Nodes (Culling): Blueprint-Pins (`rows`) untereinander,
 * sonst wie das CSS mittig auf der Seite.
 */
export function estimate(
  defs: readonly HandleDef[],
  w: number,
  h: number,
  rows?: { top: number },
): HandlePoint[] {
  const n = { target: 0, source: 0 };
  return defs.map((d) => {
    let x = d.side === 'left' ? 0 : d.side === 'right' ? w : w / 2;
    let y = d.side === 'top' ? 0 : d.side === 'bottom' ? h : h / 2;
    if (rows) {
      x = d.kind === 'target' ? 0 : w;
      y = rows.top + 14 + BP_ROW * n[d.kind]++;
    }
    return { ...d, x, y };
  });
}

/** `[r, g, b]` als `#rrggbb`. */
export const hex = (r: number, g: number, b: number): string =>
  `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;

/**
 * Kuerzt `text` mit Auslassungszeichen, bis `measure(text) <= max` (erst anteilig, dann zeichenweise).
 */
export function fitText(text: string, max: number, measure: (s: string) => number): string {
  const w = measure(text);
  if (w <= max) return text;
  let s = text.slice(0, Math.ceil((text.length * max) / w));
  while (s && measure(`${s}…`) > max) s = s.slice(0, -1);
  return s && `${s.trimEnd()}…`;
}

/** Pfad eines Rechtecks mit gerundeten oberen Ecken (Kopfzeilen). */
export const topRounded = (x: number, y: number, w: number, h: number, r: number): string => {
  const q = Math.max(0, r);
  return `M${x} ${y + h}V${y + q}A${q} ${q} 0 0 1 ${x + q} ${y}H${x + w - q}A${q} ${q} 0 0 1 ${x + w} ${y + q}V${y + h}Z`;
};

/** Groesste Canvas-Kante in px (Chrome, Firefox, Safari Desktop). */
export const MAX_SIDE = 16384;

/** Prueft die PNG-Groesse; wirft mit Begruendung, wenn sie die Grenze ueberschreitet. */
export function checkCanvas(w: number, h: number, maxPixels: number): void {
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > maxPixels)
    throw new RangeError(`[flowit] export: ${w}x${h} px > Canvas-Grenze`);
}
