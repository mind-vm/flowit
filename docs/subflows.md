# Unter-Flows mit Breadcrumb

Plugin `subflows` (Etappe 3, P42, FL-68 und FL-70). Ein Node vom Typ `subflow` verweist auf ein anderes Dokument
(eigenes FlowJSON). Doppelklick öffnet es **in derselben Editor-Instanz**, ein Breadcrumb zeigt den Pfad und führt zurück.
Flowit legt keine Ablage fest: der Host lädt (`resolve`) und speichert (`save`). Demo: `examples/subflows/`.

```js
const { createFlow, plugins } = Flowit; // ESM: import { createFlow, subflows, history } from '@mind-vm/flowit'
const docs = { order: { version: 1, nodes: [/* … */], edges: [], viewport: { x: 0, y: 0, zoom: 1 } } };
const hist = plugins.history.history();
const sf = plugins.subflows.subflows({
  resolve: (flowId) => fetch(`/flows/${flowId}`).then((r) => r.json()), // oder structuredClone(docs[flowId])
  save: (flowId, json) => fetch(`/flows/${flowId}`, { method: 'PUT', body: JSON.stringify(json) }).then((r) => {
    if (!r.ok) throw new Error(r.statusText); // Wechsel abbrechen
  }),
  history: hist, // Undo je Ebene
});
const flow = createFlow(el, {
  plugins: [hist, sf],
  nodes: [
    { id: 'o', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'order', label: 'Bestellung' } },
  ],
});
await sf.refresh(); // Pins aller Subflow-Nodes aus den Unter-Flows holen (sonst beim ersten Verlassen)
```

## Node-Typen

| Typ | Wo | `data` | Wirkung |
|---|---|---|---|
| `subflow` | Eltern-Flow | `{ flowId, label?, color?, icon?, pins? }` | Verweis auf einen Unter-Flow. `pins` pflegt das Plugin; Eingänge links, Ausgänge rechts. Knopf ↗ öffnet (Touch). |
| `subflow-input` | Unter-Flow | `{ label?, dataType?, color? }` oder `{ pins: [{ id, label?, dataType? }] }` | Eingang: seine Handles (rechts) werden Eingangs-Pins am Subflow-Node |
| `subflow-output` | Unter-Flow | wie `subflow-input` | Ausgang: seine Handles (links) werden Ausgangs-Pins |

- **Ein Pin je Node** (ohne `data.pins`): Handle `out` (Eingang) bzw. `in` (Ausgang) im Unter-Flow; am Subflow-Node
  heißt der Pin wie die **Node-ID**, Beschriftung `data.label`, Pin-Typ `data.dataType`. Der Port-Node selbst zeigt im
  Kopf „Eingang“ bzw. „Ausgang“ und in der Pin-Zeile `data.label` (ohne `label` den Pin-Typ), wie der Pin am Subflow-Node.
- **Mehrere Pins** (`data.pins`): jede `id` gilt innen und außen; IDs müssen im Unter-Flow eindeutig sein (Doppelte werden
  mit Warnung ignoriert). Kopf des Port-Nodes: `data.label` (sonst „Eingang“/„Ausgang“), Zeilen: das `label` je Pin.
- Reihenfolge am Subflow-Node: Eingänge, dann Ausgänge, je nach Position von oben nach unten.
- **Blueprint:** `dataType` wird durchgereicht (`'exec'`, `'number'` …): Pin-Form und -Farbe, Kompatibilität und
  Kardinalität (Exec-Ausgang und Daten-Eingang je eine Verbindung) gelten am Subflow-Node wie an Blueprint-Nodes.
  Innerhalb des Unter-Flows prüft das Blueprint-Plugin nur Ein-/Ausgänge mit `data.pins`.
- **Richtung der Port-Pins:** `subflow-input` hat nur Ausgänge, `subflow-output` nur Eingänge; ein `kind` an den Pins
  ist nicht nötig und wird ignoriert. Exec-Pin ist ein Pin mit `dataType: 'exec'` (Ein-Pin-Format: `data.dataType`,
  Handle `out` bzw. `in`). Dieselbe Regel gilt für die Referenz-Engine (`docs/runner.md`), die Prüfung `validate`
  (Plugin `format`) und den SVG-Export (Titel des Subflow-Nodes aus `data.label`, Pin-Beschriftungen wie im Editor).
- Optik: Card wie Blueprint-Nodes (Klassen `flowit-bp-*`), zusätzlich `flowit-subflow` bzw. `flowit-subflow-port`.

## Optionen

| Option | Default | Bedeutung |
|---|---|---|
| `resolve(flowId)` | – (Pflicht) | liefert das FlowJSON (auch als Promise). Wirft/lehnt ab: Wechsel abgebrochen (`onError` mit `code: 'resolve'`) |
| `save(flowId, json)` | – | vor **jedem** Wechsel mit dem Stand der aktuellen Ebene; wirft/lehnt ab: man bleibt auf der Ebene (`code: 'save'`) |
| `title(flowId, json)` | – | Titel im Breadcrumb; sonst `data.label` des Subflow-Nodes, sonst `flowId` |
| `rootId` | `'root'` | Flow-ID des Start-Dokuments (für `save` und `path()`) |
| `rootTitle` | „Hauptablauf“ / „Main flow“ | Titel des Start-Dokuments |
| `breadcrumb` | `'top-left'` | `'top-left'` (in `.flowit-ui`), ein eigenes `HTMLElement` des Hosts oder `false` |
| `history` | – | Instanz des Plugins `history`: Undo-Verlauf je Ebene |
| `fitView` | `true` | erstes Öffnen eines Unter-Flows passt den Ausschnitt ein; danach gilt der gemerkte Viewport |
| `onError(e)` | – | `{ code: 'save' \| 'resolve' \| 'cycle', flowId, error? }`; dasselbe kommt als Event `subflowerror` |

## API und Events

| Methode | Wirkung |
|---|---|
| `enter(flowId, title?)` | öffnet einen Unter-Flow; `Promise<boolean>` (`false` bei Fehler, Zyklus oder laufendem Wechsel) |
| `leave(levels = 1)` | geht Ebenen zurück |
| `goTo(index)` | springt zur Ebene `index` des Pfads (0 = Start-Dokument) |
| `path()` | Flow-IDs von der Wurzel bis zur aktuellen Ebene |
| `nodePath()` | IDs der Subflow-Nodes, über die die aktuelle Ebene geöffnet wurde (Wurzel: `[]`); entspricht `path` im Laufprotokoll (seit P53) |
| `load(flowId)` | lädt ein Dokument über die Option `resolve` (Promise); nutzt der Runner mit `resolve: true` |
| `refresh()` | lädt die Unter-Flows aller Subflow-Nodes der Ebene und gleicht deren Pins an (ein ChangeSet, ein Undo-Schritt); liefert die Zahl der Changes |
| `rootJSON()` | Start-Dokument: auf der Wurzelebene der aktuelle Stand, sonst der Stand beim Hinabsteigen (Pins erst nach dem Zurückkehren aktuell) |
| `reset(json?)` | sofort zur Wurzelebene: `save` der aktuellen Ebene (ohne Warten, Fehler als `subflowerror`), Undo-Stand der Wurzel, lädt `json` (Default: gemerkter Stand der Wurzel), `subflowleave` je Ebene; Pins gleicht erst `refresh()` an |

Events am Flow: `subflowenter` `{ flowId, path }` nach dem Öffnen, `subflowleave` `{ flowId, path }` je verlassener Ebene
(`path` = Pfad danach; ein Sprung über zwei Ebenen löst zwei aus), `subflowerror` `{ code, flowId, error? }` bei jedem
Fehler (zusätzlich zu `onError`). Jeder Wechsel ist ein `flow.fromJSON` und damit ein
`changes`-Event mit dem neuen Dokument.

## Verhalten

- **Bedienung:** Doppelklick oder Enter auf dem fokussierten Subflow-Node oder Knopf ↗ öffnet. Zurück per Klick auf eine
  Ebene im Breadcrumb oder Alt+Pfeil hoch. Nach dem Zurückkehren hat der Subflow-Node, über den man kam, den Fokus.
- **Speichern:** Vor jedem Wechsel `save(flowId, flow.toJSON())` der aktuellen Ebene, auch ohne Änderung. Während eines
  Wechsels sind weitere Wechsel gesperrt (`nav.is-busy`, `aria-busy`).
- **Pins:** Beim Verlassen werden die Pins aus den `subflow-input`/`-output`-Nodes abgeleitet und an **alle**
  Subflow-Nodes der Eltern-Ebene mit derselben `flowId` geschrieben (`data.pins`). Edges an entfallenen Pins (oder an Pins,
  deren Richtung wechselte) werden **entfernt**, im selben ChangeSet wie der Ebenenwechsel, mit `console.warn` und Ansage
  („2 Verbindungen entfernt“). Bei einem Sprung über mehrere Ebenen werden Zwischenebenen, deren Pins sich änderten,
  ebenfalls gespeichert; schlägt das fehl, endet der Sprung auf dieser Ebene.
- **Viewport je Ebene:** Eltern-Ebenen kommen mit dem Ausschnitt beim Verlassen zurück, schon besuchte Unter-Flows mit dem
  zuletzt gesehenen; das erste Öffnen passt ein (`fitView`).
- **Undo je Ebene** (mit `history`): Beim Hinabsteigen wird der Verlauf der Ebene gesichert (`history.snapshot()`) und
  beim Zurückkehren wiederhergestellt (`restore`). Ein erneut geöffneter Unter-Flow bekommt seinen Verlauf nur zurück, wenn
  `resolve` dasselbe Dokument liefert wie beim Verlassen. Undo wirkt nie über Ebenen hinweg. Ohne `history` kein Undo.
- **Zyklen:** Steht die `flowId` schon im Pfad (A enthält B enthält A), wird das Öffnen abgelehnt (`onError` und
  `subflowerror` mit `code: 'cycle'`, Ansage, `console.warn`). Wird ein Subflow-Node angelegt (oder seine `data.flowId`
  geändert), dessen `flowId` im Pfad steht, kommt dieselbe Meldung; der Node bleibt (Undo entfernt ihn). Beim Laden einer
  Ebene wird nicht gemeldet.
- **A11y:** Breadcrumb als `nav` mit `aria-label` („Pfad der Unter-Flows“), Liste `ol.breadcrumb` (Tabler), aktuelle
  Ebene mit `aria-current="page"`, frühere Ebenen als Buttons. Wechsel und Fehler werden über die Live-Region angesagt.
- Status (Plugin `status`), Auswahl und Laufzeitzustand gehören zur Ebene und gehen beim Wechsel verloren. Ausnahme:
  Den Status eines Laufs merkt sich das Plugin `runner` je Ebene und zeigt ihn beim Wechsel wieder (siehe unten).

## Ausführung über `resolve`

Die Referenz-Engine (und die Go-Engine) führen Subflow-Nodes selbst aus, wenn sie Unter-Flows auflösen können (FL-90):
Eingänge des Subflow-Nodes kommen an den `subflow-input`-Ports an, die Werte an den `subflow-output`-Ports werden zu
seinen Ausgängen, Exec über die Exec-Pins. Mit dem Plugin `runner` reicht die Option `resolve` das an die Engine durch;
`true` nimmt das `resolve` dieses Plugins (also den gespeicherten Stand jeder Ebene):

```js
const sf = plugins.subflows.subflows({ resolve: (id) => structuredClone(docs[id]), save: (id, json) => { docs[id] = json; } });
const run = plugins.runner.runner({ engine: plugins.engine.createEngine({ nodeTypes }), resolve: true });
createFlow(el, { plugins: [plugins.status.status(), sf, run], nodes, edges });
await run.run();          // Status je Ebene: Doppelklick auf einen Subflow-Node zeigt den Status darin
run.outputsAt(['s']);     // Ausgaben im Unter-Flow des Subflow-Nodes `s`
```

- Der Lauf nimmt das Dokument der offenen Ebene (`flow.toJSON()`), die Unter-Flows über `resolve`. Änderungen in einem
  Unter-Flow gelten, sobald er gespeichert ist (`save` beim Verlassen).
- Der Runner zeigt den Status der Ebene, die gerade offen ist (`nodePath()`), während und nach dem Lauf; gleiche IDs auf
  verschiedenen Ebenen stören sich nicht. `outputs` gilt der Start-Ebene, innere Ausgaben gibt `outputsAt(path)`.
- Einzelschritt geht über alle Ebenen und lässt sich auch im Unter-Flow weiterschalten.
- Server-Engine: der Runner schickt die Unter-Flows als `flow.flows` mit, der Server löst sie daraus oder aus eigener
  Ablage auf ([runner.md](runner.md#unter-flows-mit-dem-runner), [go-engine.md](go-engine.md#beispielserver-flowit-run)).
- Ohne `resolve` am Runner bleibt `subflow` für die Engine ein gewöhnlicher Node-Typ (`nodeTypes.subflow` des Hosts).

Demo: `examples/pipeline/` (auch gegen den Go-Beispielserver mit `?server=…&transport=websocket|sse`).

## Als Web Component

Token `subflows` im Attribut `plugins` (mit der Core-Datei nachgeladen). Laden und Speichern sind Funktionen und kommen
daher über die Property `subflowResolver` (`{ resolve(flowId), save?(flowId, json), title?(flowId, json) }`); sie wird
erst beim Öffnen gelesen und kann jederzeit gesetzt werden. Ohne Resolver scheitert das Öffnen mit
`flowit:subflowerror` (`code: 'resolve'`). Mit dem Token `history` gilt Undo je Ebene. Weitere Optionen per
`data-plugin-options` unter `subflows`: `rootId`, `rootTitle`, `fitView` und `breadcrumb` (`"top-left"`, `"none"` oder
ein CSS-Selektor für einen eigenen Container des Hosts).

```html
<form hx-post="/save" hx-trigger="change">
  <flowit-editor id="ed" name="flow" plugins="controls history subflows">
    <script type="application/json">{ "version": 1, "nodes": [{ "id": "s", "type": "subflow", "position": { "x": 0, "y": 0 }, "data": { "flowId": "order", "label": "Bestellung" } }], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
    <script type="application/json" data-plugin-options>{ "subflows": { "breadcrumb": "#crumbs" } }</script>
  </flowit-editor>
</form>
<script>
  document.getElementById('ed').subflowResolver = {
    resolve: (id) => fetch(`/flows/${id}`).then((r) => r.json()),
    save: (id, json) => id === 'root' ? undefined : fetch(`/flows/${id}`, { method: 'PUT', body: JSON.stringify(json) }),
  };
</script>
```

Mit dem Token `runner` und `{ "runner": { "resolve": true } }` in `data-plugin-options` führt die Engine die Unter-Flows
über `subflowResolver.resolve` selbst aus (statt eines Node-Typs `subflow` in `engineNodeTypes`), Status je Ebene;
Ausgaben der Start-Ebene in `runOutputs`, die eines Unter-Flows über `outputsAt([subflowNodeId])`.
Am Element: `enterSubflow(flowId, title?)`, `leaveSubflow(levels?)`, `subflowPath()`; Events `flowit:subflowenter`,
`flowit:subflowleave`, `flowit:subflowerror`. `value` und das versteckte Feld (`name`) enthalten **immer das
Start-Dokument** (in einem Unter-Flow den Stand beim Hinabsteigen), die Unter-Flows gehen über `save`. Ebenso gilt
**Setzen** von `value` immer dem Start-Dokument: in einem Unter-Flow sichert das Element zuerst die aktuelle Ebene per
`save` (ohne zu warten; ein Fehler kommt als `subflowerror`), wechselt sofort zur Wurzelebene (`subflowleave` je Ebene,
Undo-Stand der Wurzel) und lädt dort das neue Dokument. `el.value = el.value` ist damit harmlos. Ein Neuaufbau des
Elements (geändertes Attribut) in einem Unter-Flow speichert dessen Stand noch per `save` und beginnt wieder auf der
Wurzelebene. Demo: `examples/web-component/subflows-runner.html`.
- Texte: Schlüssel `subflows.*` über `messages` überschreibbar (`subflows.nav`, `subflows.root`, `subflows.open` …).
