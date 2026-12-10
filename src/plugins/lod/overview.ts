/**
 * Plugin lod (P26, FL-36): reine Funktionen fuer Stufen und Uebersicht (kein DOM).
 *
 * - `nextLevel`: Stufe aus dem Zoom, mit Hysterese beim Hineinzoomen.
 * - `buildOverview`: Sammelpfade (ein `d` je Farbe fuer alle Nodes, einer fuer alle Edges, einer fuer die Auswahl).
 * - `hitNode`: Treffer eines Punkts unter den Node-Rechtecken (oberster zuerst).
 */

import type { Rect, XY } from '../../types.ts';

export type LodLevel = 'full' | 'simple' | 'far';

export interface LodThresholds {
  /** Unter diesem Zoom beginnt `simple`. */
  simple: number;
  /** Unter diesem Zoom beginnt `far`. */
  far: number;
  /** Anteil, um den man ueber die Schwelle hinauszoomen muss, damit die Stufe zurueckwechselt. */
  hysteresis: number;
}

const RANK: Record<LodLevel, number> = { full: 0, simple: 1, far: 2 };

/**
 * Stufe fuer `zoom`. Weniger Detail schaltet beim Unterschreiten der Schwelle, mehr Detail erst bei
 * `schwelle * (1 + hysteresis)`; dazwischen bleibt `current`.
 */
export function nextLevel(current: LodLevel, zoom: number, t: LodThresholds): LodLevel {
  const down: LodLevel = zoom < t.far ? 'far' : zoom < t.simple ? 'simple' : 'full';
  const up: LodLevel =
    zoom < t.far * (1 + t.hysteresis)
      ? 'far'
      : zoom < t.simple * (1 + t.hysteresis)
        ? 'simple'
        : 'full';
  if (RANK[down] > RANK[current]) return down;
  if (RANK[up] < RANK[current]) return up;
  return current;
}

export interface OverviewNode {
  id: string;
  rect: Rect;
  /** CSS-Farbe; `undefined` = Default-Pfad (`--flowit-lod-node`). */
  color?: string | undefined;
  zIndex?: number;
}

export interface OverviewEdge {
  from: Rect;
  to: Rect;
}

export interface OverviewPaths {
  /** `d` je Farbe; Schluessel `''` ist der Default-Pfad. */
  nodes: Map<string, string>;
  edges: string;
  selected: string;
}

const n = (v: number): string => String(Math.round(v * 10) / 10);
const rectPath = (r: Rect): string =>
  `M${n(r.x)} ${n(r.y)}h${n(r.width)}v${n(r.height)}h${n(-r.width)}z`;

/** Baut die Sammelpfade; Nodes aus `selected` landen zusaetzlich im Auswahlpfad. */
export function buildOverview(
  nodes: readonly OverviewNode[],
  edges: readonly OverviewEdge[],
  selected: ReadonlySet<string>,
): OverviewPaths {
  const byColor = new Map<string, string[]>();
  const sel: string[] = [];
  for (const node of nodes) {
    const key = node.color ?? '';
    const p = rectPath(node.rect);
    const list = byColor.get(key);
    if (list) list.push(p);
    else byColor.set(key, [p]);
    if (selected.has(node.id)) sel.push(p);
  }
  const out = new Map<string, string>();
  for (const [k, list] of byColor) out.set(k, list.join(''));
  const e: string[] = [];
  for (const edge of edges) {
    // Gerade von der Mitte der rechten Kante der Quelle zur Mitte der linken Kante des Ziels.
    e.push(
      `M${n(edge.from.x + edge.from.width)} ${n(edge.from.y + edge.from.height / 2)}L${n(edge.to.x)} ${n(edge.to.y + edge.to.height / 2)}`,
    );
  }
  return { nodes: out, edges: e.join(''), selected: sel.join('') };
}

/** Oberster Node (hoechste `zIndex`, bei Gleichstand der letzte) unter `p`; `null` ohne Treffer. */
export function hitNode(nodes: readonly OverviewNode[], p: XY): string | null {
  let best: OverviewNode | null = null;
  for (const node of nodes) {
    const r = node.rect;
    if (p.x < r.x || p.x > r.x + r.width || p.y < r.y || p.y > r.y + r.height) continue;
    if (!best || (node.zIndex ?? 0) >= (best.zIndex ?? 0)) best = node;
  }
  return best?.id ?? null;
}

/** Ob `inner` ganz in `outer` liegt. */
export const contains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** Rechteck, je Seite um den Anteil `f` der eigenen Breite/Hoehe vergroessert. */
export const grow = (r: Rect, f: number): Rect => ({
  x: r.x - r.width * f,
  y: r.y - r.height * f,
  width: r.width * (1 + 2 * f),
  height: r.height * (1 + 2 * f),
});
