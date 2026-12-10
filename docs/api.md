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
| `nodeTypes` | Node-Typen nach Name (`render`, `update`, `destroy`, `handles`, `className`); `default` ist eingebaut (Titel aus `data.label`, Handles `in` links und `out` rechts) |
| `edgeTypes`, `defaultEdgeType` | Eigene Edge-Types; Default `bezier` (eingebaut: `bezier`, `straight`, `step`, `smoothstep`) |
| `minZoom`, `maxZoom` | Zoomgrenzen, Default 0.1 und 4 |
| `snapToGrid` | `[x, y]` in Flow-Pixeln oder `false` |
| `background` | `'dots'` (Default), `'lines'`, `'cross'`, `false` |
| `fitView` | `true` oder `FitViewOptions`: beim Start einpassen. Hat der Container beim Erzeugen noch keine Größe (Tabler-CSS lädt, Offcanvas), nach dem Layout `flow.fitView()` aufrufen, siehe `examples/blueprint/` |
| `isValidConnection(c, flow)` | letzte Validierungsstufe für Verbindungen |
| `filterChanges(changes)` | Veto/Umbau vor dem Anwenden; `[]` verwirft alles |
| `deleteKeys` | Default `['Backspace', 'Delete']` |
| `readonly` | keine Drag-/Connect-/Lösch-Interaktion |
| `generateId` | ID-Generator, Default `crypto.randomUUID()` |
| `plugins` | Plugins, die beim Erzeugen installiert werden |
| `ariaLabel`, `nodeAriaLabel(node)` | Beschriftungen für Screenreader |
| `panOnScroll` | Mausrad pannt statt zu zoomen (Strg/Cmd+Rad zoomt) |
| `connectionRadius` | Fangradius beim Verbinden in px, Default 20 |
| `replaceOnMax` | Ziehen auf ein belegtes Handle mit `maxConnections: 1` ersetzt die alte Edge |

## Datenmodell

```ts
FlowNode { id, type, position: {x, y}, data, width?, height?, selected?, draggable?, deletable?, connectable?, zIndex? }
FlowEdge { id, source, sourceHandle, target, targetHandle, type?, label?, animated?, markerEnd?, data? }
FlowJSON { version: 1, nodes, edges, viewport }
HandleDef { id, kind: 'source' | 'target', side: 'top' | 'right' | 'bottom' | 'left', dataType?, label?, maxConnections? }
```

`data` ist ein beliebiges, JSON-serialisierbares Nutzdatenobjekt. `markerEnd` ist `'arrow'`, `'arrow-closed'` oder
`'none'`. Edges verbinden immer ein `source`-Handle mit einem `target`-Handle.

## Flow-Instanz

Lesen: `getNodes()`, `getNode(id)`, `getEdges()`, `getEdge(id)`, `getViewport()`, `getSelection()`.

Schreiben: `addNodes`, `updateNode(id, patch)`, `updateNodeData(id, patch)` (flacher Merge in `data`),
`removeNodes(ids)` (samt angrenzender Edges), `addEdges`, `updateEdge`, `removeEdges`,
`applyChanges(changes, origin?)`, `setSelection({ nodes, edges })`, `setReadonly(on)`.

Viewport: `setViewport(v, { duration })`, `zoomIn()`, `zoomOut()`, `zoomTo(z)`, `fitView(opts)`,
`screenToFlow(p)` und `flowToScreen(p)` (Koordinaten relativ zum Container).

`screenToFlow` ist die Grundlage für Drag & Drop von außen: in `examples/full/` zieht man Bausteine aus
einer Palette auf die Fläche und rechnet `clientX/Y` minus `container.getBoundingClientRect()` damit um.

Serialisierung: `toJSON()` und `fromJSON(json)`. `fromJSON` lehnt andere Versionen als `1` ab; Edges auf fehlende
Nodes oder Handles werden verworfen und gemeldet.

Lebenszyklus: `use(plugin)` (liefert die Deinstallation), `registerNodeType(name, type)`, `on(name, cb)`
(liefert die Abmeldung), `off`, `destroy()`.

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
| `connectstart`, `connectend`, `connect` | `HandleRef`; `{ connection \| null }`; `Connection` (gültig, vor `edge.add`) |
| `nodeclick`, `nodedblclick` | `{ node, event }` |
| `nodedragstart`, `nodedrag`, `nodedragstop` | `{ nodes, event }` |
| `edgeclick` | `{ edge, event }` |
| `paneclick` | `{ position, event }` |
| `contextmenu` | `{ target: 'node' \| 'edge' \| 'pane', id?, position, event }` |
| `selectionchange` | `{ nodes, edges }` |
| `viewportchange`, `viewportchangeend` | `Viewport` |
| `init`, `destroy` | die Flow-Instanz |

Die Web Component spiegelt jedes Event als `CustomEvent('flowit:<name>', { detail, bubbles: true })`.

## Tastatur

Mit Fokus im Editor: Pfeiltasten verschieben die Auswahl (mit Shift in größeren Schritten), Entf/Rück löscht,
Enter/Leertaste wählt den fokussierten Node (mit Shift: umschalten), Esc hebt die Auswahl auf oder bricht eine
Verbindung ab. Mit den Plugins kommen Strg+C/X/V/D (`clipboard`) und Strg+Z, Strg+Shift+Z, Strg+Y (`history`)
dazu. Eigene Tasten: `ctx.keymap.register('Mod+k', handler)` in einem Plugin ([Plugins](plugins.md)).

## Web Component `<flowit-editor>`

Light DOM, damit Tabler-Styles greifen. Attribute: `min-zoom`, `max-zoom`, `snap-grid` (`"20"`, `"20 10"`,
`"off"`), `background` (`dots`/`lines`/`cross`), `readonly`, `fit-view`, `blueprint`, `name`, `aria-label`.
Das Startdokument steht als `<script type="application/json">` im Element, die Pin-Typen für `blueprint` in
einem zweiten Script mit `data-pin-types`. Der aktuelle Stand steckt als FlowJSON in einem versteckten
`<input name>`, sodass der Editor in einem `<form>` mitgesendet wird. Properties: `value` (FlowJSON oder
String, lesen und setzen), `flow` (die Instanz), `nodeTypes`, `readonly`. Höhe über `--flowit-wc-height`
(Default 400px). Siehe `examples/web-component/` und [templ.md](templ.md).

## Geometrie-Helfer

Rein funktional und ohne DOM: `screenToFlow`, `flowToScreen`, `zoomAt`, `clampZoom`, `panBy`, `nodesBounds`,
`fitViewport`, `snapPoint`, `snapToGrid`, `bezierPath`, `straightPath`, `stepPath`, `smoothStepPath`,
`rectFrom`, `rectContains`, `rectsIntersect`.
