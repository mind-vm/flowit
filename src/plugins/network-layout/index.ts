/**
 * Plugin `network-layout` (FL-110, seit 0.11.0 eigenes Plugin, FL-113): die Netzwerk-Verfahren `force` und `circular`
 * fuer das Plugin `layout`. Kein FlowPlugin, sondern ein Verfahrens-Paket (wie `format` ohne Editor-Verhalten):
 *
 *   layout({ algorithm: 'circular', algorithms: networkLayout(), network: { gap: 24, frameGap: 72 } })
 *   layoutGraph(nodes, edges, { algorithm: 'force', algorithms: networkLayout() })
 *
 * So zahlt eine App ohne Netzwerke nichts dafuer (eigene Datei `plugins/network-layout.iife.js`).
 */

import type { LayoutAlgorithmFn } from '../../layout/layered.ts';
import { layoutNetwork } from './network.ts';

export { layoutNetwork, type NetworkLayoutOptions } from './network.ts';

/** Die Verfahren des Pakets nach Name. */
export interface NetworkLayoutAlgorithms {
  force: LayoutAlgorithmFn;
  circular: LayoutAlgorithmFn;
  [name: string]: LayoutAlgorithmFn;
}

/** Verfahren `force` und `circular` fuer `layout({ algorithms })` bzw. `layoutGraph(..., { algorithms })`. */
export function networkLayout(): NetworkLayoutAlgorithms {
  return {
    force: (nodes, edges, opts) => layoutNetwork(nodes, edges, { ...opts, algorithm: 'force' }),
    circular: (nodes, edges, opts) =>
      layoutNetwork(nodes, edges, { ...opts, algorithm: 'circular' }),
  };
}
