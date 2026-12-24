# Auto-Layout

Flowit ordnet Graphen automatisch an: in vier Richtungen, mit Hinweisen je Node, mit Vorrang für den Exec-Pfad bei
Blueprint und mit Kommentar-Rahmen, die um ihren Inhalt neu gezogen werden. Es gibt zwei Wege zum selben Ergebnis:

- **Plugin `layout`** ordnet den Graphen im Editor an (`flow.layout(opts)`): ein ChangeSet, also ein Undo-Schritt.
- **Builder `graph()`** ordnet Nodes ohne `position` beim Erzeugen des Dokuments an (siehe [format.md](format.md)).

Beide nutzen dasselbe pure Modul (`src/layout/layered.ts`, ohne DOM und Store; als `Flowit.layoutGraph` und
`Flowit.layoutLayered` auch direkt aufrufbar). Für Netzwerke ohne Richtung gibt es `algorithm: 'force' | 'circular'` aus dem Plugin `network-layout`
(`src/layout/network.ts`, siehe [Netzwerke](#netzwerke-force-und-circular)). Demos: `examples/layout/`,
`examples/network/`.

## Richtungen

`direction` bestimmt, wohin die Ebenen laufen.

| Wert | Ebenen laufen | Nodes einer Ebene stehen |
|---|---|---|
| `LR` (Default) | von links nach rechts | untereinander |
| `RL` | von rechts nach links | untereinander |
| `TB` | von oben nach unten | nebeneinander |
| `BT` | von unten nach oben | nebeneinander |

![LR](screenshots/p33/layout-lr-light.png)
![TB](screenshots/p33/layout-tb-light.png)

Abstände (`spacing`): `gapX` horizontal, `gapY` vertikal (Defaults: 80 zwischen Ebenen und 40 zwischen Nodes, je nach
Richtung auf der passenden Achse); `framePadding` (24) und `frameHeader` (36) für Kommentar-Rahmen.

## Das Plugin

```js
const flow = createFlow(el, { plugins: [plugins.layout.layout({ direction: 'LR' })] });

await flow.layout();                                   // alles, ein Undo-Schritt
await flow.layout({ direction: 'TB', animate: true, fitView: true });
await flow.layout({ selectionOnly: true });            // nur die Auswahl, der Rest bleibt stehen
```

`flow.layout` gibt es nur, solange das Plugin installiert ist (additive Methode, im Core nur als optionaler Typ; mit dem
Plugin passt der Typ `FlowWithLayout` aus `plugins/layout`, wie `FlowWithStatus` und `FlowWithExport`). Optionen
des Aufrufs (überschreiben die des Plugins):

| Option | Bedeutung |
|---|---|
| `algorithm` | `'layered'` (Default) oder ein Name aus `algorithms`, z. B. `'force'`/`'circular'`, siehe [Netzwerke](#netzwerke-force-und-circular) |
| `algorithms` | weitere Verfahren nach Name, z. B. `networkLayout()` (ergänzt die Plugin-Option) |
| `network` | `{ edgeLength, gap, frameGap, iterations, seed, frameLayout, compactFrames }` für `force`/`circular` |
| `direction` | `'LR' \| 'RL' \| 'TB' \| 'BT'` |
| `frameFlow` | eigene Richtung der Wurzelebene (Rahmen und lose Nodes), Default `direction`; siehe [Abschnitte als Rahmen](#abschnitte-als-rahmen-parentid-frameflow) |
| `spacing` | `{ gapX, gapY, framePadding, frameHeader }` |
| `animate` | Positionen über ca. 250 ms interpolieren (transiente Changes), am Ende ein Set mit dem Gesamtdelta. `prefers-reduced-motion` schaltet es ab. Default `false` |
| `selectionOnly` | nur selektierte Nodes anordnen (ein selektierter Rahmen nimmt seinen Inhalt mit); alle anderen gelten als `fixed` |
| `fitView` | danach `fitView` (`true` oder `FitViewOptions`) |

Das Ergebnis ist `{ changed, warnings }`. Ohne Animation sind die Positionen gesetzt, sobald der Aufruf zurückkehrt.
Plugin-Optionen: `algorithm`, `algorithms`, `network`, `direction`, `frameFlow`, `spacing`, `animate`, `fitView`, `duration` (250), `shortcut` (`'Mod+Shift+l'`, `false` = aus),
`allowReadonly` (Default `false`; an der Web Component als `{"layout":{"allowReadonly":true}}` in `data-plugin-options`).

Bedienung:

- **Tastenkürzel** `Strg/Cmd+Shift+L` ordnet alles an.
- **Button „Anordnen“** im Controls-Plugin: `controls({ showLayout: true })` (oder mit `flow.layout`-Optionen).
- **Kontextmenü** (Plugin `context-menu`, wenn `layout` aktiv ist): „Anordnen“ auf der Fläche, „Auswahl anordnen“ am Node
  bei mehr als einem selektierten Node.
- **Web Component:** `<flowit-editor plugins="controls layout" layout-direction="TB">` bzw. `layout-algorithm="force"` (dann mit Token `network-layout`: `plugins="layout network-layout"`); der Button über
  `<script type="application/json" data-plugin-options>{"controls":{"showLayout":true}}</script>`.

Schreibgeschützte Editoren (`readonly`) werden nicht angeordnet: `flow.layout()` liefert dann `changed: 0` und die
Warnung `{ code: 'readonly', id: '', message: 'flow is readonly; use layout({ allowReadonly: true })' }`. Mit
`layout({ allowReadonly: true })` ordnet `flow.layout()` aus Code auch im Nur-Lese-Modus an (ein ChangeSet wie sonst),
etwa für eine Ansicht, deren Dokument ohne Positionen kommt. Tastenkürzel, Controls-Button und Kontextmenü bleiben
gesperrt.

## Hinweise je Node (`node.layout`)

Optional, im FlowJSON gespeichert, im [Schema](../schema/flowit.schema.json) und in `validate` (Codes `layout-hint`,
`layout-ref`) enthalten. Der **Parent** eines Nodes ist die Quelle seiner ersten eingehenden Edge; bei Blueprint hat
eine Exec-Edge Vorrang.

```json
{ "id": "notify", "type": "default", "position": { "x": 0, "y": 0 }, "data": { "label": "Notify" },
  "layout": { "place": "below" } }
```

| Hinweis | Wirkung |
|---|---|
| `rank: 'first'` | erste Ebene (wie die kleinste Ebene der übrigen Nodes) |
| `rank: 'last'` | letzte Ebene |
| `rank: n` | feste Ebene n (ab 0); leere Ebenen entfallen, es zählt die Reihenfolge |
| `place: 'before'` | eine Ebene vor dem Parent |
| `place: 'after'` | eine Ebene nach dem Parent |
| `place: 'below'` | gleiche Ebene wie der Parent, direkt darunter (bei TB: daneben) |
| `sameRank: '<id>'` | gleiche Ebene wie der Node `<id>` |
| `fixed: true` | Position bleibt; die anderen werden darum herum gelegt, Überlappungen vermieden |
| `order: n` | Reihenfolge innerhalb der Ebene (0 = zuerst) |

Hinweise überschreiben die Ebene aus den Kanten; Nachfolger rücken mit. Das Ergebnis liegt oben links an der bisherigen
Ecke der angeordneten Nodes (sonst bei 0/0).

### Widersprüche

Widersprüche werden deterministisch aufgelöst und als Warnung in `result.warnings` zurückgegeben
(`{ code, id, message }`):

| Code | Fall | Auflösung |
|---|---|---|
| `conflict` | mehrere Ebenen-Hinweise an einem Node | `rank` vor `sameRank` vor `place`, der Rest entfällt |
| `cycle` | `sameRank`/`place` hängen im Kreis voneinander ab | der zuerst erreichte Hinweis entfällt |
| `unknown-ref` | `sameRank` zeigt auf einen unbekannten Node (oder aus einem anderen Rahmen) | Hinweis entfällt |
| `no-parent` | `place` ohne eingehende Edge | Hinweis entfällt |
| `fixed-ref` | `sameRank` zeigt auf einen `fixed`-Node | Hinweis entfällt |
| `order-duplicate` | gleiche `order` in einer Ebene | der spätere Node rückt dahinter |
| `fixed-overlap` | zwei `fixed`-Nodes überlappen | bleiben, wo sie sind |
| `frame-fixed` | ein Rahmen enthält einen `fixed`-Node | der Rahmen bleibt samt Inhalt fix |
| `readonly` | `flow.layout()` im Nur-Lese-Modus ohne `allowReadonly` | nichts wird bewegt (`changed: 0`) |

Rückkanten und Zyklen im Graphen selbst sind kein Fehler: Rückkanten zählen nicht für die Ebenen.

## Blueprint

- **Exec-Edges haben Vorrang:** Der Exec-Pfad wird möglichst gerade gelegt, die Exec-Pins aufeinanderfolgender Nodes
  stehen auf gleicher Höhe (bei LR/RL). Bei einer Verzweigung geht der erste Exec-Pin gerade
  weiter, die anderen Zweige stehen darunter. Das Plugin nutzt dafür die gemessene Lage des Exec-Pins.
- **Pin-Reihenfolge:** Die Reihenfolge der Nodes innerhalb einer Ebene folgt der Reihenfolge der Pins am Parent
  (True vor False), das mindert Kreuzungen.

![Blueprint](screenshots/p33/layout-blueprint-light.png)

## Kommentar-Rahmen und Reroute

Ein Rahmen (Plugin `comment`) gilt als Behälter: Welche Nodes darin liegen, sagt `parentId` am Node (FL-95, siehe unten),
sonst die Geometrie (ganz im Rahmen, innerster Rahmen gewinnt, auch Rahmen in Rahmen). Das Layout ordnet zuerst den Inhalt jedes Rahmens an, behandelt den Rahmen
dann als einen großen Node und passt ihn nach dem Layout an seinen Inhalt an (Bounding-Box plus `framePadding`, oben
zusätzlich `frameHeader`). Rahmen überlappen sich so nicht, und ihr Inhalt bleibt zusammen. Positionen und Größen der
Rahmen stehen im selben ChangeSet; Undo stellt beides her. Reroute-Knoten sind kleine Nodes und werden wie solche angeordnet.

![Rahmen](screenshots/p33/layout-frames-light.png)

### Abschnitte als Rahmen (`parentId`, `frameFlow`)

Kommt ein Dokument ohne Positionen (alle Nodes an `{0,0}`, etwa aus einer Workflow-Engine), ist die Geometrie beliebig:
deckungsgleiche Rahmen, der erste gewinnt. Dann trägt jeder Node `parentId` mit der Id seines `comment`-Rahmens:

- Ein Node mit `parentId` auf einen Rahmen des Dokuments gehört zu diesem Rahmen, egal wo er liegt. Positionen bleiben
  absolut; `parentId` macht nichts relativ und betrifft weder Pfade noch Culling oder Hit-Test.
- Trägt irgendein Node ein `parentId` auf einen Rahmen des Dokuments, gilt **nur noch** `parentId` (Rahmen-Modus des
  Hosts): keine Zuordnung per Geometrie, auch nicht für leere Rahmen (sonst fielen alle Nodes an `{0,0}` hinein). Ohne
  solche `parentId` im Dokument wird wie bisher geometrisch zugeordnet. Der Rahmen-Drag (Plugin `comment`) folgt
  derselben Regel.
- `parentId` auf etwas anderes als einen Rahmen (reserviert für Gruppen) ignoriert das Layout; `validate` meldet
  unbekannte Ziele, Selbstbezug und Kreise als `parent-ref`. Wird ein Node entfernt, löscht derselbe ChangeSet das
  `parentId` der Nodes, die auf ihn zeigen und bleiben (Undo stellt beides her).

`frameFlow` gibt der Wurzelebene eine eigene Richtung; der Inhalt jedes Rahmens (auch innerer Rahmen) läuft weiter in
`direction`. Mit `frameFlow` zählen auf der Wurzelebene nur Exec-Kanten für die Ebenen, damit ein Datendraht zwischen
Abschnitten deren Reihenfolge nicht verschiebt; Nodes ohne Exec-Kante stehen dort in der ersten Ebene. Gibt es auf der
Wurzelebene keine Exec-Kante (etwa nur Standard-Nodes), zählen dort alle Kanten.

```js
const flow = createFlow(el, {
  readonly: true,
  plugins: [
    blueprint({ pinTypes, reroute: false, valuesInReadonly: true }),
    comment(),
    layout({ direction: 'LR', frameFlow: 'TB', allowReadonly: true }),
  ],
  nodes: [
    { id: 'f1', type: 'comment', position: { x: 0, y: 0 }, data: { title: 'Prüfung' } },
    { id: 'a', type: 'blueprint', position: { x: 0, y: 0 }, parentId: 'f1', data: { /* … */ } },
    /* … */
  ],
  edges,
});
await flow.layout(); // Rahmen untereinander, darin der Ablauf von links nach rechts
```

Demo: `examples/workflow-blueprint/frames.html` (Rechnungsfreigabe, ein Rahmen je Abschnitt).

## Netzwerke (`force` und `circular`)

Das Ebenen-Layout passt zu Abläufen. Ein Netzwerk („wer spricht mit wem“: Personen und ihre Agenten, Anfragen und
Antworten in beide Richtungen, Diskussionen im Kreis) hat keine Richtung, die Ebenen bedeuten würde. Dafür gibt es zwei
Verfahren (FL-110), seit 0.11.0 im eigenen Plugin `network-layout` (Datei `plugins/network-layout.iife.js`, gut 4 kB;
FL-113), damit Apps ohne Netzwerke nichts dafür laden. `networkLayout()` liefert `{ force, circular }` für die Option
`algorithms` von `layout(...)`, `flow.layout(...)` und `layoutGraph(...)`. Ohne sie liefert `algorithm: 'force'` bzw.
`'circular'` `changed: 0` und die Warnung `unknown-algorithm`.

| `algorithm` | Verfahren |
|---|---|
| `'force'` | Kräftemodell als Stress-Majorisierung: Jedes Paar soll so weit auseinander stehen wie im Graphen (Kanten-Schritte mal `edgeLength` plus die Größe beider Nodes); nahe Paare zählen stärker. Getrennte Teilgraphen bleiben beieinander. |
| `'circular'` | alle Nodes auf einem Kreis, Bogen je Node nach Größe; Reihenfolge per Tiefensuche ab dem Node mit den meisten Kanten, sodass Nachbarn nebeneinander stehen. Der erste Node steht oben. |

```js
const flow = createFlow(el, {
  readonly: true,
  defaultEdgeType: 'floating',                       // Kanten von Rand zu Rand, siehe api.md
  plugins: [
    floatingEdges(),                                 // Plugin floating-edges
    comment(),
    layout({ algorithm: 'force', algorithms: networkLayout(), allowReadonly: true }), // Plugin network-layout
  ],
  nodes: [
    { id: 'f-anna', type: 'comment', position: { x: 0, y: 0 }, data: { title: 'Anna' } },
    { id: 'anna', type: 'default', position: { x: 0, y: 0 }, parentId: 'f-anna', data: { label: 'Anna' } },
    { id: 'anna-planner', type: 'default', position: { x: 0, y: 0 }, parentId: 'f-anna', data: { label: 'Planner' } },
    /* … */
  ],
  edges,
});
await flow.layout();                                 // force; oder flow.layout({ algorithm: 'circular' })
await flow.layout({ network: { edgeLength: 120, gap: 60, seed: 2 } });
await flow.layout({ network: { frameLayout: 'stack' } });  // Mitglieder jedes Rahmens untereinander
```

- **Größen und Abstände:** Node-Größen zählen (Messung, sonst Schätzung). Danach schiebt ein Durchgang überlappende
  Rechtecke auseinander, bis `gap` (Default 40) frei ist. Auf der Wurzelebene (zwischen Rahmen und losen Nodes) gilt
  stattdessen `frameGap` (Default `gap`): `network: { gap: 24, frameGap: 72 }` hält die Mitglieder eng und die Rahmen
  weit genug auseinander, dass Kantenlabels die Rahmentitel nicht verdecken. Große Rahmen mit Netzwerk im Inneren
  nutzen `gap`. `edgeLength` (Default 80) ist der gewünschte Abstand
  verbundener Nodes.
- **Rahmen als Gruppen:** wie im Ebenen-Layout (Zugehörigkeit per `parentId`, sonst Geometrie). Zuerst wird der Inhalt
  jedes Rahmens angeordnet, der Rahmen passt sich knapp an (`framePadding`, `frameHeader`). Kleine Rahmen (bis
  `compactFrames`, Default 6 Mitglieder) werden dabei ein kompaktes Raster mit `gap` Abstand (Spaltenzahl so, dass es
  möglichst quadratisch wird; zwei breite Nodes stehen untereinander). Die Reihenfolge stellt Mitglieder mit Kanten zum
  selben Element draußen nebeneinander, darin verbundene Mitglieder. Größere Rahmen ordnet das gewählte Verfahren an
  (nur Kanten innerhalb). `network.frameLayout` legt das fest: `'auto'` (Default), `'grid'`, `'stack'` (eine Spalte) oder
  `'network'` (immer das Verfahren, Verhalten von 0.8.0); dann
  stehen die Rahmen als große Nodes auf ihrer Ebene, die Kanten nach außen hochgezogen. Mehrere Kanten zwischen
  demselben Paar ziehen stärker (`force`) bzw. stellen die beiden nebeneinander (`circular`).
- **`fixed`** bleibt stehen; die anderen werden um die fixierten Nodes herum gelegt und weichen ihnen aus. Ein Rahmen
  mit einem fixierten Mitglied bleibt samt Inhalt stehen (`frame-fixed`).
- **Ignoriert:** `direction`, `frameFlow` und die Ebenen-Hinweise (`rank`, `place`, `sameRank`, `order`).
- **Deterministisch:** gleiche Eingabe, gleiche Positionen. `force` startet auf einem Kreis plus kleinem Rauschen aus
  `seed` (Default 1); meist ergibt sich unabhängig davon dasselbe Bild, bei symmetrischen Graphen kann ein anderer
  `seed` es spiegeln oder drehen. Jeder Aufruf startet neu (nicht von den aktuellen Positionen): Eine neue Kante kann
  das Bild deutlich ändern; wer nach jeder Nachricht anordnet, sollte `animate: true` setzen. Ohne fixierte Nodes liegt das Ergebnis
  oben links an der bisherigen Ecke (wie beim Ebenen-Layout).
- **Nur-Lese-Modus, `selectionOnly`, Animation, Undo** wie beim Ebenen-Layout.
- **Größe:** `force` rechnet je Schritt alle Paare (n²; 300 Schritte, ab etwa 450 Nodes automatisch weniger); einige
  hundert Nodes dauern unter 200 ms, 1.000 Nodes etwa eine halbe Sekunde. `circular` ist praktisch sofort fertig.
- **Pure Funktion:** `layoutNetwork(nodes, edges, { algorithm, network, framePadding, frameHeader, anchor })` aus
  `network-layout` (IIFE: `Flowit.plugins.networkLayout.layoutNetwork`; gleiche Ein- und Ausgabe wie `layoutGraph`), oder
  `layoutGraph(..., { algorithm: 'force', algorithms: networkLayout() })`.

### Umstieg von 0.10 auf 0.11

```js
// 0.10
layout({ algorithm: 'circular', allowReadonly: true, network: { edgeLength: 60, gap: 24, frameGap: 72 } });
// 0.11: Verfahren aus dem Plugin network-layout
layout({ algorithm: 'circular', algorithms: networkLayout(), allowReadonly: true, network: { edgeLength: 60, gap: 24, frameGap: 72 } });
// Kanten type: 'floating': floatingEdges() in plugins; floatingEdge aus dem Plugin floating-edges
```

IIFE: `Flowit.plugins.networkLayout.networkLayout()`, `Flowit.plugins.floatingEdges.floatingEdges()`; mit
`flowit.core.iife.js` die Dateien `network-layout` und `floating-edges` nachladen (`Flowit.loadPlugins`). Web Component:
Tokens `network-layout` und `floating-edges` im Attribut `plugins`.

![Netzwerk, force](screenshots/p75/network-force-light.png)
![Netzwerk, circular](screenshots/p75/network-circular-light.png)

## Builder

```js
const doc = graph({ direction: 'TB' })
  .node('a', { label: 'Start' })
  .node('b', { label: 'End', layout: { rank: 'last' } })
  .edge('a', 'b')
  .toJSON();
```

`graph({ direction, spacing })` und `toJSON({ direction })` setzen die Richtung; `node(id, { layout })` und
`blueprint(id, { layout })` nehmen dieselben Hinweise. Im Builder gelten nur Nodes ohne `position` als anzuordnen; ein Node
mit `position` und `layout.fixed` bleibt stehen, die anderen weichen aus.

## Grenzen

- **Kein Edge-Routing.** Es werden nur Nodes gesetzt; Kanten behalten ihre Pfadart und können Nodes kreuzen oder
  überlagern (im Blueprint-Bild läuft die Exec-Kante hinter „Text longer than“ her).
- **Kein elkjs.** Das Ebenen-Layout ist ein kleines, geschichtetes Verfahren (längster Pfad, Barycenter, gewichtete Isotonie),
  bewusst ohne Abhängigkeit. Ein Adapter für elkjs (eigene Ebenen-Algorithmen, Ports, Routing) ist als späteres,
  optionales Plugin vorgesehen und nicht Teil von 0.2.0.
- `fixed`-Nodes nehmen nicht an den Ebenen teil; Kanten von und zu ihnen beeinflussen das Layout nicht. Mit
  `selectionOnly` zählen alle nicht selektierten Nodes als `fixed`, auch Kanten zu ihnen werden ignoriert.
- Der Builder (`graph().toJSON()`) ordnet ohne Rahmen an (er kennt ihre Größe nicht); `parentId` wirkt dort nicht.
- Selektierte Nodes in einem nicht selektierten Rahmen werden nicht bewegt (der Rahmen ist fix); Rahmen mit auswählen.
- `first`/`last` gelten zuletzt: `last` ist die letzte Ebene der übrigen Nodes; Nachfolger eines `last`-Nodes rücken
  nicht nach.
- Große Graphen: das Layout ist linear bis quadratisch je Ebene; bei mehr als einigen tausend Nodes sollte es nicht bei
  jeder Änderung laufen.
