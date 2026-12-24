/**
 * Parallele Edges (FL-109): Lage einer Edge unter den Edges desselben Node-Paars. Pur, ohne DOM. Der Store reicht das
 * Ergebnis an Edge-Types mit `floating: true` (Plugin `floating-edges`, eigene Typen).
 */

import type { ParallelInfo } from '../types.ts';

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
