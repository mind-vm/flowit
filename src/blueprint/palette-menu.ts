/**
 * Blueprint-Palette (Such-/Erstellmenue, FL-40). STUB aus P22: haengt sich nirgends ein.
 * P27 ersetzt diese Datei (plus `palette.ts` mit der puren Filter-/Platzierungslogik und `blueprint-menu.css`).
 *
 * Vertrag: `installPalette` wird von `blueprint()` beim Install aufgerufen und liefert den Cleanup.
 */

import type { Translate } from '../i18n.ts';
import type { BlueprintOptions, FlowContext } from '../types.ts';

export function installPalette(
  _ctx: FlowContext,
  _options: BlueprintOptions,
  _tr: Translate,
): () => void {
  return () => {};
}
