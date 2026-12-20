# Events

Host-Apps können auf alles von außen reagieren: per `flow.on(name, cb)` (JS), als `flowit:<name>` am Element
`<flowit-editor>` (Web Component) oder per htmx. Die Typen stehen in `FlowEventMap` (`src/types.ts`). Eine Demo mit
Live-Log: `examples/events/`.

Alle Events sind **additiv**: ein Listener ändert nichts am Verhalten, außer bei `beforedelete` (Veto).

## Referenz

„Transient“ heißt: das Event feuert auch zwischenzeitlich (jedes Frame einer Geste), nicht nur am Ende.
„Abbrechbar“ heißt: ein Handler kann die Aktion verhindern.

### Zeiger und Auswahl

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `nodeclick` | Klick auf einen Node (Tap, kein Drag) | `{ node, event }` | nein | nein |
| `nodedblclick` | Doppelklick auf einen Node | `{ node, event }` | nein | nein |
| `edgeclick` | Klick auf eine Edge | `{ edge, event }` | nein | nein |
| `edgedblclick` | Doppelklick auf eine Edge | `{ edge, position, event }` | nein | nein |
| `paneclick` | Klick ins Leere | `{ position, event }` | nein | nein |
| `panedblclick` | Doppelklick ins Leere | `{ position, event }` | nein | nein |
| `contextmenu` | Rechtsklick/Langdruck auf Node, Edge oder Fläche | `{ target, id?, position, event }` | nein | nein |
| `nodemouseenter`, `nodemouseleave` | Zeiger betritt/verlässt einen Node (Handles zählen dazu) | `{ id, event }` | ja (je Wechsel) | nein |
| `edgemouseenter`, `edgemouseleave` | Zeiger betritt/verlässt eine Edge | `{ id, event }` | ja (je Wechsel) | nein |
| `edgeinsert` | Knopf „Schritt einfügen“ (Plugin `edge-actions`) | `{ edge, position, event }`, `position` = Labelpunkt | nein | nein |
| `selectionchange` | Auswahl hat sich geändert | `{ nodes, edges }` (IDs) | nein | nein |

`position` ist immer in Flow-Koordinaten. Hover kommt per Delegation (`pointerover`/`pointerout` am Layer), nicht für
Touch-Zeiger. Mit Culling zählt, was gerade im DOM ist.

### Dokument

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `changes` | nach jedem angewendeten ChangeSet | `ChangeSet` (`changes`, `origin`, `transient`) | **ja** (während Drag/Resize `transient: true`) | nein |
| `nodeadd` | je `node.add` | `{ node, origin }` | nein | nein |
| `noderemove` | je `node.remove` | `{ node (vorheriger Stand), origin }` | nein | nein |
| `nodeupdate` | je `node.update` | `{ id, node?, patch, prev, fields, origin }` | nein | nein |
| `edgeadd` | je `edge.add` | `{ edge, origin }` | nein | nein |
| `edgeremove` | je `edge.remove` | `{ edge (vorheriger Stand), origin }` | nein | nein |
| `edgeupdate` | je `edge.update` | `{ id, edge?, patch, prev, fields, origin }` | nein | nein |

Die Einzel-Events werden aus **nicht-transienten** ChangeSets abgeleitet, je Change eines, **nach** `changes`.
Drag-Zwischenstände lösen sie nicht aus; am Ende des Drags kommt ein `nodeupdate` je bewegtem Node. `origin` ist
`user`, `api`, `history` oder `remote`; `fields` sind die Schlüssel von `patch`; `node`/`edge` ist der Stand nach der
Änderung (fehlt, wenn das Objekt inzwischen weg ist). Das initiale Laden über `options.nodes` löst keine Events aus;
`fromJSON` schon (Origin `api`).

### Verbinden

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `connectstart` | Handle-Drag beginnt | `HandleRef` | nein | nein |
| `connect` | gültige Verbindung, vor `edge.add` | `Connection` | nein | nein |
| `connectend` | Handle-Drag endet | `{ connection \| null, from?, position?, event? }` | nein | nein |
| `connectreject` | beim Loslassen auf einem Handle, das `checkConnection`, ein Validator oder das Blueprint ablehnt | `{ connection, reason, code }` | nein | nein |

### Umhängen (Reconnect, seit Etappe 3)

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `reconnectstart` | Griff an einer ausgewählten Edge wird gezogen bzw. `R`/`Shift+R` | `{ edge, end }` (`end` = gezogenes Ende) | nein | nein |
| `reconnect` | gültiges neues Ende, vor dem `edge.update` | `{ edge, prev, next }` (Endpunkte als `Connection`) | nein | nein |
| `reconnectend` | Ende der Geste | `{ edge, end, result }`, `result`: `reconnected`, `cancelled`, `deleted`, `palette` | nein | nein |

Ein ungültiges Ziel löst wie beim Verbinden `connectreject` aus (`result: 'cancelled'`); `connectstart`/`connectend`
kommen beim Umhängen nicht. Das Umhängen selbst ist ein `edge.update` (`edgeupdate`, `changes`).

`reason` ist lokalisiert (Anzeige), `code` stabil (Auswertung): `node-missing`, `direction`, `self`,
`not-connectable`, `exists`, `validator`, `validator-error`, `custom` (`isValidConnection`), `max`. Ein Validator kann
über `{ ok: false, reason, code }` einen eigenen Code liefern. Auf die Fläche losgelassen ist keine Ablehnung
(`connectend` mit `connection: null`).

### Plugins: Unter-Flows und Läufe

Nur mit installiertem Plugin `subflows` bzw. `runner` (in der Web Component die Tokens `subflows`/`runner`).

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `subflowenter` | ein Unter-Flow wurde geöffnet | `{ flowId, path }` | nein | nein |
| `subflowleave` | je verlassener Ebene | `{ flowId, path }` (`path` danach) | nein | nein |
| `subflowerror` | Wechsel gescheitert oder Zyklus | `{ code, flowId, error? }`, `code`: `save`, `resolve`, `cycle` | nein | nein |
| `runmessage` | jede gültige Nachricht des Laufprotokolls | `RunMessage` (`run.start`, `node.status`, `edge.status`, `node.output`, `run.end`, `run.error`) | nein | nein |
| `runstatechange` | Laufzustand gewechselt | `{ state, prev, runId }`, `state`: `idle`, `running`, `paused` | nein | nein |

`subflowerror` mit `code: 'cycle'` kommt beim Öffnen einer Ebene, die schon im Pfad steht (abgelehnt), und beim Anlegen
eines Subflow-Nodes, dessen `flowId` im Pfad steht (nur gemeldet, der Node bleibt). `runstatechange` mit `running` kommt
vor `run.start`, schon mit der vom Runner vergebenen `runId`; nach `run.end`/`run.error` folgt `idle`. Details:
[subflows.md](subflows.md), [runner.md](runner.md).

### Ziehen und Ansicht

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `nodedragstart` | Drag beginnt | `{ nodes, event }` | nein | nein |
| `nodedrag` | jedes Frame | `{ nodes, event }` | **ja** | nein |
| `nodedragstop` | Drag endet | `{ nodes, event }` | nein | nein |
| `viewportchange` | jedes Frame | `Viewport` | **ja** | nein |
| `viewportchangeend` | Ende der Geste/Animation | `Viewport` | nein | nein |

### Löschen und Drop

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `beforedelete` | vor dem Löschen per Taste, Kontextmenü oder `flow.deleteSelection()` | `{ nodes, edges, preventDefault(), waitUntil(p) }` | nein | **ja** |
| `drop` | HTML5-Drop auf die Fläche | `{ position, dataTransfer, event }` | nein | nein |

`beforedelete`: bis zur Antwort wird nichts gelöscht, eine zweite Auslösung währenddessen wird verworfen.
Ablehnen geht auf drei Wegen: `event.preventDefault()`, Rückgabe `false` bzw. ein `Promise`, das zu `false` auflöst,
oder `event.waitUntil(promise)` mit `false`. Alternativ als Option: `onBeforeDelete(event)`. Ein Promise, das
fehlschlägt, zählt als Ablehnung. `flow.removeNodes()`/`removeEdges()` und `applyChanges` fragen **nicht** (das ist
der direkte API-Weg); `flow.deleteSelection()` ist der API-Weg mit Rückfrage und liefert `Promise<boolean>`.

`drop`: `dragover` wird nur dann mit `preventDefault()` angenommen, wenn ein `drop`-Listener hängt oder die Option
`acceptDrop: true` gesetzt ist; sonst bleibt das Verhalten des Browsers unberührt. In der Web Component hängt immer
ein Listener (sie spiegelt alle Events), der Editor nimmt Drops also immer an.

### Lebenszyklus

| Name | Wann | Nutzlast | Transient | Abbrechbar |
|---|---|---|---|---|
| `init` | Flow ist aufgebaut (innerhalb von `createFlow`) | `Flow` | nein | nein |
| `rendered` | Mount-Warteschlange leer (mit Culling auch nach Erstaufbau) | `{ mounted, total }` | nein | nein |
| `ready` | **einmal**, nach dem ersten `rendered` | `{ mounted, total }` | nein | nein |
| `destroy` | vor dem Abbau | `Flow` | nein | nein |

## JavaScript

```js
const flow = Flowit.createFlow(el, { nodes, edges });

flow.on('nodeclick', ({ node }) => console.log('klick', node.id));
flow.on('nodemouseenter', ({ id }) => highlight(id));
flow.on('nodeadd', ({ node, origin }) => api.create(node, origin));
flow.on('nodeupdate', ({ id, fields }) => fields.includes('position') && api.move(id));
flow.on('connectreject', ({ reason, code }) => toast(reason, code));
flow.on('drop', ({ position, dataTransfer }) => {
  flow.addNodes({ id: crypto.randomUUID(), type: 'default', position, data: { label: dataTransfer.getData('text/plain') } });
});

// Löschen mit asynchroner Bestätigung (z. B. Modal):
flow.on('beforedelete', (e) => e.waitUntil(confirmModal(`${e.nodes.length} Nodes löschen?`)));
// oder: Option onBeforeDelete: (e) => confirmModal(...)  // Promise<boolean>
```

`flow.on` gibt eine Abmeldefunktion zurück.

## Web Component

Jedes Event kommt als `CustomEvent('flowit:<name>', { detail, bubbles: true })`; `detail` ist die Nutzlast. Dazu ein
natives `change` nach jeder nicht-transienten Änderung.

```js
const ed = document.querySelector('flowit-editor');
ed.addEventListener('flowit:nodeclick', (e) => console.log(e.detail.node.id));
document.addEventListener('flowit:connectreject', (e) => toast(e.detail.reason)); // bubbelt bis zum document
```

`flowit:beforedelete` ist ein **abbrechbares** DOM-Event; `detail.waitUntil(promise)` hängt eine asynchrone Antwort an:

```js
ed.addEventListener('flowit:beforedelete', (e) => {
  if (locked) e.preventDefault();                                      // sofort ablehnen
  else e.detail.waitUntil(confirmModal(`${e.detail.nodes.length} löschen?`)); // Promise<boolean>
});
```

`flowit:ready` und `flowit:init` feuern beim Aufbau; Listener am `document` (oder an einem Vorfahren) sehen sie auch
für Elemente, die später eingefügt werden. Am Element selbst muss der Listener vor dem Einhängen ins DOM stehen.

## htmx

`flowit:<name>` sind normale DOM-Events und bubbeln, `hx-trigger` kann sie direkt verwenden:

```html
<div hx-post="/log/connect" hx-trigger="flowit:connect from:closest flowit-editor" hx-swap="none"></div>
<form hx-post="/save" hx-trigger="change"><flowit-editor name="flow">…</flowit-editor></form>
<flowit-editor hx-get="/hint" hx-trigger="flowit:nodeclick" hx-target="#side"></flowit-editor>
```

Die Nutzlast (`detail`) ist **kein** Teil der Request-Parameter; dafür den Formularwert (`name="flow"`, enthält das
aktuelle FlowJSON) oder `hx-vals` mit `js:` nutzen. **CSP:** `hx-vals="js:…"` und Event-Filter in eckigen Klammern
(`hx-trigger="flowit:nodeclick[detail.node.id=='a']"`) brauchen `eval`; bei gesperrtem `eval` (`htmx.config.allowEval =
false`, Standard mit strenger CSP) gehen nur Trigger ohne Filter, `from:`-Modifikatoren und der Formularwert. Wer die
Nutzlast braucht, hängt einen kleinen Listener an (`addEventListener` ohne eval) und setzt ein verstecktes Feld.
