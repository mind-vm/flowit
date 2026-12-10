/**
 * Mini-Layout (P31): Ebenen von links nach rechts. Bewusst klein; ein echtes Auto-Layout-Plugin ist Etappe (c).
 *
 * 1. Zyklen tolerieren: Rueckkanten (DFS in Dokumentreihenfolge) werden ignoriert.
 * 2. Ebene = laengster Pfad von einer Quelle.
 * 3. Eine Barycenter-Runde je Ebene (von links nach rechts) gegen Kreuzungen.
 * 4. Spalten und Zeilen aus (geschaetzten) Node-Groessen plus Abstand; jede Spalte vertikal zentriert.
 * Deterministisch: gleiche Eingabe, gleiche Positionen.
 */

import type { Size, XY } from '../../types.ts';

export interface LayoutNode extends Size {
  id: string;
}

export interface LayoutOptions {
  /** Abstand zwischen Ebenen (Default 80). */
  gapX?: number;
  /** Abstand zwischen Nodes einer Ebene (Default 40). */
  gapY?: number;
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
    w = Math.max(
      190,
      60 + longest * 14 + (Array.isArray(d.fields) && d.fields.length ? 120 : 0),
      56 + title * 8,
    );
    h = 44 + (d.subtitle ? 14 : 0) + rows * 30 + 12;
  } else {
    w = Math.max(140, 40 + String(d.label ?? '').length * 8);
    h = 48;
  }
  return { width: node.width ?? w, height: node.height ?? h };
}

/** Positionen (linke obere Ecke) je Node-ID. Kanten zu unbekannten Nodes werden ignoriert. */
export function layoutLayered(
  nodes: readonly LayoutNode[],
  edges: readonly { source: string; target: string }[],
  opts: LayoutOptions = {},
): Map<string, XY> {
  const gapX = opts.gapX ?? 80;
  const gapY = opts.gapY ?? 40;
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const out: number[][] = nodes.map(() => []);
  for (const e of edges) {
    const s = index.get(e.source);
    const t = index.get(e.target);
    if (s !== undefined && t !== undefined && s !== t) out[s]?.push(t);
  }

  // Rueckkanten per iterativer DFS finden.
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

  // Laengster Pfad (Kahn in Dokumentreihenfolge).
  const layer = new Array<number>(nodes.length).fill(0);
  const queue = indeg.flatMap((d, i) => (d === 0 ? [i] : []));
  for (let q = 0; q < queue.length; q++) {
    const n = queue[q] as number;
    for (const m of succs[n] ?? []) {
      layer[m] = Math.max(layer[m] ?? 0, (layer[n] ?? 0) + 1);
      indeg[m] = (indeg[m] ?? 1) - 1;
      if (indeg[m] === 0) queue.push(m);
    }
  }

  const columns: number[][] = [];
  layer.forEach((l, i) => {
    let c = columns[l];
    if (!c) {
      c = [];
      columns[l] = c;
    }
    c.push(i);
  });

  // Eine Barycenter-Runde: Ebene fuer Ebene nach mittlerer Position der Vorgaenger sortieren.
  const rank = new Array<number>(nodes.length).fill(0);
  columns[0]?.forEach((n, i) => {
    rank[n] = i;
  });
  for (let l = 1; l < columns.length; l++) {
    const col = columns[l];
    if (!col) continue;
    const key = (n: number) => {
      const p = preds[n] ?? [];
      return p.length ? p.reduce((a, b) => a + (rank[b] ?? 0), 0) / p.length : (rank[n] ?? 0);
    };
    col.forEach((n, i) => {
      rank[n] = i;
    });
    const keys = new Map(col.map((n) => [n, key(n)]));
    col.sort((a, b) => (keys.get(a) as number) - (keys.get(b) as number) || a - b);
    col.forEach((n, i) => {
      rank[n] = i;
    });
  }

  // Koordinaten.
  const heights = columns.map((c) =>
    (c ?? []).reduce((s, n, i) => s + (nodes[n]?.height ?? 0) + (i > 0 ? gapY : 0), 0),
  );
  const maxH = Math.max(0, ...heights);
  const result = new Map<string, XY>();
  let x = 0;
  columns.forEach((col, l) => {
    if (!col) return;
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
