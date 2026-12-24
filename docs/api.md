# API

Alle Typen stehen in `src/types.ts` (ausgeliefert als `dist/types/`). Diese Seite fasst sie zusammen.
Lauffähige Beispiele: `examples/basic/`, `examples/connect/`, `examples/full/`.

## createFlow

```js
const flow = createFlow(container, options);
```

`container` ist ein `HTMLElement` mit Höhe. `options` (alle optional):

| Option | Bedeutung |
|---|---|
| `nodes`, `edges`, `viewport` | Startdokument; `viewport` Default `{ x: 0, y: 0, zoom: 1 }` |
| `nodeTypes` | Node-Typen nach Name (`render`, `update`, `destroy`, `handles`, `className`, `dragHandle`: CSS-Selektor, Ziehen nur an passenden Elementen, FL-108); `default` ist eingebaut (Titel aus `data.label`, Handles `in` links und `out` rechts) |
| `edgeTypes`, `defaultEdgeType` | Eigene Edge-Types; Default `bezier` (eingebaut: `bezier`, `straight`, `step`, `smoothstep`; `floating`, `floating-curved` mit Plugin `floating-edges`) |
| `minZoom`, `maxZoom` | Zoomgrenzen, Default 0.1 und 4 |
| `translateExtent` | Viewport-Grenze (FL-108): `[[x0, y0], [x1, y1]]` in Flow-Koordinaten oder `'content'` (Rahmen aller sichtbaren Nodes plus halbe Fläche als Rand). Pan, Zoom, Pinch, `fitView` und `setViewport` halten den sichtbaren Ausschnitt darin; ist er größer, steht der Bereich mittig. Default: keine |
| `snapToGrid` | `[x, y]` in Flow-Pixeln oder `false` |
| `background` | `'dots'` (Default), `'lines'`, `'cross'`, `false` |
| `fitView` | `true` oder `FitViewOptions`: beim Start einpassen. Hat der Container beim Erzeugen noch keine Größe (Tabler-CSS lädt, Offcanvas), nach dem Layout `flow.fitView()` aufrufen, siehe `examples/blueprint/` |
| `isValidConnection(c, flow)` | letzte Validierungsstufe für Verbindungen |
| `filterChanges(changes)` | Veto/Umbau vor dem Anwenden; `[]` verwirft alles |
| `deleteKeys` | Default `['Backspace', 'Delete']` |
| `readonly` | keine Drag-/Connect-/Lösch-Interaktion; Blueprint-Felder sind gesperrt, außer mit `blueprint({ valuesInReadonly: true })` |
| `generateId` | ID-Generator, Default `crypto.randomUUID()` |
| `plugins` | Plugins, die beim Erzeugen installiert werden |
| `ariaLabel`, `nodeAriaLabel(node)` | Beschriftungen für Screenreader |
| `locale` | Sprache der UI- und Screenreader-Texte: `'en'` oder `'de'`. Default: `lang` des nächsten Vorfahren des Containers, sonst Englisch (`de-AT` usw. zählt als Deutsch) |
| `messages` | Eigene Texte je Schlüssel (siehe [Texte und Sprache](#texte-und-sprache)) |
| `panOnScroll` | Mausrad pannt statt zu zoomen (Strg/Cmd+Rad zoomt) |
| `connectionRadius` | Fangradius beim Verbinden in px, Default 20 |
| `replaceOnMax` | Ziehen auf ein belegtes Handle mit `maxConnections: 1` ersetzt die alte Edge |
| `edgesReconnectable` | Griffe zum Umhängen an der ausgewählten Edge (seit Etappe 3, P39). Default `true`; `false` schaltet die Bedienung ab (siehe [Edge umhängen](#edge-umhängen)) |
| `reconnectToEmpty` | Umhängen ins Leere: `'cancel'` (Default, Edge bleibt), `'delete'` (Edge löschen, mit `beforedelete`-Rückfrage) oder `'palette'` (Blueprint: Suchmenü, der neue Node bekommt das gezogene Ende; ohne Palette wie `'cancel'`) |
| `culling` | Viewport-Culling (ab 0.2.0): `'auto'` (Default, ab 1.000 Nodes), `true`, `false` oder `{ threshold, overscan, maxHidden, mountsPerFrame }` (Defaults 1000 / 0,1 / 3000 / 150). Nodes außerhalb des Sichtbereichs sind nicht im DOM; selektierte, fokussierte, gezogene und gepinnte Nodes bleiben gemountet. `false` stellt das Verhalten vor 0.2.0 her, siehe [Performance](performance.md) |
| `estimatedNodeSize` | Schätzgröße `{ width, height }` (oder Funktion je Node) für Nodes ohne Messung und ohne `width/height`; Default 150×40 |

## Datenmodell

```ts
FlowNode { id, type, position: {x, y}, data, width?, height?, selected?, draggable?, deletable?, connectable?, zIndex? }
FlowEdge { id, source, sourceHandle, target, targetHandle, type?, label?, animated?, markerEnd?, data?, reconnectable? }
FlowJSON { version: 1, nodes, edges, viewport }
HandleDef { id, kind: 'source' | 'target', side: 'top' | 'right' | 'bottom' | 'left', dataType?, label?, maxConnections? }
```

`data` ist ein beliebiges, JSON-serialisierbares Nutzdatenobjekt. `markerEnd` ist `'arrow'`, `'arrow-closed'` oder
`'none'`. Edges verbinden immer ein `source`-Handle mit einem `target`-Handle. `reconnectable: false` verbietet das
Umhängen der Enden per Bedienung ([Edge umhängen](#edge-umhängen)); `updateEdge` per API ist nicht betroffen.

Eigene Edge-Types: `edgeTypes: { name: { path(p, ctx?) } }` liefert `{ d, labelX, labelY }`. Das optionale `ctx`
(`RoutingContext`, seit Etappe 3) bietet `obstacles(rect)` (Nodes, deren Rechteck `rect` schneidet, als `{ id, rect }`)
und `nodeRect(id)`; Edge-Types ohne Routing ignorieren es. Node-Typen dürfen `exportSVG(node, api)` für den
Vektor-Export liefern (Plugin `export`, folgt; `api`: `el(tag, attrs, ...children)`, `text(x, y, content, attrs?)`,
`token(name)`, `rect`).

Eigener Inhalt am Labelpunkt (Etappe 8, FL-104): `EdgeType.label` mit `render(edge, el, ctx)`, `update?`, `destroy?`
und `exportSVG?(edge, api)`, aufgebaut wie ein Node-Typ. Den Pfad eines eingebauten Typs liefert `edgePath(name)`:
`edgeTypes: { cond: { ...edgePath('smoothstep'), label: condLabel } }`. `el` ist das `.flowit-edge-label` mit Klasse
`is-custom` (ohne Rahmen und Polster) und ist sichtbar, sobald die Edge einen Pfad hat, auch ohne `edge.label`. `ctx`
liefert `flow`, `readonly` und `selected`; `update` läuft bei Änderungen an `label`, `data`, `animated`, `markerEnd`,
Auswahl und Nur-Lese-Modus (fehlt es: leeren und `render` erneut). Zeigerereignisse bekommen nur Elemente mit
`flowit-edge-label-interactive`; sie starten weder Pan noch Auswahl, und die Tastenkürzel (Entf, Enter) greifen nicht,
solange sie den Fokus haben. Alles andere lässt Klicks zur Edge durch. Status-Klassen und Decorators landen wie bisher
am Label. `exportSVG` zeichnet relativ zum Labelpunkt; ohne den Hook exportiert `export` den Text aus `edge.label`.
Demo: `examples/edge-labels`.

### Floating Edges (Netzwerke)

Für Netzwerke („wer spricht mit wem“: Personen und Agenten, Nachrichten in beide Richtungen, viele Kanten zwischen
denselben Nodes) gibt es Kanten, deren Enden die Nodes sind und nicht die Handles (FL-109). Seit 0.11.0 stecken die Typen
im Plugin `floating-edges` (eigene Datei, gut 1 kB, FL-113): `floatingEdges()` registriert `floating` und `floating-curved`;
`floatingEdge(opts)`, `floatingPath`, `borderPoint` sind seine Exporte (IIFE: `Flowit.plugins.floatingEdges.*`). Ohne das
Plugin fällt `type: 'floating'` auf `bezier` zurück. Den Vertrag (`EdgeType.floating`) und `parallelInfo` liefert der Kern.

| Typ | Verlauf |
|---|---|
| `floating` | gerade von Rand zu Rand auf der Linie zwischen den Node-Mitten; parallele Kanten werden Bögen |
| `floating-curved` | immer leicht gebogen (`curvature: 0.12`); jede Richtung liegt auf ihrer linken Seite |
| `floatingEdge(opts)` | eigene Variante: `curvature` (Grundbogen relativ zur Länge, Default 0), `spread` (Abstand paralleler Kanten in px, Default 28), `gap` (Abstand vom Rand in px, Default 2) |

```js
const { floatingEdges, floatingEdge } = Flowit.plugins.floatingEdges; // ESM: import { floatingEdges, floatingEdge } from '@mind-vm/flowit'
const flow = createFlow(el, {
  plugins: [floatingEdges()],             // registriert floating und floating-curved
  defaultEdgeType: 'floating',            // oder je Kante type: 'floating'
  edgeTypes: { talk: floatingEdge({ curvature: 0.15, spread: 32 }) },
  edges: [
    { id: 'm1', source: 'anna', sourceHandle: 'out', target: 'ben', targetHandle: 'in', markerEnd: 'arrow-closed' },
    { id: 'm2', source: 'ben', sourceHandle: 'out', target: 'anna', targetHandle: 'in', markerEnd: 'arrow-closed' },
  ],
});
```

- **Handles egal:** Die Kante nennt weiter `sourceHandle`/`targetHandle` (Schema), ihre Lage zählt nicht, und sie muss
  nicht gemessen sein. Ziehen eines Nodes zieht die Kante mit; der Pfeil (`markerEnd`) sitzt am Rand des Ziels, der
  Labelpunkt in der Mitte der Kurve.
- **Parallele Kanten:** Alle Kanten zwischen demselben Paar (beide Richtungen, verborgene ausgenommen) bekommen je eine
  Spur, geordnet nach Edge-ID, und liegen nicht aufeinander. Eine Kante auf sich selbst wird eine Schleife oben rechts.
- **Vertrag:** Ein Edge-Type mit `floating: true` bekommt in `path(p, ctx)` zusätzlich `p.sourceRect`, `p.targetRect`
  (Rechtecke der sichtbaren Endpunkt-Nodes, bei eingeklapptem Rahmen der Rahmen) und
  `p.parallel = { index, count, lane, same, sameCount }`; `sourceX/Y` und `targetX/Y` sind die Mitten. Jeder Pfad
  bekommt außerdem `p.source` und `p.target` (Node-IDs). Pure Helfer: `floatingPath(p, opts)`,
  `borderPoint(rect, dir, gap)`, `parallelInfo(id, source, target, edges)`.
- **Export** (SVG/PNG) zeichnet dieselben Pfade. Neue Verbindungen zieht man weiter von Handles; eine Floating Edge hat
  keine Griffe zum Umhängen (ihre Enden sind Nodes), ein Ende ändert `updateEdge(id, { target, targetHandle })`.
- **Culling:** Die Edge-Rechtecke im Index haben 40 px Rand; sehr weite Bögen können bei aktivem Culling am Bildrand
  früher verschwinden.

Layout für solche Graphen: `layout({ algorithm: 'force' | 'circular', algorithms: networkLayout() })` (Plugin `network-layout`), siehe [layout.md](layout.md#netzwerke-force-und-circular).
Demo: `examples/network`.

## Flow-Instanz

Lesen: `getNodes()`, `getNode(id)`, `getEdges()`, `getEdge(id)`, `getViewport()`, `getSelection()`.

Schreiben: `addNodes`, `updateNode(id, patch)`, `updateNodeData(id, patch)` (flacher Merge in `data`),
`removeNodes(ids)` (samt angrenzender Edges), `addEdges`, `updateEdge`, `removeEdges`,
`applyChanges(changes, origin?)`, `setSelection({ nodes, edges })`, `setReadonly(on)`.

Umhängen (Reconnect, seit Etappe 3): `updateEdge(id, { target, targetHandle })`, ebenso `source`/`sourceHandle`. Die Edge
behält ID, `data`, Label, Auswahl und Status; der Change ist ein `edge.update` mit `prev`, Undo also ein Schritt. Neue
Endpunkte prüft der Store wie beim Verbinden (Node und Handle vorhanden, Richtung, kein Self-Loop, `connectable`, keine
Dublette, `maxConnections`, Validatoren, `isValidConnection`, Blueprint-Pin-Typen); ungültige werden mit einer Warnung
in der Konsole verworfen. Undo (`history`) und `remote` werden nicht erneut geprüft.

### Edge umhängen

Seit Etappe 3 (P39, FL-62) hat die einzige ausgewählte Edge an beiden Enden Griffe (`.flowit-reconnect-grip` im
Overlay, unabhängig vom Culling). Einen Griff auf ein anderes Handle ziehen hängt dieses Ende um; das andere Ende bleibt.
Treffer und Vorschau wie beim Verbinden (Handle unter dem Zeiger, sonst nächstes passendes im Fangradius
`connectionRadius`), dieselben Regeln (`isValidConnection`, Validatoren, `maxConnections`, Blueprint-Pin-Typen, Reroute
als Ziel). Ergebnis:

- gültiges Handle: `reconnect`, dann **ein** ChangeSet (`origin: 'user'`) mit `edge.update` der Endpunkte; mit
  `replaceOnMax` stehen die nötigen `edge.remove` davor. ID, `data`, Label, Auswahl und Status bleiben, Undo ist ein Schritt.
- ungültiges Handle: `connectreject` wie beim Verbinden, die Edge bleibt.
- ins Leere: nach `reconnectToEmpty` (`'cancel'`, `'delete'`, `'palette'`).
- Esc bricht ab.

Danach immer `reconnectend` mit `result` (`'reconnected'`, `'cancelled'`, `'deleted'`, `'palette'`). Keine Griffe bei
`readonly`, `edgesReconnectable: false` oder `reconnectable: false` an der Edge. Die Griffe haben wie Handles eine
Trefferfläche für Touch (28 px); bei kurzen Edges reicht sie je Griff nur bis zur Mitte zwischen beiden Griffen
(mindestens der Punkt), und liegen die Punkte übereinander, gewinnt der näher am Zeiger liegende. So bleiben beide Enden
greifbar. Styles: `.flowit-reconnect-dot` (Tokens `--flowit-handle-bg`, `--flowit-accent`);
die umgehängte Edge trägt während der Geste `is-reconnecting`.

Viewport: `setViewport(v, { duration })`, `zoomIn()`, `zoomOut()`, `zoomTo(z)`, `fitView(opts)`,
`ensureVisible(id, { focus, padding, duration })` (pannt minimal, bis der Node sichtbar ist; mountet ihn bei Culling),
`screenToFlow(p)` und `flowToScreen(p)` (Koordinaten relativ zum Container).

`screenToFlow` ist die Grundlage für Drag & Drop von außen: in `examples/full/` zieht man Bausteine aus
einer Palette auf die Fläche und rechnet `clientX/Y` minus `container.getBoundingClientRect()` damit um.

Serialisierung: `toJSON()` und `fromJSON(json)`. `fromJSON` lehnt andere Versionen als `1` ab; Edges auf fehlende
Nodes oder Handles werden verworfen und gemeldet.

Lebenszyklus: `use(plugin)` (liefert die Deinstallation), `registerNodeType(name, type)`,
`registerEdgeType(name, type)` (seit Etappe 3, für Plugins wie [`routing`](routing.md); ersetzt einen vorhandenen Typ,
vorhandene Edges dieses Typs und Edges über `defaultEdgeType` zeichnen sofort neu), `on(name, cb)` (liefert die
Abmeldung), `off`, `destroy()`.

## Node-Typen

```js
createFlow(el, {
  nodeTypes: {
    task: {
      handles: [
        { id: 'in', kind: 'target', side: 'left' },
        { id: 'out', kind: 'source', side: 'right' },
      ],
      render(node, el, ctx) {
        el.append(h('div', { class: 'flowit-node-title' }, node.data.label));
      },
      update(node, el) {
        el.querySelector('.flowit-node-title').textContent = node.data.label;
      },
    },
  },
});
```

`render` läuft einmal, `update` bei jeder `data`-Änderung (fehlt sie, wird das Element geleert und `render`
erneut aufgerufen), `destroy` vor dem Entfernen. `ctx.setData(patch)` ändert `data` als Change mit Origin `user`;
`ctx.handle(id)` liefert das Handle-Element, wenn man es selbst platzieren will. Formularelemente und Elemente
mit `.nodrag` starten keinen Drag, `.nopan` verhindert Pan, `.nowheel` Zoom. `h(tag, attrs, ...kinder)` und
`svg(...)` bauen DOM ohne `innerHTML` ([Sicherheit](security.md)).

## Changes

Jede Änderung am Dokument ist ein serialisierbares Change-Objekt mit dem alten Wert (`prev`):

```ts
{ type: 'node.add', node } | { type: 'node.remove', id, prev }
| { type: 'node.update', id, patch, prev } | { type: 'edge.add', edge }
| { type: 'edge.remove', id, prev } | { type: 'edge.update', id, patch, prev }
```

Ein `ChangeSet` bündelt zusammengehörige Changes: `{ changes, origin, transient }`. `origin` ist `'user'`, `'api'`,
`'remote'` oder `'history'`. Während eines Drags kommen Sets mit `transient: true` (jedes Frame), am Ende ein
nicht-transientes Set mit dem Gesamt-Delta. Persistenz und Undo hören nur auf nicht-transiente Sets.
Selektion, Viewport und Messwerte sind lokaler Zustand und keine Changes.

```js
flow.on('changes', ({ changes, origin, transient }) => {
  if (!transient && origin === 'user') save(flow.toJSON());
});
flow.applyChanges([{ type: 'node.remove', id: 'a', prev: flow.getNode('a') }], 'api');
```

## Events

`flow.on(name, callback)`; Namen klein und ohne Präfix:

| Name | Nutzlast |
|---|---|
| `changes` | `ChangeSet`, nach dem Anwenden |
| `connectstart`, `connectend`, `connect` | `HandleRef`; `{ connection \| null, from?, position?, event? }` (`position` = Loslass-Punkt in Flow-Koordinaten); `Connection` (gültig, vor `edge.add`) |
| `nodeclick`, `nodedblclick` | `{ node, event }` |
| `nodedragstart`, `nodedrag`, `nodedragstop` | `{ nodes, event }` |
| `edgeclick` | `{ edge, event }` |
| `edgedblclick` | `{ edge, position, event }` |
| `paneclick` | `{ position, event }` |
| `contextmenu` | `{ target: 'node' \| 'edge' \| 'pane', id?, position, event }` |
| `selectionchange` | `{ nodes, edges }` |
| `viewportchange`, `viewportchangeend` | `Viewport` |
| `init`, `destroy` | die Flow-Instanz |
| `rendered` | `{ mounted, total }`: Mount-Warteschlange leer (ohne Culling einmal direkt nach `createFlow`) |

Neu in 0.2.0: `nodemouseenter/leave`, `edgemouseenter/leave`, `nodeadd/remove/update`, `edgeadd/remove/update`,
`connectreject`, `beforedelete` (abbrechbar, auch async), `drop`, `panedblclick`, `ready`. Vollständige Referenz mit
Payload, transient/abbrechbar und Beispielen für JS, Web Component und htmx: [events.md](events.md).
`flow.deleteSelection()` löscht die Selektion mit `beforedelete`-Rückfrage (`Promise<boolean>`); Optionen
`onBeforeDelete` und `acceptDrop`.

Die Web Component spiegelt jedes Event als `CustomEvent('flowit:<name>', { detail, bubbles: true })`.

Plugin `status` (additiv, nur mit installiertem Plugin): `statuschange` und `statusclick`, siehe [status.md](status.md).

Umhängen (seit Etappe 3, P39): `reconnectstart` `{ edge, end }` (`end` = gezogenes Ende), `reconnect`
`{ edge, prev, next }` (gültig, vor dem `edge.update`), `reconnectend` `{ edge, end, result }`, siehe
[Edge umhängen](#edge-umhängen).

Plugin `subflows` (P42): `subflowenter` `{ flowId, path }` nach dem Öffnen eines Unter-Flows, `subflowleave`
`{ flowId, path }` je verlassener Ebene (`path` = Pfad danach), `subflowerror` `{ code, flowId, error? }` (`save`,
`resolve`, `cycle`; ab P45a), siehe [Unter-Flows](subflows.md).

Plugin `runner` (P43, in `FlowEventMap` ab P45a): `runmessage` (jede gültige `RunMessage`) und `runstatechange`
`{ state, prev, runId }`, siehe [Ausführung](runner.md).

## Tastatur

Mit Fokus im Editor: Pfeiltasten verschieben die Auswahl (mit Shift in größeren Schritten), Entf/Rück löscht,
Enter/Leertaste wählt den fokussierten Node (mit Shift: umschalten), Esc hebt die Auswahl auf oder bricht eine
Verbindung ab. Ist genau eine Edge ausgewählt, greift <kbd>R</kbd> ihr Ziel-Ende und <kbd>Shift</kbd>+<kbd>R</kbd> ihr
Quell-Ende; Pfeiltasten und Tab/Shift+Tab wählen das nächste bzw. vorige gültige Handle (nach Abstand, angesagt als
„Node n von N: Titel, Handle“, der Node wird ins Bild geholt), Enter hängt um, Esc bricht ab. Mit den Plugins kommen Strg+C/X/V/D (`clipboard`) und Strg+Z, Strg+Shift+Z, Strg+Y (`history`)
dazu. Eigene Tasten: `ctx.keymap.register('Mod+k', handler)` in einem Plugin ([Plugins](plugins.md)).

## Texte und Sprache

Alle Texte der Oberfläche (Controls, Kontextmenü, MiniMap, Ansagen für Screenreader, Gründe bei abgelehnten
Verbindungen, Blueprint-Hinweise) gibt es auf Englisch (Default) und Deutsch. Gewählt wird nach `locale`, sonst nach
`lang` des nächsten Vorfahren des Containers (`<html lang="de">`), sonst Englisch; andere Sprachen fallen auf
Englisch zurück. Einzelne Texte lassen sich per `messages` ersetzen:

```js
createFlow(el, { locale: 'de', messages: { 'controls.zoomIn': 'Näher ran' } });
```

Schlüssel: `editor`, `selected`, `conn.*`, `live.*` (Core), `controls.*`, `menu.*` (Kontextmenü), `minimap.label`,
`toolbar.label`, `history.*`, `clipboard.*`, `bp.*` (Blueprint). Platzhalter `{n}`, `{items}` usw.; `eins|viele`
wählt die Mehrzahl nach `{n}`. Die Plugin-Optionen `labels` (controls) und `label` (minimap, nodeToolbar) gehen
vor `messages`. Die Texte der Plugins liegen im jeweiligen Plugin-Bundle, der Core trägt nur seine eigenen
(FL-29, FL-30).

## Web Component `<flowit-editor>`

Light DOM, damit Tabler-Styles greifen. Attribute:

| Attribut | Bedeutung |
|---|---|
| `min-zoom`, `max-zoom`, `snap-grid` | wie die Optionen; `snap-grid` als `"20"`, `"20 10"` oder `"off"` |
| `translate-extent` | `content` oder `"x0 y0 x1 y1"` (Option `translateExtent`) |
| `background` | `dots` / `lines` / `cross` |
| `readonly`, `fit-view` | Flags |
| `blueprint` | Blueprint-Modus; Pin-Typen in einem Script mit `data-pin-types`, weitere Optionen (`palette`, `quickAddKey`, `allowCycles`, `reroute`) unter `blueprint` in `data-plugin-options` |
| `replace-on-max` | Ziehen auf ein belegtes Handle mit `maxConnections: 1` ersetzt die alte Edge (Option `replaceOnMax`; mit `blueprint` ohnehin an, `replace-on-max="false"` schaltet ab) |
| `reconnect-to-empty` | `cancel` (Default), `delete` oder `palette`: Umhängen ins Leere (Option `reconnectToEmpty`) |
| `plugins` | Plugins als Liste: `controls minimap lod box-select helper-lines history clipboard context-menu node-resizer status layout routing export subflows runner engine`. `runner` bringt `status` mit und beim Transport `local` auch `engine`. Unbekannte Tokens und nicht geladene Plugins melden `flowit:error` |
| `default-edge-type` | Edge-Typ für Edges ohne `type` (Option `defaultEdgeType`), z. B. `orthogonal` mit dem Token `routing` oder `smoothstep` |
| `height` | CSS-Länge (`480px`, `60vh`, `calc(100vh - 8rem)`); setzt `--flowit-wc-height` per CSSOM, also ohne `style=` und damit auch unter strikter CSP. Default 400px. Ungültige Werte melden `flowit:error` |
| `name` | Feldname des versteckten `<input>` mit dem aktuellen FlowJSON |
| `aria-label` | Beschriftung des Editors |

Die Sprache folgt `lang` des Elements oder des nächsten Vorfahren (Default Englisch, siehe oben). Das
Startdokument steht als `<script type="application/json">` im Element, die Pin-Typen als Script mit
`data-pin-types`, Plugin-Optionen (nach Token) als Script mit `data-plugin-options`:

```html
<flowit-editor name="flow" plugins="controls minimap history clipboard context-menu" height="480px">
  <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
  <script type="application/json" data-plugin-options>{ "minimap": { "position": "top-right" } }</script>
</flowit-editor>
```

`context-menu` ohne eigene Einträge zeigt Standard-Einträge: Löschen, Alles auswählen, Einpassen und (mit
`clipboard` im selben Attribut) Kopieren, Ausschneiden, Einfügen, Duplizieren. Eigene Einträge per Option `items`
gibt es nur über JavaScript; ebenso `node-toolbar` und eigene Node-Typen.

Der Aufbau erfolgt erst, wenn das Dokument geparst ist (`DOMContentLoaded`) und `window.Flowit` gesetzt ist.
Empfohlen ist `<script defer src="flowit.iife.js">` im `<head>` (lädt parallel, das Element steht beim Ausführen
schon im DOM). Ebenso gehen das Script im `<head>` ohne `defer`, am Ende des `<body>` und dynamisch nachgeladen;
im ESM ruft man `defineFlowitEditor()` selbst auf. Ohne ESM-Bundle (IIFE) kommen die Plugins aus
`Flowit.plugins`; im ESM übergibt man sie mit `defineFlowitEditor({ plugins: { controls, minimap } })`
(Tokens in kebab-case oder camelCase).

Der aktuelle Stand steckt als FlowJSON im versteckten `<input name>`, sodass der Editor in einem `<form>`
mitgesendet wird. Properties: `value` (FlowJSON oder String, lesen und setzen), `flow` (die Instanz), `nodeTypes`,
`messages` (eigene Texte, baut neu auf), `readonly`. Mit dem Token `status` stehen dessen Methoden am Element
([status.md](status.md)), mit `export` `toSVG(opts)`, `toSVGString(opts)`, `toPNG(opts)` und `download(name, opts)`
([export.md](export.md)).

Mit `subflows` ([subflows.md](subflows.md#als-web-component)): Property `subflowResolver` (`{ resolve, save?, title? }`,
Funktionen, daher per JS; wird erst beim Öffnen gelesen), Methoden `enterSubflow(flowId, title?)`,
`leaveSubflow(levels?)`, `subflowPath()`. `value` und das versteckte Feld enthalten auch in einem Unter-Flow das
Start-Dokument; `value` setzen sichert in einem Unter-Flow die Ebene per `save`, wechselt zur Wurzel und lädt dort. Mit `runner` ([runner.md](runner.md#als-web-component)): Property `engineNodeTypes` (Node-Typen der
Referenz-Engine für den Transport `local`, bei jedem Lauf gelesen), Methoden `run(inputs?)`, `step(inputs?)`, `stop()`,
`runState` (`idle`/`running`/`paused`), `runOutputs` (Ausgaben der Start-Ebene) und `outputsAt(path)` (Ausgaben einer
Ebene, `path` = IDs der Subflow-Nodes wie im Laufprotokoll, z. B. `['s']`). Gegen einen Server (Go-Engine per SSE) reicht JSON in `data-plugin-options`,
auch für Stopp und Einzelschritt: `{ "runner": { "transport": "sse", "url": "/runs/stream", "startUrl": "/runs/", "controlUrl": "/runs/{runId}/{cmd}" } }`. Ohne das Plugin liefern die Methoden `false`/`[]`/`'idle'`/`{}`, `run()` und
`step()` lehnen ab.

**Events.** Jedes Flow-Event kommt als `flowit:<name>`. Zusätzlich feuert das Element ein natives
`change` (`CustomEvent`, `detail` = `ChangeSet`, `bubbles: true`) nach jeder **nicht-transienten** Änderung, also
nicht während eines Drags oder Resizes, sondern erst danach. Das hidden-Feld ist dann schon aktuell. Damit
funktioniert htmx ohne eval-Filter: `<form hx-post="/save" hx-trigger="change"><flowit-editor name="flow">…</flowit-editor></form>`.
Fehler (ungültiges JSON, unbekanntes Plugin, falsche `height`) kommen als `flowit:error`.

Siehe `examples/web-component/` und [templ.md](templ.md).

## Geometrie-Helfer

Rein funktional und ohne DOM: `screenToFlow`, `flowToScreen`, `zoomAt`, `clampZoom`, `panBy`, `nodesBounds`,
`fitViewport`, `snapPoint`, `snapToGrid`, `bezierPath`, `straightPath`, `stepPath`, `smoothStepPath`,
`parallelInfo` (`floatingPath`, `borderPoint`: Plugin `floating-edges`),
`rectFrom`, `rectContains`, `rectsIntersect`.
