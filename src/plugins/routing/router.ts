/**
 * Routing-Cache und Zeitplanung des Plugins `routing` (P41, FL-67). DOM-frei; Uhr und Zeitplaner kommen von aussen.
 *
 * - Ein Eintrag je Schluessel aus den Endpunkten (Koordinaten und Seiten). Er merkt sich das Ergebnis, den
 *   Suchbereich und die IDs der Hindernisse, um die er gelaufen ist ("betroffene Hindernisse").
 * - Jeder Eintrag hat ein Signal, das `path` liest. Der Pfad-Computed der Edge haengt damit am Eintrag:
 *   Hochzaehlen rechnet genau diese Edge neu, der Rest bleibt unberuehrt. Ohne geaendertes Ergebnis wird nicht
 *   hochgezaehlt, und ein Treffer liefert dasselbe Objekt, also zeichnet nichts neu.
 * - Das Signal meldet ueber `watched`/`unwatched`, ob eine Edge (gemountet) den Eintrag gerade nutzt. Nur
 *   genutzte Eintraege zaehlen als belegte Segmente fuer das Auffaechern und werden neu berechnet; ungenutzte
 *   bleiben als begrenzter Vorrat (Culling: Wieder-Mounten trifft den Cache) oder fallen beim Invalidieren weg.
 * - Fehlt ein Eintrag, wird sofort geroutet, solange das Zeitbudget je Task reicht (Edges des gezogenen Nodes);
 *   sonst gibt es vorerst `smoothstep` und der Eintrag wartet auf `work` (gestueckelt, im Leerlauf).
 */

import { batch, type Signal, signal } from '@preact/signals-core';
import { smoothStepPath } from '../../geometry/paths.ts';
import {
  labelPoint,
  polylinePath,
  type RouteOptions,
  route,
  type Segment,
  segmentsOf,
} from '../../geometry/route.ts';
import type { EdgePathInput, PathResult, Rect, RoutingContext, XY } from '../../types.ts';

export interface RouterOptions extends RouteOptions {
  /** Eckenradius in px, `0` = eckig. Default `8`. */
  radius?: number;
  /** Mehr Hindernisse im Suchbereich: `smoothstep` statt Routing. Default `150`. */
  maxObstacles?: number;
}

export interface RouterDeps {
  /** Uhr in ms (`performance.now`). */
  now(): number;
  /** Plant einen Aufruf von `work` (im Leerlauf). */
  schedule(): void;
  /** `true`: Uebersicht (LOD `far`), immer `smoothstep`. Darf ein Signal lesen. */
  far?(): boolean;
}

interface Entry {
  key: string;
  input: EdgePathInput;
  ctx: RoutingContext;
  result: PathResult;
  /** Polylinie und deren Rahmen; `null` = Fallback. */
  pts: XY[] | null;
  box: Rect | null;
  area: Rect;
  obs: Set<string>;
  sig: Signal<number>;
  live: boolean;
  dirty: boolean;
}

export interface Router {
  /** Pfad fuer den Edge-Type (liest das Signal des Eintrags). */
  path(p: EdgePathInput, ctx: RoutingContext): PathResult;
  /** Markiert Eintraege, deren Hindernisse `ids` enthalten oder deren Suchbereich eines der `rects` schneidet. */
  invalidate(rects: readonly Rect[], ids: Iterable<string>): void;
  /** Alles neu berechnen (gestueckelt). */
  refresh(): void;
  /** Rechnet wartende Eintraege, bis `budget` ms verbraucht sind; `true`, wenn noch etwas wartet. */
  work(budget: number): boolean;
  readonly size: number;
  readonly pending: number;
}

/** Zeitbudget fuer sofortiges Routing je Task (ms). */
const SYNC_BUDGET = 4;
/** Ungenutzte Eintraege, die als Vorrat bleiben (zusaetzlich zu den genutzten). */
const SPARE = 2000;

const r1 = (v: number): number => Math.round(v * 10) / 10;
export const keyOf = (p: EdgePathInput): string =>
  `${r1(p.sourceX)},${r1(p.sourceY)},${p.sourcePosition},${r1(p.targetX)},${r1(p.targetY)},${p.targetPosition}`;

const hit = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const box = (pts: readonly XY[], m: number): Rect => {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = x0;
  let x1 = -x0;
  let y1 = -x0;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0 - m, y: y0 - m, width: x1 - x0 + 2 * m, height: y1 - y0 + 2 * m };
};

const contains = (a: Rect, b: Rect): boolean =>
  b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

export function createRouter(options: RouterOptions, deps: RouterDeps): Router {
  const pad = options.padding ?? 16;
  const radius = options.radius ?? 8;
  const spread = options.spread ?? 0;
  const maxObs = options.maxObstacles ?? 150;
  const entries = new Map<string, Entry>();
  const queue = new Set<Entry>();
  let live = 0;
  let armed = false;
  let spent = 0;

  const fallback = (p: EdgePathInput): PathResult => smoothStepPath({ ...p, borderRadius: radius });

  /**
   * Belegte Segmente genutzter Eintraege im Bereich, nur von Eintraegen mit kleinerem Schluessel: Die Reihenfolge
   * ist fest, `work` rechnet sortiert, also ist das Auffaechern nach einem Durchlauf stabil (kein Hin und Her).
   */
  const takenIn = (area: Rect, self: Entry): Segment[] => {
    const out: Segment[] = [];
    if (spread <= 0) return out;
    for (const e of entries.values()) {
      if (e.key >= self.key || !e.live || !e.pts || !e.box || !hit(e.box, area)) continue;
      out.push(...segmentsOf(e.pts));
      if (out.length > 200) break;
    }
    return out;
  };

  const compute = (e: Entry): void => {
    const p = e.input;
    const s = { x: p.sourceX, y: p.sourceY };
    const t = { x: p.targetX, y: p.targetY };
    let area = box([s, t], pad * 4 + 40);
    let pts: XY[] | null = null;
    let ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const obs = e.ctx.obstacles(area);
      ids = obs.map((o) => o.id);
      if (obs.length > maxObs) {
        pts = null;
        break;
      }
      pts = route({
        ...options,
        source: s,
        sourceSide: p.sourcePosition,
        target: t,
        targetSide: p.targetPosition,
        obstacles: obs.map((o) => o.rect),
        taken: takenIn(area, e),
      });
      // Weg verlaesst den Suchbereich: dort liegende Nodes waren nicht bekannt, also mit groesserem Bereich nochmal.
      const b = pts && box(pts, pad);
      if (!b || contains(area, b)) break;
      const x = Math.min(area.x, b.x);
      const y = Math.min(area.y, b.y);
      area = {
        x,
        y,
        width: Math.max(area.x + area.width, b.x + b.width) - x,
        height: Math.max(area.y + area.height, b.y + b.height) - y,
      };
    }
    e.area = area;
    e.obs = new Set(ids);
    e.pts = pts;
    e.box = pts && box(pts, spread);
    const next = pts
      ? (() => {
          const l = labelPoint(pts);
          return { d: polylinePath(pts, radius), labelX: l.x, labelY: l.y };
        })()
      : fallback(p);
    // Gleiches Ergebnis: altes Objekt behalten, damit der Computed nichts weitergibt.
    if (next.d !== e.result.d || next.labelX !== e.result.labelX || next.labelY !== e.result.labelY)
      e.result = next;
  };

  /** Entfernt einen Eintrag; Hochzaehlen sorgt dafuer, dass ein ungemounteter Computed beim naechsten Lesen neu fragt. */
  const drop = (e: Entry): void => {
    entries.delete(e.key);
    queue.delete(e);
    e.sig.value++;
  };

  /** Haelt den Vorrat ungenutzter Eintraege klein (aelteste zuerst). */
  const prune = (): void => {
    let over = entries.size - live - SPARE;
    if (over <= 0) return;
    for (const e of entries.values()) {
      if (over <= 0) break;
      if (!e.live) {
        drop(e);
        over--;
      }
    }
  };

  const enqueue = (e: Entry): void => {
    e.dirty = true;
    queue.add(e);
  };

  return {
    path(p, ctx) {
      if (deps.far?.()) return fallback(p);
      const key = keyOf(p);
      let e = entries.get(key);
      if (!e) {
        const created: Entry = {
          key,
          input: p,
          ctx,
          result: { d: '', labelX: 0, labelY: 0 },
          pts: null,
          box: null,
          area: { x: 0, y: 0, width: 0, height: 0 },
          obs: new Set(),
          sig: signal(0, {
            watched() {
              created.live = true;
              live++;
            },
            unwatched() {
              created.live = false;
              live--;
            },
          }),
          live: false,
          dirty: false,
        };
        e = created;
        entries.set(key, e);
        const t0 = deps.now();
        if (!armed) {
          // Budget gilt je Task (Pointer-Event, Laden): zuruecksetzen, sobald der laufende Task fertig ist.
          armed = true;
          queueMicrotask(() => {
            armed = false;
            spent = 0;
          });
        }
        if (spent < SYNC_BUDGET) {
          compute(e);
          spent += deps.now() - t0;
        } else {
          e.result = fallback(p);
          enqueue(e);
          deps.schedule();
        }
        prune();
      }
      e.sig.value;
      return e.result;
    },

    invalidate(rects, ids) {
      const set = new Set(ids);
      let any = false;
      for (const e of [...entries.values()]) {
        if (!rects.some((r) => hit(r, e.area)) && ![...set].some((id) => e.obs.has(id))) continue;
        if (e.live) {
          enqueue(e);
          any = true;
        } else drop(e);
      }
      if (any) deps.schedule();
    },

    refresh() {
      for (const e of [...entries.values()]) {
        if (e.live) enqueue(e);
        else drop(e);
      }
      if (queue.size) deps.schedule();
    },

    work(budget) {
      const t0 = deps.now();
      const done: Entry[] = [];
      for (const e of [...queue].sort((a, b) => (a.key < b.key ? -1 : 1))) {
        if (deps.now() - t0 >= budget) break;
        queue.delete(e);
        e.dirty = false;
        if (!e.live) {
          drop(e);
          continue;
        }
        const before = e.result;
        compute(e);
        if (e.result !== before) done.push(e);
      }
      batch(() => {
        for (const e of done) e.sig.value++;
      });
      return queue.size > 0;
    },

    get size() {
      return entries.size;
    },
    get pending() {
      return queue.size;
    },
  };
}
