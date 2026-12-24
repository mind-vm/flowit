/**
 * Auto-Layout (P31, P33): pures Modul ohne DOM und Store, Ebenen in vier Richtungen.
 *
 * Schritte (je Ebene des Rahmen-Baums, siehe `layoutGraph`):
 *   1. `assignRanks`  Rueckkanten finden (Zyklen tolerieren), Ebene = laengster Pfad
 *   2. Hinweise       `rank`/`place`/`sameRank` ueberschreiben die Ebene, Widersprueche werden aufgeloest und gemeldet
 *   3. Reihenfolge    Barycenter-Laeufe, Pin-Reihenfolge (Slots) und Exec-Gewicht mindern Kreuzungen; `below`, `order`
 *   4. Koordinaten    Ebenen nach Node-Groessen; Querachse per gewichteter Isotonie (Exec-Pfad gerade, keine Ueberlappung)
 * Kommentar-Rahmen werden als Cluster gelegt (Inhalt zuerst, Rahmen = Bounding-Box + Rand), `fixed`-Nodes bleiben
 * stehen, die anderen weichen aus. Deterministisch: gleiche Eingabe, gleiche Positionen.
 */

import type { NetworkLayoutOptions } from '../plugins/network-layout/network.ts';
import type { FitViewOptions, NodeLayoutHints, Rect, Size, XY } from '../types.ts';

export type { NetworkLayoutOptions, NodeLayoutHints };

/**
 * Verfahren von `layoutGraph`/`flow.layout()`: `'layered'` (eingebaut) oder ein Name aus `algorithms`; das Plugin
 * `network-layout` liefert `'force'` und `'circular'` (FL-113).
 */
export type LayoutAlgorithm = 'layered' | 'force' | 'circular' | (string & {});

/** Ein Layout-Verfahren: gleiche Ein- und Ausgabe wie `layoutGraph` (FL-113). */
export type LayoutAlgorithmFn = (
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: LayoutOptions,
) => LayoutResult;

/** Weitere Verfahren nach Name, z. B. `networkLayout()` aus dem Plugin `network-layout`. */
export type LayoutAlgorithms = Record<string, LayoutAlgorithmFn>;

/** Laufrichtung der Ebenen: `LR` links nach rechts, `RL`, `TB` oben nach unten, `BT`. */
export type LayoutDirection = 'LR' | 'RL' | 'TB' | 'BT';

export interface LayoutNode extends Size {
  id: string;
  /** Hinweise (`rank`, `place`, `sameRank`, `fixed`, `order`). */
  layout?: NodeLayoutHints;
  /** Aktuelle linke obere Ecke: Anker des Ergebnisses und Position von `fixed`-Nodes. */
  position?: XY;
  /** ID des Kommentar-Rahmens, in dem der Node liegt (innerster Rahmen). */
  group?: string;
  /** Kommentar-Rahmen: wird um seinen Inhalt neu aufgespannt. */
  frame?: boolean;
  /** Querversatz der Hauptlinie (Exec-Pin) von der Oberkante; Default Mitte. Nur bei LR/RL wirksam. */
  anchor?: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
  /** Exec-Edge (Blueprint): Vorrang, gerader Pfad. */
  exec?: boolean;
  /** Lage des Quell-Pins am Node, 0..1 (Pin-Reihenfolge); mindert Kreuzungen. */
  sourceSlot?: number;
  /** Lage des Ziel-Pins am Node, 0..1. */
  targetSlot?: number;
}

export interface LayoutOptions {
  /** Laufrichtung (Default `'LR'`). */
  direction?: LayoutDirection;
  /** Horizontaler Abstand (Default: 80 zwischen Ebenen bei LR/RL, 40 zwischen Nodes bei TB/BT). */
  gapX?: number;
  /** Vertikaler Abstand (Default: 40 zwischen Nodes bei LR/RL, 80 zwischen Ebenen bei TB/BT). */
  gapY?: number;
  /** Linke obere Ecke des Ergebnisses; Default: Ecke der bisherigen Positionen, sonst 0/0. */
  anchor?: XY;
  /** Rand um den Inhalt eines Kommentar-Rahmens (Default 24). */
  framePadding?: number;
  /** Zusatzhoehe oben im Rahmen fuer die Kopfzeile (Default 36). */
  frameHeader?: number;
  /**
   * Richtung nur fuer die Wurzelebene (Rahmen und lose Nodes, FL-95); der Inhalt jedes Rahmens laeuft in `direction`.
   * Gesetzt zaehlen auf der Wurzelebene nur Exec-Kanten fuer die Ebenen (gibt es dort keine, alle Kanten).
   * Default: `direction`.
   */
  frameFlow?: LayoutDirection;
  /**
   * Verfahren (FL-110, FL-113): `'layered'` (Default, Ebenen fuer Ablaeufe) oder ein Name aus `algorithms`, etwa
   * `'force'` und `'circular'` aus `networkLayout()` (Plugin `network-layout`). Unbekannt: Warnung
   * `unknown-algorithm`, nichts wird bewegt.
   */
  algorithm?: LayoutAlgorithm;
  /** Weitere Verfahren nach Name (FL-113), z. B. `algorithms: networkLayout()`. */
  algorithms?: LayoutAlgorithms;
  /** Abstaende und Schritte der Netzwerk-Verfahren (`edgeLength`, `gap`, `iterations`, `seed`). */
  network?: NetworkLayoutOptions;
}

export type LayoutWarningCode =
  | 'conflict'
  | 'unknown-ref'
  | 'cycle'
  | 'no-parent'
  | 'fixed-ref'
  | 'order-duplicate'
  | 'fixed-overlap'
  | 'frame-fixed'
  /** `flow.layout()` im Nur-Lese-Modus ohne `layout({ allowReadonly: true })` (FL-94). */
  | 'readonly'
  /** `algorithm` ist weder `'layered'` noch in `algorithms` (FL-113): nichts wird bewegt. */
  | 'unknown-algorithm';

export interface LayoutWarning {
  code: LayoutWarningCode;
  /** Node, auf den sich die Warnung bezieht. */
  id: string;
  message: string;
}

export interface LayoutResult {
  /** Neue linke obere Ecke je Node (ohne `fixed`-Nodes). Rahmen sind enthalten. */
  positions: Map<string, XY>;
  /** Neue Groesse je Kommentar-Rahmen, der um Inhalt aufgespannt wurde. */
  sizes: Map<string, Size>;
  warnings: LayoutWarning[];
}

/** Optionen von `flow.layout()` (Plugin `layout`). */
export interface FlowLayoutOptions {
  direction?: LayoutDirection;
  /** Verfahren: `'layered'` (Default) oder ein Name aus `algorithms` (FL-110, FL-113). */
  algorithm?: LayoutAlgorithm;
  /** Weitere Verfahren fuer diesen Aufruf (ergaenzen die des Plugins). */
  algorithms?: LayoutAlgorithms;
  /** Optionen der Netzwerk-Verfahren. */
  network?: NetworkLayoutOptions;
  /** Richtung der Wurzelebene (Rahmen untereinander: `'TB'`), siehe `LayoutOptions.frameFlow`. */
  frameFlow?: LayoutDirection;
  /** Abstaende (`gapX`, `gapY`, Rahmen-Rand). */
  spacing?: Pick<LayoutOptions, 'gapX' | 'gapY' | 'framePadding' | 'frameHeader'>;
  /** Positionen ueber ~250 ms interpolieren (nicht bei `prefers-reduced-motion`). */
  animate?: boolean;
  /** Nur selektierte Nodes anordnen, der Rest bleibt stehen. */
  selectionOnly?: boolean;
  /** Danach `fitView` aufrufen. */
  fitView?: boolean | FitViewOptions;
}

export interface FlowLayoutResult {
  /** Anzahl Nodes, deren Position oder Groesse sich geaendert hat. */
  changed: number;
  warnings: LayoutWarning[];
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
    if (node.type === 'blueprint' && d.compact === true) {
      // Kompakt (FL-96): kein Kopf, Titel (1,5rem, gemessen 11-12 px je Zeichen) zwischen den Spalten, ohne 190.
      w = Math.max(80, 40 + longest * 14 + fields + title * 12);
      h = 16 + rows * 30;
    } else {
      w = Math.max(190, 60 + longest * 14 + fields, 56 + title * 8);
      h = 44 + (d.subtitle ? 14 : 0) + rows * 30 + 12;
    }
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

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

type Warn = (code: LayoutWarningCode, id: string, message: string) => void;

interface Cfg {
  horiz: boolean;
  dir: LayoutDirection;
  rankGap: number;
  nodeGap: number;
  pad: number;
  head: number;
}

/** Ein Element einer Ebene des Rahmen-Baums: Node oder Rahmen-Cluster. */
interface Item {
  id: string;
  w: number;
  h: number;
  hints: NodeLayoutHints;
  anchor?: number;
}

interface IEdge {
  s: number;
  t: number;
  exec: boolean;
  ss: number;
  ts: number;
}

interface Arranged {
  /** Linke obere Ecke je Item, Bounding-Box beginnt bei 0/0. */
  pos: Map<string, XY>;
  /** Items in Ebenen- und Reihenfolge. */
  order: string[];
  size: Size;
}

type Kind =
  | { t: 'rank'; v: number }
  | { t: 'edge'; v: 'first' | 'last' }
  | { t: 'same'; j: number }
  | { t: 'place'; how: 'before' | 'after' | 'below'; p: number };

/** Parent je Item: Quelle der ersten eingehenden Edge, Exec-Edges haben Vorrang. */
function parentsOf(n: number, edges: readonly IEdge[]): number[] {
  const parent = new Array<number>(n).fill(-1);
  const exec = new Array<boolean>(n).fill(false);
  for (const e of edges) {
    if (e.exec && !exec[e.t]) {
      parent[e.t] = e.s;
      exec[e.t] = true;
    } else if (!exec[e.t] && (parent[e.t] as number) < 0) parent[e.t] = e.s;
  }
  return parent;
}

/**
 * Ebenen mit Hinweisen. Vorrang bei mehreren Hinweisen an einem Node: `rank` vor `sameRank` vor `place`
 * (Rest wird als `conflict` gemeldet). `first`/`last` gelten zuletzt (kleinste/groesste Ebene der uebrigen Nodes).
 * Abhaengigkeitszyklen (`sameRank` a->b->a) loesen sich, indem der erste erreichte Hinweis entfaellt (`cycle`).
 * Ebenen sind dicht (leere Ebenen entfallen); negative Ebenen (`before` am ersten Node) werden nach oben geschoben.
 */
function resolveRanks(
  items: readonly Item[],
  edges: readonly IEdge[],
  ranking: Ranking,
  warn: Warn,
): { rank: number[]; below: [number, number][] } {
  const n = items.length;
  const idx = new Map(items.map((it, i) => [it.id, i]));
  const parent = parentsOf(n, edges);
  const kind: (Kind | null)[] = items.map((it, i) => {
    const h = it.hints;
    const given = (['rank', 'sameRank', 'place'] as const).filter((k) => h[k] !== undefined);
    if (given.length > 1)
      warn('conflict', it.id, `${given.join(' + ')} set: "${given[0]}" wins, the rest is ignored`);
    if (given[0] === 'rank') {
      const v = h.rank;
      if (v === 'first' || v === 'last') return { t: 'edge', v };
      return typeof v === 'number' && Number.isFinite(v) ? { t: 'rank', v: Math.round(v) } : null;
    }
    if (given[0] === 'sameRank') {
      const j = idx.get(h.sameRank as string);
      if (j === undefined || j === i) {
        warn('unknown-ref', it.id, `sameRank "${h.sameRank}" is not in the layout`);
        return null;
      }
      return { t: 'same', j };
    }
    if (given[0] === 'place') {
      const p = parent[i] as number;
      if (p < 0) {
        warn('no-parent', it.id, `place "${h.place}" needs an incoming edge (parent)`);
        return null;
      }
      return h.place === 'before' || h.place === 'after' || h.place === 'below'
        ? { t: 'place', how: h.place, p }
        : null;
    }
    return null;
  });

  const rk = new Array<number>(n).fill(0);
  const st = new Array<number>(n).fill(0); // 0 neu, 1 aktiv, 2 fertig
  const fin = (i: number): number => {
    if (st[i] === 2) return rk[i] as number;
    st[i] = 1;
    const base = (): number => {
      let m = -1;
      for (const p of ranking.preds[i] ?? []) if (st[p] !== 1) m = Math.max(m, fin(p));
      return m + 1;
    };
    const k = kind[i];
    let r: number;
    if (k?.t === 'rank') r = k.v;
    else if (k?.t === 'same' || k?.t === 'place') {
      const d = k.t === 'same' ? k.j : k.p;
      if (st[d] === 1) {
        warn(
          'cycle',
          (items[i] as Item).id,
          'rank hints depend on each other: this hint is ignored',
        );
        kind[i] = null;
        r = base();
      } else {
        const dr = fin(d);
        r = k.t === 'same' ? dr : k.how === 'before' ? dr - 1 : k.how === 'after' ? dr + 1 : dr;
      }
    } else r = base();
    rk[i] = r;
    st[i] = 2;
    return r;
  };
  const topo = [...ranking.rank.keys()].sort(
    (a, b) => (ranking.rank[a] as number) - (ranking.rank[b] as number) || a - b,
  );
  for (const i of topo) fin(i);

  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const r of rk) {
    lo = Math.min(lo, r);
    hi = Math.max(hi, r);
  }
  kind.forEach((k, i) => {
    if (k?.t === 'edge') rk[i] = k.v === 'first' ? lo : hi;
  });
  const levels = [...new Set(rk)].sort((a, b) => a - b);
  const dense = new Map(levels.map((v, i) => [v, i]));
  const below: [number, number][] = [];
  kind.forEach((k, i) => {
    if (k?.t === 'place' && k.how === 'below') below.push([i, k.p]);
  });
  return { rank: rk.map((r) => dense.get(r) as number), below };
}

/**
 * Reihenfolge je Ebene: Barycenter-Laeufe vor und zurueck. Der Pin-Slot der Kante verschiebt den Schluessel
 * (Kinder folgen der Pin-Reihenfolge des Parents), Exec-Kanten zaehlen dreifach. Danach `below`, dann `order`.
 */
function orderColumns(
  items: readonly Item[],
  edges: readonly IEdge[],
  rank: readonly number[],
  below: readonly [number, number][],
  warn: Warn,
): number[][] {
  const n = items.length;
  const cols: number[][] = [];
  rank.forEach((r, i) => {
    let c = cols[r];
    if (!c) {
      c = [];
      cols[r] = c;
    }
    c.push(i);
  });
  interface Nb {
    o: number;
    w: number;
    slot: number;
  }
  const up: Nb[][] = items.map(() => []);
  const down: Nb[][] = items.map(() => []);
  for (const e of edges) {
    if ((rank[e.s] as number) >= (rank[e.t] as number)) continue;
    const w = e.exec ? 3 : 1;
    up[e.t]?.push({ o: e.s, w, slot: e.ss });
    down[e.s]?.push({ o: e.t, w, slot: e.ts });
  }
  const pf = new Array<number>(n).fill(0); // Lage in der Ebene, 0..1
  const place = (c: number[]) => {
    for (let k = 0; k < c.length; k++) pf[c[k] as number] = (k + 0.5) / c.length;
  };
  for (const c of cols) place(c);
  const sweep = (c: number[], nbs: Nb[][]) => {
    const key = new Map<number, number>();
    for (const i of c) {
      let sum = 0;
      let wsum = 0;
      for (const b of nbs[i] ?? []) {
        const len = (cols[rank[b.o] as number] as number[]).length;
        sum += b.w * ((pf[b.o] as number) + ((b.slot - 0.5) * 0.8) / len);
        wsum += b.w;
      }
      key.set(i, wsum > 0 ? sum / wsum : (pf[i] as number));
    }
    c.sort((a, b) => (key.get(a) as number) - (key.get(b) as number));
    place(c);
  };
  for (let it = 0; it < 4; it++) {
    for (let r = 1; r < cols.length; r++) sweep(cols[r] as number[], up);
    for (let r = cols.length - 2; r >= 0; r--) sweep(cols[r] as number[], down);
  }

  const lastBelow = new Map<number, number>();
  for (const [i, p] of below) {
    if (rank[i] !== rank[p]) continue;
    const c = cols[rank[i] as number] as number[];
    c.splice(c.indexOf(i), 1);
    c.splice(c.indexOf(lastBelow.get(p) ?? p) + 1, 0, i);
    lastBelow.set(p, i);
  }

  for (const c of cols) {
    const orderOf = (i: number) => (items[i] as Item).hints.order as number;
    const hinted = c
      .filter((i) => typeof (items[i] as Item).hints.order === 'number')
      .sort((a, b) => orderOf(a) - orderOf(b) || a - b);
    if (hinted.length === 0) continue;
    const set = new Set(hinted);
    const rest = c.filter((i) => !set.has(i));
    let last = -1;
    let prev = Number.NaN;
    for (const i of hinted) {
      const o = orderOf(i);
      let at = Math.max(0, Math.round(o));
      if (o === prev) {
        warn('order-duplicate', (items[i] as Item).id, `order ${o} is used twice in one level`);
        at = Math.max(at, last + 1);
      }
      at = Math.min(at, rest.length);
      rest.splice(at, 0, i);
      last = at;
      prev = o;
    }
    c.splice(0, c.length, ...rest);
  }
  return cols.map((c) => c ?? []);
}

/**
 * Positionen unter der Bedingung "jeder Node liegt hinter dem Vorgaenger plus Abstand", die die gewichtete
 * Abweichung von den Wunschpositionen `t` minimieren (gewichtete Isotonie, Pool Adjacent Violators).
 */
function separate(t: number[], w: number[], len: number[], gap: number): number[] {
  const off: number[] = [];
  let o = 0;
  for (let i = 0; i < t.length; i++) {
    off.push(o);
    o += (len[i] as number) + gap;
  }
  interface Block {
    sum: number;
    w: number;
    n: number;
  }
  const blocks: Block[] = [];
  for (let i = 0; i < t.length; i++) {
    const wi = w[i] as number;
    blocks.push({ sum: wi * ((t[i] as number) - (off[i] as number)), w: wi, n: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1] as Block;
      const a = blocks[blocks.length - 2] as Block;
      if (a.sum / a.w <= b.sum / b.w) break;
      blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, w: a.w + b.w, n: a.n + b.n });
    }
  }
  const out: number[] = [];
  for (const b of blocks)
    for (let k = 0; k < b.n; k++) out.push(b.sum / b.w + (off[out.length] as number));
  return out;
}

/** Ebenen, Reihenfolge und Koordinaten einer Ebene des Rahmen-Baums. */
function arrange(
  items: readonly Item[],
  edgeList: readonly LayoutEdge[],
  cfg: Cfg,
  warn: Warn,
): Arranged {
  const n = items.length;
  if (n === 0) return { pos: new Map(), order: [], size: { width: 0, height: 0 } };
  const idx = new Map(items.map((it, i) => [it.id, i]));
  const edges: IEdge[] = [];
  for (const e of edgeList) {
    const s = idx.get(e.source);
    const t = idx.get(e.target);
    if (s === undefined || t === undefined || s === t) continue;
    edges.push({ s, t, exec: e.exec === true, ss: e.sourceSlot ?? 0.5, ts: e.targetSlot ?? 0.5 });
  }
  const ranking = assignRanks(
    items.map((it) => ({ id: it.id, width: it.w, height: it.h })),
    edgeList,
  );
  const { rank, below } = resolveRanks(items, edges, ranking, warn);
  const cols = orderColumns(items, edges, rank, below, warn);
  const R = cols.length;

  const { horiz } = cfg;
  const la = items.map((it) => (horiz ? it.w : it.h));
  const lc = items.map((it) => (horiz ? it.h : it.w));
  const ac = items.map((it, i) =>
    horiz && it.anchor !== undefined
      ? Math.min(Math.max(it.anchor, 0), lc[i] as number)
      : (lc[i] as number) / 2,
  );

  // Ebenen entlang der Laufrichtung.
  const aStart: number[] = [];
  let A = 0;
  for (const c of cols) {
    aStart.push(A);
    A += Math.max(0, ...c.map((i) => la[i] as number)) + cfg.rankGap;
  }
  A = Math.max(0, A - cfg.rankGap);

  // Querachse: Start zentriert, danach gewichtete Laeufe vor und zurueck.
  const p = new Array<number>(n).fill(0);
  const lens = cols.map((c) =>
    c.reduce((s, i, k) => s + (lc[i] as number) + (k ? cfg.nodeGap : 0), 0),
  );
  const maxLen = Math.max(0, ...lens);
  cols.forEach((c, r) => {
    let y = (maxLen - (lens[r] as number)) / 2;
    for (const i of c) {
      p[i] = y;
      y += (lc[i] as number) + cfg.nodeGap;
    }
  });

  interface Nb {
    o: number;
    w: number;
  }
  const up: Nb[][] = items.map(() => []);
  const down: Nb[][] = items.map(() => []);
  const linkUp = new Array<number>(n).fill(-1);
  const linkDown = new Array<number>(n).fill(-1);
  const primaryChild = new Array<IEdge | undefined>(n);
  const primaryParent = new Array<IEdge | undefined>(n);
  for (const e of edges) {
    if ((rank[e.s] as number) >= (rank[e.t] as number)) continue;
    const w = e.exec ? 3 : 1;
    up[e.t]?.push({ o: e.s, w });
    down[e.s]?.push({ o: e.t, w });
    if (!e.exec) continue;
    const c = primaryChild[e.s];
    if (!c || e.ss < c.ss) primaryChild[e.s] = e;
    if (!primaryParent[e.t]) primaryParent[e.t] = e;
  }
  for (let i = 0; i < n; i++) {
    const c = primaryChild[i];
    if (c && primaryParent[c.t] === c) {
      linkDown[i] = c.t;
      linkUp[c.t] = i;
    }
  }
  const relax = (c: readonly number[], toward: 'up' | 'down') => {
    const t: number[] = [];
    const w: number[] = [];
    for (const i of c) {
      const link = (toward === 'up' ? linkUp : linkDown)[i] as number;
      const nbs = (toward === 'up' ? up : down)[i] as Nb[];
      if (link >= 0) {
        t.push((p[link] as number) + (ac[link] as number) - (ac[i] as number));
        w.push(1e5);
      } else if (nbs.length > 0) {
        let sum = 0;
        let ws = 0;
        for (const b of nbs) {
          sum += b.w * ((p[b.o] as number) + (lc[b.o] as number) / 2);
          ws += b.w;
        }
        t.push(sum / ws - (lc[i] as number) / 2);
        w.push(ws);
      } else {
        t.push(p[i] as number);
        w.push(0.5);
      }
    }
    const out = separate(
      t,
      w,
      c.map((i) => lc[i] as number),
      cfg.nodeGap,
    );
    for (let k = 0; k < c.length; k++) p[c[k] as number] = out[k] as number;
  };
  for (let it = 0; it < 4; it++) {
    for (let r = 1; r < R; r++) relax(cols[r] as number[], 'up');
    for (let r = R - 2; r >= 0; r--) relax(cols[r] as number[], 'down');
  }
  for (let r = 1; r < R; r++) relax(cols[r] as number[], 'up');

  let minC = Number.POSITIVE_INFINITY;
  let C = 0;
  for (let i = 0; i < n; i++) {
    minC = Math.min(minC, p[i] as number);
    C = Math.max(C, (p[i] as number) + (lc[i] as number));
  }
  C -= minC;

  const pos = new Map<string, XY>();
  const order: string[] = [];
  cols.forEach((c, r) => {
    for (const i of c) {
      const a = aStart[r] as number;
      const along = cfg.dir === 'RL' || cfg.dir === 'BT' ? A - a - (la[i] as number) : a;
      const cross = (p[i] as number) - minC;
      const id = (items[i] as Item).id;
      pos.set(
        id,
        horiz
          ? { x: Math.round(along), y: Math.round(cross) }
          : { x: Math.round(cross), y: Math.round(along) },
      );
      order.push(id);
    }
  });
  return { pos, order, size: horiz ? { width: A, height: C } : { width: C, height: A } };
}

interface Cluster {
  /** Position der direkten Kinder relativ zur linken oberen Ecke des Rahmens. */
  rel: Map<string, XY>;
  size: Size;
}

const hit = (a: Rect, b: Rect, m: number): boolean =>
  a.x < b.x + b.width + m &&
  b.x < a.x + a.width + m &&
  a.y < b.y + b.height + m &&
  b.y < a.y + a.height + m;

/**
 * Das Layout. Positionen je Node-ID (linke obere Ecke), neue Groessen der Kommentar-Rahmen und Warnungen.
 * Kanten zu unbekannten Nodes werden ignoriert. `fixed`-Nodes bleiben stehen und fehlen im Ergebnis.
 */
export function layoutGraph(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: LayoutOptions = {},
): LayoutResult {
  if (opts.algorithm !== undefined && opts.algorithm !== 'layered') {
    const fn = opts.algorithms?.[opts.algorithm];
    if (fn) return fn(nodes, edges, opts);
    return {
      positions: new Map(),
      sizes: new Map(),
      warnings: [
        {
          code: 'unknown-algorithm',
          id: '',
          message: `layout algorithm "${opts.algorithm}" is not registered; for 'force' or 'circular' pass algorithms: networkLayout() (plugin network-layout)`,
        },
      ],
    };
  }
  const warnings: LayoutWarning[] = [];
  const warn: Warn = (code, id, message) => void warnings.push({ code, id, message });
  const mkCfg = (dir: LayoutDirection): Cfg => {
    const horiz = dir === 'LR' || dir === 'RL';
    return {
      horiz,
      dir,
      rankGap: (horiz ? opts.gapX : opts.gapY) ?? 80,
      nodeGap: (horiz ? opts.gapY : opts.gapX) ?? 40,
      pad: opts.framePadding ?? 24,
      head: opts.frameHeader ?? 36,
    };
  };
  const cfg = mkCfg(opts.direction ?? 'LR');
  // FL-95: eigene Richtung der Wurzelebene; dort zaehlen dann nur Exec-Kanten, falls vorhanden (Datendraehte verschieben
  // keine Abschnitte).
  const flow = opts.frameFlow;
  const rootCfg = flow ? mkCfg(flow) : cfg;
  const { horiz } = rootCfg;

  const byId = new Map<string, LayoutNode>();
  for (const nd of nodes) if (!byId.has(nd.id)) byId.set(nd.id, nd);
  const ids = [...byId.keys()];

  // Rahmen-Baum: Elternrahmen je Node, Zyklen werden aufgebrochen.
  const parentOf = new Map<string, string>();
  for (const id of ids) {
    const g = (byId.get(id) as LayoutNode).group;
    if (g !== undefined && g !== id && byId.get(g)?.frame) parentOf.set(id, g);
  }
  for (const id of ids) {
    let cur = parentOf.get(id);
    for (let k = 0; cur !== undefined && k <= ids.length; k++) {
      if (cur === id) {
        parentOf.delete(id);
        break;
      }
      cur = parentOf.get(cur);
    }
  }
  const children = new Map<string | undefined, string[]>();
  for (const id of ids) {
    const p = parentOf.get(id);
    const list = children.get(p) ?? [];
    list.push(id);
    children.set(p, list);
  }

  const fixedMemo = new Map<string, boolean>();
  const isFixed = (id: string): boolean => {
    const known = fixedMemo.get(id);
    if (known !== undefined) return known;
    const nd = byId.get(id) as LayoutNode;
    let f = nd.layout?.fixed === true;
    if (!f && nd.frame) {
      f = (children.get(id) ?? []).some(isFixed);
      if (f)
        warn('frame-fixed', id, 'a frame with a fixed node stays fixed together with its content');
    }
    fixedMemo.set(id, f);
    return f;
  };

  /** Das Element der Ebene `level`, das `id` enthaelt (oder `id` selbst). */
  const lift = (id: string, level: string | undefined): string | undefined => {
    if (!byId.has(id)) return undefined;
    let cur = id;
    for (let k = 0; k <= ids.length; k++) {
      const p = parentOf.get(cur);
      if (p === level) return cur;
      if (p === undefined) return undefined;
      cur = p;
    }
    return undefined;
  };

  const clusters = new Map<string, Cluster>();
  const itemOf = (id: string, level: string | undefined): Item => {
    const nd = byId.get(id) as LayoutNode;
    const cl = nd.frame ? clusterOf(id) : undefined;
    const hints: NodeLayoutHints = { ...nd.layout };
    if (hints.sameRank !== undefined) {
      const target = hints.sameRank;
      const lifted = byId.has(target) ? lift(target, level) : undefined;
      if (lifted === undefined) {
        warn(
          'unknown-ref',
          id,
          `sameRank "${target}" is not in the layout or not in the same frame`,
        );
        delete hints.sameRank;
      } else if (level === undefined && isFixed(lifted)) {
        warn('fixed-ref', id, `sameRank "${target}" is fixed and takes no part in the levels`);
        delete hints.sameRank;
      } else hints.sameRank = lifted;
    }
    const item: Item = {
      id,
      w: cl?.size.width ?? nd.width,
      h: cl?.size.height ?? nd.height,
      hints,
    };
    if (nd.anchor !== undefined && !cl) item.anchor = nd.anchor;
    return item;
  };
  const levelEdges = (level: string | undefined, skip: (id: string) => boolean): LayoutEdge[] => {
    const out: LayoutEdge[] = [];
    for (const e of edges) {
      const s = lift(e.source, level);
      const t = lift(e.target, level);
      if (s === undefined || t === undefined || s === t || skip(s) || skip(t)) continue;
      const le: LayoutEdge = { source: s, target: t };
      if (e.exec) le.exec = true;
      if (s === e.source && e.sourceSlot !== undefined) le.sourceSlot = e.sourceSlot;
      if (t === e.target && e.targetSlot !== undefined) le.targetSlot = e.targetSlot;
      out.push(le);
    }
    // frameFlow: auf der Wurzelebene nur Exec-Kanten, sofern dort welche uebrig bleiben (sonst zaehlen alle).
    if (flow && level === undefined && out.some((e) => e.exec)) return out.filter((e) => e.exec);
    return out;
  };

  function clusterOf(frameId: string): Cluster {
    const known = clusters.get(frameId);
    if (known) return known;
    const kids = children.get(frameId) ?? [];
    const res = arrange(
      kids.map((k) => itemOf(k, frameId)),
      levelEdges(frameId, () => false),
      cfg,
      warn,
    );
    const rel = new Map<string, XY>();
    for (const [id, p] of res.pos) rel.set(id, { x: p.x + cfg.pad, y: p.y + cfg.pad + cfg.head });
    const cl: Cluster = {
      rel,
      size: {
        width: res.size.width + 2 * cfg.pad,
        height: res.size.height + 2 * cfg.pad + cfg.head,
      },
    };
    clusters.set(frameId, cl);
    return cl;
  }

  // Wurzelebene: fixierte Nodes und Rahmen bleiben, der Rest wird angeordnet.
  const root = children.get(undefined) ?? [];
  const fixed = root.filter(isFixed);
  const movable = root.filter((id) => !isFixed(id));
  const sizeOf = (id: string): Size => {
    const nd = byId.get(id) as LayoutNode;
    return { width: nd.width, height: nd.height };
  };
  const obstacles: Rect[] = fixed.map((id) => ({
    ...(byId.get(id)?.position ?? { x: 0, y: 0 }),
    ...sizeOf(id),
  }));
  if (obstacles.length <= 500) {
    obstacles.forEach((a, i) => {
      for (let k = i + 1; k < obstacles.length; k++) {
        if (hit(a, obstacles[k] as Rect, 0))
          warn(
            'fixed-overlap',
            fixed[i] as string,
            `fixed nodes "${fixed[i]}" and "${fixed[k]}" overlap`,
          );
      }
    });
  }

  const arranged = arrange(
    movable.map((id) => itemOf(id, undefined)),
    levelEdges(undefined, isFixed),
    rootCfg,
    warn,
  );

  let anchor = opts.anchor;
  if (!anchor) {
    let x = Number.POSITIVE_INFINITY;
    let y = Number.POSITIVE_INFINITY;
    for (const id of movable) {
      const p = byId.get(id)?.position;
      if (!p) continue;
      x = Math.min(x, p.x);
      y = Math.min(y, p.y);
    }
    anchor = Number.isFinite(x) ? { x, y } : { x: 0, y: 0 };
  }

  const positions = new Map<string, XY>();
  const sizes = new Map<string, Size>();
  const emit = (id: string, at: XY) => {
    positions.set(id, { x: Math.round(at.x), y: Math.round(at.y) });
    const cl = (byId.get(id) as LayoutNode).frame ? clusters.get(id) : undefined;
    if (!cl) return;
    sizes.set(id, { width: Math.round(cl.size.width), height: Math.round(cl.size.height) });
    for (const [kid, r] of cl.rel) emit(kid, { x: at.x + r.x, y: at.y + r.y });
  };

  // Platzieren; ueberlappt ein Element ein fixiertes oder schon platziertes, rutscht es auf der Querachse weiter.
  const placed: Rect[] = [];
  const moved: Rect[] = [];
  const margin = rootCfg.nodeGap / 2;
  for (const id of arranged.order) {
    const rel = arranged.pos.get(id) as XY;
    const size = clusters.get(id)?.size ?? sizeOf(id);
    let r: Rect = { x: anchor.x + rel.x, y: anchor.y + rel.y, ...size };
    let blocker = obstacles.find((b) => hit(r, b, margin)) ?? moved.find((b) => hit(r, b, margin));
    let wasMoved = false;
    for (let k = 0; blocker && k < 2000; k++) {
      wasMoved = true;
      r = horiz
        ? { ...r, y: blocker.y + blocker.height + rootCfg.nodeGap }
        : { ...r, x: blocker.x + blocker.width + rootCfg.nodeGap };
      blocker = obstacles.find((b) => hit(r, b, margin)) ?? placed.find((b) => hit(r, b, margin));
    }
    placed.push(r);
    if (wasMoved) moved.push(r);
    emit(id, r);
  }
  return { positions, sizes, warnings };
}

/** Positionen (linke obere Ecke) je Node-ID, ohne Warnungen. Kurzform von `layoutGraph(...).positions`. */
export function layoutLayered(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: LayoutOptions = {},
): Map<string, XY> {
  return layoutGraph(nodes, edges, opts).positions;
}
