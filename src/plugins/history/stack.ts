/**
 * Undo/Redo-Stapel (P17), DOM-frei. Haelt Eintraege als `FlowChange[]` (ein Eintrag = ein Schritt).
 * `undo()` liefert die Changes zum Anwenden (invertiert), `redo()` die urspruenglichen.
 */

import { invertChanges } from '../../store/changes.ts';
import type { FlowChange } from '../../types.ts';

export interface HistoryStackOptions {
  /** Maximale Zahl Undo-Schritte. */
  maxSize: number;
  /** Zeitfenster in ms, in dem gleichartige Feldaenderungen zusammengefasst werden; `0` = aus. */
  mergeMs: number;
  /** Zeitquelle (Tests). */
  now?: () => number;
}

/** Felder, die zusammengefasst werden duerfen (schnelle Eingaben), nie Position/Groesse. */
const MERGE_KEYS: Record<string, readonly string[]> = {
  'node.update': ['data'],
  'edge.update': ['label', 'data'],
};

type UpdateChange = Extract<FlowChange, { type: 'node.update' | 'edge.update' }>;

function mergeable(c: FlowChange): c is UpdateChange {
  if (c.type !== 'node.update' && c.type !== 'edge.update') return false;
  const allowed = MERGE_KEYS[c.type] ?? [];
  const keys = Object.keys(c.patch);
  return keys.length > 0 && keys.every((k) => allowed.includes(k));
}

/** Fasst `next` in `prev` zusammen (gleiche Felder desselben Objekts), sonst `null`. */
export function mergeChanges(prev: FlowChange[], next: FlowChange[]): FlowChange[] | null {
  if (prev.length !== next.length || prev.length === 0) return null;
  const out: FlowChange[] = [];
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (!a || !b || a.type !== b.type || !mergeable(a) || !mergeable(b) || a.id !== b.id)
      return null;
    if (Object.keys(a.patch).sort().join() !== Object.keys(b.patch).sort().join()) return null;
    out.push({ ...b, prev: a.prev } as FlowChange);
  }
  return out;
}

export interface HistoryStack {
  push(changes: FlowChange[]): void;
  undo(): FlowChange[] | null;
  redo(): FlowChange[] | null;
  canUndo(): boolean;
  canRedo(): boolean;
  clear(): void;
  sizes(): { undo: number; redo: number };
  /** Kopie von Undo- und Redo-Stapel (fuer Undo je Ebene, Plugin `subflows`). */
  snapshot(): HistorySnapshot;
  /** Ersetzt beide Stapel durch eine Kopie von `s`; der naechste Eintrag wird nicht zusammengefasst. */
  restore(s: HistorySnapshot): void;
}

/** Opaker Stand der History (`snapshot()`/`restore()`); nur fuer dieselbe Flow-Instanz bzw. dasselbe Dokument. */
export interface HistorySnapshot {
  readonly undo: readonly FlowChange[][];
  readonly redo: readonly FlowChange[][];
}

export function createHistoryStack(opts: HistoryStackOptions): HistoryStack {
  const now = opts.now ?? (() => Date.now());
  let undos: FlowChange[][] = [];
  let redos: FlowChange[][] = [];
  let lastAt = Number.NEGATIVE_INFINITY;
  // Nach Undo/Redo/Clear wird nie zusammengefasst.
  let sealed = true;
  return {
    push(changes) {
      if (changes.length === 0) return;
      const t = now();
      const top = undos[undos.length - 1];
      const merged =
        !sealed && opts.mergeMs > 0 && top && t - lastAt <= opts.mergeMs
          ? mergeChanges(top, changes)
          : null;
      redos = [];
      if (merged) undos[undos.length - 1] = merged;
      else {
        undos.push(changes);
        if (undos.length > Math.max(1, opts.maxSize)) undos.shift();
      }
      lastAt = t;
      sealed = false;
    },
    undo() {
      const e = undos.pop();
      if (!e) return null;
      redos.push(e);
      sealed = true;
      return invertChanges(e);
    },
    redo() {
      const e = redos.pop();
      if (!e) return null;
      undos.push(e);
      sealed = true;
      return e;
    },
    canUndo: () => undos.length > 0,
    canRedo: () => redos.length > 0,
    clear() {
      undos = [];
      redos = [];
      sealed = true;
    },
    sizes: () => ({ undo: undos.length, redo: redos.length }),
    snapshot: () => ({ undo: [...undos], redo: [...redos] }),
    restore(s) {
      undos = [...s.undo];
      redos = [...s.redo];
      sealed = true;
    },
  };
}
