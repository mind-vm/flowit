# Blueprint-Modus

Blueprint ist ein Plugin (`blueprint(options)`): ein Node-Typ `blueprint` mit Exec-Pins (Ablauf) und typisierten
Daten-Pins, dazu Kompatibilitätsprüfung, Farben und Hervorhebung beim Verbinden. Demos: `examples/blueprint/`,
`examples/full/` (Umschalter „Blueprint“).

```js
const { createFlow } = Flowit;
const { blueprint, definePinType } = Flowit.plugins.blueprint;

const pinTypes = [
  definePinType({ id: 'exec', label: 'Ausführung' }),
  definePinType({ id: 'boolean', label: 'Boolean', shape: 'diamond' }),
  definePinType({ id: 'number', label: 'Zahl', accepts: ['boolean'] }),
  definePinType({ id: 'string', label: 'Text', accepts: ['number', 'boolean'] }),
];

const flow = createFlow(el, { plugins: [blueprint({ pinTypes })], replaceOnMax: true, nodes, edges });
```

## Pin-Typen

`{ id, label?, color?, shape?, accepts? }`. `exec` ist reserviert und immer vorhanden. `shape` ist `circle`
(Default), `square`, `diamond` oder `exec` (Chevron). `accepts` nennt die Quelltypen, die dieser Zieltyp per
Umwandlung annimmt (`string` akzeptiert `number`; die Verbindung wird gestrichelt gezeichnet). Die Farbe kommt aus
`color` oder dem CSS-Token `--flowit-pin-<id>` ([Theming](theming.md)); vordefiniert sind `exec`, `any`, `boolean`,
`number`, `int`, `float`, `string`, `object`, `array`, `vector`.

## Regeln

- Exec verbindet nur mit Exec, Daten nie mit Exec.
- Gleicher Typ passt; `any` passt zu jedem Daten-Typ; sonst muss der Zieltyp den Quelltyp in `accepts` führen.
- Daten-Zyklen sind verboten, Exec-Zyklen (Schleifen) erlaubt. Änderbar mit `allowCycles: { data, exec }`.
- Kardinalität (überschreibbar mit `maxConnections` am Pin): Exec-Ausgang 1, Exec-Eingang beliebig,
  Daten-Eingang 1, Daten-Ausgang beliebig. Mit `replaceOnMax: true` ersetzt Ziehen auf einen belegten Eingang
  die alte Edge in einem ChangeSet.
- Beim Ziehen eines Pins leuchten passende Ziele, die übrigen werden abgeblendet; bei einer ungültigen Verbindung
  steht der Grund im Hinweis und wird für Screenreader angesagt.

Die Prüfung steht auch als reine Funktionen bereit: `checkPins(registry, quelle, ziel)`, `needsConversion`,
`wouldCycle`.

## Node-Daten

```js
{
  id: 'llm', type: 'blueprint', position: { x: 900, y: -60 },
  data: {
    title: 'LLM-Aufruf', subtitle: 'Sprachmodell', color: 'purple',   // Header-Farbe: Tabler-Farbname
    pins: [
      { id: 'exec', kind: 'target', side: 'left', dataType: 'exec', label: '' },
      { id: 'prompt', kind: 'target', side: 'left', dataType: 'string', label: 'Prompt' },
      { id: 'then', kind: 'source', side: 'right', dataType: 'exec', label: '' },
      { id: 'answer', kind: 'source', side: 'right', dataType: 'string', label: 'Antwort' },
    ],
    fields: [{ pin: 'prompt', kind: 'text' }],        // text | number | checkbox | select (mit options)
    values: { prompt: 'Fasse zusammen' },              // Inline-Werte unverbundener Daten-Eingänge
  },
}
```

Eingänge stehen links, Ausgänge rechts, Exec-Pins in der ersten Zeile. Ein Inline-Feld verschwindet, sobald der
zugehörige Eingang verbunden ist. Änderungen am Inline-Wert landen als `node.update` in `data.values`.
`icon` nimmt CSS-Klassen eines Icons, etwa `ti ti-bolt` (Tabler Icons, optional).

### Felder mit Ausgangswert und Sperre

Ein Feld kann drei weitere Angaben tragen (ab 0.7.0):

```js
fields: [
  { pin: 'limit', kind: 'number', initial: 10000 },                  // Ausgangswert
  { pin: 'frist', kind: 'text', initial: '2d', readonly: true,       // immer gesperrt …
    hint: 'Nicht änderbar: Die Frist kommt aus der Eingabe.' },      // … mit Grund
],
```

- **`initial`** ist der Ausgangswert. Fehlt `values[pin]`, zeigt das Feld diesen Wert. Weicht `values[pin]` davon ab,
  trägt der Feld-Wrapper `.flowit-bp-field` die Klasse `is-changed` und der Node das Attribut
  `data-flowit-changed="<Anzahl>"` (bei 0 fehlt es). Verglichen wird nach dem Typ des Feldes: `number` als Zahl
  (`"10000"` gleich `10000`), `checkbox` als Boolean, sonst als Text (`"2 d"` ungleich `"2d"`). Die Marke folgt auch
  dem Feld, in dem gerade getippt wird. Gezählt werden alle Felder des Nodes, auch die eines verbundenen Eingangs.
- **`readonly: true`** sperrt das Steuerelement (`disabled`), unabhängig vom Nur-Lese-Modus des Editors. Ein
  programmatisch ausgelöstes `input` an einem gesperrten Feld schreibt nichts.
- **`hint`** steht als `title` am Wrapper (Browser liefern Zeigerereignisse an `disabled`-Elementen nicht einheitlich)
  und als `aria-description` am Steuerelement; ohne `readonly` als Erklärung.

Es gibt kein neues Event: Eine Eingabe kommt wie bisher als `node.update` über `changes`, und zwar je Tastendruck.
Wer eine Liste geänderter Werte zeigt, leitet sie deshalb aus `values` gegen `initial` ab, statt Events zu zählen.
Unbekannte Schlüssel am Feld (etwa eine Bindung des Hosts) bleiben unangetastet in `data.fields`.

### Kompakte Nodes

Kompakt zeichnet man typischerweise reine Nodes (Operatoren wie `>`, `??`, `NICHT`, Konstanten, Ausdrücke), die keinen Kopf brauchen;
Exec-Pins funktionieren ebenso (die Workflow-Engine macht auch ihre Abschnitts-Nodes kompakt). Mit
`data.compact: true` zeichnet der Blueprint-Node keine Kopfzeile: Der Titel steht groß und mittig zwischen der
Eingangs- und der Ausgangsspalte, der Node trägt die Klasse `is-compact`. `subtitle` und `icon` entfallen, `color`
färbt den Rand. Pins, Inline-Felder, Verbindungsregeln und Kardinalität bleiben wie sonst; Umschalten von `compact`
baut den Node neu auf. Das Auto-Layout schätzt Größe und Exec-Anker ohne Kopf, der Export (SVG/PNG) zeichnet den Node
ohne Kopf mit dem Titel in der Mitte.

```js
{ id: 'gt', type: 'blueprint', position: { x: 0, y: 0 },
  data: { title: '>', color: 'indigo', compact: true, pins: [
    { id: 'a', kind: 'target', side: 'left', dataType: 'number', label: 'A' },
    { id: 'b', kind: 'target', side: 'left', dataType: 'number', label: 'B' },
    { id: 'v', kind: 'source', side: 'right', dataType: 'boolean' },
  ] } }
```

### Pin-Beschreibung

Ein Pin kann neben `label` eine `description` tragen: Sie wird Tooltip (`title`) des Handles und der Pin-Zeile und
`aria-description` des Handles. Ohne `description` bleibt `label` der Tooltip. Das gilt für jedes Handle
(`HandleDef.description`), nicht nur im Blueprint.

### Nur lesen, Werte ändern

Im Nur-Lese-Modus (`readonly`) sind auch die Inline-Felder gesperrt (ab 0.7.0; vorher blieben sie bedienbar). Mit
`blueprint({ pinTypes, valuesInReadonly: true })` bleiben genau die Felder ohne `field.readonly` bedienbar; Verschieben,
Verbinden, Löschen, Palette und Reroute bleiben gesperrt. `setReadonly` schaltet die Felder um, ohne den Node neu
aufzubauen. Ein Doppelklick auf eine Edge fügt im Nur-Lese-Modus keinen Reroute ein. Für eine solche Ansicht:
`controls({ showLock: false })`, und `layout({ allowReadonly: true })`, wenn das Dokument ohne Positionen kommt
(siehe [Layout](layout.md)).

Demos: [`examples/workflow-blueprint/`](../examples/workflow-blueprint/) lädt die Rechnungsfreigabe aus der
Workflow-Engine von thinking-core, editierbar; [`readonly.html`](../examples/workflow-blueprint/readonly.html) zeigt
sie als Nur-Lese-Ansicht mit änderbaren Werten; [`compact.html`](../examples/workflow-blueprint/compact.html) zeigt
die kompakten reinen Nodes (`data.compact`).

## Suchmenü (Palette)

Mit `blueprint({ pinTypes, palette })` öffnet ein **Pin, der ins Leere gezogen wird**, ein Suchmenü am Loslass-Punkt;
die **Leertaste** (bei Fokus auf der Fläche, nicht in einem Eingabefeld; `quickAddKey` ändert die Taste, `false`
schaltet sie ab) öffnet es ungefiltert an der Zeigerposition. Das Menü zeigt nur Vorlagen mit einem passenden Pin
(Exec nur zu Exec, Typen nach den Regeln oben, Umwandlungen mit Hinweis), gruppiert nach Kategorie. Tippen filtert
über Titel, Kategorie und `keywords` (Groß/Klein und Umlaute egal), Pfeiltasten, Enter, Esc. Enter legt den Node so an,
dass der Pin am Loslass-Punkt sitzt, und verbindet ihn: ein ChangeSet, ein Undo-Schritt.

Mit der `createFlow`-Option `reconnectToEmpty: 'palette'` öffnet auch das **Umhängen** einer Edge ins Leere (Griff an der
ausgewählten Edge, siehe [API: Edge umhängen](api.md#edge-umhängen)) das Menü, gefiltert nach dem Pin am festen Ende.
Die Auswahl legt den Node an und hängt das gezogene Ende an seinen passenden Pin (`node.add` und `edge.update` in einem
ChangeSet, die Edge behält ID und Daten). Beim Umhängen gelten dieselben Pin-Regeln (Exec nur auf Exec, Reroute-Knoten
als Ziel erlaubt).

```js
blueprint({
  pinTypes,
  palette: [
    { id: 'branch', title: 'Verzweigung', category: 'Ablauf', keywords: ['if', 'wenn'],
      data: { title: 'Verzweigung', color: 'orange', pins: [ /* ... */ ] } },
  ],
});
```

Die Vorlagen (`BlueprintTemplate`: `id`, `title`, `category`, `keywords`, `type`, `data`) liefert der Host in seiner
Sprache. Ohne `palette` gibt es kein Menü. Per Code: `openPalette(at, from?)` am Plugin-Objekt. Die Demos
`blueprint-comfort` und `full` zeigen es.

## Reroute

Ein Doppelklick auf eine Blueprint-Edge setzt einen **Reroute-Knoten** (Kreis in der Pin-Farbe, Node-Typ
`bp-reroute`) an den Klickpunkt; die Edge läuft dann über ihn. Der Pin-Typ ist der des Quell-Pins (keine dynamische
Typ-Weitergabe), Kardinalität und Zyklenprüfung gelten wie bei jedem Node. Einfügen und Auflösen sind je ein Undo-Schritt.
Mit einer Palette steht „Reroute“ (de „Umleitung“) auch beim Ziehen aus einem Pin als Menüeintrag bereit. Aus Code:
`insertReroute(flow, edgeId, at)` (`Flowit.plugins.blueprint.insertReroute`). Abschalten mit `blueprint({ reroute: false })`.

## Kommentar-Rahmen

Für Rahmen um Gruppen von Blueprint-Nodes gibt es das Plugin `comment` ([Plugins](plugins.md)); Taste `c` legt einen
Rahmen um die Auswahl.

## Als Web Component

```html
<flowit-editor blueprint fit-view>
  <script type="application/json" data-pin-types>[{ "id": "exec" }, { "id": "string", "label": "Text" }]</script>
  <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
</flowit-editor>
```

Weitere Optionen des Plugins (`palette`, `quickAddKey`, `allowCycles`, `reroute`, `valuesInReadonly`) stehen als JSON unter `blueprint` in
`data-plugin-options` (seit P45a); `data-pin-types` geht bei den Pin-Typen vor. Mit einer Palette öffnet ein ins Leere
gezogener Pin das Suchmenü, mit `reconnect-to-empty="palette"` auch das Umhängen einer Edge ins Leere:

```html
<flowit-editor blueprint reconnect-to-empty="palette">
  <script type="application/json" data-pin-types>[{ "id": "exec" }, { "id": "number", "label": "Zahl" }]</script>
  <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
  <script type="application/json" data-plugin-options>
    { "blueprint": { "palette": [
      { "id": "neg", "title": "Negieren", "category": "Mathe", "data": { "title": "Negieren", "pins": [
        { "id": "in", "kind": "target", "side": "left", "dataType": "number" },
        { "id": "out", "kind": "source", "side": "right", "dataType": "number" } ] } }
    ] } }
  </script>
</flowit-editor>
```

Ohne `palette` wirkt `reconnect-to-empty="palette"` wie `cancel`. Demo: `examples/web-component/subflows-runner.html`.
