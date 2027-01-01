# Plugins

Alles jenseits des Kerns ist ein Plugin: `createFlow(el, { plugins: [...] })` oder später `flow.use(plugin)`.
`use` liefert die Deinstallation. Im IIFE stehen sie unter `Flowit.plugins.<name>.<fabrik>`, im ESM-Bundle als
benannte Exporte. Die Gesamtdemo (`examples/full/`) nutzt alle zusammen.

| Plugin | Fabrik | Inhalt | Demo |
|---|---|---|---|
| `controls` | `controls({ position, showZoom, showFitView, showLock, orientation, labels })` | Zoom +/−, Fit View, Lock (`readonly`) | `comfort-view` |
| `minimap` | `minimap({ position, width, height, nodeColor, pannable })` | Übersichtskarte, Klick/Drag pannt | `comfort-view` |
| `boxSelect` | `boxSelect({ mode: 'partial' \| 'full' })` | Shift+Drag im Leeren wählt per Rahmen | `comfort-edit` |
| `helperLines` | `helperLines({ tolerance })` | Ausrichtungslinien und Einrasten beim Verschieben | `comfort-edit` |
| `nodeToolbar` | `nodeToolbar({ render, position, align, visible, filter })`, `toolbarButton(...)` | Aktionsleiste am Node | `comfort-node` |
| `edgeActions` | `edgeActions({ insert, remove, filter, hideDelay })`, API `insertOnEdge(edgeId, node, opts?)` (auch am Flow) | Knöpfe an der Kante: „+“ löst `edgeinsert` aus, `insertOnEdge` schaltet einen Node in die Kante (ein Undo-Schritt); im Blueprint-Modus öffnet die Palette ihr Suchmenü am Labelpunkt; „×“ entfernt die Kante | `edge-actions` |
| `nodeResizer` | `nodeResizer({ minWidth, minHeight, maxWidth, maxHeight, visible, resizable, limits, fitContent })` | Größe per Griff ändern; mit `fitContent` (Default `true`) nie kleiner als der Inhalt | `comfort-node` |
| `clipboard` | `clipboard({ offset, pasteAtPointer })` | Strg+C/X/V/D; API `copy`, `cut`, `paste(pos)`, `duplicate` | `comfort-menu` |
| `contextMenu` | `contextMenu({ items, selectOnOpen })` | Kontextmenü für Node, Edge, Fläche | `comfort-menu` |
| `history` | `history({ maxSize, mergeMs, onChange })` | Undo/Redo (Strg+Z, Strg+Shift+Z, Strg+Y); API `undo`, `redo`, `canUndo`, `subscribe`, `snapshot`/`restore` | `history` |
| `blueprint` | `blueprint({ pinTypes, allowCycles, palette, quickAddKey, reroute })` | Exec-/Daten-Pins, Suchmenü, Reroute, [Blueprint](blueprint.md) | `blueprint`, `blueprint-comfort` |
| `lod` | `lod({ simple, far, hysteresis, color })` | Detailstufen nach Zoom: `simple` (< 0,6) nur Titel, `far` (< 0,3) reine Übersicht | `stress` (`?lod=1`), `full` |
| `routing` | `routing({ padding, radius, bendPenalty, spread, name, maxObstacles })`, API `refresh()` | Edge-Type `orthogonal`: rechtwinklige Pfade, die Nodes ausweichen, siehe [Routing](routing.md) | `routing` |
| `comment` | `comment({ colors, defaultColor, key, collapsible })`, API `createAround(ids, data?)`, `setCollapsed(id, value?)`, `collapsedMembers(id)` | Kommentar-Rahmen: gruppiert Nodes optisch und bewegt sie mit; Taste `c` legt einen Rahmen um die Auswahl; einklappen, `extent: 'parent'` | `blueprint-comfort`, `full`, `frames` |
| `subflows` | `subflows({ resolve, save, title, rootId, rootTitle, breadcrumb, history, fitView, onError })`, API `enter`, `leave`, `goTo`, `path`, `refresh` | Unter-Flows als eigene Dokumente, Navigation mit Breadcrumb, [Unter-Flows](subflows.md) | `subflows` |
| `runner` | `runner({ transport, engine, url, control, controlUrl, startUrl, lockWhileRunning, clearOnRun, outputBadge, onMessage })`, API `run`, `step`, `stop`, `state`, `outputs` | Flow ausführen: Laufprotokoll von einer Engine (lokal, SSE, WebSocket) ins Plugin `status`, [Runner](runner.md) | `runner` |
| `engine` | `createEngine({ nodeTypes, typeOf })` (kein `FlowPlugin`) | JS-Referenz-Engine für `runner`, Dataflow und Controlflow (Exec-Pins), [Runner](runner.md) | `runner` |
| `export` | `exporter({ area, padding, scale, background, theme, includeStatus })`, API `toSVG`, `toSVGString`, `toPNG`, `download` | Flow als Vektor-SVG (ohne `foreignObject`) oder PNG, [Export](export.md) | `export` |
| `networkLayout` | `networkLayout()` (kein `FlowPlugin`), `layoutNetwork(nodes, edges, opts)` | Verfahren `force` und `circular` für `layout({ algorithms: networkLayout() })`, [Layout](layout.md#netzwerke-force-und-circular) | `network` |
| `floatingEdges` | `floatingEdges({ name, curvedName, curvedCurvature, curvature, spread, gap })`, `floatingEdge(opts)` | Edge-Typen `floating` und `floating-curved`: Rand zu Rand, parallele Kanten auseinander, [API](api.md#floating-edges-netzwerke) | `network` |
| `edgeTraffic` | `edgeTraffic({ speed, maxPerEdge, maxDots })`, API `setRate`, `setRates`, `getRate`, `pulse`, `clear` | Bewegte Punkte auf Kanten aus einer gemessenen Rate, einzelne Impulse | `traffic` |
| `edgeWidth` | `edgeWidth()`, API `setWidth`, `setWidths`, `getWidth`, `clear` | Strichstärke je Kante, laufend änderbar | `traffic` |

### `lod`

Opt-in, wirkt ohne weitere Einstellung. Unter Zoom 0,6 (`simple`) bleiben Titel und Kopfzeile, Handles, Formulare,
Edge-Labels, Marker und Schatten verschwinden. Unter 0,3 (`far`) ist der Editor eine **reine Übersicht**: ein SVG mit
Sammelpfaden statt HTML-Nodes; Pan, Zoom, Klick-Auswahl und Box-Select funktionieren, Doppelklick zoomt auf 1, aber
einzelne Nodes lassen sich dort weder ziehen noch verbinden, bis man hineinzoomt. Die Stufe wechselt am Gestenende
(Zurückschalten mit 10 % Hysterese). Die Farbe eines Nodes in der Übersicht kommt aus `color(node)`, sonst aus
`data.color` (Tabler-Farbname, Blueprint). Mit der Web Component: `plugins="lod"`. Ohne Culling kostet ein Stufenwechsel
bei 2.000 Nodes 226–647 ms, siehe [Performance](performance.md).

### `routing`

Registriert den Edge-Type `orthogonal` (über `flow.registerEdgeType`): `defaultEdgeType: 'orthogonal'` oder
`type: 'orthogonal'` je Edge. Pfade laufen rechtwinklig um Nodes herum (Abstand `padding`, Ecken mit `radius`, `0` =
eckig), parallele Edges im selben Kanal werden um `spread` aufgefächert. Beim Ziehen routen nur die Edges der gezogenen
Nodes neu; Edges, die ein verschobener Node jetzt blockiert, folgen nach dem Loslassen gestückelt im Leerlauf. Bei LOD
`far` gilt `smoothstep`. Nur JS (kein Token der Web Component). Details und Grenzen: [Routing](routing.md).

### `comment`

Der Rahmen ist ein normaler Node vom Typ `comment` hinter allen anderen (`zIndex` −1) und liegt im Dokument
(`data: { title, color }`, `width`/`height`). Ziehen an der Kopfzeile bewegt alle enthaltenen Nodes samt Kanten in einem
Undo-Schritt mit (auch gecullte): die, die ganz im Rahmen liegen.

**Rahmen mit `parentId` sind Host-gesteuert (FL-95).** Trägt irgendein Node im Dokument ein `parentId` auf einen
Rahmen, nimmt der Drag eines Rahmens nur noch die Nodes mit `parentId` auf genau diesen Rahmen mit, auch wenn sie
außerhalb liegen, und keine geometrischen (dieselbe Regel wie das Auto-Layout). Die Oberfläche setzt nie ein
`parentId`: `createAround` und die Taste `c` nicht, und im Rahmen-Modus legt das Hineinziehen eines Nodes ihn nicht in
den Rahmen; die Zugehörigkeit pflegt der Host per `updateNode(id, { parentId })`. Ohne `parentId` im Dokument bleibt
alles geometrisch. Das Löschen eines Rahmens löscht im selben ChangeSet das `parentId` seiner Mitglieder (Undo stellt
beides her). Titel per Doppelklick bearbeiten (Enter übernimmt, Esc verwirft), Farbe über die Punkte
in der Kopfzeile, Größe über die Eckgriffe. Nur per JavaScript (ESM oder `Flowit.plugins.comment.comment()`), nicht als
Token der Web Component.

**Einklappen (FL-107).** Der Pfeil im Kopf (Option `collapsible`, Default `true`, auch im Readonly-Modus) setzt
`data.collapsed: true` am Rahmen (ein Undo-Schritt; API `setCollapsed(id, value?)`). Die Mitglieder werden über
`ctx.visibility` verborgen (Grund `frame:<id>`), der Rahmen zeigt nur noch seine Kopfzeile mit der Anzahl, die
gespeicherte Größe bleibt. Kanten zwischen einem Mitglied und einem Node außerhalb bleiben sichtbar und enden am Rahmen
(Quelle am rechten, Ziel am linken Rand, auf Höhe der Kopfzeile), Kanten innerhalb bleiben verborgen; das Dokument ändert
sich dabei nur in `data.collapsed`. Mitglieder sind im Rahmen-Modus der `parentId`-Baum (laufend), sonst die Nodes, die beim
Einklappen ganz im Rahmen liegen (eingefroren bis zum Aufklappen, `collapsedMembers(id)`). Verschachtelte Rahmen klappen
mit ein, ihre Kanten enden am äußersten eingeklappten Rahmen. Mit dem Plugin `status` fasst der Kopf den Laufstatus der
Mitglieder zusammen (`error` vor `running`/`queued` vor `warning`; `done`, wenn alle fertig sind). Ziehen des
eingeklappten Rahmens nimmt die verborgenen Mitglieder mit. Grenzen: Mehrere Kanten zum selben eingeklappten Rahmen
liegen übereinander (keine Zusammenfassung mit Anzahl); Export und Auto-Layout behandeln Rahmen und Mitglieder wie
aufgeklappt (verborgene Mitglieder fehlen im Export).

**`extent: 'parent'` (FL-105).** Ein Node mit `parentId` und `extent: 'parent'` bleibt beim Ziehen im Rahmen, unterhalb
der Kopfzeile; wird der Rahmen mitgezogen, gilt keine Grenze. Wirkt beim Ziehen mit der Maus (DragModifier), nicht bei
`updateNode` oder Tastatur.

```js
const c = plugins.comment.comment({ defaultColor: 'blue' });
const flow = createFlow(el, { plugins: [c] });
c.createAround(['a', 'b'], { title: 'Berechnung' });
```

### `layout`

Auto-Layout im Editor: `flow.layout({ direction, frameFlow, spacing, animate, selectionOnly, fitView })` ordnet in einem
ChangeSet (ein Undo-Schritt) an, Tastenkürzel `Mod+Shift+L`; `controls({ showLayout: true })` ergänzt den Button
„Anordnen“, das Kontextmenü den Eintrag „Anordnen“. Mit der Web Component: `plugins="layout"` und
`layout-direction="TB"`. Richtungen, Hinweise je Node, Exec-Vorrang und Rahmen: [layout.md](layout.md).

### `status`

Ausführungszustand am Node und an der Edge (`flow.setNodeStatus(id, 'running', { progress, message, badge })`,
`setEdgeStatus`, `setStatuses`, `clearStatus`, `getStatus`, `showValidation(Flowit.validate(json))`), Statuspunkt,
Fortschrittsbalken, Meldungszeile, laufende Edges; Laufzeitzustand ohne Undo und ohne FlowJSON. Auch als
`plugins="status"` mit Methoden am Element. Details: [status.md](status.md).

### `export`

Bild des Flows: `flow.toSVG(opts)` liefert ein `SVGSVGElement` (echtes Vektor-SVG, Edges mit ihren Pfaden, Nodes als
Rechteck mit Titel, Blueprint mit Kopf und Pins), `flow.toPNG(opts)` ein PNG-`Blob`, `flow.download('flow.png')` speichert.
Bereich (`all`, `viewport`, `selection`), Rand, Maßstab, Hintergrund und Theme (`current`, `light`, `dark`) sind
Optionen; Farben kommen aus den `--flowit-*`-Tokens. Eigene Node-Typen zeichnen sich mit `exportSVG(node, api)` selbst.
Die Fabrik heißt `exporter` (`export` ist reserviert). Nur per JavaScript. Details: [export.md](export.md).

### `subflows`

Node-Typen `subflow` (`data.flowId`), `subflow-input` und `subflow-output`. Doppelklick, Enter oder Knopf ↗ öffnet den
Unter-Flow in derselben Instanz (`flow.fromJSON`), Breadcrumb oben links (oder im eigenen Container) und Alt+Pfeil hoch
führen zurück. Vor jedem Wechsel `save` der aktuellen Ebene; schlägt es fehl, bleibt die Ebene. Pins am Subflow-Node
kommen aus den Ein-/Ausgängen des Unter-Flows (Blueprint-Pin-Typen werden durchgereicht), Edges an entfallenen Pins werden
entfernt. Viewport je Ebene, Undo je Ebene mit `history` (über `snapshot()`/`restore()`), Zyklen werden abgelehnt.
Events `subflowenter`, `subflowleave`. Nur per JavaScript. Details: [subflows.md](subflows.md).

### `edge-traffic`

Zeigt gemessenen Verkehr: Punkte laufen von der Quelle zum Ziel, und zwar nur auf Kanten mit einer Rate über 0.

```js
const traffic = plugins.edgeTraffic.edgeTraffic(); // ESM: import { edgeTraffic } from '@mind-vm/flowit'
const flow = createFlow(el, { nodes, edges, plugins: [traffic] });
traffic.setRates({ e1: 4, e2: 0.5 });               // Ereignisse je Sekunde, auch als Map
traffic.setRates(latest, { replace: true });        // nicht genannte Kanten fallen auf 0
traffic.pulse('e1');                                // ein einzelnes Ereignis, auch bei Rate 0
```

| Option | Default | Bedeutung |
|---|---|---|
| `speed` | 90 | Geschwindigkeit in Flow-Pixeln je Sekunde, für alle Kanten gleich |
| `maxPerEdge` | 12 | Höchstzahl gleichzeitiger Punkte je Kante |
| `maxDots` | 600 | Höchstzahl gleichzeitiger Punkte im Flow |

- **Rate:** Der Abstand der Punkte ist `speed / rate`. Über einem Deckel entstehen sie gleichmäßig seltener; `getRate`
  liefert weiter den gesetzten Wert. Große Mengen zeigt besser zusätzlich die Strichstärke (`edge-width`).
- **Stillstand:** Rate 0 (auch negativ oder keine Zahl) nimmt die Punkte sofort weg. Ein begonnener Impuls läuft zu Ende.
  Das Plugin lässt Raten nicht von selbst ablaufen: Bleiben Messwerte aus, setzt der Host sie auf 0.
- **`pulse`** liefert `false`, wenn kein Punkt erscheint (Kante nicht gezeichnet, Deckel erreicht, Tab verborgen,
  reduzierte Bewegung).
- **Ohne Bewegung:** Im verborgenen Tab steht die Schleife und läuft danach an derselben Stelle weiter. Bei
  `prefers-reduced-motion: reduce` gibt es keine Punkte, auch keine stehenden; die Menge gehört deshalb auch als Zahl in
  die Ansicht (z. B. Label oder Statuszeile). Bei LOD `far` sind Kanten nicht einzeln gezeichnet, also auch keine Punkte.
- **Laufzeitzustand:** keine Changes, kein Undo, nicht im FlowJSON, nicht im Bild-Export. Raten dürfen vor der Kante da
  sein; wird eine Kante entfernt, ist ihre Rate vergessen (`fromJSON` mit derselben ID behält sie).
- **Aussehen:** `--flowit-traffic-color` (Default Akzentfarbe) und `--flowit-traffic-size` (8 px), am Container oder je
  Kante über einen Edge-Decorator. Auf breiten Kanten wächst der Punkt mit.

Ein Plugin-Objekt gehört zu einem Flow. Nur per JavaScript, kein Token der Web Component. Messwerte:
[Performance](performance.md#verkehr-auf-kanten-edge-traffic).

### `edge-width`

Strichstärke je Kante in px, z. B. nach Menge. Nur die geänderte Kante zeichnet neu; kein Change, kein Undo, kein Layout.

```js
const width = plugins.edgeWidth.edgeWidth();
const flow = createFlow(el, { nodes, edges, plugins: [width] });
width.setWidths({ e1: 6, e2: 2.5 });                // auch Map; { replace: true } setzt alle anderen zurück
width.setWidth('e1', null);                         // zurück zum Standard (--flowit-edge-width)
```

Die Umrechnung der Menge ist Sache der App; ein Logarithmus hält große Unterschiede lesbar
(`1.5 + 1.5 * Math.log2(1 + rate)`). Die Breite liegt als `--flowit-edge-width` an der Kante, der Bild-Export übernimmt
sie. Nur per JavaScript.

### `history`: Stand sichern

`hist.snapshot()` liefert eine Kopie von Undo- und Redo-Stapel (opaker Typ `HistorySnapshot`), `hist.restore(s)` setzt
sie wieder ein, z. B. nach `flow.fromJSON` mit demselben Dokument. `subflows` nutzt das für Undo je Ebene.

### `runner` und `engine`

`runner` führt den Flow über eine Engine aus und zeigt den Lauf an: `run(inputs?)`, `step()`, `stop()`, `state`
(`idle`/`running`/`paused`), `outputs`. Transport `local` (mit `engine` aus `Flowit.plugins.engine.createEngine`), `sse`
oder `websocket` (Server-Engine, z. B. Go) oder eine eigene Funktion. Schreibt in das Plugin `status` (Pflicht),
sperrt mit `lockWhileRunning` das Bearbeiten, Events `runmessage` und `runstatechange`. `engine` ist kein Editor-Plugin,
sondern eine eigene Datei mit der Referenz-Engine (`createEngine({ nodeTypes })`, Node-Typen `run(inputs, ctx)`).
Nur per JavaScript. Semantik, Protokoll, Transporte: [runner.md](runner.md).

Optionen im Detail: Typen `ControlsOptions` usw. in `dist/types/` und die Kommentare in
`src/plugins/<name>/index.ts`.

## Eigenes Plugin schreiben

> Performance-Regel: Während Gesten nie `class`/`style` an `.flowit` oder `.flowit-viewport` ändern (mit Tabler
> invalidiert das den ganzen Teilbaum, 100+ ms bei 2.000 Nodes). Zustände auf Overlay, Node oder Edge legen,
> siehe [performance.md](performance.md).

Ein Plugin ist ein Objekt `{ name, install(flow, ctx) }`. `install` darf eine Aufräumfunktion zurückgeben; sie läuft
bei `destroy()` und beim Deinstallieren.

```js
function logPlugin() {
  return {
    name: 'log',
    install(flow, ctx) {
      const off = flow.on('changes', (set) => console.log(set.origin, set.changes.length));
      const offKey = ctx.keymap.register('Mod+l', () => { console.log(flow.toJSON()); return true; });
      return () => { off(); offKey(); };
    },
  };
}
```

`flow` ist die öffentliche Instanz, `ctx` der `FlowContext` mit den Erweiterungspunkten. Neue Features hängen sich
dort ein, statt den Kern zu ändern:

| Erweiterungspunkt | Zweck |
|---|---|
| `ctx.pointer.register(gesture)` | Gesten auf `handle`, `node`, `edge`, `pane` mit Priorität (höher gewinnt; Pan hat 0). `onTap` für Klick, Doppelklick, Kontextmenü; `registerPinch` |
| `ctx.gestures.register(g)` | Kurzform für Gesten im Leeren (Box-Select) |
| `ctx.dragModifiers` | verändern die Zielposition beim Drag (Snap, Helper Lines) |
| `ctx.connectionValidators` | Kette von Prüfungen, `boolean` oder `{ ok, reason }` |
| `ctx.edgeDecorators` / `ctx.handleDecorators` | Klassen und Stil pro Edge bzw. Handle (Farben, Pin-Formen) |
| `ctx.keymap.register(key, handler)` | Tasten wie `'Mod+c'`, `'Shift+ArrowLeft'`, `'Escape'`; `true` heißt behandelt. Läuft nur mit Fokus im Editor und nicht in Eingabefeldern |
| `ctx.viewportApi` | Viewport-Operationen (Zoom, Fit View), ersetzbar |
| `ctx.layers` | DOM-Schichten; `ctx.layers.ui` ist unbewegt (Controls, MiniMap, Menüs) |
| `ctx.emit`, `ctx.announce(text)` | Events auslösen, Text für die Screenreader-Live-Region |
| `ctx.measureNode(id)` | Node nach Layoutänderung neu vermessen |
| `ctx.culling` | Geometrie und Mount-Zustand: `nodeRect(id)`, Indizes `nodes`/`edges` (`query(rect)`), `mounted`, `active`, `pin(id)` (Node gemountet halten), `onMount(cb)`/`onUnmount(cb)` (Elemente nachträglich dekorieren), `suppress` (nur `lod`). Geometrie nie über das DOM abfragen: gecullte Nodes haben kein Element |
| `ctx.nodeType(name)` | Registrierter Node-Typ (aus `nodeTypes` oder `flow.registerNodeType`, auch später registriert) oder `undefined`; kein Fallback auf `default`, keine Warnung. Der Export liest daraus `exportSVG`, `handles`, `className` |
| `ctx.edgeType(name)` | Registrierter Edge-Typ (eingebaut, aus `edgeTypes` oder `flow.registerEdgeType`) oder `undefined`; nicht reaktiv. Der Export rechnet damit Pfade gecullter Edges (z. B. `orthogonal` aus `routing`) |
| `ctx.dragExpanders` | Funktionen `(ids, ctx) => ids`, die die Menge der gezogenen Nodes erweitern (der Kommentar-Rahmen nimmt so seinen Inhalt mit) |

Regeln für Plugins im Repo: Ordner `src/plugins/<name>/index.ts` (der Build findet ihn selbst), Styles in
`<name>.css` mit `--flowit-*`-Tokens, Klassen `flowit-*`, kein `innerHTML`, Dokumentänderungen immer als Changes
über `flow.applyChanges` (so sehen History und Persistenz sie). Eigene Plugins außerhalb des Repos brauchen nur
das Objekt oben.
