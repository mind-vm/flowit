/**
 * Floating Edges (FL-109): Pfad von Rand zu Rand der beiden Nodes, unabhaengig von Handles. Pur, ohne DOM.
 *
 * Der Pfad liegt auf der Verbindung der Node-Mitten. Parallele Edges desselben Paars (auch in Gegenrichtung) bekommen
 * je eine Spur (`EdgePathInput.parallel.lane`) und werden als Bogen (quadratische Bezier-Kurve) auseinandergezogen;
 * eine einzelne Edge ist gerade (`curvature: 0`) oder leicht gebogen. Start und Ende sitzen auf dem Rand des
 * jeweiligen Rechtecks in Richtung des Kontrollpunkts, sodass der Pfeil (`markerEnd`) am Rand des Ziels steht.
 * Eine Edge auf sich selbst wird eine Schleife oben rechts am Node.
 */

import type {
  EdgePathInput,
  EdgeType,
  ParallelInfo,
  PathResult,
  Rect,
  Side,
  XY,
} from '../types.ts';

export interface FloatingEdgeOptions {
  /**
   * Grundbogen relativ zur Laenge (0 = gerade, `0.2` = Scheitel bei 20 % der Laenge neben der Geraden). Default `0`.
   * Positiv biegt nach links (in Laufrichtung), so liegen zwei gebogene Gegenrichtungs-Edges nie aufeinander.
   */
  curvature?: number;
  /** Abstand paralleler Edges am Scheitel in px (je Spur). Default `28`. */
  spread?: number;
  /** Abstand der Endpunkte vom Rand des Nodes in px. Default `2`. */
  gap?: number;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Schnittpunkt des Strahls von der Mitte `c` in Richtung `dir` mit dem Rand von `r` (plus `gap`), und die Seite. */
export function borderPoint(r: Rect, dir: XY, gap = 0): { x: number; y: number; side: Side } {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const len = Math.hypot(dir.x, dir.y);
  if (len < 1e-9) return { x: cx, y: cy, side: 'right' };
  const ux = dir.x / len;
  const uy = dir.y / len;
  const tx = Math.abs(ux) > 1e-9 ? r.width / 2 / Math.abs(ux) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(uy) > 1e-9 ? r.height / 2 / Math.abs(uy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty) + gap;
  const side: Side = tx <= ty ? (ux > 0 ? 'right' : 'left') : uy > 0 ? 'bottom' : 'top';
  return { x: cx + ux * t, y: cy + uy * t, side };
}

/** Ein Punkt ohne Ausdehnung, falls ein Rechteck fehlt (Connection-Line, Export ohne Editor). */
const pointRect = (x: number, y: number): Rect => ({ x, y, width: 0, height: 0 });

/** Schleife an einem Node (Quelle = Ziel): oben aus dem Node, rechts wieder hinein; Spuren werden groesser. */
function loopPath(r: Rect, same: number, spread: number, gap: number): PathResult {
  const size = 40 + same * spread;
  const sx = r.x + r.width - Math.min(r.width / 2, 18);
  const sy = r.y - gap;
  const tx = r.x + r.width + gap;
  const ty = r.y + Math.min(r.height / 2, 18);
  const c1 = { x: sx, y: sy - size };
  const c2 = { x: tx + size, y: ty };
  return {
    d: `M ${r2(sx)},${r2(sy)} C ${r2(c1.x)},${r2(c1.y)} ${r2(c2.x)},${r2(c2.y)} ${r2(tx)},${r2(ty)}`,
    labelX: (sx + 3 * c1.x + 3 * c2.x + tx) / 8,
    labelY: (sy + 3 * c1.y + 3 * c2.y + ty) / 8,
  };
}

/**
 * Pfad einer Floating Edge. Nutzt `sourceRect`/`targetRect` und `parallel` aus `p` (Edge-Types mit
 * `floating: true`); fehlen sie, laeuft der Pfad zwischen `sourceX/Y` und `targetX/Y`.
 */
export function floatingPath(p: EdgePathInput, o: FloatingEdgeOptions = {}): PathResult {
  const spread = o.spread ?? 28;
  const gap = o.gap ?? 2;
  const curvature = o.curvature ?? 0;
  const sr = p.sourceRect ?? pointRect(p.sourceX, p.sourceY);
  const tr = p.targetRect ?? pointRect(p.targetX, p.targetY);
  const lane = p.parallel?.lane ?? 0;
  if (p.source !== undefined && p.source === p.target && p.sourceRect)
    return loopPath(sr, p.parallel?.same ?? 0, spread, gap);

  const s0 = { x: sr.x + sr.width / 2, y: sr.y + sr.height / 2 };
  const t0 = { x: tr.x + tr.width / 2, y: tr.y + tr.height / 2 };
  const dx = t0.x - s0.x;
  const dy = t0.y - s0.y;
  const len = Math.hypot(dx, dy);
  // Linke Normale in Laufrichtung (y waechst nach unten): (dy, -dx) / len.
  const nx = len > 1e-9 ? dy / len : 0;
  const ny = len > 1e-9 ? -dx / len : -1;
  // Gerade: Spuren symmetrisch um die Mittellinie. Gebogen: jede Richtung auf ihrer linken Seite, Spuren nach aussen
  // (sonst heben sich Grundbogen und Spur der Gegenrichtung auf).
  const bulge =
    curvature === 0
      ? lane * spread
      : curvature * len + Math.sign(curvature) * (p.parallel?.same ?? 0) * spread;
  if (Math.abs(bulge) < 0.01) {
    const a = borderPoint(sr, { x: dx, y: dy }, gap);
    const b = borderPoint(tr, { x: -dx, y: -dy }, gap);
    return {
      d: `M ${r2(a.x)},${r2(a.y)} L ${r2(b.x)},${r2(b.y)}`,
      labelX: (a.x + b.x) / 2,
      labelY: (a.y + b.y) / 2,
    };
  }
  // Quadratische Kurve mit Scheitel `bulge` neben der Mitte: Kontrollpunkt bei doppeltem Abstand.
  const c = { x: (s0.x + t0.x) / 2 + nx * 2 * bulge, y: (s0.y + t0.y) / 2 + ny * 2 * bulge };
  const a = borderPoint(sr, { x: c.x - s0.x, y: c.y - s0.y }, gap);
  const b = borderPoint(tr, { x: c.x - t0.x, y: c.y - t0.y }, gap);
  return {
    d: `M ${r2(a.x)},${r2(a.y)} Q ${r2(c.x)},${r2(c.y)} ${r2(b.x)},${r2(b.y)}`,
    labelX: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x,
    labelY: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y,
  };
}

/**
 * Edge-Type fuer Netzwerke (FL-109): Rand zu Rand, Handles egal, parallele Edges auseinander.
 * `edgeTypes: { link: floatingEdge({ curvature: 0.15, spread: 32 }) }`. Eingebaut sind `floating` (gerade, parallele
 * als Bogen) und `floating-curved` (`curvature: 0.12`).
 */
export function floatingEdge(o: FloatingEdgeOptions = {}): EdgeType {
  return { floating: true, path: (p) => floatingPath(p, o) };
}

/**
 * Lage einer Edge unter den parallelen Edges ihres Node-Paars (FL-109). `edges` sind alle Edges, die an `source` oder
 * `target` haengen (mehr schadet nicht); gezaehlt werden die mit demselben ungeordneten Paar, geordnet nach ID.
 * Kanonische Richtung des Paars: kleinere Node-ID zuerst; `lane` ist auf die eigene Richtung bezogen.
 */
export function parallelInfo(
  id: string,
  source: string,
  target: string,
  edges: Iterable<{ id: string; source: string; target: string }>,
): ParallelInfo {
  const pair: string[] = [];
  const same: string[] = [];
  for (const e of edges) {
    const fwd = e.source === source && e.target === target;
    if (fwd || (e.source === target && e.target === source)) {
      pair.push(e.id);
      if (fwd) same.push(e.id);
    }
  }
  if (!pair.includes(id)) {
    pair.push(id);
    same.push(id);
  }
  pair.sort();
  same.sort();
  const index = pair.indexOf(id);
  const k = index - (pair.length - 1) / 2;
  return {
    index,
    count: pair.length,
    lane: source > target ? -k : k,
    same: same.indexOf(id),
    sameCount: same.length,
  };
}
