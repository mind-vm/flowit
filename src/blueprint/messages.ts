/** Texte des Blueprint-Plugins (FL-29: Plugins tragen ihre Texte selbst). */

import { type Tables, translator } from '../i18n.ts';

export const BP: Tables = {
  en: {
    'bp.exec': 'Execution',
    'bp.unknown': 'Unknown pin type “{id}”',
    'bp.execData': 'Execution and data cannot be connected',
    'bp.noConvert': '{a} cannot be converted to {b}',
    'bp.cycle': 'Would create a cycle in the data',
    'bp.convert': '{a} → {b} (conversion)',
  },
  de: {
    'bp.exec': 'Ausführung',
    'bp.unknown': 'Unbekannter Pin-Typ „{id}“',
    'bp.execData': 'Ausführung und Daten lassen sich nicht verbinden',
    'bp.noConvert': '{a} lässt sich nicht in {b} umwandeln',
    'bp.cycle': 'Würde einen Zyklus in den Daten erzeugen',
    'bp.convert': '{a} → {b} (Konvertierung)',
  },
};

/** Englisch, fuer reine Funktionen ohne Kontext. */
export const bpT = translator(BP);
