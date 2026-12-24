/**
 * Netzwerk-Layout (FL-110): pures Modul ohne DOM und Store, fuer ungerichtete oder zyklische Graphen ("wer spricht mit
 * wem"), bei denen Ebenen nichts bedeuten. Zwei Verfahren:
 *
 *   force     Kraeftemodell als Stress-Majorisierung: Abstand je Paar wie im Graphen (Kanten-Schritte mal `edgeLength`
 *             plus Node-Groessen), getrennte Teilgraphen bleiben beieinander. Start auf einem Kreis in
 *             Nachbarschaftsreihenfolge plus kleinem, per `seed` festgelegtem Rauschen.
 *   circular  Alle Nodes auf einem Kreis, Bogenlaenge je Node nach Groesse; Reihenfolge per Tiefensuche ab dem Node mit
 *             den meisten Kanten (Nachbarn stehen nebeneinander, weniger Kreuzungen).
 *
 * Danach schiebt ein Ueberlappungs-Pass die Rechtecke auseinander (Mindestabstand `gap`). Kommentar-Rahmen sind
 * Gruppen wie im Ebenen-Layout: zuerst der Inhalt jedes Rahmens (nur Kanten innerhalb), dann der Rahmen als ein grosser
 * Node auf seiner Ebene (Kanten nach aussen hochgezogen, mehrere zwischen demselben Paar zaehlen staerker). `fixed`-Nodes
 * bleiben stehen, ziehen und stossen aber mit. Deterministisch: gleiche Eingabe und gleicher `seed`, gleiche Positionen.
 */

import type { NodeLayoutHints, Size, XY } from '../types.ts';
import type {
  LayoutEdge,
  LayoutNode,
  LayoutOptions,
  LayoutResult,
  LayoutWarning,
  LayoutWarningCode,
} from './layered.ts';

/** Verfahren von `layoutGraph`/`flow.layout()`: Ebenen (Default) oder Netzwerk. */
export type LayoutAlgorithm = 'layered' | 'force' | 'circular';

/** Optionen der Netzwerk-Verfahren (`algorithm: 'force' | 'circular'`). */
export interface NetworkLayoutOptions {
  /** Gewuenschter Abstand verbundener Nodes von Rand zu Rand in px (Default 80). */
  edgeLength?: number;
  /** Mindestabstand zwischen zwei Nodes in px, auch zwischen den Mitgliedern eines Rahmens (Default 40). */
  gap?: number;
  /**
   * Mindestabstand auf der Wurzelebene in px (FL-112): zwischen Rahmen und losen Nodes, also den Super-Nodes, die
   * `circular` bzw. `force` anordnen. Default `gap`. Innerhalb der Rahmen gilt `gap`.
   */
  frameGap?: number;
  /** `force`: Anzahl Schritte (Default 300; bei sehr grossen Graphen automatisch weniger). */
  iterations?: number;
  /**
   * `force`: Startwert des kleinen Rauschens am Start (Default 1). Meist landet das Verfahren unabhaengig davon im selben
   * Bild; bei symmetrischen Graphen kann ein anderer Wert ein gespiegeltes oder gedrehtes Bild geben.
   */
  seed?: number;
  /**
   * Inhalt der Kommentar-Rahmen (FL-111): `'auto'` (Default) legt Rahmen mit hoechstens `compactFrames` Mitgliedern als
   * kompaktes Raster (`'grid'`), groessere mit dem gewaehlten Verfahren (`'network'`); `'stack'` = eine Spalte.
   */
  frameLayout?: 'auto' | 'grid' | 'stack' | 'network';
  /** Grenze fuer `frameLayout: 'auto'`: bis zu so vielen Mitgliedern kompakt (Default 6). */
  compactFrames?: number;
}

/** Element einer Ebene: Node oder Rahmen (mit Groesse seines Inhalts). */
interface Body {
  id: string;
  w: number;
  h: number;
  /** Mitte. */
  x: number;
  y: number;
  fixed: boolean;
}

interface Pair {
  a: number;
  b: number;
  w: number;
}

/** Kleiner, deterministischer Zufallsgenerator (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Reihenfolge fuer Kreis und Startkreis: je Teilgraph Tiefensuche ab dem Node mit dem hoechsten Kantengewicht,
 * Nachbarn nach Gewicht (dann Eingabereihenfolge). Teilgraphen in der Reihenfolge ihres ersten Nodes.
 */
function neighborOrder(n: number, pairs: readonly Pair[], skip: (i: number) => boolean): number[] {
  const adj: { j: number; w: number }[][] = Array.from({ length: n }, () => []);
  const deg = new Array<number>(n).fill(0);
  for (const p of pairs) {
    adj[p.a]?.push({ j: p.b, w: p.w });
    adj[p.b]?.push({ j: p.a, w: p.w });
    deg[p.a] = (deg[p.a] ?? 0) + p.w;
    deg[p.b] = (deg[p.b] ?? 0) + p.w;
  }
  for (const list of adj) list.sort((x, y) => y.w - x.w || x.j - y.j);
  const seen = new Array<boolean>(n).fill(false);
  const out: number[] = [];
  for (let first = 0; first < n; first++) {
    if (seen[first] || skip(first)) continue;
    // Teilgraph sammeln, dann ab dem staerksten Node tiefensuchen.
    const comp: number[] = [];
    const queue = [first];
    seen[first] = true;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q] as number;
      comp.push(i);
      for (const { j } of adj[i] ?? [])
        if (!seen[j] && !skip(j)) {
          seen[j] = true;
          queue.push(j);
        }
    }
    let start = comp[0] as number;
    for (const i of comp) if ((deg[i] ?? 0) > (deg[start] ?? 0)) start = i;
    const done = new Set<number>();
    const stack = [start];
    while (stack.length > 0) {
      const i = stack.pop() as number;
      if (done.has(i)) continue;
      done.add(i);
      out.push(i);
      const next = (adj[i] ?? []).filter(({ j }) => !done.has(j) && !skip(j));
      for (let k = next.length - 1; k >= 0; k--) stack.push((next[k] as { j: number }).j);
    }
  }
  return out;
}

/** Kreis: Mitte `c`, Bogen je Body nach Diagonale plus `gap`. Liefert den Radius. */
function placeCircle(bodies: Body[], order: readonly number[], c: XY, gap: number, minR: number) {
  const arc = (b: Body) => Math.hypot(b.w, b.h) + gap;
  const total = order.reduce((s, i) => s + arc(bodies[i] as Body), 0);
  if (order.length === 1) {
    const b = bodies[order[0] as number] as Body;
    b.x = c.x;
    b.y = c.y;
    return 0;
  }
  let r = Math.max(total / (2 * Math.PI), minR);
  const put = () => {
    // Der erste Node steht oben mittig.
    let s = -arc(bodies[order[0] as number] as Body) / 2;
    for (const i of order) {
      const b = bodies[i] as Body;
      const a = arc(b);
      const theta = -Math.PI / 2 + ((s + a / 2) / total) * 2 * Math.PI;
      s += a;
      b.x = c.x + r * Math.cos(theta);
      b.y = c.y + r * Math.sin(theta);
    }
  };
  // Breite Nodes oben und unten: Kreis vergroessern, bis Nachbarn den Abstand halten (Bogen ist nicht Rechteck).
  for (let k = 0; k < 30; k++) {
    put();
    let ok = true;
    for (let q = 0; q < order.length && ok; q++) {
      const a = bodies[order[q] as number] as Body;
      const b = bodies[order[(q + 1) % order.length] as number] as Body;
      ok =
        Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + gap - 0.5 ||
        Math.abs(a.y - b.y) >= (a.h + b.h) / 2 + gap - 0.5;
    }
    if (ok) break;
    r *= 1.1;
  }
  return r;
}

/**
 * Kraeftemodell als Stress-Majorisierung (Gansner, Koren, North 2004): Jedes Paar soll so weit auseinander stehen wie
 * sein Abstand im Graphen (Kanten-Schritte mal `edgeLength`, plus die mittleren Radien beider Nodes); nahe Paare
 * zaehlen staerker (Gewicht 1/d^2). Unverbundene Teilgraphen bekommen den groessten Abstand plus einen Schritt, so
 * bleiben sie beieinander. Bewegt nur nicht fixierte Bodies; deterministisch (feste Reihenfolge, kein Zufall).
 */
function force(bodies: Body[], pairs: readonly Pair[], o: Required<NetworkLayoutOptions>): void {
  const n = bodies.length;
  if (n < 2) return;
  const L = o.edgeLength;
  // Mittlerer Radius (zwischen halber Breite und halber Hoehe): kompakter als die halbe Diagonale; was dann noch
  // ueberlappt, schiebt `separate` auseinander.
  const rad = Float64Array.from(bodies, (b) => (b.w + b.h) / 4);
  // Abstaende im Graphen (Breitensuche je Node), unverbunden = -1.
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const p of pairs) {
    adj[p.a]?.push(p.b);
    adj[p.b]?.push(p.a);
  }
  const hop = new Int32Array(n * n).fill(-1);
  let maxHop = 1;
  const queue = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    const row = s * n;
    hop[row + s] = 0;
    let head = 0;
    let tail = 0;
    queue[tail++] = s;
    while (head < tail) {
      const v = queue[head++] as number;
      const dv = hop[row + v] as number;
      for (const w of adj[v] ?? []) {
        if (hop[row + w] !== -1) continue;
        hop[row + w] = dv + 1;
        if (dv + 1 > maxHop) maxHop = dv + 1;
        queue[tail++] = w;
      }
    }
  }
  const target = new Float64Array(n * n);
  const weight = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const h = hop[i * n + j] as number;
      const d = (h < 0 ? maxHop + 1 : h) * L + (rad[i] as number) + (rad[j] as number);
      target[i * n + j] = d;
      weight[i * n + j] = 1 / (d * d);
    }
  const X = Float64Array.from(bodies, (b) => b.x);
  const Y = Float64Array.from(bodies, (b) => b.y);
  // Kosten ~ n^2 je Schritt: bei grossen Graphen weniger Schritte (etwa 6e7 Paar-Operationen insgesamt).
  const steps = Math.max(30, Math.min(o.iterations, Math.floor(6e7 / (n * n))));
  for (let it = 0; it < steps; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if ((bodies[i] as Body).fixed) continue;
      const xi = X[i] as number;
      const yi = Y[i] as number;
      let sx = 0;
      let sy = 0;
      let sw = 0;
      const row = i * n;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const w = weight[row + j] as number;
        let vx = xi - (X[j] as number);
        let vy = yi - (Y[j] as number);
        let d = Math.sqrt(vx * vx + vy * vy);
        if (d < 1e-6) {
          // Deckungsgleich: feste Richtung aus den Indizes (kein Zufall).
          const a = i * 2.399963 + j;
          vx = Math.cos(a);
          vy = Math.sin(a);
          d = 1;
        }
        const t = (target[row + j] as number) / d;
        sx += w * ((X[j] as number) + t * vx);
        sy += w * ((Y[j] as number) + t * vy);
        sw += w;
      }
      const nx = sx / sw;
      const ny = sy / sw;
      moved = Math.max(moved, Math.abs(nx - xi), Math.abs(ny - yi));
      X[i] = nx;
      Y[i] = ny;
    }
    if (moved < 0.05) break;
  }
  bodies.forEach((b, i) => {
    b.x = X[i] as number;
    b.y = Y[i] as number;
  });
}

/** Schiebt ueberlappende Rechtecke auseinander (Mindestabstand `gap`); fixierte bleiben stehen. */
function separate(bodies: Body[], gap: number): void {
  const n = bodies.length;
  const maxW = bodies.reduce((m, b) => Math.max(m, b.w), 0);
  const idx = bodies.map((_, i) => i);
  for (let pass = 0; pass < 200; pass++) {
    let moved = false;
    // Sweep entlang x: nur Paare, die sich auf x ueberhaupt nahe kommen koennen.
    idx.sort((p, q) => (bodies[p] as Body).x - (bodies[q] as Body).x || p - q);
    for (let ii = 0; ii < n; ii++) {
      const i = idx[ii] as number;
      const a = bodies[i] as Body;
      for (let jj = ii + 1; jj < n; jj++) {
        const j = idx[jj] as number;
        const b = bodies[j] as Body;
        if (b.x - a.x > (a.w + maxW) / 2 + gap + 1) break;
        if (a.fixed && b.fixed) continue;
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const ox = (a.w + b.w) / 2 + gap - Math.abs(vx);
        const oy = (a.h + b.h) / 2 + gap - Math.abs(vy);
        if (ox <= 0.5 || oy <= 0.5) continue;
        moved = true;
        // Entlang der kleineren Ueberlappung; Anteil je nach Fixierung.
        const share = a.fixed ? [0, 1] : b.fixed ? [1, 0] : [0.5, 0.5];
        if (ox <= oy) {
          const s = vx > 0 || (vx === 0 && i < j) ? 1 : -1;
          a.x -= s * ox * (share[0] as number);
          b.x += s * ox * (share[1] as number);
        } else {
          const s = vy > 0 || (vy === 0 && i < j) ? 1 : -1;
          a.y -= s * oy * (share[0] as number);
          b.y += s * oy * (share[1] as number);
        }
      }
    }
    if (!moved) return;
  }
}

/** Kanten einer Ebene als gewichtete, ungeordnete Paare (Mehrfachkanten: Gewicht `1 + ln(Anzahl)`). */
function pairsOf(
  index: Map<string, number>,
  edges: readonly { source: string; target: string }[],
): Pair[] {
  const count = new Map<string, Pair>();
  for (const e of edges) {
    const s = index.get(e.source);
    const t = index.get(e.target);
    if (s === undefined || t === undefined || s === t) continue;
    const a = Math.min(s, t);
    const b = Math.max(s, t);
    const key = `${a}:${b}`;
    const p = count.get(key);
    if (p) p.w += 1;
    else count.set(key, { a, b, w: 1 });
  }
  return [...count.values()].map((p) => ({ ...p, w: 1 + Math.log(p.w) }));
}

/**
 * Netzwerk-Layout: Positionen je Node-ID (linke obere Ecke), neue Groessen der Kommentar-Rahmen und Warnungen. Gleiche
 * Ein- und Ausgabe wie `layoutGraph`; Ebenen-Hinweise (`rank`, `place`, `sameRank`, `order`) und `direction` gelten
 * hier nicht, `fixed` schon.
 */
export function layoutNetwork(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  opts: LayoutOptions & { algorithm?: LayoutAlgorithm; network?: NetworkLayoutOptions } = {},
): LayoutResult {
  const algorithm = opts.algorithm === 'circular' ? 'circular' : 'force';
  const o: Required<NetworkLayoutOptions> = {
    edgeLength: opts.network?.edgeLength ?? 80,
    gap: opts.network?.gap ?? 40,
    frameGap: opts.network?.frameGap ?? opts.network?.gap ?? 40,
    iterations: opts.network?.iterations ?? 300,
    seed: opts.network?.seed ?? 1,
    frameLayout: opts.network?.frameLayout ?? 'auto',
    compactFrames: opts.network?.compactFrames ?? 6,
  };
  const pad = opts.framePadding ?? 24;
  const head = opts.frameHeader ?? 36;
  const warnings: LayoutWarning[] = [];
  const warn = (code: LayoutWarningCode, id: string, message: string) =>
    void warnings.push({ code, id, message });

  const byId = new Map<string, LayoutNode>();
  for (const nd of nodes) if (!byId.has(nd.id)) byId.set(nd.id, nd);
  const ids = [...byId.keys()];

  // Rahmen-Baum wie im Ebenen-Layout: Elternrahmen je Node, Zyklen aufgebrochen.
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
    let f = (nd.layout as NodeLayoutHints | undefined)?.fixed === true;
    if (!f && nd.frame) {
      f = (children.get(id) ?? []).some(isFixed);
      if (f)
        warn('frame-fixed', id, 'a frame with a fixed node stays fixed together with its content');
    }
    fixedMemo.set(id, f);
    return f;
  };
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
  const levelEdges = (level: string | undefined) => {
    const out: { source: string; target: string }[] = [];
    for (const e of edges) {
      const s = lift(e.source, level);
      const t = lift(e.target, level);
      if (s !== undefined && t !== undefined && s !== t) out.push({ source: s, target: t });
    }
    return out;
  };

  /** Ordnet `bodies` an (Mitten). `center`: Mitte des Startkreises. */
  const arrange = (bodies: Body[], level: string | undefined, center: XY) => {
    // Wurzelebene mit eigenem Abstand (FL-112), in Rahmen `gap`.
    const gap = level === undefined ? o.frameGap : o.gap;
    const index = new Map(bodies.map((b, i) => [b.id, i]));
    const pairs = pairsOf(index, levelEdges(level));
    const order = neighborOrder(bodies.length, pairs, (i) => (bodies[i] as Body).fixed);
    if (algorithm === 'circular') {
      placeCircle(bodies, order, center, gap, o.edgeLength / 2);
    } else {
      placeCircle(bodies, order, center, o.edgeLength, o.edgeLength);
      const rand = rng(o.seed);
      for (const i of order) {
        const b = bodies[i] as Body;
        b.x += (rand() - 0.5) * 2;
        b.y += (rand() - 0.5) * 2;
      }
      force(bodies, pairs, o);
    }
    separate(bodies, gap);
  };

  /**
   * Kompaktes Raster fuer kleine Rahmen (FL-111): Reihenfolge nach dem Partner ausserhalb (Mitglieder mit Kanten zum selben
   * Element der Wurzelebene nebeneinander), darin nach Nachbarschaft; Spaltenzahl so, dass das Raster moeglichst
   * quadratisch wird (`stack`: eine Spalte). Abstand `gap`.
   */
  const compact = (bodies: Body[], frameId: string, stack: boolean) => {
    const n = bodies.length;
    const index = new Map(bodies.map((b, i) => [b.id, i]));
    const inner = neighborOrder(n, pairsOf(index, levelEdges(frameId)), () => false);
    const rank = new Map(inner.map((i, k) => [i, k]));
    // Partner ausserhalb: das Element der Wurzelebene mit den meisten Kanten zu diesem Mitglied.
    const rootOf = (id: string) => lift(id, undefined);
    const own = rootOf(frameId);
    const partner = bodies.map((b) => {
      const count = new Map<string, number>();
      for (const e of edges) {
        const ms = lift(e.source, frameId);
        const mt = lift(e.target, frameId);
        const other =
          ms === b.id && mt === undefined
            ? e.target
            : mt === b.id && ms === undefined
              ? e.source
              : undefined;
        const r = other === undefined ? undefined : rootOf(other);
        if (r !== undefined && r !== own) count.set(r, (count.get(r) ?? 0) + 1);
      }
      let best = '';
      let most = 0;
      for (const [r, c] of count) if (c > most || (c === most && r < best)) [best, most] = [r, c];
      return best;
    });
    const order = bodies
      .map((_, i) => i)
      .sort(
        (a, b) =>
          ((partner[a] as string) < (partner[b] as string)
            ? -1
            : (partner[a] as string) > (partner[b] as string)
              ? 1
              : 0) || (rank.get(a) ?? a) - (rank.get(b) ?? b),
      );
    const g = o.gap;
    const grid = (cols: number) => {
      const cw = new Array<number>(cols).fill(0);
      const rh: number[] = [];
      order.forEach((i, k) => {
        const b = bodies[i] as Body;
        const c = k % cols;
        const r = Math.floor(k / cols);
        cw[c] = Math.max(cw[c] as number, b.w);
        rh[r] = Math.max(rh[r] ?? 0, b.h);
      });
      const w = cw.reduce((x, y) => x + y, 0) + g * (cols - 1);
      const h = rh.reduce((x, y) => x + y, 0) + g * (rh.length - 1);
      return { cols, cw, rh, w, h };
    };
    let best = grid(1);
    if (!stack)
      for (let c = 2; c <= n; c++) {
        const t = grid(c);
        if (Math.max(t.w, t.h) < Math.max(best.w, best.h)) best = t;
      }
    const xs = [0];
    for (let c = 1; c < best.cols; c++)
      xs[c] = (xs[c - 1] as number) + (best.cw[c - 1] as number) + g;
    const ys = [0];
    for (let r = 1; r < best.rh.length; r++)
      ys[r] = (ys[r - 1] as number) + (best.rh[r - 1] as number) + g;
    order.forEach((i, k) => {
      const b = bodies[i] as Body;
      const c = k % best.cols;
      const r = Math.floor(k / best.cols);
      // Links in der Spalte, mittig in der Zeile.
      b.x = (xs[c] as number) + b.w / 2;
      b.y = (ys[r] as number) + (best.rh[r] as number) / 2;
    });
  };

  interface Cluster {
    rel: Map<string, XY>;
    size: Size;
  }
  const clusters = new Map<string, Cluster>();
  const sizeOf = (id: string): Size => {
    const cl = clusters.get(id);
    if (cl) return cl.size;
    const nd = byId.get(id) as LayoutNode;
    return { width: nd.width, height: nd.height };
  };
  const clusterOf = (frameId: string): Cluster => {
    const known = clusters.get(frameId);
    if (known) return known;
    const kids = children.get(frameId) ?? [];
    for (const k of kids) if (byId.get(k)?.frame) clusterOf(k);
    const bodies: Body[] = kids.map((id) => ({ id, ...wh(sizeOf(id)), x: 0, y: 0, fixed: false }));
    const mode = o.frameLayout;
    const small = bodies.length <= o.compactFrames;
    if (mode === 'grid' || mode === 'stack' || (mode === 'auto' && small))
      compact(bodies, frameId, mode === 'stack');
    else arrange(bodies, frameId, { x: 0, y: 0 });
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let y1 = Number.NEGATIVE_INFINITY;
    for (const b of bodies) {
      x0 = Math.min(x0, b.x - b.w / 2);
      y0 = Math.min(y0, b.y - b.h / 2);
      x1 = Math.max(x1, b.x + b.w / 2);
      y1 = Math.max(y1, b.y + b.h / 2);
    }
    if (bodies.length === 0) {
      const nd = byId.get(frameId) as LayoutNode;
      const cl = { rel: new Map(), size: { width: nd.width, height: nd.height } };
      clusters.set(frameId, cl);
      return cl;
    }
    const rel = new Map<string, XY>();
    for (const b of bodies)
      rel.set(b.id, { x: b.x - b.w / 2 - x0 + pad, y: b.y - b.h / 2 - y0 + pad + head });
    const cl: Cluster = {
      rel,
      size: { width: x1 - x0 + 2 * pad, height: y1 - y0 + 2 * pad + head },
    };
    clusters.set(frameId, cl);
    return cl;
  };

  const root = children.get(undefined) ?? [];
  const movable = root.filter((id) => !isFixed(id));
  for (const id of movable) if (byId.get(id)?.frame) clusterOf(id);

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

  const fixedIds = root.filter(isFixed);
  const bodies: Body[] = root.map((id) => {
    const s = sizeOf(id);
    const fixed = isFixed(id);
    const p = byId.get(id)?.position ?? { x: 0, y: 0 };
    return { id, w: s.width, h: s.height, x: p.x + s.width / 2, y: p.y + s.height / 2, fixed };
  });
  const fixedBodies = bodies.filter((b) => b.fixed);
  fixedBodies.forEach((a, i) => {
    for (let k = i + 1; k < fixedBodies.length; k++) {
      const b = fixedBodies[k] as Body;
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2)
        warn('fixed-overlap', a.id, `fixed nodes "${a.id}" and "${b.id}" overlap`);
    }
  });
  // Mit fixierten Nodes rechnet die Ebene absolut um deren Mitte, sonst relativ und danach an den Anker.
  let center: XY = { x: 0, y: 0 };
  if (fixedIds.length > 0) {
    center = {
      x: fixedBodies.reduce((s, b) => s + b.x, 0) / fixedBodies.length,
      y: fixedBodies.reduce((s, b) => s + b.y, 0) / fixedBodies.length,
    };
  }
  arrange(bodies, undefined, center);
  let shift: XY = { x: 0, y: 0 };
  if (fixedIds.length === 0) {
    let x0 = Number.POSITIVE_INFINITY;
    let y0 = Number.POSITIVE_INFINITY;
    for (const b of bodies) {
      x0 = Math.min(x0, b.x - b.w / 2);
      y0 = Math.min(y0, b.y - b.h / 2);
    }
    if (Number.isFinite(x0)) shift = { x: anchor.x - x0, y: anchor.y - y0 };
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
  for (const b of bodies) {
    if (b.fixed) continue;
    emit(b.id, { x: b.x - b.w / 2 + shift.x, y: b.y - b.h / 2 + shift.y });
  }
  return { positions, sizes, warnings };
}

const wh = (s: Size) => ({ w: s.width, h: s.height });
