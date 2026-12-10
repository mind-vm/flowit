# Changelog

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/). Das Paket (`@mind-vm/flowit`, vorläufig)
ist `private`; ob es auf npm veröffentlicht wird, ist nicht entschieden.

## [Unveröffentlicht]

### Hinzugefügt
- Plugin `status` (P36): Ausführungszustand an Nodes und Edges (`setNodeStatus`, `setStatuses`, `setEdgeStatus`,
  `clearStatus`, `getStatus`), Statuspunkt, Fortschrittsbalken, Meldungszeile, animierte laufende Edges, Option
  `edgesFollowNodes`, `showValidation` für Ergebnisse von `Flowit.validate`. Events `statuschange` und `statusclick`;
  Web Component: `plugins="status"` mit Methoden am Element. Laufzeitzustand, nicht in FlowJSON und nicht im Undo.
  Doku [status.md](docs/status.md), Demo `examples/status`.

## [0.2.0] - 2026-12-10

Etappe 2 (P22 bis P30): große Flows und Blueprint-Komfort. Details und Entscheidungen in `docs/plan-etappe2.md`.

### Achtung beim Update
- **Culling ist jetzt Standard:** `culling` steht auf `'auto'` und greift ab **1.000 Nodes**. Nodes außerhalb des
  Sichtbereichs sind dann nicht im DOM (`document.querySelector` findet sie nicht; selektierte, fokussierte und gezogene
  Nodes bleiben gemountet). Abschalten: Option `culling: false` bzw. Attribut `culling="off"` an `<flowit-editor>`.
  Unter 1.000 Nodes ändert sich nichts. `flow.ensureVisible(id)` mountet einen Node gezielt.
- Die Standardsprache der Oberfläche ist seit 0.1.0 **Englisch**; `locale` bzw. `lang` am Vorfahren
  setzt die Sprache, `de` bleibt voll unterstützt.
- Größenbudgets (gzip): Core 28 kB (FL-46), **IIFE 70 kB** (vorher 35; nur noch die Bequem-Variante, siehe `docs/loading.md`), CSS 7 kB, je Plugin-Datei 6 kB (Blueprint 9 kB).

### Hinzugefügt
- Core und Plugins als einzelne Dateien (P37): `dist/flowit.core.iife.js` (nur Core, `Flowit.plugins = {}`),
  `dist/plugins/<name>.iife.js` je Plugin (neue Plugins erhalten automatisch eine Datei) und `dist/integrity.json`
  (SHA-384). `Flowit.loadPlugins(names)` lädt fehlende Plugins nach (Nonce des Core-Skripts, SRI aus dem Core,
  jede Datei höchstens einmal); Basis per `Flowit.config({ pluginBase })` oder `data-flowit-plugin-base`.
  `<flowit-editor>` lädt für `plugins`/`blueprint` fehlende Plugins nach (`aria-busy`, Fehler als `flowit:error`).
  `flowit.iife.js` und `flowit.js` bleiben unverändert. Release: alle Dateien in `integrity.txt`/`integrity.json`.
  Doku: `docs/loading.md`, Demo `examples/loading/`.
- Viewport-Culling mit Spatial Index (P22, P23): 10.000 Nodes / 10.000 Edges, Erstaufbau < 2 s, Hover ≤ 5 ms je
  Bewegung. Option `culling` (`'auto' | boolean | { threshold, overscan, maxHidden, mountsPerFrame }`), Event
  `rendered`, `flow.ensureVisible(id, { focus, padding, duration })`; Plugin-Punkte `ctx.culling` und `ctx.dragExpanders`.
- Tastaturnavigation und Screenreader-Ansage über gecullte Nodes, Tab in Dokumentreihenfolge (P24).
- MiniMap, Box-Select und Helper Lines nutzen Store und Index (P25).
- Plugin `lod`: Detailstufen nach Zoom, `simple` unter 0,6, `far` unter 0,3 als reine Übersicht; auch als
  `plugins="lod"` (P26).
- Blueprint: Suchmenü (Pin ins Leere ziehen oder Leertaste, Option `palette`, `quickAddKey`) (P27), Reroute-Knoten per
  Doppelklick auf eine Edge, `insertReroute`, und als Eintrag „Reroute“ im Suchmenü (P28, P30).
- Events vervollständigt (P35, Referenz `docs/events.md`): Hover `nodemouseenter/leave`, `edgemouseenter/leave`;
  Einzel-Events `nodeadd/remove/update`, `edgeadd/remove/update` (aus nicht-transienten `changes`, mit `origin`);
  `connectreject { connection, reason, code }`; abbrechbares `beforedelete` (sync/async, Option `onBeforeDelete`,
  `flow.deleteSelection()`); `drop` (Option `acceptDrop`); `panedblclick`; `ready`. Web Component: alle als
  `flowit:<name>`, `flowit:beforedelete` cancelable mit `detail.waitUntil(promise)`. Demo `examples/events`; die
  Gesamtdemo nutzt `drop`.
- Plugin `comment`: Kommentar-Rahmen, die Nodes optisch gruppieren und mitziehen (P29).
- Demos: `blueprint-comfort`, Stress-Demo mit Culling/LOD (Parameter `culling`, `lod`, `minimap`, `boxselect`),
  Gesamtdemo mit Kommentar-Rahmen, Suchmenü und Detailstufen (P30).
- Doku: Performance-Kapitel Etappe 2 mit Messwerten und bekannten Grenzen, Plugins `lod`/`comment`, Blueprint-Suchmenü
  und Reroute, Attribute `culling` und `plugins="lod"` für templ.

- Auto-Layout (P33): Plugin `layout` mit `flow.layout({ direction, spacing, animate, selectionOnly, fitView })` (ein
  Undo-Schritt, optional animiert, `prefers-reduced-motion` wird beachtet), Tastenkürzel `Mod+Shift+L`, Button
  „Anordnen“ (`controls({ showLayout: true })`), Kontextmenü-Eintrag, Token `layout` und Attribut `layout-direction`
  der Web Component. Richtungen `LR`, `RL`, `TB`, `BT`; Hinweise je Node in `node.layout` (`rank`, `place`,
  `sameRank`, `fixed`, `order`, im Schema und in `validate`); Exec-Vorrang und Pin-Reihenfolge bei Blueprint;
  Kommentar-Rahmen werden um ihren Inhalt neu gezogen. Der Builder kennt `graph({ direction })` und `node(id, { layout })`,
  `Flowit.layoutGraph` gibt Rahmen-Größen und Warnungen zurück. Doku: `docs/layout.md`, Demo `examples/layout/`.
- `FlowNode.layout` ist Teil des Dokuments: `toJSON`/`fromJSON`, `node.update` und Clipboard erhalten es.

### Behoben
- `fromJSON` mit denselben Node-/Edge-IDs wie im Editor aktualisierte nur den Store, nicht das DOM (Remove+Add derselben ID im selben ChangeSet, auch mit Culling). Die Renderer ersetzen jetzt Elemente, deren State sich geändert hat (P34).
- Nodes ohne `type` (z. B. Demo `edges`): `toJSON` schreibt jetzt `type: 'default'`, `fromJSON` verwirft sie nicht mehr (P34).
- Exec-Pins und Exec-Edges waren im Dark-Mode ohne Tabler kaum sichtbar (Dark-Fallback-Tokens in `blueprint.css`).
- „ResizeObserver loop completed with undelivered notifications“: Die Messung läuft jetzt im nächsten Frame statt im
  Observer-Callback.

### Bekannte Grenzen
- Box-Select über mehr als 1.000 Nodes: einmalig ca. 80 ms beim Setzen der Auswahl.
- `lod`-Stufenwechsel ohne Culling bei 2.000 Nodes: einmalig 226 bis 647 ms (mit Culling 23 bis 41 ms).
- Overscan-Default 0,1 Viewports; `lod` `far` ist reine Übersicht (kein Drag, kein Verbinden).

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
