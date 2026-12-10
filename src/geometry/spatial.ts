/**
 * Spatial Index als Grid-Hash (FL-32): festes Raster, O(1)-Update, Abfrage O(Zellen + Treffer). Pure, DOM-frei.
 *
 * Rechtecke, die mehr als `bigCells` Zellen belegen (lange Edges, grosse Rahmen), liegen in einer Zusatzliste,
 * die jede Abfrage linear prueft. Ist ein Abfragerechteck groesser als der belegte Raster, laufen wir ueber die
 * belegten Zellen statt ueber alle Zellen des Rechtecks.
 */

import type { Rect, SpatialIndex } from '../types.ts';

export interface SpatialIndexOptions {
  /** Zellgroesse in Flow-Pixeln. Default `256`. */
  cell?: number;
  /** Ab so vielen belegten Zellen liegt ein Rechteck in der Zusatzliste. Default `64`. */
  bigCells?: number;
}

const OFFSET = 1_000_000;
const SPAN = 2_000_000;
const cellKey = (cx: number, cy: number): number => (cx + OFFSET) * SPAN + (cy + OFFSET);

/** Schneiden sich die Rechtecke? Beruehren der Kanten zaehlt nicht. */
const hit = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

interface Entry {
  rect: Rect;
  c0x: number;
  c0y: number;
  c1x: number;
  c1y: number;
  /** In der Zusatzliste statt in den Zellen. */
  big: boolean;
}

export function createSpatialIndex(opts: SpatialIndexOptions = {}): SpatialIndex {
  const cell = opts.cell ?? 256;
  const bigCells = opts.bigCells ?? 64;
  const items = new Map<string, Entry>();
  const cells = new Map<number, Set<string>>();
  const big = new Set<string>();

  const unlink = (id: string, e: Entry): void => {
    if (e.big) {
      big.delete(id);
      return;
    }
    for (let cx = e.c0x; cx <= e.c1x; cx++) {
      for (let cy = e.c0y; cy <= e.c1y; cy++) {
        const k = cellKey(cx, cy);
        const set = cells.get(k);
        if (!set) continue;
        set.delete(id);
        if (set.size === 0) cells.delete(k);
      }
    }
  };

  const link = (id: string, e: Entry): void => {
    if (e.big) {
      big.add(id);
      return;
    }
    for (let cx = e.c0x; cx <= e.c1x; cx++) {
      for (let cy = e.c0y; cy <= e.c1y; cy++) {
        const k = cellKey(cx, cy);
        let set = cells.get(k);
        if (!set) {
          set = new Set();
          cells.set(k, set);
        }
        set.add(id);
      }
    }
  };

  return {
    set(id, r) {
      const rect = { x: r.x, y: r.y, width: r.width, height: r.height };
      const c0x = Math.floor(rect.x / cell);
      const c0y = Math.floor(rect.y / cell);
      const c1x = Math.floor((rect.x + rect.width) / cell);
      const c1y = Math.floor((rect.y + rect.height) / cell);
      const prev = items.get(id);
      const isBig = (c1x - c0x + 1) * (c1y - c0y + 1) > bigCells;
      // Gleiche Zellen (Normalfall beim Drag): nur das Rechteck ersetzen.
      if (
        prev &&
        prev.big === isBig &&
        prev.c0x === c0x &&
        prev.c0y === c0y &&
        prev.c1x === c1x &&
        prev.c1y === c1y
      ) {
        prev.rect = rect;
        return;
      }
      if (prev) unlink(id, prev);
      const e: Entry = { rect, c0x, c0y, c1x, c1y, big: isBig };
      items.set(id, e);
      link(id, e);
    },
    remove(id) {
      const e = items.get(id);
      if (!e) return;
      unlink(id, e);
      items.delete(id);
    },
    get: (id) => {
      const e = items.get(id);
      return e ? { ...e.rect } : undefined;
    },
    query(r, out = []) {
      out.length = 0;
      const seen = new Set<string>();
      const take = (id: string): void => {
        if (seen.has(id)) return;
        seen.add(id);
        const e = items.get(id);
        if (e && hit(e.rect, r)) out.push(id);
      };
      const c0x = Math.floor(r.x / cell);
      const c0y = Math.floor(r.y / cell);
      const c1x = Math.floor((r.x + r.width) / cell);
      const c1y = Math.floor((r.y + r.height) / cell);
      if ((c1x - c0x + 1) * (c1y - c0y + 1) > cells.size) {
        for (const [k, set] of cells) {
          const cx = Math.floor(k / SPAN) - OFFSET;
          const cy = (k % SPAN) - OFFSET;
          if (cx < c0x || cx > c1x || cy < c0y || cy > c1y) continue;
          for (const id of set) take(id);
        }
      } else {
        for (let cx = c0x; cx <= c1x; cx++) {
          for (let cy = c0y; cy <= c1y; cy++) {
            const set = cells.get(cellKey(cx, cy));
            if (set) for (const id of set) take(id);
          }
        }
      }
      for (const id of big) take(id);
      return out;
    },
    get size() {
      return items.size;
    },
  };
}
