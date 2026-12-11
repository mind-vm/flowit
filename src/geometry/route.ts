/**
 * Orthogonales Routing (P41, FL-66): reine Funktion, DOM-frei.
 *
 * Vorgehen: Hindernisse um `padding` vergroessern; ein duennes Gitter aus deren Kanten, den Austrittspunkten
 * von Start und Ziel (Handle plus `padding` in Seitenrichtung) und der Mitte zwischen beiden; A* ueber die
 * Gitterpunkte mit Zustand (Punkt, Richtung), Kosten = Laenge + `bendPenalty` je Knick + Aufschlag fuer
 * Strecken, die auf schon belegten Segmenten (`taken`) liegen. Mit `spread` kommen neben belegten Segmenten
 * Parallelspuren ins Gitter; der Aufschlag faechert parallele Edges so auf.
 *
 * Start- und Ziel-Node sind normale Hindernisse: Die Edge verlaesst den Handle zuerst ein Stueck in
 * Seitenrichtung und laeuft dann um den eigenen Node herum, falls noetig. `null` = kein Weg (Aufrufer faellt
 * auf `smoothstep` zurueck).
 */

import type { Rect, Side, XY } from '../types.ts';

/** Achsparalleles Segment `[x1, y1, x2, y2]`. */
export type Segment = readonly [number, number, number, number];

export interface RouteOptions {
  /** Abstand zu Nodes in px (auch Laenge des ersten Stuecks ab dem Handle). Default `16`. */
  padding?: number;
  /** Kosten je Knick in px Weglaenge. Default `24`. */
  bendPenalty?: number;
  /** Abstand paralleler Spuren in px; `0` = nicht auffaechern. Default `0`. */
  spread?: number;
}

export interface RouteRequest extends RouteOptions {
  source: XY;
  sourceSide: Side;
  target: XY;
  targetSide: Side;
  /** Rechtecke der Nodes im Suchbereich (inklusive Start- und Ziel-Node). */
  obstacles: readonly Rect[];
  /** Schon belegte Segmente anderer Edges (Auffaechern). */
  taken?: readonly Segment[];
}

/** Richtungen: 0 rechts, 1 unten, 2 links, 3 oben. */
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];
const SIDE: Record<Side, number> = { right: 0, bottom: 1, left: 2, top: 3 };

const uniq = (v: number[]): number[] =>
  [...new Set(v.map((x) => Math.round(x * 100) / 100))].sort((a, b) => a - b);

/** Erster Index mit `v[i] >= k` (aufsteigend sortiert). */
const lower = (v: number[], k: number): number => {
  let lo = 0;
  let hi = v.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if ((v[m] as number) < k) lo = m + 1;
    else hi = m;
  }
  return lo;
};

const inside = (r: Rect, x: number, y: number): boolean =>
  x > r.x && x < r.x + r.width && y > r.y && y < r.y + r.height;

/** Min-Heap ueber (Prioritaet, Wert). */
function heap() {
  const pr: number[] = [];
  const val: number[] = [];
  return {
    get size() {
      return pr.length;
    },
    push(p: number, v: number) {
      let i = pr.length;
      pr.push(p);
      val.push(v);
      while (i > 0) {
        const up = (i - 1) >> 1;
        if ((pr[up] as number) <= p) break;
        pr[i] = pr[up] as number;
        val[i] = val[up] as number;
        i = up;
      }
      pr[i] = p;
      val[i] = v;
    },
    pop(): number {
      const top = val[0] as number;
      const lp = pr.pop() as number;
      const lv = val.pop() as number;
      const n = pr.length;
      if (n) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && (pr[c + 1] as number) < (pr[c] as number)) c++;
          if ((pr[c] as number) >= lp) break;
          pr[i] = pr[c] as number;
          val[i] = val[c] as number;
          i = c;
        }
        pr[i] = lp;
        val[i] = lv;
      }
      return top;
    },
  };
}

/** Entfernt doppelte und kollineare Zwischenpunkte. */
export function simplify(points: XY[]): XY[] {
  const out: XY[] = [];
  for (const p of points) {
    const a = out[out.length - 2];
    const b = out[out.length - 1];
    if (b && b.x === p.x && b.y === p.y) continue;
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

/** Rechtwinkliger Weg als Polylinie `[Start, ..., Ziel]` oder `null`, wenn es keinen gibt. */
export function route(req: RouteRequest): XY[] | null {
  const pad = req.padding ?? 16;
  const bend = req.bendPenalty ?? 24;
  const spread = req.spread ?? 0;
  const sd = SIDE[req.sourceSide];
  const td = SIDE[req.targetSide];
  const s0 = req.source;
  const t0 = req.target;
  const s1 = { x: s0.x + (DX[sd] as number) * pad, y: s0.y + (DY[sd] as number) * pad };
  const t1 = { x: t0.x + (DX[td] as number) * pad, y: t0.y + (DY[td] as number) * pad };

  // Vergroesserte Hindernisse; wer einen Austrittspunkt schon ueberdeckt (enge Nodes), zaehlt nicht.
  const rects: Rect[] = [];
  for (const o of req.obstacles) {
    const r = { x: o.x - pad, y: o.y - pad, width: o.width + 2 * pad, height: o.height + 2 * pad };
    if (!inside(r, s1.x, s1.y) && !inside(r, t1.x, t1.y)) rects.push(r);
  }

  const xv = [s1.x, t1.x, (s1.x + t1.x) / 2];
  const yv = [s1.y, t1.y, (s1.y + t1.y) / 2];
  for (const r of rects) {
    xv.push(r.x, r.x + r.width);
    yv.push(r.y, r.y + r.height);
  }
  const taken = req.taken ?? [];
  if (spread > 0) {
    for (const [x1, y1, x2] of taken) {
      if (x1 === x2) xv.push(x1 - spread, x1 + spread);
      else yv.push(y1 - spread, y1 + spread);
    }
  }
  const xs = uniq(xv);
  const ys = uniq(yv);
  const X = xs.length;
  const idx = (v: number[], k: number) => v.indexOf(Math.round(k * 100) / 100);
  const start = idx(ys, s1.y) * X + idx(xs, s1.x);
  const goal = idx(ys, t1.y) * X + idx(xs, t1.x);
  const enter = (td + 2) % 4; // Bewegungsrichtung in den Ziel-Handle hinein

  // Gesperrte Gitterstrecken vorab je Hindernis eintragen, nur im Rahmen des Hindernisses (statt jede Strecke gegen
  // alle Hindernisse zu pruefen). Gitterlinien liegen auf allen Hinderniskanten, also reicht die Streckenmitte.
  // Index: Punkt * 2, `+ 0` Strecke nach rechts, `+ 1` Strecke nach unten.
  const Y = ys.length;
  const blocked = new Uint8Array(X * Y * 2);
  for (const r of rects) {
    const xe = r.x + r.width;
    const ye = r.y + r.height;
    const i0 = lower(xs, r.x);
    const j0 = lower(ys, r.y);
    for (let j = Math.max(0, j0 - 1); j < Y && (ys[j] as number) < ye; j++) {
      for (let i = Math.max(0, i0 - 1); i < X && (xs[i] as number) < xe; i++) {
        const x = xs[i] as number;
        const y = ys[j] as number;
        const k = (j * X + i) * 2;
        if (i + 1 < X && inside(r, (x + (xs[i + 1] as number)) / 2, y)) blocked[k] = 1;
        if (j + 1 < Y && inside(r, x, (y + (ys[j + 1] as number)) / 2)) blocked[k + 1] = 1;
      }
    }
  }
  // Belegte Segmente je Linie (x senkrecht, y waagrecht) als Paare [von, bis]: Der Aufschlag sieht nur die eigene
  // Linie an statt aller belegten Segmente je Schritt.
  const vt = new Map<number, number[]>();
  const ht = new Map<number, number[]>();
  const addTo = (m: Map<number, number[]>, at: number, a: number, b: number): void => {
    const l = m.get(at);
    if (l) l.push(Math.min(a, b), Math.max(a, b));
    else m.set(at, [Math.min(a, b), Math.max(a, b)]);
  };
  for (const [x1, y1, x2, y2] of taken) {
    if (x1 === x2) addTo(vt, x1, y1, y2);
    else if (y1 === y2) addTo(ht, y1, x1, x2);
  }
  /** Aufschlag fuer Strecken auf belegten Segmenten (gleiche Linie, Ueberlappung). */
  const overlap = (ax: number, ay: number, bx: number, by: number): number => {
    const v = ax === bx;
    const l = v ? vt.get(ax) : ht.get(ay);
    if (!l) return 0;
    const lo = v ? Math.min(ay, by) : Math.min(ax, bx);
    const hi = v ? Math.max(ay, by) : Math.max(ax, bx);
    let c = 0;
    for (let k = 0; k < l.length; k += 2)
      c += Math.max(0, Math.min(hi, l[k + 1] as number) - Math.max(lo, l[k] as number));
    return c;
  };

  const n = X * Y * 4;
  const g = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(n).fill(-1);
  const q = heap();
  const h = (p: number) =>
    Math.abs((xs[p % X] as number) - t1.x) + Math.abs((ys[(p / X) | 0] as number) - t1.y);
  const s = start * 4 + sd;
  g[s] = 0;
  q.push(h(start), s);
  let found = -1;
  while (q.size) {
    const st = q.pop();
    const p = st >> 2;
    const d = st & 3;
    if (p === goal) {
      found = st;
      break;
    }
    const gi = g[st] as number;
    const i = p % X;
    const j = (p / X) | 0;
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (d + 2) % 4) continue;
      const ni = i + (DX[nd] as number);
      const nj = j + (DY[nd] as number);
      if (ni < 0 || nj < 0 || ni >= X || nj >= Y) continue;
      const ax = xs[i] as number;
      const ay = ys[j] as number;
      const bx = xs[ni] as number;
      const by = ys[nj] as number;
      if (blocked[(Math.min(j, nj) * X + Math.min(i, ni)) * 2 + (nd & 1)]) continue;
      const np = nj * X + ni;
      let c = gi + Math.abs(bx - ax) + Math.abs(by - ay) + (nd === d ? 0 : bend);
      if (taken.length) c += overlap(ax, ay, bx, by);
      if (np === goal && nd !== enter) c += bend;
      const ns = np * 4 + nd;
      if (c < (g[ns] as number)) {
        g[ns] = c;
        prev[ns] = st;
        q.push(c + h(np), ns);
      }
    }
  }
  if (found < 0) return start === goal ? simplify([s0, s1, t0]) : null;
  const pts: XY[] = [t0];
  for (let st = found; st >= 0; st = prev[st] as number) {
    const p = st >> 2;
    pts.push({ x: xs[p % X] as number, y: ys[(p / X) | 0] as number });
  }
  pts.push(s0);
  return simplify(pts.reverse());
}

/** Laengstes Segment der Polylinie; dessen Mitte ist der Labelpunkt. */
export function labelPoint(points: XY[]): XY {
  let best = points[0] ?? { x: 0, y: 0 };
  let len = -1;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as XY;
    const b = points[i] as XY;
    const l = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (l > len) {
      len = l;
      best = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return best;
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/** Polylinie als SVG-Pfad; Ecken mit Radius `radius` (auf die halbe Segmentlaenge begrenzt), `0` = eckig. */
export function polylinePath(points: XY[], radius: number): string {
  let d = '';
  points.forEach((b, i) => {
    const a = points[i - 1];
    const c = points[i + 1];
    if (!a) {
      d = `M ${r2(b.x)},${r2(b.y)}`;
      return;
    }
    const lab = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    const lbc = c ? Math.abs(c.x - b.x) + Math.abs(c.y - b.y) : 0;
    const rad = c ? Math.min(radius, lab / 2, lbc / 2) : 0;
    if (!c || rad <= 0) {
      d += ` L ${r2(b.x)},${r2(b.y)}`;
      return;
    }
    d += ` L ${r2(b.x + ((a.x - b.x) / lab) * rad)},${r2(b.y + ((a.y - b.y) / lab) * rad)}`;
    d += ` Q ${r2(b.x)},${r2(b.y)} ${r2(b.x + ((c.x - b.x) / lbc) * rad)},${r2(b.y + ((c.y - b.y) / lbc) * rad)}`;
  });
  return d;
}

/** Segmente einer Polylinie (fuer `taken`). */
export const segmentsOf = (points: XY[]): Segment[] =>
  points.slice(1).map((b, i) => {
    const a = points[i] as XY;
    return [a.x, a.y, b.x, b.y] as const;
  });
