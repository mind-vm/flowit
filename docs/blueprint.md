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

## Als Web Component

```html
<flowit-editor blueprint fit-view>
  <script type="application/json" data-pin-types>[{ "id": "exec" }, { "id": "string", "label": "Text" }]</script>
  <script type="application/json">{ "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
</flowit-editor>
```
