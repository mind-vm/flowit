/**
 * Reroute-Knoten (`bp-reroute`, FL-41). STUB aus P22: registriert nichts.
 * P28 ersetzt diese Datei (plus `blueprint-reroute.css`).
 *
 * Vertrag: `installReroute` wird von `blueprint()` beim Install aufgerufen und liefert den Cleanup.
 * Gilt nur, wenn `options.reroute !== false`; die Pruefung uebernimmt die Funktion selbst.
 */

import type { Translate } from '../i18n.ts';
import type { BlueprintOptions, FlowContext } from '../types.ts';

export function installReroute(
  _ctx: FlowContext,
  _options: BlueprintOptions,
  _tr: Translate,
): () => void {
  return () => {};
}
