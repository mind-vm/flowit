/**
 * Texte der Oberflaeche (FL-29, FL-30): Englisch ist Default, Deutsch die zweite Tabelle.
 *
 * Der Core traegt nur seine eigenen Texte (`CORE`); jedes Plugin bringt seine Tabellen selbst mit und baut sich
 * mit `translator()` eine Funktion `t`. Die Sprache kommt aus `FlowOptions.locale`, sonst aus `lang` des
 * naechsten Vorfahren; einzelne Texte lassen sich ueber `FlowOptions.messages` (Schluessel -> Text) ersetzen.
 *
 * Platzhalter: `{name}`. Mehrzahl: `eins|viele` (waehlt nach `n === 1`).
 */

export type Locale = 'en' | 'de';
export type Table = Record<string, string>;
export type Tables = { en: Table; de: Table };
export type TranslateParams = Record<string, string | number>;
export type Translate = (key: string, params?: TranslateParams) => string;

/** `de`, `de-AT`, `de_CH` -> Deutsch, alles andere (auch leer) -> Englisch. */
export const resolveLocale = (lang?: string | null): Locale =>
  /^de(?![a-z])/i.test((lang ?? '').trim()) ? 'de' : 'en';

/** Sprache des Containers: Option `locale`, sonst `lang` des naechsten Vorfahren (inklusive des Elements selbst). */
export const localeOf = (el: Element, option?: string): Locale =>
  resolveLocale(option ?? el.closest?.('[lang]')?.getAttribute('lang'));

/** Baut `t(key, params)`: Ueberschreibung (`messages`) vor Sprachtabelle vor Englisch vor dem Schluessel. */
export function translator(
  tables: Tables,
  o: { locale?: string | null; messages?: Table } = {},
): Translate {
  const table = tables[resolveLocale(o.locale)];
  return (key, params = {}) => {
    const raw = o.messages?.[key] ?? table[key] ?? tables.en[key] ?? key;
    const parts = raw.split('|');
    const text = parts.length > 1 ? (parts[params.n === 1 ? 0 : 1] as string) : raw;
    return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  };
}

/** Texte des Cores: Editor, Auswahl, Verbindungspruefung, Ansagen der Live-Region. */
export const CORE: Tables = {
  en: {
    editor: 'Flow editor',
    selected: '{label}, selected',
    'conn.nodeMissing': 'Node not found',
    'conn.direction': 'Invalid direction',
    'conn.self': 'No connection to the same node',
    'conn.notConnectable': 'Node cannot be connected',
    'conn.exists': 'Connection already exists',
    'conn.denied': 'Connection not allowed',
    'conn.failed': 'Validation failed',
    'conn.max': 'At most {n} connection|At most {n} connections',
    'live.deleted': 'Deleted: {items}',
    'live.nodes': '{n} nodes',
    'live.edges': '{n} connection|{n} connections',
    'live.joined': 'Connected: {items}',
    'live.pair': '{a} to {b}',
    'live.moved': '{name} moved to {pos}',
    'live.movedMany': '{n} nodes moved',
    'live.position': 'Node {n} of {total}: {label}',
  },
  de: {
    editor: 'Flow-Editor',
    selected: '{label}, ausgewählt',
    'conn.nodeMissing': 'Node nicht gefunden',
    'conn.direction': 'Ungültige Richtung',
    'conn.self': 'Keine Verbindung zum selben Node',
    'conn.notConnectable': 'Node nicht verbindbar',
    'conn.exists': 'Verbindung existiert bereits',
    'conn.denied': 'Verbindung nicht erlaubt',
    'conn.failed': 'Validierung fehlgeschlagen',
    'conn.max': 'Höchstens {n} Verbindung|Höchstens {n} Verbindungen',
    'live.deleted': 'Gelöscht: {items}',
    'live.nodes': '{n} Nodes',
    'live.edges': '{n} Verbindung|{n} Verbindungen',
    'live.joined': 'Verbunden: {items}',
    'live.pair': '{a} mit {b}',
    'live.moved': '{name} verschoben nach {pos}',
    'live.movedMany': '{n} Nodes verschoben',
    'live.position': 'Node {n} von {total}: {label}',
  },
};

/** Standardfunktion des Cores (Englisch) fuer reine Funktionen ohne Kontext. */
export const coreT: Translate = translator(CORE);
