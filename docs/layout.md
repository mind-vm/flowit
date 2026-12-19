# Auto-Layout

Flowit ordnet Graphen automatisch an: in vier Richtungen, mit Hinweisen je Node, mit Vorrang für den Exec-Pfad bei
Blueprint und mit Kommentar-Rahmen, die um ihren Inhalt neu gezogen werden. Es gibt zwei Wege zum selben Ergebnis:

- **Plugin `layout`** ordnet den Graphen im Editor an (`flow.layout(opts)`): ein ChangeSet, also ein Undo-Schritt.
- **Builder `graph()`** ordnet Nodes ohne `position` beim Erzeugen des Dokuments an (siehe [format.md](format.md)).

Beide nutzen dasselbe pure Modul (`src/layout/layered.ts`, ohne DOM und Store; als `Flowit.layoutGraph` und
`Flowit.layoutLayered` auch direkt aufrufbar). Demo: `examples/layout/`.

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

`flow.layout` gibt es nur, solange das Plugin installiert ist (additive Methode, im Core nur als optionaler Typ). Optionen
des Aufrufs (überschreiben die des Plugins):

| Option | Bedeutung |
|---|---|
| `direction` | `'LR' \| 'RL' \| 'TB' \| 'BT'` |
| `spacing` | `{ gapX, gapY, framePadding, frameHeader }` |
| `animate` | Positionen über ca. 250 ms interpolieren (transiente Changes), am Ende ein Set mit dem Gesamtdelta. `prefers-reduced-motion` schaltet es ab. Default `false` |
| `selectionOnly` | nur selektierte Nodes anordnen (ein selektierter Rahmen nimmt seinen Inhalt mit); alle anderen gelten als `fixed` |
| `fitView` | danach `fitView` (`true` oder `FitViewOptions`) |

Das Ergebnis ist `{ changed, warnings }`. Ohne Animation sind die Positionen gesetzt, sobald der Aufruf zurückkehrt.
Plugin-Optionen: `direction`, `spacing`, `animate`, `fitView`, `duration` (250), `shortcut` (`'Mod+Shift+l'`, `false` = aus),
`allowReadonly` (Default `false`; an der Web Component als `{"layout":{"allowReadonly":true}}` in `data-plugin-options`).

Bedienung:

- **Tastenkürzel** `Strg/Cmd+Shift+L` ordnet alles an.
- **Button „Anordnen“** im Controls-Plugin: `controls({ showLayout: true })` (oder mit `flow.layout`-Optionen).
- **Kontextmenü** (Plugin `context-menu`, wenn `layout` aktiv ist): „Anordnen“ auf der Fläche, „Auswahl anordnen“ am Node
  bei mehr als einem selektierten Node.
- **Web Component:** `<flowit-editor plugins="controls layout" layout-direction="TB">`; der Button über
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

Ein Rahmen (Plugin `comment`) gilt als Behälter: Welche Nodes darin liegen, ergibt sich aus der Geometrie (ganz im Rahmen,
innerster Rahmen gewinnt, auch Rahmen in Rahmen). Das Layout ordnet zuerst den Inhalt jedes Rahmens an, behandelt den Rahmen
dann als einen großen Node und passt ihn nach dem Layout an seinen Inhalt an (Bounding-Box plus `framePadding`, oben
zusätzlich `frameHeader`). Rahmen überlappen sich so nicht, und ihr Inhalt bleibt zusammen. Positionen und Größen der
Rahmen stehen im selben ChangeSet; Undo stellt beides her. Reroute-Knoten sind kleine Nodes und werden wie solche angeordnet.

![Rahmen](screenshots/p33/layout-frames-light.png)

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
- **Kein elkjs.** Das Layout ist ein kleines, geschichtetes Verfahren (längster Pfad, Barycenter, gewichtete Isotonie),
  bewusst ohne Abhängigkeit. Ein Adapter für elkjs (eigene Ebenen-Algorithmen, Ports, Routing) ist als späteres,
  optionales Plugin vorgesehen und nicht Teil von 0.2.0.
- `fixed`-Nodes nehmen nicht an den Ebenen teil; Kanten von und zu ihnen beeinflussen das Layout nicht. Mit
  `selectionOnly` zählen alle nicht selektierten Nodes als `fixed`, auch Kanten zu ihnen werden ignoriert.
- Selektierte Nodes in einem nicht selektierten Rahmen werden nicht bewegt (der Rahmen ist fix); Rahmen mit auswählen.
- `first`/`last` gelten zuletzt: `last` ist die letzte Ebene der übrigen Nodes; Nachfolger eines `last`-Nodes rücken
  nicht nach.
- Große Graphen: das Layout ist linear bis quadratisch je Ebene; bei mehr als einigen tausend Nodes sollte es nicht bei
  jeder Änderung laufen.
