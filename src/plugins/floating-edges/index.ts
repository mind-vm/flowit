/**
 * Plugin `floating-edges` (FL-109, seit 0.11.0 eigenes Plugin): registriert die Edge-Typen `floating` (gerade von Rand
 * zu Rand, parallele Edges als Boegen) und `floating-curved` (immer leicht gebogen). Eigene Varianten mit
 * `floatingEdge(opts)` in `edgeTypes`, auch ohne das Plugin.
 *
 *   createFlow(el, { defaultEdgeType: 'floating', plugins: [floatingEdges()] });
 *   createFlow(el, { edgeTypes: { talk: floatingEdge({ curvature: 0.15 }) } });
 *
 * Den Vertrag (`EdgeType.floating`, `sourceRect`/`targetRect`/`parallel` im Pfad) liefert der Kern; dieses Plugin
 * enthaelt nur die Pfad-Geometrie.
 */

import type { FlowPlugin } from '../../types.ts';
import { type FloatingEdgeOptions, floatingEdge } from './path.ts';

export { borderPoint, type FloatingEdgeOptions, floatingEdge, floatingPath } from './path.ts';

export interface FloatingEdgesOptions extends FloatingEdgeOptions {
  /** Name des geraden Typs (Default `'floating'`). */
  name?: string;
  /** Name des gebogenen Typs (Default `'floating-curved'`), `false` = nicht registrieren. */
  curvedName?: string | false;
  /** Grundbogen des gebogenen Typs (Default `0.12`). */
  curvedCurvature?: number;
}

/** Registriert `floating` und `floating-curved` am Flow (wie `routing` den Typ `orthogonal`). */
export function floatingEdges(options: FloatingEdgesOptions = {}): FlowPlugin {
  const {
    name = 'floating',
    curvedName = 'floating-curved',
    curvedCurvature = 0.12,
    ...o
  } = options;
  return {
    name: 'floating-edges',
    install(flow) {
      flow.registerEdgeType(name, floatingEdge({ ...o, curvature: o.curvature ?? 0 }));
      if (curvedName !== false)
        flow.registerEdgeType(curvedName, floatingEdge({ ...o, curvature: curvedCurvature }));
    },
  };
}
