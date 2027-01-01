# Changelog

Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/). Das Paket (`@mind-vm/flowit`, vorläufig)
ist `private`; ob es auf npm veröffentlicht wird, ist nicht entschieden.

## 0.12.0 – 2027-01-01

Live-Ansichten (P80, `docs/plan-etappe10.md`). Go-Module unverändert.

### Neu
- **Plugin `edge-traffic` (FL-114):** bewegte Punkte auf Kanten aus einer Rate je Kante (Ereignisse je Sekunde):
  `setRates({ e1: 4 })`, `setRate`, `pulse(id)` für ein einzelnes Ereignis, `getRate`, `clear`. Rate 0 heißt Stillstand;
  die Zahl der Punkte ist gedeckelt (`maxPerEdge`, `maxDots`). Steht im verborgenen Tab und bei
  `prefers-reduced-motion`. Tokens `--flowit-traffic-color`, `--flowit-traffic-size`.
- **Plugin `edge-width` (FL-115):** Strichstärke je Kante in px, laufend änderbar ohne Change und ohne Layout:
  `setWidths({ e1: 6 })`, `setWidth`, `getWidth`, `clear`.
- **Thema für shadcn/ui (FL-116):** `@mind-vm/flowit/themes/shadcn.css` (`dist/themes/shadcn.css`), zusätzlich zu
  `flowit.css`, hell und unter `.dark`. Themen stehen auch in `integrity.json` und in den Release-Dateien.
- Demo `traffic`.

### Größen (gzip)
- `edge-traffic` 1,98 kB, `edge-width` 0,84 kB, Thema 0,70 kB, `flowit.css` 7,43 → 7,53 kB. Die IIFE gesamt
  bündelt alle Plugins: 95,57 → 97,44 kB, Budget 96 → 98.

## 0.11.0 – 2026-12-24

Netzwerk-Layout und Floating Edges als eigene Plugins (P79, FL-113): Apps ohne Netzwerke laden sie nicht mehr mit. Die in
0.8.0 bis 0.10.0 angehobenen Größenbudgets sinken wieder. Go-Module unverändert.

### Geändert (Achtung beim Update)
- **Netzwerk-Layout im Plugin `network-layout`:** `algorithm: 'force' | 'circular'` braucht jetzt die Verfahren aus
  `networkLayout()` in der Option `algorithms` (Plugin `layout`, `flow.layout`, `layoutGraph`). Ohne sie: `changed: 0`
  und Warnung `unknown-algorithm` (neuer Code), nichts wird bewegt. `layoutNetwork` kommt aus dem Plugin
  (`Flowit.plugins.networkLayout.layoutNetwork`, ESM wie bisher `import { layoutNetwork } from '@mind-vm/flowit'`);
  `Flowit.layoutNetwork` entfällt.
  ```js
  // 0.10
  layout({ algorithm: 'circular', allowReadonly: true, network: { edgeLength: 60, gap: 24, frameGap: 72, frameLayout: 'auto' } })
  // 0.11
  layout({ algorithm: 'circular', algorithms: networkLayout(), allowReadonly: true, network: { edgeLength: 60, gap: 24, frameGap: 72, frameLayout: 'auto' } })
  ```
  Web Component: Token `network-layout` dazu (`plugins="layout network-layout" layout-algorithm="circular"`).
- **Floating Edges im Plugin `floating-edges`:** `floating` und `floating-curved` sind keine eingebauten Typen mehr;
  `floatingEdges()` in `plugins` registriert sie (ohne: Rückfall auf `bezier`). `floatingEdge`, `floatingPath`,
  `borderPoint` kommen aus dem Plugin (`Flowit.plugins.floatingEdges.*`, ESM unverändert aus `@mind-vm/flowit`);
  `edgePath('floating')` entfällt. Im Kern bleiben der Vertrag `EdgeType.floating` und `parallelInfo`. Wer nur eigene
  `edgeTypes: { x: floatingEdge(...) }` nutzt, braucht das Plugin nicht zu installieren, nur seine Datei bzw. den Import.
  Web Component: Token `floating-edges`.

### Neu
- `LayoutAlgorithmFn`, `LayoutAlgorithms` und Option `algorithms` (Plugin `layout`, `flow.layout`, `layoutGraph`): eigene
  Layout-Verfahren nach Name.

### Größen (gzip)
- Core-ESM 33,22 → 32,57 kB (Budget 34 → 33), Core-IIFE 34,38 → 33,76 kB (35 → 34), Plugin `layout` 10,09 → 6,91 kB
  (11 → 7), `format` 12,93 → 9,71 kB (13 → 10); neu `network-layout` 4,03 kB und `floating-edges` 1,20 kB (je 6). Die
  IIFE gesamt bündelt alle Plugins, spart also nichts: 94,88 → 95,57 kB (zwei Plugin-Hüllen mehr, Verfahrens-Register),
  Budget 95 → 96.

## 0.10.0 – 2026-12-24

Netzwerk-Layout: eigener Abstand zwischen Rahmen (P78, `docs/plan-etappe9.md`). Go-Module unverändert.

### Neu
- **`network.frameGap` (P78, FL-112):** Mindestabstand auf der Wurzelebene (zwischen Rahmen und losen Nodes) für
  `circular` und `force`, unabhängig von `gap` (Abstand der Mitglieder im Rahmen). Default `gap`, also wie bisher.
  Beispiel: `layout({ algorithm: 'circular', network: { gap: 24, frameGap: 72 } })`.

## 0.9.0 – 2026-12-23

Netzwerk-Layout mit kompakten kleinen Rahmen (P77, `docs/plan-etappe9.md`). Go-Module unverändert (`go/engine` und
`go/engine/ws` v0.3.0).

### Neu
- **Kompakte kleine Rahmen im Netzwerk-Layout (P77, FL-111):** `layout({ algorithm: 'force' | 'circular' })` legt Rahmen
  mit bis zu `network.compactFrames` (Default 6) Mitgliedern als kompaktes Raster mit `gap` Abstand (möglichst
  quadratisch, zwei breite Nodes untereinander), Mitglieder mit Kanten zum selben Element draußen nebeneinander; der
  Rahmen sitzt knapp. `network.frameLayout: 'auto' | 'grid' | 'stack' | 'network'` (Default `'auto'`).
- **Typ `FlowWithLayout`** (Plugin `layout`), wie `FlowWithStatus` und `FlowWithExport`.

### Geändert
- Kleine Rahmen im Netzwerk-Layout sehen anders aus als in 0.8.0 (Raster statt Netzwerk im Rahmen). **Rückweg:**
  `network: { frameLayout: 'network' }`.

## 0.8.0 – 2026-12-23

Etappe 8 (P68..P74, `docs/plan-etappe8.md`): React-Flow-Lücken, die für Workflow-Editor und -Anzeige zählen (Inhalt
an Kanten, Einfügen auf Kanten, `hidden`, Rahmen einklappen, Viewport-Grenze, Lauf verfolgen, Adapter-Hooks). Dazu
Etappe 9 (P75, P76, `docs/plan-etappe9.md`): Netzwerke mit Floating Edges und Netzwerk-Layout. Go-Module unverändert
(`go/engine` und `go/engine/ws` v0.3.0, keine neuen Tags).

### Achtung beim Update
- Alles ist additiv; bestehende Dokumente zeichnen wie bisher. Schema-Kopien neu übernehmen (`hidden`, `extent`,
  Edge-Typen `floating`/`floating-curved` in den Beispielen).
- `EdgePathInput` trägt jetzt `source`/`target` (Node-IDs); eigene Edge-Types, die das Objekt vollständig prüfen oder
  serialisieren, sehen zwei Felder mehr.
- Größenbudgets angehoben (Core-ESM 34 kB, Core-IIFE 35 kB, IIFE gesamt 95 kB, `layout` 10 kB, `format` 13 kB); wer die
  Dateien mit SRI einbindet, übernimmt die neuen Hashes aus `integrity.json`/`integrity.txt` des Releases.

### Neu
- **Inhalt an Kanten (P68, FL-104):** `EdgeType.label` (`render`, `update`, `destroy`, `exportSVG`) zeigt eigenen Inhalt
  am Labelpunkt, auch ohne `edge.label`; `edgePath(name)` liefert den Pfad eines eingebauten Typs zum Kombinieren.
  Elemente mit `flowit-edge-label-interactive` bekommen Zeigerereignisse, ohne Pan, Auswahl oder Tastenkürzel
  auszulösen. Der Export zeichnet `exportSVG` am Labelpunkt. Demo `examples/edge-labels`. Ohne `label` am Typ bleibt alles
  wie bisher.
- **Plugin `edge-actions` (P69):** Knöpfe am Labelpunkt der Kante unter dem Zeiger bzw. der ausgewählten Kante; „+“ löst
  `edgeinsert` aus, `flow.insertOnEdge(edgeId, node)` schaltet einen Node in die Kante (Kante behält ID und `data`,
  zweite Kante zum alten Ziel, ein Undo-Schritt, Handles nach `dataType`). Mit `blueprint({ palette })` öffnet die Palette
  ihr Suchmenü am Labelpunkt. „×“ (`remove: true`) entfernt die Kante. Web Component: Token `edge-actions`, Event
  `flowit:edgeinsert`. Demo `examples/edge-actions`.

- **`hidden` an Nodes und Edges, `ctx.visibility` (P70, FL-106):** reine Ansicht. Verborgene Nodes und ihre Edges werden
  nicht gezeichnet, sind nicht auswählbar (eine Auswahl fällt beim Verbergen weg) und zählen nicht für Fit View, MiniMap,
  Box-Select, Tab-Reihenfolge, Helper Lines, Verbinden, Umhängen und Export. JS- und Go-Engine führen sie aus (Fall
  `tests/engine-cases/hidden.json`), `layout()` platziert sie weiter. Schema, `toJSON`, Undo und Format-Prüfung kennen das
  Feld. Plugins verbergen vorübergehend ohne Change mit `ctx.visibility.hide(grund, ids)` / `show(grund)`. Demo
  `examples/hidden`.
- **Rahmen einklappen, `extent: 'parent'` (P71, FL-105, FL-107):** `comment({ collapsible: true })` zeigt einen Pfeil im
  Kopf; `data.collapsed` am Rahmen (Undo) verbirgt die Mitglieder über `ctx.visibility`, der Rahmen zeigt nur die
  Kopfzeile mit Anzahl und, mit `status`, den zusammengefassten Laufstatus. Kanten nach außen enden am Rahmen
  (`Visibility.hide(grund, ids, { proxy })`, `store.redirects`), innere bleiben verborgen. API `setCollapsed(id, value?)`,
  `collapsedMembers(id)`. `FlowNode.extent: 'parent'` hält ein Mitglied beim Ziehen im Rahmen (Schema, `toJSON`,
  Format-Prüfung). Demo `examples/frames`.
- **Viewport-Grenze und Ziehgriff (P72, FL-108):** `translateExtent: [[x0, y0], [x1, y1]] | 'content'` hält Pan, Zoom,
  Pinch, `fitView` und `setViewport` im Bereich (`'content'`: sichtbare Nodes plus halbe Fläche), Attribut
  `translate-extent`. `NodeType.dragHandle` (CSS-Selektor): Ziehen nur an passenden Elementen, Tastatur-Verschieben bleibt.
  Demo `examples/bounds`.
- **Lauf verfolgen (P73, FL-108):** `status({ follow: true | { padding, zoom, duration } })` führt den Viewport sanft zum
  zuletzt gestarteten Node; eigenes Schieben oder Zoomen schaltet das bis zum nächsten Lauf (`clearStatus()`) ab.
- **React-Adapter (P74, FL-108):** `useNodeId`, `useNodeData`, `useNodeStatus`, `useNodeConnections`, `useEdgeId`,
  `useViewport` und `reactEdgeLabel(Component)` in `web/react`; `reactNodeType` reicht `dragHandle` durch. Die App zeigt
  Bedingungen am Pfeil (Feld im Inspector), offene Zweige, „+“ an Kanten, einklappbare Rahmen, die Zoomstufe und folgt
  im Blueprint-Lauf dem aktiven Schritt.

- **Netzwerke: Floating Edges und Netzwerk-Layout (P75, FL-109, FL-110):** Edge-Typen `floating` und `floating-curved`
  sowie `floatingEdge({ curvature, spread, gap })` laufen von Rand zu Rand der Nodes statt von Handle zu Handle; parallele
  Kanten desselben Paars (beide Richtungen) bekommen je eine Spur, eine Kante auf sich selbst wird eine Schleife, der Pfeil
  sitzt am Rand, Export und Ziehen folgen. Vertrag: `EdgeType.floating`, dazu in `EdgePathInput` `sourceRect`,
  `targetRect`, `parallel` (nur für `floating`-Typen) und `source`/`target` (immer). `layout({ algorithm: 'force' |
  'circular' })` (auch je Aufruf, `network: { edgeLength, gap, iterations, seed }`, Attribut `layout-algorithm`) ordnet
  Netzwerke deterministisch an: Stress-Majorisierung bzw. Kreis, ohne Überlappung, mit Rahmen als Gruppen und `fixed`;
  pure Funktion `layoutNetwork`, `layoutGraph({ algorithm })` leitet weiter. Floating Edges haben keine Griffe zum
  Umhängen. Demo `examples/network`, Rezept (r).

### Behoben
- **Kaskade beim Entfernen eines Nodes** folgt jetzt `edge.update` früher im selben ChangeSet: Eine Kante, die vorher
  von diesem Node weg umgehängt wird, bleibt erhalten (vorher wurde sie mitgelöscht, z. B. beim Undo von „Node auf der
  Kante einfügen“ oder vom Umhängen über die Blueprint-Palette).

## 0.7.0 – 2026-12-20

Etappe 6 (P55..P60): Blueprint-Felder mit Ausgangswert, Änderungsmarke, Sperre und Hinweis; Nur-Lese-Semantik der
Felder mit `valuesInReadonly`; Rahmen per `parentId` mit eigener Richtung der Abschnitte (`frameFlow`); kompakte Nodes
ohne Kopf. Anlass ist die Workflow-Ansicht von thinking-core (Rechnungsfreigabe als Demo). Go-Module unverändert
(`go/engine` und `go/engine/ws` v0.3.0, keine neuen Tags). Plan: `docs/plan-etappe6.md`. Dazu die App aus Etappe 7
(P61, eigener Abschnitt unten), die nicht zum npm-Paket gehört.

### Neu
- **Felder mit Ausgangswert (P56, FL-92):** `BlueprintField` hat `readonly` (Steuerelement immer `disabled`, gleich ob
  der Editor schreibgeschützt ist), `hint` (`title` am Wrapper `.flowit-bp-field`, `aria-description` am
  Steuerelement) und `initial` (Ausgangswert: angezeigt, solange `values[pin]` fehlt). Weicht der Wert ab (verglichen
  nach Art des Felds: Zahl als Zahl, Checkbox als Boolean, sonst Text), trägt das Feld `is-changed` und der Node
  `data-flowit-changed="<Anzahl>"` (fehlt bei 0). Token `--flowit-bp-changed` (Default `var(--tblr-yellow)`). Kein neues
  Event: Änderungen aus `values` gegen `initial` ableiten, nicht `changes` zählen (ein `node.update` je Tastendruck).
- **Pin-Beschreibungen (P56, FL-93):** `HandleDef.description` (jedes Handle, auch Blueprint-Pins) wird `title` und
  `aria-description` des Handles und `title` der Pin-Zeile statt `label`; `label` bleibt die sichtbare Beschriftung.
- **`blueprint({ valuesInReadonly: true })` (P57, FL-94):** Im Nur-Lese-Modus bleiben genau die Felder ohne
  `field.readonly` bedienbar; Drag, Verbinden, Löschen, Palette und Reroute bleiben gesperrt. `setReadonly()` schaltet
  die Felder um, ohne die Nodes neu aufzubauen (Fokus bleibt). Web Component: `{"blueprint":{"valuesInReadonly":true}}`
  in `data-plugin-options`.
- **`layout({ allowReadonly: true })` (P57, FL-94):** `flow.layout()` ordnet aus Code auch im Nur-Lese-Modus an (ein
  ChangeSet wie sonst), etwa für eine Ansicht, deren Dokument ohne Positionen kommt. Tastenkürzel, Controls-Button und
  Kontextmenü bleiben gesperrt. Web Component: `{"layout":{"allowReadonly":true}}`.
- **Rahmen per `parentId` (P58, FL-95):** Ein Node mit `parentId` auf einen `comment`-Rahmen gehört zu diesem Rahmen,
  wo immer er liegt; Positionen bleiben absolut (für Dokumente, deren Nodes alle an `{0,0}` stehen). Trägt irgendein
  Node ein `parentId` auf einen vorhandenen Rahmen, gilt im Layout und beim Rahmen-Drag (`comment`) nur noch
  `parentId`, keine Geometrie (Rahmen-Modus, auch für leere Rahmen); ohne solche `parentId` bleibt alles geometrisch.
  Ein `parentId` auf einen Node, der kein Rahmen ist, bleibt für Gruppen reserviert und wird ignoriert. Die Oberfläche
  setzt `parentId` nie (`createAround`, `c`, Ziehen in einen Rahmen). Gilt auch mit `layoutInput({ positions: false })`.
- **`frameFlow` (P58, FL-95):** Option von Plugin `layout`, `flow.layout()` und `layoutGraph` (`LayoutDirection`,
  Default = `direction`): eigene Richtung der Wurzelebene (Rahmen und lose Nodes), der Inhalt jedes Rahmens läuft in
  `direction`. Auf der Wurzelebene zählen dann nur Exec-Kanten (ein Datendraht zwischen Abschnitten verschiebt ihre
  Reihenfolge nicht), Nodes ohne Exec-Kante stehen in der ersten Ebene; gibt es dort keine Exec-Kante, zählen alle.
  Beispiel: `layout({ direction: 'LR', frameFlow: 'TB' })` legt die Abschnitte untereinander, darin von links nach
  rechts.
- **`validate`: Code `parent-ref` (P58):** `parentId` auf einen unbekannten Node, auf sich selbst oder in einem Kreis;
  ein `parentId`, das kein String ist, meldet `bad-field`.
- **Kompakte Nodes (P59, FL-96):** `data.compact: true` am Blueprint-Node zeichnet ihn ohne Kopf (Klasse `is-compact`):
  Titel groß und mittig zwischen Eingangs- und Ausgangsspalte, `subtitle` und `icon` entfallen, `color` färbt den Rand.
  Pins, Felder, Verbindungsregeln und Kardinalität bleiben gleich, Exec-Pins gehen ebenso. Auto-Layout (Größe,
  Exec-Anker) und Export (SVG/PNG ohne Kopf, Titel mittig) schätzen ohne Kopf. Gedacht für reine Nodes wie `>`, `??`,
  `NICHT`, Konstanten.
- Schema `schema/flowit.schema.json`: `compact` in `BlueprintNodeData`, `description` in `BlueprintPin`, `readonly`,
  `hint` und `initial` in `BlueprintField` (weitere Schlüssel am Feld sind jetzt erlaubt, wie der Editor sie behält);
  Text zu `parentId` (Rahmen-Zugehörigkeit statt „currently ignored“), zur Fork an `maxConnections` und zum Rahmen-Drag
  in `CommentData`. Vorher lehnte das Schema die Rechnungsfreigabe aus thinking-core ab (`description` am Pin,
  `initial` und `src` am Feld).
- Demos unter `examples/workflow-blueprint/` mit der Rechnungsfreigabe aus thinking-core (Fixture
  `rechnungsfreigabe.blueprint.json`, Herkunft in `SOURCE`): `index.html` (Felder mit Ausgangswert, gesperrtes Feld
  mit Grund, Pin-Beschreibungen), `readonly.html` (Nur-Lese-Ansicht mit änderbaren Werten), `frames.html` (Abschnitte
  als Rahmen per `parentId`, `frameFlow: 'TB'`), `compact.html` (kompakte Nodes, Schalter zum Vergleich, Export).
- Doku: `docs/blueprint.md`, `docs/layout.md` (Abschnitt „Abschnitte als Rahmen“, Warnung `readonly`), `docs/format.md`,
  `docs/plugins.md` (Host-gesteuerte Rahmen), `docs/export.md`, `docs/theming.md`, `docs/api.md`; `llms-full.txt`,
  Skill und Rezept **(n) Read-only workflow view with editable values and sections** (mit Beispiel in
  `examples/agent-recipes/`).

### Neu: App unter `web/` und `go/server` (Etappe 7, P61)
Nicht Teil des npm-Pakets (`files` enthält nur `dist/`); die Bibliothek unter `src/` ist dafür unverändert. Plan,
Entscheidungen FL-97..FL-102 und Befehle: `docs/plan-etappe7.md`.
- Vertrag `proto/flowit/v1/flowit.proto` (Connect RPC, `buf lint`/`buf generate`, erzeugter Code eingecheckt):
  `FlowService` (List, Get, Create, Update, Delete), `CatalogService` (GetCatalog), `RunService` (`StartRun` als
  Server-Stream des Laufprotokolls, `ControlRun` für stop/step/resume). Flows gehen als FlowJSON-Text durch, das Schema
  bleibt die einzige Wahrheit.
- Go-Modul `github.com/mind-vm/flowit/go/server` (neu, im `go.work`, braucht `go/engine` v0.3.0, kein Tag):
  Datei-Speicher (eine Datei je Flow), Bausteinkatalog mit den Node-Typen der Engine, Palette-Vorlagen und
  Beispiel-Flows, Connect-Dienste, Server `flowit-server` (h2c, `-static` mit SPA-Fallback, CORS optional).
- `web/react` (`@mind-vm/flowit-react`): `<Flowit>`, `<FlowitProvider>`, Hooks (`useFlow`, `useFlowState`,
  `useSelection`, `useHistoryState`, `useRunnerState`, `useFlowEvent`), `reactNodeType` (Portale mit App-Kontext),
  `streamTransport` für das Plugin `runner`.
- `web/app` (`@mind-vm/flowit-app`, Vite, React 19, TanStack Router/Query, Tailwind v4, shadcn/ui): Flow-Liste, Editor
  mit Palette und Inspector, Ausführen auf der Go-Engine (Einzelschritt, Stopp, Laufprotokoll), Autospeichern, Dark
  Mode, Handy-Layout; Theme-Brücke shadcn → `--tblr-*` → `--flowit-*`; Playwright-E2E (`cd web/app && npm run e2e`).

### Geändert
- **Nur-Lese-Modus sperrt die Blueprint-Felder (P57, FL-94):** Mit `readonly` (Option, Attribut oder `setReadonly`)
  sind die Inline-Felder jetzt `disabled`; vorher waren sie bedienbar und änderten das Dokument. **Rückweg:**
  `blueprint({ valuesInReadonly: true })` gibt das alte Verhalten für alle Felder ohne `field.readonly` zurück.
- **Kein Reroute im Nur-Lese-Modus (P57):** Doppelklick auf eine Edge fügt keinen `bp-reroute`-Node mehr ein (vorher
  änderte er auch einen schreibgeschützten Editor). Kein Rückweg nötig: Aus Code geht `insertReroute()` weiter.
- **`flow.layout()` meldet `readonly` (P57):** Im Nur-Lese-Modus liefert es `changed: 0` mit der Warnung
  `{ code: 'readonly' }` statt still nichts zu tun. **Rückweg** zum Anordnen aus Code: `layout({ allowReadonly: true })`.
- **`parentId` wird gespeichert (P58, FL-95):** Der Store behält `parentId` durch `fromJSON`/`toJSON`, `node.add` und
  `node.update` (Patch-Schlüssel mit `undefined` löscht, Undo stellt zurück); vorher wurde es beim Laden still
  verworfen. Zeigt es auf einen `comment`-Rahmen, ist es im Rahmen-Modus maßgeblich (Layout und Rahmen-Drag, siehe
  oben). **Kaskade:** Wird ein Node entfernt, löscht derselbe ChangeSet `parentId` der Nodes, die auf ihn zeigen und
  bleiben (`node.update` vor `node.remove`, ein Undo-Schritt); gilt für jeden Eltern-Node, nicht nur für Rahmen.
  **Rückweg:** `parentId` aus dem Dokument entfernen, dann gilt wieder die Geometrie.

### Achtung beim Update
- Nur-Lese-Ansichten, in denen Nutzer Werte in Blueprint-Feldern ändern sollen, brauchen jetzt
  `blueprint({ valuesInReadonly: true })` (siehe „Geändert“).
- Dokumente, die schon `parentId` tragen (bisher ignoriert), behalten es jetzt in `toJSON()` und `changes`. Zeigt
  eines davon auf einen `comment`-Rahmen, schaltet das ganze Dokument in den Rahmen-Modus: Layout und Rahmen-Drag
  ordnen dann nur noch per `parentId` zu, geometrisch enthaltene Nodes ohne `parentId` gehören zu keinem Rahmen mehr.
- Host-Code, der `changes` auswertet, sieht beim Entfernen eines Eltern-Nodes zusätzliche `node.update`-Changes
  (`parentId: undefined`) für die Kinder im selben ChangeSet.
- Wer `flow.layout()` im Nur-Lese-Modus aufruft und das Ergebnis prüft, bekommt jetzt die Warnung `readonly`.
- Ein editierbarer Editor mit einer Fork (Exec-Ausgang mit mehreren Zweigen) braucht `maxConnections` an diesem Pin
  (mindestens die Zahl der Zweige, mindestens 2); sonst ersetzt eine neue Verbindung mit `replaceOnMax` alle Zweige. Das
  war schon vorher so und steht jetzt in `llms-full.txt` und im Skill.
- Schema-Kopien (etwa in thinking-core) neu übernehmen: neu sind `BlueprintNodeData.compact`, `BlueprintPin.description`
  und `BlueprintField.readonly`/`hint`/`initial`; `BlueprintField` erlaubt jetzt weitere Schlüssel (vorher
  `additionalProperties: false`). Ein Prüfer mit der alten Kopie lehnt Dokumente mit diesen Feldern ab.

### Intern
- Größenbudget (`scripts/size.mjs`, gzip): IIFE gesamt 85 → **87 kB** (P58, Rahmen per `parentId` bei 85,09 kB), CSS
  7 → **8 kB** (P56, Felder mit Ausgangswert bei 6,94 kB), Plugin-Datei `export` 6 → **7 kB** (P59, kompakte Nodes im
  Export bei 6,11 kB). Gemessen 0.7.0 (0.6.2): Core-ESM 30,41 (30,18) kB, IIFE gesamt 85,41 (83,71) kB, CSS 7,01
  (6,85) kB, `blueprint` 8,28 (7,84) kB, `layout` 6,80 (6,45) kB, `export` 6,11 (5,82) kB, `format` 9,60 (9,16) kB.
- Blueprint-Node-Typ als Fabrik je Editor (kennt `valuesInReadonly`, schaltet `disabled` per Effekt); `compact` gehört
  zur Signatur des Nodes. `NodeState.parentId` als einfaches Feld (kein Signal). Rahmen-Modus im Layout über
  `frameMembership` (`layout/document.ts`), im Rahmen-Drag nach derselben Regel in `plugins/comment/frame.ts`.
- Tests: Unit `src/blueprint/node.test.ts`, `src/layout/document.test.ts` (neu), `layered.test.ts`, `store.test.ts`,
  `validate.test.ts`, `frame.test.ts`, `plugins/layout/index.test.ts`, `export.test.ts`; E2E
  `workflow-blueprint.spec.ts`, `workflow-blueprint-readonly.spec.ts`, `workflow-blueprint-frames.spec.ts`,
  `workflow-blueprint-compact.spec.ts`, `agent-recipes.spec.ts` (Rezept n).
- Biome prüft auch `web/` (ohne erzeugten Code); `npm run check` (`check:go`) testet `go/server` mit. Biome-Format in
  `web/app/e2e` nachgezogen (#85).

## 0.6.2 – 2026-12-12

### Behoben
- Plugin `subflows`: Port-Nodes (`subflow-input`/`subflow-output`) mit einem Pin beschriften die Pin-Zeile mit
  `data.label` statt mit dem Pin-Typ; der Kopf zeigt „Eingang“ bzw. „Ausgang“. Ohne `label` steht weiter der Typ in der
  Zeile. Mit `data.pins` bleibt `data.label` der Kopf.

### Intern
- Größenbudget `flowit.iife.js` 85 kB gzip statt 84 kB (FL-77: Wachstum ist in Ordnung; 0.6.1 lag mit Node 24 schon
  bei 83,98 kB).

## 0.6.1 – 2026-12-12

Restpunkte aus Etappe 5: Runner-Ergebnisse je Ebene an der Web Component; Go-Transporte mit Resolver je Lauf (siehe
`go/engine v0.3.0` unten).

### Neu
- Web Component: `runOutputs` (Ausgaben der Start-Ebene, wie Runner `outputs`) und `outputsAt(path)` (Ausgaben einer
  Ebene im Unter-Flow, z. B. `el.outputsAt(['s'])`) am Element; ohne Token `runner` je `{}`. Demo
  `examples/web-component/subflows-runner.html` um einen Lauf mit `resolve: true` erweitert.

## 0.6.0 – 2026-12-12

Etappe 5 (P50..P54): Endstatus `warning`, Schleifen-Nodes und Unter-Flows, die die Engine selbst ausführt, mit Status
je Ebene im Runner; JS- und Go-Engine gleich (siehe `go/engine v0.2.0` unten). Plan: `docs/plan-etappe5.md`.

### Achtung beim Update
- Runner: `outputs` (auch im Ergebnis von `run()`) enthält nur noch die Start-Ebene; vorher mischte ein Lauf mit
  `resolve` innere Ausgaben hinein (gleiche IDs überschrieben sich). Innere Ausgaben: `outputsAt(path)`.
- Go: `Ctx` ist ein Interface und hat die neue Methode `Warn(text string)`; eigene Implementierungen von `Ctx` (etwa in
  Tests) müssen sie ergänzen (siehe `go/engine v0.2.0`).
- Konformitätsfälle (`tests/engine-cases/`): Format und Vergleich erweitert. Neues Feld `flows` (Unter-Flows, Lauf mit
  `resolve`), Optionen `maxIterations`/`maxDepth`, Test-Operationen `warn`, `set`, `get`; Nodes und Edges werden je Ebene
  verglichen (`path` + `id`), wiederholte Nachrichten (Schleifen) nach Zählung zugeordnet; Regel 4 (Ursache vor Wirkung)
  nimmt bei Exec-Edges `done` oder `warning` als Ursache. Ein eigener Prüfer einer weiteren Engine muss das nachziehen.
- Laufprotokoll: `node.status`, `edge.status` und `node.output` haben optional `path` (siehe unten). Clients ohne
  `path`-Auswertung sehen Nachrichten innerer Ebenen wie Nachrichten der Wurzel; nur relevant mit `resolve`.

### Neu
- **Warnungen (P50, FL-87):** `ctx.warn(text)` in Node-Typen der Engine (`Flowit.plugins.engine`). Ein Node, der gewarnt
  hat und ohne Fehler endet, endet mit `node.status: warning` statt `done` (`message` = letzte Warnung, jede Warnung
  zusätzlich an `onLog` als `'warning', text`). Sonst wie `done`: Ausgänge fließen weiter, Exec-Ausgänge feuern,
  eingehende Edges enden `done`, der Lauf endet mit `run.end`. Wirft der Node nach einer Warnung, gilt `error`. Runner:
  `outputBadge` zeigt das Badge auch an Nodes mit `warning`.
- **Schleifen (P51, FL-88/FL-89):** eingebaute Node-Typen `loop.for-each` (Eingang `items`; Ausgänge `item`, `index`) und
  `loop.while` (Eingang `cond`, vor jedem Durchlauf neu gezogen), je mit Exec-Ausgängen `body` und `done`. Ein Durchlauf
  führt die `body`-Kette ganz aus, dann den nächsten, am Schluss `done`; jede Prüfung ist ein Lauf des Schleifen-Nodes
  (`queued` → `running` → `done`, ein Schritt im Einzelschritt). Graph-Zyklen bleiben verboten. Grenze `maxIterations`
  (Default 10000; `createEngine({ maxIterations })` oder je Lauf `start(flow, { maxIterations })`) → Schleife `error`
  `max iterations`. Fehler im Körper bricht die Schleife ab (`error` `body: <ids>`, `done`-Kette `skipped`). Reine Nodes,
  die vom Durchlauf abhängen (`item`/`index`, Ausgänge der Körper-Nodes, bei `while` alles vor `cond`), werden je
  Durchlauf neu ausgewertet, alle anderen weiter einmal je Lauf. Status, Ausgaben und Edge-Status wiederholen sich je
  Durchlauf. Der Namensraum `loop.` ist für eingebaute Typen reserviert.
- **Unter-Flows in der Engine (P52, FL-90):** Option `resolve(flowId)` (Wert oder Promise) an `createEngine` oder je Lauf
  an `start(flow, { resolve })` (Vorrang). Ein Node vom Typ `subflow` löst `data.flowId` auf und läuft als eigene Ebene;
  Eingänge des Subflow-Nodes → `subflow-input`-Ports, `subflow-output`-Ports → Ausgänge, Exec über die Exec-Pins (nur
  innen erreichte Exec-Ausgänge feuern). Der Subflow-Node ist `running`, solange seine Ebene läuft, zählt dabei aber
  nicht als laufend (`paused` im Einzelschritt; jeder innere Node ist ein Schritt, Stop gilt für alle Ebenen). Fehler:
  `subflow: <ids>` (Fehler innen), `cycle` (Zyklus über Ebenen), `max depth` (Option `maxDepth`, Default 16, auch je
  Lauf), `missing flowId`, `resolve: <Meldung>`. Ohne `resolve` unverändert (`subflow` ist ein gewöhnlicher Node-Typ).
- **`path` im Laufprotokoll (P52, FL-91):** `node.status`, `edge.status` und `node.output` tragen optional
  `path: string[]` (IDs der Subflow-Nodes von der Wurzel bis zur Ebene; Wurzel ohne `path`); `isRunMessage` prüft das
  Feld.
- **Runner je Ebene (P53, FL-80 erweitert):** Nachrichten mit `path` gehören zur Ebene des Unter-Flows; angezeigt wird
  die Ebene, die im Plugin `subflows` offen ist, auch beim Wechsel während oder nach dem Lauf (Nodes, Edges, Badges).
  Gleiche IDs auf verschiedenen Ebenen färben sich nicht mehr gegenseitig ein. `paused` im Einzelschritt wie in der
  Engine: Ein Subflow-Node, dessen Ebene läuft, zählt nicht als laufend (vorher blieb der Runner `running` und der
  Einzelschritt hing); gilt für `local`, `sse`, `websocket` und eigene Transporte.
- Runner: neue Option `resolve` (Funktion oder `true` = `resolve` des Plugins `subflows`): Transport `local` gibt sie je
  Lauf an die Engine, andere Transporte schicken alle erreichbaren Unter-Flows als `flow.flows = { [flowId]: FlowJSON }`
  mit (der Lauf startet nach dem Laden, Befehle bis dahin werden nachgereicht). Neue Option `subflows` (Plugin-Instanz,
  sonst aus `plugins` gefunden), neue Methode `outputsAt(path)`. Web Component: `{ "runner": { "resolve": true } }`.
- Plugin `subflows`: `nodePath()` (IDs der Subflow-Nodes bis zur offenen Ebene, passend zu `path`) und `load(flowId)`.
- Konformitätsfälle (jetzt 33): `warning`, `warning-exec`; `loop-for-each`, `loop-while`, `loop-max`, `loop-pure`,
  `loop-error`, `loop-nested`, `loop-step`, `loop-stop`; `subflow-data`, `subflow-exec`, `subflow-error`,
  `subflow-cycle`, `subflow-depth`, `subflow-nested`, `subflow-step`, `subflow-stop`, `subflow-loop`. README-Abschnitte
  Schleifen und Subflows.
- Demo `examples/runner/`: Palette (Leertaste oder Pin ins Leere ziehen) mit Vorlagen für die Schleifen-Nodes und ein
  Beispiel-Flow mit Schleife (`?flow=loop`).
- Demo `examples/pipeline/`: keine zweite Engine mehr; die Engine führt den Unter-Flow über `resolve` aus, Status je Ebene
  beim Reinklicken, Einzelschritt auch im Unter-Flow. Gleiche IDs auf beiden Ebenen (`out`, Edge `x1`; der Node
  „Ausgabe“ heißt jetzt `out`). Fehler-Schalter als Eingang `fail`. Mit `?server=…&transport=websocket|sse` gegen den
  Go-Beispielserver.
- Doku: `docs/runner.md` (Abschnitte Warnungen, Schleifen, Subflows, Unter-Flows mit dem Runner), `docs/subflows.md`
  (Ausführung über `resolve`), `docs/go-engine.md`, `llms-full.txt`, Skill und Rezepte (k), (l).

## go/engine v0.3.0 – 2026-12-12

Tags `go/engine/v0.3.0` und `go/engine/ws/v0.3.0`. Nur neue API, nichts bricht.

- `go/engine`: Feld `Resolver engine.Resolver` in `sse.Request` (gesetzt in `Source`/`Prepare`, geht als
  `RunOptions.Resolver` an den Lauf) und `engine.TakeBundle(&flow)`: macht aus dem mitgeschickten Bündel `flow.flows`
  (Runner-Option `resolve`) einen Resolver je Lauf (`engine.BundleField`). Nur neue API, nichts bricht.
- `go/engine/ws`: Feld `Resolver` in `ws.Request` (gesetzt in `Prepare`). `flowit-run` löst Unter-Flows darüber auf,
  ohne `data.flowId` auf `<runId>/<flowId>` umzuschreiben und ohne globalen Bündel-Speicher (`bundle.go` entfällt); die
  versehentlich eingecheckte Binärdatei `cmd/flowit-run/flowit-run` ist entfernt. **Braucht `go/engine` v0.3.0.**

## go/engine v0.2.0 – 2026-12-12

Go-Gegenstück zu Etappe 5 (Tags `go/engine/v0.2.0` und `go/engine/ws/v0.2.0`, FL-82). Semantik wie die JS-Engine, alle
33 Konformitätsfälle grün. Anleitung: `docs/go-engine.md`.

- `github.com/mind-vm/flowit/go/engine` v0.2.0:
  - **Breaking:** `Ctx.Warn(text string)` mit derselben Semantik wie `ctx.warn` (Endstatus `warning`, `message` = letzte
    Warnung, jede Warnung an `RunOptions.OnLog` mit `"warning", text`). `Ctx` ist ein Interface: Eigene
    Implementierungen von `Ctx` (etwa in Tests) brauchen die neue Methode.
  - Schleifen: eingebaute Typen `loop.for-each`/`loop.while` (Konstanten `LoopForEach`, `LoopWhile`),
    `WithMaxIterations(n)`, `RunOptions.MaxIterations`, Default `MaxIterations` (10000). `items` darf jeder Slice sein.
  - Unter-Flows: `type Resolver func(ctx, flowID) (flowjson.Flow, error)`, `WithResolver(r)` und je Lauf
    `RunOptions.Resolver` (Vorrang vor `WithResolver`, wie `start(flow, { resolve })` in JS), `WithMaxDepth(n)`,
    `RunOptions.MaxDepth`, Default `MaxDepth` (16), Konstanten `Subflow`, `SubflowInput`, `SubflowOutput`,
    `SubflowPorts(node)`.
  - `RunMessage.Path` (JSON `path`, nur an `node.status`/`edge.status`/`node.output` und nur, wenn nicht leer); `Valid`
    lehnt leere IDs in `path` ab. Das Paket `sse` reicht `path` durch.
- `github.com/mind-vm/flowit/go/engine/ws` v0.2.0: reicht `path` durch; Beispielserver `flowit-run` mit Resolver für
  Unter-Flows aus dem Feld `flows` des mitgeschickten Flows (je Lauf getrennt, nach dem Lauf entfernt) und den
  Node-Typen der Pipeline-Demo (`source`, `filter`, `normalize`, `enrich`, `aggregate`, `output`, `log`, `sort`,
  `bp-reroute`). **Braucht `go/engine` v0.2.0** (Anforderung in `go/engine/ws/go.mod` wird beim Release gehoben).

## 0.5.1 – 2026-12-11

### Neu
- Runner, Transport `sse`: neue Option `controlUrl` (Text oder Funktion `(cmd, runId) => url`) sendet `stop`, `step` und
  `resume` per `fetch` POST, z. B. `'/runs/{runId}/{cmd}'` (Platzhalter `{runId}` und `{cmd}` URL-kodiert ersetzt; passt
  zur Route `POST /runs/{runId}/{cmd}` der Go-Engine). JSON-tauglich, also auch für `<flowit-editor>` in
  `data-plugin-options`: Stopp, Einzelschritt und Weiter per SSE ohne JavaScript-Funktion. Eine gesetzte `control`-Funktion
  hat Vorrang. Schlägt ein Befehl fehl, schließt der Runner den Strom und beendet den Lauf (`stopped` bzw.
  `control failed: HTTP <status>`, `connection lost`). Hilfsfunktion `controlUrlOf` exportiert.
- Demo `examples/web-component/runner-go.html`: Web Component gegen `flowit-run`, alle Runner-Optionen als JSON;
  `examples/runner/go.html` nutzt `controlUrl` statt einer eigenen `control`-Funktion.

## 0.5.0 – 2026-12-11

Etappe 4 (P46..P49): Go-Engine als eigenes Modul im Repository (siehe `go/engine v0.1.0` unten) und Runner-Protokoll
mit Lauf-ID vom Client und SSE-Start per POST. Plan: `docs/plan-etappe4.md`.

### Neu
- Go-Engine als eigenes Go-Modul `go/engine/` (`github.com/mind-vm/flowit/go/engine`, P46, FL-81..FL-86; nicht Teil
  des npm-Pakets, eigene Tags `go/engine/vX.Y.Z`, erstes Release `go/engine/v0.1.0`): `RunMessage` wie `src/engine/protocol.ts`,
  FlowJSON-Typen in `go/engine/flowjson` (Reihenfolge und unbekannte Felder bleiben erhalten), API `engine.New`,
  `Start`/`Run`, `Run.Messages`/`OnMessage`, `Stop`, `Step`, `Resume`, `State`, `Wait`. Dataflow vollständig nach
  `docs/runner.md`. Konformitäts-Harness liest `tests/engine-cases/*.json` direkt.
- Go-Engine: Controlflow (P47): Exec-Pins im Blueprint und an Subflow-Ports (auch Ein-Pin-Format), Ketten Tiefe zuerst,
  Exec-Ausgänge in Pin-Reihenfolge, reine Nodes bei Bedarf und höchstens einmal je Lauf gezogen, Fehler beenden nur
  ihre Kette, nicht gelaufene Exec-Nachfolger `skipped`; Stop, Kontext-Abbruch und Einzelschritt auch im Controlflow.
  Alle 14 Konformitätsfälle grün; die vorläufige Meldung `unsupported: controlflow` (`ErrControlflowUnsupported`)
  entfällt.
- `npm run check:go` (`go vet` und `go test` in allen Go-Modulen unter `go/`), Teil von `npm run check`; CI baut
  `go/engine`.
- Go-Engine: Server-Transporte (P48). Paket `go/engine/sse` (nur Standardbibliothek): `GET /stream` startet einen Lauf
  (Flow, Eingaben, Einzelschritt, optional `runId` als Query oder per eigener `Source`) und streamt `data:` je
  `RunMessage`, `POST /{runId}/{stop|step|resume}` ist der Rückkanal `control`; Heartbeat-Kommentare, Abbruch des
  Clients stoppt den Lauf. Eigenes Modul `go/engine/ws` (`github.com/coder/websocket`): Befehlssatz des Runners
  (`run`, dann `stop`/`step`/`resume`), Origin-Prüfung (Default gleiche Origin), ungültiger Start als `run.error`.
  Beispielserver `go/engine/ws/cmd/flowit-run` mit den Node-Typen der Runner-Demo (SSE + WebSocket, CORS per
  `-allow-origin`); Demo `examples/runner/go.html`. `go.work` im Wurzelverzeichnis verbindet beide Module; CI baut auch
  `go/engine/ws`.
- Runner (P49): Der Runner vergibt die Lauf-ID selbst (`crypto.randomUUID()`, außerhalb sicherer Kontexte Zeit +
  Zufall); `RunRequest` hat das Feld `runId`, alle Transporte reichen es weiter (`local`: an `engine.start`, `sse`: als
  Query-Parameter `runId`, falls die URL ihn nicht schon hat, bzw. im POST-Body, `websocket`: im Startbefehl
  `{ type: 'run', runId, … }` und in Befehlen vor dem Öffnen). `control(cmd, runId)` und `step()` direkt nach dem Start
  tragen damit schon vor `run.start` eine gültige ID; `runstatechange` mit `running` trägt sie ebenfalls. Antwortet ein
  Server mit eigener ID, gilt die aus seiner ersten Nachricht (rückwärtskompatibel).
- Runner, Transport `sse`: neue Option `startUrl` legt den Lauf vorher per `fetch` POST an (`{ runId, flow, inputs,
  step }` als JSON) und öffnet den Strom erst nach einer 2xx-Antwort (`url` mit `?runId=…`); für Flows, die nicht in
  eine URL passen. Abgelehnter POST: `run.error` `start failed: HTTP <status>`. Ohne `startUrl` bleibt der Start per
  GET wie bisher. Auch per `data-plugin-options` der Web Component.
- Go-Engine, Paket `sse` (P49): `POST /` legt einen Lauf an (201 `{"runId"}`, 409 bei belegter ID, 413 zu groß),
  `GET /stream?runId=…` startet und streamt ihn; ein angelegter, nie abgeholter Lauf verfällt nach
  `Options.ClaimTimeout` (30 s); Strom für eine unbekannte ID ohne `flow`: 404. Neue Optionen `ClaimTimeout`,
  `MaxBody`, `Prepare`; `Server.Pending()`. Beispielserver `flowit-run` und Demo `examples/runner/go.html` (Transport
  `sse-post`) nutzen es; die Demo vergibt keine eigene Lauf-ID mehr.
- Doku: `docs/go-engine.md` (Anleitung Go-Engine), Rezept (m) „Runner against a Go server over SSE“, `go/engine/README.md`
  verweist darauf.

## go/engine v0.1.0 – 2026-12-11

Erstes Release der Go-Module (Tags `go/engine/v0.1.0` und `go/engine/ws/v0.1.0`, FL-82; unabhängig von den
npm-Versionen). Anleitung: `docs/go-engine.md`.

- `github.com/mind-vm/flowit/go/engine` v0.1.0 (nur Standardbibliothek, Go ≥ 1.24): Ausführungs-Engine für FlowJSON mit
  Dataflow und Controlflow (Exec-Pins im Blueprint und an Subflow-Ports), Stop, Einzelschritt (`Step`/`Resume`),
  Zyklen-Prüfung, vorgegebene Lauf-ID; Laufprotokoll `RunMessage` wie `src/engine/protocol.ts`; FlowJSON-Typen in
  `flowjson`. Alle 14 Konformitätsfälle aus `tests/engine-cases/` grün. SSE-Transport im Paket `sse` (Start per GET
  oder POST, Rückkanal `POST /{runId}/{cmd}`, Heartbeat).
- `github.com/mind-vm/flowit/go/engine/ws` v0.1.0 (`github.com/coder/websocket`): WebSocket-Transport mit dem
  Befehlssatz des Runners, Origin-Prüfung; Beispielserver `cmd/flowit-run` (SSE + WebSocket, CORS per `-allow-origin`,
  `go install github.com/mind-vm/flowit/go/engine/ws/cmd/flowit-run@v0.1.0`).

## 0.4.0 – 2026-12-11

Etappe 3, zweiter Teil (P42: Subflows, P43: Laufprotokoll, Runner und Referenz-Engine, P44: Demo Pipeline, P45: Web
Component und Events), siehe `docs/plan-etappe3.md`.

### Neu
- Demo `examples/pipeline/` (P44): Etappe 3 im Zusammenspiel. Datenpipeline als Blueprint (Quelle → Filtern →
  Unter-Flow „Aufbereiten“ → Aggregieren → Ausgabe) mit Exec- und Daten-Pins; der Unter-Flow ist ein eigenes Dokument
  (In-Memory-Ablage, Breadcrumb). Ausführen, Schritt und Stopp über `runner` mit der Referenz-Engine; der Unter-Flow
  läuft über einen Node-Typ der Demo mit einer zweiten Engine-Instanz, sein Status bleibt je Ebene sichtbar. Fehler-Schalter
  (`error`/`skipped`), Ergebnis-Badges und Summentabelle, `routing` umschaltbar, Umhängen ins Leere öffnet das Suchmenü,
  Undo/Redo, Export SVG/PNG mit Status. E2E `tests/e2e/pipeline.spec.ts`.
- Plugin `subflows` (P42, FL-68/FL-70): Node-Typ `subflow` verweist mit `data.flowId` auf ein eigenes Dokument, das der
  Host über `resolve(flowId)` liefert und über `save(flowId, json)` speichert. Doppelklick, Enter oder Knopf am Node
  öffnet es in derselben Editor-Instanz; Breadcrumb (`nav` mit `ol.breadcrumb`, oben links, im eigenen Container oder
  aus) und Alt+Pfeil hoch führen zurück. `subflow-input`/`subflow-output` im Unter-Flow bestimmen die Pins am
  Subflow-Node (Blueprint-Pin-Typen werden durchgereicht); beim Verlassen und mit `refresh()` aktualisiert, Edges an
  entfallenen Pins werden entfernt. `save` vor jedem Wechsel (Fehler: Ebene bleibt, `onError`, Ansage), Viewport und
  Undo je Ebene, Zyklen werden abgelehnt. API `enter`, `leave`, `goTo`, `path`, `refresh`; Events `subflowenter` und
  `subflowleave` werden ausgelöst. Demo `examples/subflows/`, Doku `docs/subflows.md`, Rezept (j).
- Plugin `history`: `snapshot()` und `restore(s)` sichern und setzen den Undo-/Redo-Stand (Typ `HistorySnapshot`).
- Web Component: Plugin-Tokens `routing` und `export` im Attribut `plugins` (mit der Core-Datei nachgeladen), neues
  Attribut `default-edge-type` (Option `defaultEdgeType`, z. B. `orthogonal`). Mit `export` stehen `toSVG()`,
  `toSVGString()`, `toPNG()` und `download(name)` am Element. Demo `examples/web-component/routing.html`.
- Laufprotokoll und Ausführung (P43, FL-71..FL-73): Plugin `runner` verbindet den Editor mit einer Engine und zeigt den
  Lauf über das Plugin `status` (Node-/Edge-Status, Meldung, Fortschritt, optional Ausgabewerte als Badge). API `run(inputs?)`,
  `step()`, `stop()`, `state` (`idle`/`running`/`paused`), `outputs`; Option `lockWhileRunning` (readonly während des Laufs).
  Transporte `local`, `sse` (mit Rückkanal `control`), `websocket` oder eine eigene Funktion. Events am Flow `runmessage` und
  `runstatechange` (nicht in `FlowEventMap`). Doku `docs/runner.md`, Demo `examples/runner/`, Rezept (k) im Skill.
- JS-Referenz-Engine als eigene Datei `dist/plugins/engine.iife.js` (`Flowit.plugins.engine`, nicht im Core):
  `createEngine({ nodeTypes })`, Node-Typen `run(inputs, ctx)` mit `ctx.signal`, `progress`, `message`, `log`. Dataflow
  (Node läuft, wenn alle verbundenen Eingänge Werte haben) und Controlflow (Exec-Pins im Blueprint, Daten bei Bedarf gezogen),
  Fehler mit nachgelagert `skipped`, Abbruch, Einzelschritt, Zyklen werden abgelehnt.
- Konformitätsfälle `tests/engine-cases/*.json` (14 Fälle) als sprachneutrale Spezifikation, auch für eine Go-Engine;
  README legt Optionen (`step`, `steps`, `stopAt`), Test-Operationen und Vergleichsregeln fest.
- `RunMessage` und `RunMessageType` als Typen aus dem Core-Einstieg exportiert.
- Web Component (P45a): Plugin-Tokens `subflows`, `runner` und `engine` (mit der Core-Datei nachgeladen; `runner` bringt
  `status` und beim Transport `local` auch `engine` mit). Property `subflowResolver` (`{ resolve, save?, title? }`) und
  Methoden `enterSubflow`, `leaveSubflow`, `subflowPath`; `value` und das versteckte Feld enthalten in einem Unter-Flow das
  Start-Dokument. Property `engineNodeTypes` (Node-Typen der Referenz-Engine) und Methoden `run`, `step`, `stop`,
  Getter `runState`; Runner-Optionen aus JSON (`transport`, `url`, `lockWhileRunning`, `clearOnRun`, `outputBadge`).
  Subflow-Optionen `breadcrumb` (`top-left`, `none`, CSS-Selektor), `rootId`, `rootTitle`, `fitView` per `data-plugin-options`.
  Demo `examples/web-component/subflows-runner.html`, Rezept (l) im Skill.
- Web Component: Blueprint-Optionen (`palette`, `quickAddKey`, `allowCycles`, `reroute`) unter `blueprint` in
  `data-plugin-options`. Damit öffnet `reconnect-to-empty="palette"` im Element das Suchmenü.
- Events `runmessage`, `runstatechange` (jetzt `{ state, prev, runId }`) und `subflowerror` (`{ code, flowId, error? }`) in
  `FlowEventMap`, typisiert und als `flowit:<name>` am Element. `RunnerEventMap` bleibt als veralteter Alias.
- Plugin `subflows`: meldet einen Zyklus auch beim Anlegen eines Subflow-Nodes (oder Ändern von `data.flowId`), dessen
  `flowId` im Pfad steht (`subflowerror` mit `code: 'cycle'`, der Node bleibt); neue Methoden `rootJSON()` und `reset(json?)`
  (sofort zur Wurzelebene, vorher `save` der aktuellen Ebene). In der Web Component gilt das Setzen von `value` damit wie das
  Lesen immer dem Start-Dokument.

### Geändert
- Größenbudget `flowit.iife.js` (alle Plugins in einer Datei) 75 → 84 kB gzip: mit `subflows`, `runner` und `engine` ca. 79,6 kB,
  mit der Web Component dafür (P45a) ca. 80,4 kB. Core-Budget (ESM und `flowit.core.iife.js`) 31 → 32 kB: die Web Component
  ist Teil des Cores (ca. 30,0 bzw. 31,2 kB). CSS- und Plugin-Grenzen unverändert.

### Behoben
- Referenz-Engine: Exec-Pins an `subflow-input`/`subflow-output` (Plugin `subflows`) wurden nicht oder falsch erkannt
  (Pins ohne `kind` galten als Eingang, das Ein-Pin-Format `data.dataType` gar nicht); eine Exec-Kette im Unter-Flow lief
  nie. Richtung jetzt aus dem Node-Typ (`subflow-input` nur Ausgänge, `subflow-output` nur Eingänge). Regel im
  Engine-README für alle Engines, neuer Konformitätsfall `subflow-ports.json`. Dieselbe Regel in `validate` (Plugin
  `format`), das Port-Pins ohne `kind` bisher als `pin-invalid` meldete.
- SVG-Export: Subflow-Nodes bekommen ihren Titel aus `data.label` (Fallback nach `data.title`), Port-Nodes ihre
  Pin-Beschriftungen; Beschriftungen kommen jetzt aus den Handle-Definitionen des Node-Typs wie im Editor.
- Reconnect-Griffe bei sehr kurzen Edges: Der Ziel-Griff lag über dem Quell-Griff, das Quell-Ende war nicht greifbar.
  Die Trefferkreise reichen je Griff nur bis zur Mitte zwischen beiden (mindestens der Punkt); überlappen sie trotzdem,
  gewinnt der näher am Zeiger liegende Griff.
- Demo `examples/pipeline/`: Workarounds entfernt (`kind` an den Port-Pins, zusätzliches `title` am Subflow-Node).
- Plugin `runner` mit `subflows`: Ein Ebenenwechsel während eines Laufs verlor den Status der Ebene des Laufs, und
  Nachrichten landeten auf Nodes gleicher ID im Unter-Flow. Der Runner merkt sich den Status je Node/Edge, zeigt ihn nur auf
  der Ebene des Laufs und stellt ihn bei `subflowenter`/`subflowleave` wieder her (P45a). Die Demo `pipeline` braucht dafür
  keinen eigenen Mitschnitt des Hauptablaufs mehr.
- Reconnect per Tastatur (`R`/`Shift+R`, Pfeile/Tab): Nodes, die das Culling nie gemountet hat, fehlten als Kandidaten.
  Ihre Handles werden jetzt aus den Deklarationen des Node-Typs (`handles`, Seite) und der Node-Größe geschätzt; der
  angesteuerte Node wird über `ensureVisible` gemountet, die Markierung folgt nach dem Mounten.

## 0.3.0 – 2026-12-11

Etappe 3, erster Teil (P38: Verträge, P39: Reconnect, P40: Export, P41: Routing), siehe `docs/plan-etappe3.md`.
Subflows und Runner folgen mit 0.4.0.

### Neu
- Edge umhängen per Bedienung (P39, FL-62): die ausgewählte Edge hat an beiden Enden Griffe; Ziehen auf ein anderes
  Handle hängt das Ende um (Fangradius und Regeln wie beim Verbinden, ein ChangeSet `edge.update`, mit `replaceOnMax`
  samt `edge.remove` der ersetzten Edge). Ungültig: `connectreject`, die Edge bleibt. Esc bricht ab. Tastatur: `R`
  (Ziel-Ende) bzw. `Shift+R` (Quell-Ende), Pfeiltasten/Tab wählen, Enter bestätigt, Ansage über die Live-Region.
  Events `reconnectstart`, `reconnect`, `reconnectend` werden ausgelöst. Neue Optionen `edgesReconnectable` (Default
  `true`) und `reconnectToEmpty` (`'cancel'` Default, `'delete'`, `'palette'`: Blueprint-Suchmenü, der neue Node bekommt
  das gezogene Ende); Web-Component-Attribut `reconnect-to-empty`. Demo `examples/reconnect/`, Rezept (h) im Skill.
- Plugin `routing` (P41): Edge-Type `orthogonal` mit rechtwinkligen Pfaden, die Nodes ausweichen (A* auf einem dünnen
  Gitter, Knickkosten, abgerundete Ecken, Auffächern paralleler Edges), Label mittig auf dem längsten Segment. Beim
  Ziehen routen nur die Edges der gezogenen Nodes; verdeckte Edges folgen nach dem Loslassen gestückelt im Leerlauf.
  Bei LOD `far` gilt `smoothstep`. Optionen `padding`, `radius`, `bendPenalty`, `spread`, `name`, `maxObstacles`; API
  `refresh()`. Demo `examples/routing/`, Doku `docs/routing.md`, Rezept (g).
- `flow.registerEdgeType(name, type)` (P41, Vertragsergänzung): Plugins registrieren Edge-Types; vorhandene Edges dieses
  Typs (auch über `defaultEdgeType`) zeichnen sofort neu.
- Plugin `export` (P40, FL-63/64): `exporter()` ergänzt `flow.toSVG()`, `toSVGString()`, `toPNG()` und `download(name)`.
  Echtes Vektor-SVG ohne `foreignObject` (Edges mit ihren Pfaden, Marker, Labels; Nodes mit Rahmen und Titel; Blueprint
  mit Kopf und Pins; Kommentar-Rahmen, Reroute, Handles), Farben aus den `--flowit-*`-Tokens. Optionen `area`
  (`all`/`viewport`/`selection`), `padding`, `scale`, `background`, `theme` (`current`/`light`/`dark`), `includeStatus`,
  für PNG `pixelRatio` und `maxPixels`. Gecullte Nodes kommen mit. Node-Typen zeichnen sich über `exportSVG(node, api)`
  selbst. Demo `examples/export/`, Doku `docs/export.md`, Rezept (i).
- Edges umhängen per `flow.updateEdge(id, { source, sourceHandle, target, targetHandle })` (FL-61): ID, `data`, Label,
  Auswahl und Status bleiben, Undo ist ein Schritt. Der Store prüft neue Endpunkte wie beim Verbinden und verwirft
  ungültige mit einer Konsolenwarnung. Pfad, Index und `is-connected`-Markierung der Handles folgen.
- Plugin-Kontext: `ctx.nodeType(name)` und `ctx.edgeType(name)` lesen registrierte Typen (auch per `registerNodeType`/
  `registerEdgeType` nachträglich angemeldete).
- `FlowEdge.reconnectable` (im FlowJSON und Schema): `false` sperrt das Umhängen per Bedienung.
- `EdgeType.path(p, ctx?)`: optionaler Routing-Kontext mit `obstacles(rect)` und `nodeRect(id)`; `ctx.routing` für Plugins.
- Typen für Folge-PRs: Events `subflowenter`, `subflowleave` (noch nicht ausgelöst), `NodeType.exportSVG` mit `SvgExportApi`, Laufprotokoll `RunMessage` mit `isRunMessage` (`src/engine/protocol.ts`),
  Format der Engine-Konformitätsfälle (`tests/engine-cases/README.md`).

### Geändert
- Größenbudgets (gzip): Core-ESM und Core-IIFE 31 kB (vorher 28 kB, FL-74/FL-75), `flowit.iife.js` mit allen
  Plugins 75 kB (vorher 70 kB, FL-76). CSS und Plugin-Grenzen unverändert.
- `EdgeState` hält die Endpunkte im Signal `ends`; `source` … `targetHandle` sind nur noch lesbar. Ein Endpunkt-Update
  setzt `store.edgeIds` neu (gleicher Inhalt), damit strukturelle Effects die neuen Enden sehen.

### Behoben
- Plugin `routing`: keine Long Tasks über 50 ms mehr auf langsameren CPUs (1.000 Edges, `perf-routing`). Einzelne lange
  Edges kosteten bis zu 25 ms je `route()` (Aufschlag für belegte Segmente prüfte je A*-Schritt alle Segmente, Sperren
  je Gitterstrecke alle Hindernisse); da das Stückbudget nur zwischen zwei Routings greift, wurden Stücke 70 bis 150 ms
  lang. Jetzt Sperren vorab je Hindernis und belegte Segmente je Linie (gleiche Pfade, etwa zehnmal schneller im
  teuersten Fall); sofortiges Routing je Task 4 statt 8 ms.

## 0.2.1 – 2026-12-11

### Behoben
- Handles sitzen mittig auf der Außenkante des Nodes, Resize-Griffe auf der Außenkante des Auswahlrahmens. Vorher
  lagen beide um die jeweilige Rahmenbreite innen und waren bei Zoom gegeneinander versetzt.
- `nodeResizer`: Nodes lassen sich nicht mehr kleiner ziehen als ihr Inhalt (neue Option `fitContent`, Default `true`).
- Entwicklung: `npm run dev`, `build` und `release:pack` laufen unter Windows (`.cmd`-Starter, Pfadtrenner, LF per
  `.gitattributes`); der Dev-Server liefert nach einem Watch-Build die aktuelle `dist/flowit.css` aus.

### Neu
- Token `--flowit-node-border-width` (Default `1px`).

## 0.2.0 – 2026-12-10

Etappe 2 (P22 bis P37): große Flows, Blueprint-Komfort, Format-Werkzeuge, Layout, Status und Laden in Teilen. Details und
Entscheidungen in `docs/plan-etappe2.md` und `docs/plan.md`.

### Achtung beim Update
- **Culling ist jetzt Standard:** `culling` steht auf `'auto'` und greift ab **1.000 Nodes**. Nodes außerhalb des
  Sichtbereichs sind dann nicht im DOM (`document.querySelector` findet sie nicht; selektierte, fokussierte, gezogene und
  gepinnte Nodes bleiben gemountet). Abschalten: Option `culling: false` bzw. Attribut `culling="off"` an `<flowit-editor>`.
  Unter 1.000 Nodes ändert sich nichts. `flow.ensureVisible(id)` mountet einen Node gezielt.
- **Ladewege:** Neben `flowit.iife.js` und `flowit.js` (unverändert) gibt es `flowit.core.iife.js` plus
  `plugins/<name>.iife.js`; `Flowit.loadPlugins` und das Attribut `plugins` laden fehlende Plugins nach. Core und
  Plugin-Dateien müssen aus demselben Build stammen. Siehe `docs/loading.md`.
- Die Standardsprache der Oberfläche ist seit 0.1.0 **Englisch**; `locale` bzw. `lang` am Vorfahren setzt die Sprache.
- `fromJSON` verwirft Nodes ohne `type` nicht mehr, sondern behandelt sie als `default`.

### Neu
- **Große Flows (P22 bis P26):** Viewport-Culling mit Spatial Index (10.000 Nodes / 10.000 Edges, Erstaufbau < 2 s, Hover
  ≤ 5 ms), Option `culling`, Event `rendered`, `flow.ensureVisible`, Plugin-Punkte `ctx.culling` und `ctx.dragExpanders`;
  Tastatur und Screenreader über gecullte Nodes; MiniMap, Box-Select und Helper Lines nutzen Store und Index; Plugin `lod`
  (Detailstufen `simple` unter 0,6, `far` unter 0,3 als reine Übersicht; auch `plugins="lod"`).
- **Blueprint (P27, P28):** Suchmenü (Pin ins Leere ziehen oder Leertaste, Optionen `palette`, `quickAddKey`), Reroute-Knoten
  per Doppelklick auf eine Edge (`insertReroute`, Eintrag im Suchmenü).
- **Plugin `comment` (P29):** Kommentar-Rahmen gruppieren Nodes optisch und ziehen sie mit.
- **Format-Werkzeuge (P31):** JSON Schema `schema/flowit.schema.json`, `Flowit.validate` (stabile Fehlercodes, Pin-Typ- und
  Zyklenprüfung), Builder `graph()` mit automatischer Anordnung. Doku `docs/format.md`, Demo `examples/format/`.
- **Auto-Layout (P33):** Plugin `layout` mit `flow.layout({ direction, spacing, animate, selectionOnly, fitView })` (ein
  Undo-Schritt), Richtungen `LR`, `RL`, `TB`, `BT`, Hinweise je Node (`node.layout`: `rank`, `place`, `sameRank`, `fixed`,
  `order`), Exec-Vorrang bei Blueprint, Rahmen werden um ihren Inhalt neu gezogen; Tastenkürzel `Mod+Shift+L`, Button
  `controls({ showLayout: true })`, Kontextmenü-Eintrag, Token `layout` und Attribut `layout-direction`. Doku
  `docs/layout.md`, Demo `examples/layout/`.
- **Events (P35):** `nodemouseenter/leave`, `edgemouseenter/leave`, `nodeadd/remove/update`, `edgeadd/remove/update`
  (aus nicht-transienten `changes`, mit `origin`), `connectreject { connection, reason, code }`, abbrechbares
  `beforedelete` (sync/async, `onBeforeDelete`, `flow.deleteSelection()`), `drop` (`acceptDrop`), `panedblclick`, `ready`.
  Web Component: alle als `flowit:<name>`. Doku `docs/events.md`, Demo `examples/events/`.
- **Plugin `status` (P36):** Ausführungszustand an Nodes und Edges (`setNodeStatus`, `setStatuses`, `setEdgeStatus`,
  `clearStatus`, `getStatus`, `showValidation`), Statuspunkt, Fortschritt, Meldungszeile, laufende Edges, Option
  `edgesFollowNodes`, Events `statuschange`/`statusclick`, Token `status`. Laufzeitzustand: nicht in FlowJSON, nicht im
  Undo. Doku `docs/status.md`, Demo `examples/status/`.
- **Laden in Teilen (P37):** `flowit.core.iife.js`, `plugins/<name>.iife.js` (neue Plugins erhalten automatisch eine
  Datei), `integrity.json`; `Flowit.loadPlugins`, `Flowit.config({ pluginBase })`, `data-flowit-plugin-base`; Nonce des
  Core-Skripts und SRI für nachgeladene Dateien; `<flowit-editor>` setzt `aria-busy` beim Nachladen.
- **Agenten-Doku (P32):** `llms.txt` und `llms-full.txt` im Repo-Root, Skill `skills/flowit/` (Entscheidungsbaum,
  Checkliste, Rezepte), lauffähige Rezepte in `examples/agent-recipes/` mit E2E-Test. Ein Vitest-Test hält `llms-full.txt`
  mit Plugins, Events und Web-Component-Attributen synchron.
- Demos: `blueprint-comfort`, `layout`, `loading`, `events`, `status`, `agent-recipes`, Stress-Demo mit Culling/LOD,
  Gesamtdemo mit Kommentar-Rahmen, Suchmenü und Detailstufen (P30).

### Geändert
- `FlowNode.layout` ist Teil des Dokuments: `toJSON`/`fromJSON`, `node.update` und Clipboard erhalten es.
- Playwright: Perf-Specs und die 10k-Perf-Tests laufen in einem eigenen Projekt `perf` seriell (`workers: 1`) nach den übrigen
  Specs; `npm run e2e` ist damit stabil grün (siehe `CLAUDE.md`).

### Behoben
- `fromJSON` mit denselben Node-/Edge-IDs wie im Editor aktualisierte nur den Store, nicht das DOM (auch mit Culling) (P34).
- Nodes ohne `type` (z. B. Demo `edges`): `toJSON` schreibt `type: 'default'` (P34).
- Exec-Pins und Exec-Edges waren im Dark-Mode ohne Tabler kaum sichtbar (Dark-Fallback-Tokens in `blueprint.css`).
- „ResizeObserver loop completed with undelivered notifications“: Die Messung läuft jetzt im nächsten Frame.

### Budgets (gzip)
- Core 28 kB (FL-46), IIFE gesamt 70 kB (vorher 35; nur noch die Bequem-Variante), CSS 7 kB, je Plugin-Datei 6 kB
  (Blueprint 9, layout 7, format 10). Stand: Core 26,95 kB, IIFE 60,7 kB, CSS 6,6 kB.

### Bekannte Grenzen
- Box-Select über mehr als 1.000 Nodes: einmalig ca. 80 ms beim Setzen der Auswahl.
- `lod`-Stufenwechsel ohne Culling bei 2.000 Nodes: einmalig 226 bis 647 ms (mit Culling 23 bis 41 ms).
- `setStatuses` auf 1.000 gleichzeitig sichtbaren Nodes ohne Culling: einmalig 500 bis 700 ms Paint.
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
