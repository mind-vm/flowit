# Changelog

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/). Das Paket (`@mind-vm/flowit`, vorläufig)
ist `private`; ob es auf npm veröffentlicht wird, ist nicht entschieden.

## [Unveröffentlicht]

## [0.1.1] - 2026-12-10

### Behoben
- Web Component: Mit `defer` im Head (Element schon im DOM) baute sich `<flowit-editor>` noch während der IIFE auf,
  bevor `window.Flowit` gesetzt war; `plugins` und `blueprint` schlugen mit "Plugin … ist nicht geladen" fehl. Die
  IIFE registriert das Element jetzt in einer Microtask nach dem Setzen des Globals (P21). E2E für alle Ladevarianten.
- `fitView`: Ohne explizites `padding` mindestens 64 px Rand je Seite (höchstens 25 %), damit die Controls in der
  Ecke auf dem Handy keinen Node verdecken.

## [0.1.0] - 2026-12-10

Erste Version, öffentlich unter MIT-Lizenz (P19). Zusammenfassung der PRs P1 bis P18:

### Hinzugefügt
- Core: `createFlow`, Store mit Signals, Change-Objekte mit `prev`, Events, JSON-Serialisierung, Geometrie-Helfer (P1 bis P4).
- Pan, Zoom, Pinch, Fit View (P5); Node-Drag, Selektion, Löschen (P6); Verbinden mit Validierung (P7).
- Blueprint-Modus als Plugin `blueprint`: Exec- und Daten-Pins, Pin-Typen mit Umwandlung, Farben, Inline-Werte (P8).
- Barrierefreiheit und Tastaturbedienung, Stress-Demo (P9); Edge-Labels, Marker, eigene Edge-Types (P10).
- Plugins `controls`, `minimap` (P11); `boxSelect`, `helperLines` (P12); `nodeToolbar`, `nodeResizer` (P13);
  `clipboard`, `contextMenu` (P14); `history` mit Undo/Redo (P17).
- Web Component `<flowit-editor>` für Hosts ohne Build, auch für Go/templ-Apps (P15).
- Doku: README, `docs/api.md`, `theming.md`, `blueprint.md`, `plugins.md`, `security.md`, `templ.md`;
  Demo-Übersicht `examples/index.html` und Gesamtdemo `examples/full/` (P16).

- Web Component (P20): Attribut `plugins` (`controls minimap box-select helper-lines history clipboard context-menu
  node-resizer`, Optionen per `<script data-plugin-options>`), `height` (CSP-sicher per CSSOM), `replace-on-max`;
  Eigenschaft `messages`; `context-menu` mit eingebauten Standard-Einträgen (Löschen, Kopieren, Einfügen, Alles auswählen, Einpassen).
- Natives `change`-Event (bubbles) nach jeder nicht-transienten Änderung, z. B. für `hx-trigger="change"`.
- Texte auf Englisch und Deutsch (Option `locale`, sonst `lang` des nächsten Vorfahren; eigene Texte per `messages`).
- Lizenz-Banner `/*! flowit vX.Y.Z | MIT */` in `flowit.iife.js`, `flowit.js` und `flowit.css`.

### Geändert
- Die Web Component baut sich erst nach dem Parsen auf; ein Script im Head ohne `defer` ist damit sicher.
- **Default-Sprache ist jetzt Englisch** (vorher fest Deutsch). Deutsch bekommt man mit `<html lang="de">` bzw. `locale: 'de'`;
  die Demos unter `examples/` setzen es. Core-Budget auf 24 kB gzip angehoben (FL-29).
- E2E-Läufe schreiben keine Screenshots mehr ins Repo; Doku-Screenshots nur mit `FLOWIT_DOC_SHOTS=1`.
- Blueprint-Demo passt den Ausschnitt nach dem Layout an (zeigt auf dem Handy alle Nodes).
- Paketname `@mind-vm/flowit` (vorläufig); Publish ist nicht entschieden.
- Pan/Zoom ohne Style-Neuberechnung durch Tabler-Selektoren (P18).
- Lizenz MIT (`LICENSE`), Version 0.1.0, Release-Skript `npm run release:pack` mit SRI-Hashes (P19).
