/** Ausrichtungs-Berechnung der Helper Lines (DOM-frei, Flow-Koordinaten). */

import type { Rect } from '../../types.ts';

/** Linie auf einer Achse: `pos` ist die feste Koordinate, `from`/`to` die Ausdehnung. */
export interface AlignLine {
  pos: number;
  from: number;
  to: number;
}

export interface Alignment {
  /** Verschiebung, die das Rechteck einrasten laesst (0 = kein Treffer). */
  dx: number;
  dy: number;
  /** Senkrechte Linien (feste x-Koordinate) und waagerechte Linien (feste y-Koordinate) nach dem Einrasten. */
  vLines: AlignLine[];
  hLines: AlignLine[];
}

interface Anchored {
  anchors: number[];
  from: number;
  to: number;
}

const EPS = 0.001;

const anchors = (start: number, size: number): number[] => [start, start + size / 2, start + size];

/** Kleinste Abweichung zwischen den Ankern (Kante/Mitte/Kante) von `a` und denen von `b`, sonst `null`. */
function bestDelta(a: number[], b: Anchored[], tol: number): number | null {
  let best: number | null = null;
  for (const p of a)
    for (const o of b)
      for (const q of o.anchors) {
        const d = q - p;
        if (Math.abs(d) <= tol && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
  return best;
}

function collect(mine: number[], others: Anchored[], from: number, to: number): AlignLine[] {
  const lines = new Map<number, AlignLine>();
  for (const o of others)
    for (const p of mine)
      for (const q of o.anchors) {
        if (Math.abs(p - q) > EPS) continue;
        const l = lines.get(q) ?? { pos: q, from, to };
        l.from = Math.min(l.from, o.from);
        l.to = Math.max(l.to, o.to);
        lines.set(q, l);
      }
  return [...lines.values()];
}

/**
 * Richtet `rect` an Kanten und Mitten der `others` aus, wenn der Abstand <= `tolerance` ist.
 * Je Achse gewinnt die kleinste Abweichung. Die Linien beziehen sich auf die eingerastete Lage.
 */
export function computeAlignment(
  rect: Rect,
  others: readonly Rect[],
  tolerance: number,
): Alignment {
  const ox = others.map((o) => ({ anchors: anchors(o.x, o.width), from: o.y, to: o.y + o.height }));
  const oy = others.map((o) => ({ anchors: anchors(o.y, o.height), from: o.x, to: o.x + o.width }));
  const dx = bestDelta(anchors(rect.x, rect.width), ox, tolerance) ?? 0;
  const dy = bestDelta(anchors(rect.y, rect.height), oy, tolerance) ?? 0;
  const x = rect.x + dx;
  const y = rect.y + dy;
  return {
    dx,
    dy,
    vLines: collect(anchors(x, rect.width), ox, y, y + rect.height),
    hLines: collect(anchors(y, rect.height), oy, x, x + rect.width),
  };
}

/**
 * Suchbereich fuer Kandidaten (FL-35): der Sichtbereich `view` (Flow-Koordinaten) vereinigt mit `rect`, beide um
 * `tolerance` erweitert. Nur Nodes, die sichtbar oder in Reichweite sind, taugen als Ausrichtungsziel; ein Treffer
 * auf der Mittelachse kann weit entfernt in der anderen Achse liegen, darum reicht die Nachbarschaft allein nicht.
 */
export function candidateRect(rect: Rect, view: Rect | null, tolerance: number): Rect {
  const v = view ?? rect;
  const x0 = Math.min(rect.x, v.x) - tolerance;
  const y0 = Math.min(rect.y, v.y) - tolerance;
  const x1 = Math.max(rect.x + rect.width, v.x + v.width) + tolerance;
  const y1 = Math.max(rect.y + rect.height, v.y + v.height) + tolerance;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
