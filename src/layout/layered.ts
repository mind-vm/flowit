/**
 * Mini-Layout (P31): pures Modul ohne DOM und Store, Ebenen von links nach rechts.
 * Bewusst klein; ein echtes Auto-Layout-Plugin ist Etappe (c) (P33 erweitert dieses Modul).
 *
 * Drei getrennte Schritte:
 *   1. `assignRanks`      Rueckkanten finden (Zyklen tolerieren), Ebene = laengster Pfad
 *   2. `orderRanks`       Reihenfolge je Ebene, eine Barycenter-Runde gegen Kreuzungen
 *   3. `assignCoordinates` Spalten und Zeilen aus Node-Groessen plus Abstaenden
 * Deterministisch: gleiche Eingabe, gleiche Positionen.
 */

import type { Size, XY } from '../types.ts';

export interface LayoutNode extends Size {
  id: string;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

/** Laufrichtung der Ebenen. Bisher ist nur `'LR'` umgesetzt; die anderen folgen mit P33. */
export type LayoutDirection = 'LR' | 'RL' | 'TB' | 'BT';

export interface LayoutOptions {
  /** Laufrichtung (Default `'LR'`). Andere Werte werden noch wie `'LR'` behandelt. */
  direction?: LayoutDirection;
  /** Abstand zwischen Ebenen (Default 80). */
  gapX?: number;
  /** Abstand zwischen Nodes einer Ebene (Default 40). */
  gapY?: number;
}

/** Ergebnis von Schritt 1: Ebene je Node-Index plus der Graph ohne Rueckkanten. */
export interface Ranking {
  rank: number[];
  preds: number[][];
  succs: number[][];
}

/** Groesse eines Nodes ohne Messung: grobe Schaetzung nach Typ und Inhalt (eher zu gross als zu klein). */
export function estimateSize(node: {
  type?: string;
  width?: number;
  height?: number;
  data?: unknown;
}): Size {
  if (typeof node.width === 'number' && typeof node.height === 'number') {
    return { width: node.width, height: node.height };
  }
  const d = (node.data ?? {}) as Record<string, unknown>;
  let w: number;
  let h: number;
  if (node.type === 'bp-reroute') {
    w = 22;
    h = 22;
  } else if (node.type === 'comment') {
    w = 320;
    h = 200;
  } else if (Array.isArray(d.pins)) {
    const pins = d.pins as { kind?: string; label?: string }[];
    const rows = Math.max(
      1,
      pins.filter((p) => p.kind === 'target').length,
      pins.filter((p) => p.kind === 'source').length,
    );
    const longest = Math.max(0, ...pins.map((p) => (p.label ?? '').length));
    const title = String(d.title ?? '').length;
    const fields = Array.isArray(d.fields) && d.fields.length ? 120 : 0;
    w = Math.max(190, 60 + longest * 14 + fields, 56 + title * 8);
    h = 44 + (d.subtitle ? 14 : 0) + rows * 30 + 12;
  } else {
    w = Math.max(140, 40 + String(d.label ?? '').length * 8);
    h = 48;
  }
  return { width: node.width ?? w, height: node.height ?? h };
}

/** Schritt 1: Ebenen. Rueckkanten (DFS in Dokumentreihenfolge) zaehlen nicht; Ebene = laengster Pfad. */
export function assignRanks(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[]): Ranking {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const out: number[][] = nodes.map(() => []);
  for (const e of edges) {
    const s = index.get(e.source);
    const t = index.get(e.target);
    if (s !== undefined && t !== undefined && s !== t) out[s]?.push(t);
  }

  const state = new Array<number>(nodes.length).fill(0); // 0 neu, 1 aktiv, 2 fertig
  const back = new Set<string>();
  for (let r = 0; r < nodes.length; r++) {
    if (state[r] !== 0) continue;
    const stack: [number, number][] = [[r, 0]];
    state[r] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as [number, number];
      const next = out[top[0]]?.[top[1]++];
      if (next === undefined) {
        state[top[0]] = 2;
        stack.pop();
      } else if (state[next] === 1) back.add(`${top[0]}>${next}`);
      else if (state[next] === 0) {
        state[next] = 1;
        stack.push([next, 0]);
      }
    }
  }

  const preds: number[][] = nodes.map(() => []);
  const succs: number[][] = nodes.map(() => []);
  const indeg = new Array<number>(nodes.length).fill(0);
  out.forEach((list, s) => {
    for (const t of list) {
      if (back.has(`${s}>${t}`)) continue;
      succs[s]?.push(t);
      preds[t]?.push(s);
      indeg[t] = (indeg[t] ?? 0) + 1;
    }
  });

  const rank = new Array<number>(nodes.length).fill(0);
  const queue = indeg.flatMap((d, i) => (d === 0 ? [i] : []));
  for (let q = 0; q < queue.length; q++) {
    const n = queue[q] as number;
    for (const m of succs[n] ?? []) {
      rank[m] = Math.max(rank[m] ?? 0, (rank[n] ?? 0) + 1);
      indeg[m] = (indeg[m] ?? 1) - 1;
      if (indeg[m] === 0) queue.push(m);
    }
  }
  return { rank, preds, succs };
}

/** Schritt 2: Reihenfolge je Ebene (Node-Indizes). Eine Barycenter-Runde, Ebene fuer Ebene. */
export function orderRanks(count: number, ranking: Ranking): number[][] {
  const columns: number[][] = [];
  ranking.rank.forEach((l, i) => {
    let c = columns[l];
    if (!c) {
      c = [];
      columns[l] = c;
    }
    c.push(i);
  });
  const pos = new Array<number>(count).fill(0);
  columns[0]?.forEach((n, i) => {
    pos[n] = i;
  });
  for (let l = 1; l < columns.length; l++) {
    const col = columns[l];
    if (!col) continue;
    col.forEach((n, i) => {
      pos[n] = i;
    });
    const keys = new Map(
      col.map((n) => {
        const p = ranking.preds[n] ?? [];
        return [n, p.length ? p.reduce((a, b) => a + (pos[b] ?? 0), 0) / p.length : (pos[n] ?? 0)];
      }),
    );
    col.sort((a, b) => (keys.get(a) as number) - (keys.get(b) as number) || a - b);
    col.forEach((n, i) => {
      pos[n] = i;
    });
  }
  return columns.map((c) => c ?? []);
}

/** Schritt 3: Koordinaten (linke obere Ecke). Spaltenbreite = breitester Node, jede Spalte vertikal zentriert. */
export function assignCoordinates(
  nodes: readonly LayoutNode[],
  columns: readonly (readonly number[])[],
  opts: LayoutOptions = {},
): Map<string, XY> {
  const gapX = opts.gapX ?? 80;
  const gapY = opts.gapY ?? 40;
  const heights = columns.map((c) =>
    c.reduce((s, n, i) => s + (nodes[n]?.height ?? 0) + (i > 0 ? gapY : 0), 0),
  );
  const maxH = Math.max(0, ...heights);
  const result = new Map<string, XY>();
  let x = 0;
  columns.forEach((col, l) => {
    let y = Math.round((maxH - (heights[l] ?? 0)) / 2);
    let w = 0;
    for (const n of col) {
      const node = nodes[n] as LayoutNode;
      result.set(node.id, { x, y });
      y += node.height + gapY;
      w = Math.max(w, node.width);
    }
    x += w + gapX;
  });
  return result;
}

/** Positionen (linke obere Ecke) je Node-ID. Kanten zu unbekannten Nodes werden ignoriert. */
export function layoutLayered(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: LayoutOptions = {},
): Map<string, XY> {
  const ranking = assignRanks(nodes, edges);
  const columns = orderRanks(nodes.length, ranking);
  return assignCoordinates(nodes, columns, opts);
}
