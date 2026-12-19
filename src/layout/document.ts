/**
 * Brücke vom Dokument zum Layout (P33): macht aus `FlowNode[]`/`FlowEdge[]` die Eingabe von `layoutGraph`.
 * Rein (kein DOM, kein Store). Liest Blueprint-Pins (`data.pins`): Exec-Kanten, Pin-Reihenfolge (Slots) und die
 * Zeile des Exec-Pins (Anker), und findet, welcher Node in welchem Kommentar-Rahmen liegt: `parentId` auf einen Rahmen
 * zuerst (FL-95), sonst per Geometrie.
 */

import type { FlowEdge, FlowNode, Size } from '../types.ts';
import { estimateSize, type LayoutEdge, type LayoutNode } from './layered.ts';

interface PinLike {
  id?: string;
  kind?: string;
  dataType?: string;
}

export interface LayoutInputOptions {
  /** Gemessene (oder geschätzte) Größe eines Nodes; Default `estimateSize`. */
  sizeOf?: (node: FlowNode) => Size | undefined;
  /** Gemessener Querversatz des Exec-Pins von der Oberkante; Default aus der Pin-Zeile geschätzt. */
  anchorOf?: (node: FlowNode) => number | undefined;
  /** `false`: Positionen nicht weitergeben (Builder: kein Anker, nur Rahmen-Zugehörigkeit per `parentId`). Default `true`. */
  positions?: boolean;
}

const pinsOf = (n: FlowNode): PinLike[] => {
  const p = (n.data as { pins?: unknown } | null | undefined)?.pins;
  return Array.isArray(p) ? (p as PinLike[]) : [];
};

/** Zeile (ab 0) des ersten Exec-Pins auf seiner Seite, oder `-1`. */
function execRow(pins: readonly PinLike[]): number {
  for (const kind of ['target', 'source']) {
    const side = pins.filter((p) => p.kind === kind);
    const i = side.findIndex((p) => p.dataType === 'exec');
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * Ausdrückliche Rahmen-Zugehörigkeit (FL-95): Node-Id → Id des `comment`-Rahmens aus `parentId`. Nur Ziele, die in
 * `nodes` ein Rahmen sind; leer heißt: kein Rahmen-Modus, Zugehörigkeit per Geometrie.
 */
export function frameMembership(
  nodes: readonly { id: string; type?: string; parentId?: string }[],
): Map<string, string> {
  const frames = new Set<string>();
  for (const n of nodes) if (n.type === 'comment') frames.add(n.id);
  const out = new Map<string, string>();
  for (const n of nodes) {
    const p = n.parentId;
    if (p !== undefined && p !== n.id && frames.has(p)) out.set(n.id, p);
  }
  return out;
}

/** Eingabe für `layoutGraph` aus Dokument-Nodes und -Edges (gleiche Reihenfolge wie im Dokument). */
export function layoutInput(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  o: LayoutInputOptions = {},
): { nodes: LayoutNode[]; edges: LayoutEdge[] } {
  const withPos = o.positions !== false;
  const out: LayoutNode[] = nodes.map((n) => {
    const size = o.sizeOf?.(n) ?? estimateSize(n);
    const ln: LayoutNode = { id: n.id, width: size.width, height: size.height };
    if (n.layout) ln.layout = n.layout;
    if (withPos) ln.position = { x: n.position.x, y: n.position.y };
    if (n.type === 'comment') ln.frame = true;
    const pins = pinsOf(n);
    if (pins.length > 0) {
      const row = execRow(pins);
      const measured = o.anchorOf?.(n);
      if (measured !== undefined) ln.anchor = measured;
      else if (row >= 0) {
        const d = (n.data ?? {}) as { subtitle?: unknown; compact?: unknown };
        // Kopf (44, Untertitel 14) oder kompakt ohne Kopf (FL-96, nur Typ `blueprint`): Rand 1 + Innenabstand 8.
        const compact = n.type === 'blueprint' && d.compact === true;
        ln.anchor = (compact ? 8 : 44 + (d.subtitle ? 14 : 0)) + row * 30 + 15;
      }
    }
    return ln;
  });

  // FL-95: `parentId` auf einen Rahmen der Eingabe ist ausdrückliche Zugehörigkeit. Trägt irgendein Node so ein
  // `parentId`, gilt nur noch das (Rahmen-Modus des Hosts): keine Zuordnung per Geometrie, die bei Startpositionen
  // {0,0} beliebig wäre (M7), auch nicht für leere Rahmen. Dieselbe Regel nutzt der Rahmen-Drag (`comment`).
  const explicit = frameMembership(nodes);
  nodes.forEach((n, i) => {
    const p = explicit.get(n.id);
    if (p !== undefined) (out[i] as LayoutNode).group = p;
  });

  if (withPos && explicit.size === 0) {
    // Sonst: der kleinste Rahmen, der den Node ganz enthält.
    const frames = out.filter((n) => n.frame && n.position);
    const e = 0.01;
    for (const n of out) {
      const p = n.position;
      if (!p || n.group !== undefined) continue;
      let best: LayoutNode | undefined;
      for (const f of frames) {
        const fp = f.position;
        if (f === n || !fp) continue;
        const inside =
          p.x >= fp.x - e &&
          p.y >= fp.y - e &&
          p.x + n.width <= fp.x + f.width + e &&
          p.y + n.height <= fp.y + f.height + e;
        const smaller = f.width * f.height > n.width * n.height;
        if (inside && smaller && (!best || f.width * f.height < best.width * best.height)) best = f;
      }
      if (best) n.group = best.id;
    }
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const slot = (n: FlowNode | undefined, handle: string, kind: 'source' | 'target') => {
    const side = n ? pinsOf(n).filter((p) => p.kind === kind) : [];
    const i = side.findIndex((p) => p.id === handle);
    return { i, count: side.length, exec: i >= 0 && side[i]?.dataType === 'exec' };
  };
  const le: LayoutEdge[] = edges.map((e) => {
    const s = slot(byId.get(e.source), e.sourceHandle, 'source');
    const t = slot(byId.get(e.target), e.targetHandle, 'target');
    const edge: LayoutEdge = { source: e.source, target: e.target };
    if (s.exec || t.exec) edge.exec = true;
    if (s.i >= 0) edge.sourceSlot = (s.i + 0.5) / s.count;
    if (t.i >= 0) edge.targetSlot = (t.i + 0.5) / t.count;
    return edge;
  });
  return { nodes: out, edges: le };
}
