# Changelog

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/). Das Paket (`@mind-vm/flowit`, vorläufig)
ist `private`; ob es auf npm veröffentlicht wird, ist nicht entschieden.

## [Unveröffentlicht]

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

### Geändert
- E2E-Läufe schreiben keine Screenshots mehr ins Repo; Doku-Screenshots nur mit `FLOWIT_DOC_SHOTS=1`.
- Blueprint-Demo passt den Ausschnitt nach dem Layout an (zeigt auf dem Handy alle Nodes).
- Paketname `@mind-vm/flowit` (vorläufig); Publish ist nicht entschieden.
- Pan/Zoom ohne Style-Neuberechnung durch Tabler-Selektoren (P18).
- Lizenz MIT (`LICENSE`), Version 0.1.0, Release-Skript `npm run release:pack` mit SRI-Hashes (P19).
