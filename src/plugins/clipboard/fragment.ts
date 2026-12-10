/**
 * Fragment-Logik des Clipboard-Plugins (DOM-frei): Selektion -> FlowJSON-Fragment, Parsen und Einsetzen mit neuen IDs.
 */

import type { FlowEdge, FlowNode, XY } from '../../types.ts';

/** Marker im Clipboard-Text; alles andere ist fremder Text und wird beim Einfuegen ignoriert. */
export const FRAGMENT_KIND = 'flowit-fragment';

/** Teil eines Dokuments: Nodes samt der Edges, die nur zwischen ihnen verlaufen. */
export interface FlowFragment {
  kind: typeof FRAGMENT_KIND;
  version: 1;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Baut ein Fragment: Edges nur, wenn beide Enden im Fragment liegen. Selektionszustand entfaellt. */
export function createFragment(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
): FlowFragment {
  const ids = new Set(nodes.map((n) => n.id));
  return {
    kind: FRAGMENT_KIND,
    version: 1,
    nodes: nodes.map((n) => {
      const { selected: _s, parentId, ...rest } = clone(n);
      // parentId ist reserviert (Stufe 3): nur behalten, wenn der Parent mitkopiert wird.
      return parentId && ids.has(parentId) ? { ...rest, parentId } : rest;
    }),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => {
        const { selected: _s, ...rest } = clone(e);
        return rest;
      }),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isXY = (v: unknown): v is XY => isObj(v) && Number.isFinite(v.x) && Number.isFinite(v.y);

/** Parst Clipboard-Text; `null` bei fremdem Text oder ungueltiger Struktur. */
export function parseFragment(text: string): FlowFragment | null {
  if (!text.includes(FRAGMENT_KIND)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.kind !== FRAGMENT_KIND || raw.version !== 1) return null;
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  const nodesOk = raw.nodes.every(
    (n) => isObj(n) && typeof n.id === 'string' && typeof n.type === 'string' && isXY(n.position),
  );
  const edgesOk = raw.edges.every(
    (e) =>
      isObj(e) &&
      typeof e.source === 'string' &&
      typeof e.target === 'string' &&
      typeof e.sourceHandle === 'string' &&
      typeof e.targetHandle === 'string',
  );
  if (!nodesOk || !edgesOk || raw.nodes.length === 0) return null;
  return raw as unknown as FlowFragment;
}

/** Linke obere Ecke aller Nodes des Fragments (Flow-Koordinaten). */
export function fragmentOrigin(f: FlowFragment): XY {
  let x = Number.POSITIVE_INFINITY;
  let y = Number.POSITIVE_INFINITY;
  for (const n of f.nodes) {
    x = Math.min(x, n.position.x);
    y = Math.min(y, n.position.y);
  }
  return { x, y };
}

/**
 * Erzeugt Nodes und Edges mit neuen IDs, um `delta` verschoben. Edges, deren Enden nicht im
 * Fragment liegen, entfallen.
 */
export function instantiateFragment(
  f: FlowFragment,
  delta: XY,
  newId: () => string,
): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const map = new Map<string, string>();
  for (const n of f.nodes) map.set(n.id, newId());
  const nodes = f.nodes.map((n): FlowNode => {
    const { parentId, ...rest } = clone(n);
    const parent = parentId ? map.get(parentId) : undefined;
    return {
      ...rest,
      id: map.get(n.id) as string,
      position: { x: n.position.x + delta.x, y: n.position.y + delta.y },
      ...(parent ? { parentId: parent } : {}),
    };
  });
  const edges = f.edges.flatMap((e): FlowEdge[] => {
    const source = map.get(e.source);
    const target = map.get(e.target);
    if (!source || !target) return [];
    return [{ ...clone(e), id: newId(), source, target }];
  });
  return { nodes, edges };
}
