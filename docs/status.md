# Status: Ausführungszustand im Editor

Das Plugin `status` zeigt den Zustand einer Ausführung am Node und an der Edge: wartend, laufend, fertig, Warnung,
Fehler, übersprungen. Es ist für Workflow-Apps gedacht, die ihren Lauf im Editor sichtbar machen (und für die
Anzeige von Validierungsfehlern). Demo: `examples/status/`.

![Lauf mit Fehler](screenshots/p36/status-light-desktop.png)

Status ist **Laufzeitzustand**: kein Teil von FlowJSON, keine Changes, kein Eintrag im Undo-Verlauf, kein
`changes`-Event. Er überlebt Culling (gecullte Nodes bekommen ihn beim Mounten) und `fromJSON` mit gleichen IDs.

```js
const { status } = Flowit.plugins.status;
const flow = createFlow(el, { plugins: [status({ edgesFollowNodes: true })] });

flow.setNodeStatus('fetch', 'running', { progress: 0.4 });
flow.setNodeStatus('fetch', 'done', { badge: '1,2 s' });
flow.setNodeStatus('parse', 'error', { message: 'Zeile 42: Zahl erwartet' });
flow.setEdgeStatus('fetch-parse', 'active');
```

## API

Die Methoden stehen am Plugin-Objekt und, sobald das Plugin installiert ist, additiv am Flow (`flow.setNodeStatus`
usw.; Typ `FlowWithStatus`). Im ESM-Build ohne das Plugin gibt es sie nicht. Unbekannte IDs und Status werden ignoriert.

| Methode | Wirkung |
|---|---|
| `setNodeStatus(id, status, opts?)` | `status`: `idle`, `queued`, `running`, `done`, `warning`, `error`, `skipped`; `idle` entfernt den Status. `opts`: `message`, `progress` (0..1), `badge` (kurzer Text, z. B. eine Dauer). |
| `setStatuses(nodes, edges?)` | Batch: `{ id: 'done' }` oder `{ id: { status, message, ... } }` (auch `Map`), optional dazu `{ edgeId: 'active' \| null }`. |
| `setEdgeStatus(id, status)` | `active`, `done`, `error` oder `null`. |
| `clearStatus(ids?)` | Entfernt Status der genannten Nodes/Edges, ohne Argument alle. |
| `getStatus(id)` | `{ status, message?, progress?, badge? }` eines Nodes bzw. `{ status }` einer Edge; `idle`, wenn nichts gesetzt ist. |
| `showValidation(result, json?, opts?)` | siehe unten. |

Optionen des Plugins: `edgesFollowNodes` (Default `false`), `announce` (Default `true`), `announceMs` (Default 600),
`follow` (Default `false`, siehe „Lauf verfolgen“).

## Darstellung

- **Node:** Attribut `data-flowit-status`, farbiger Rand und Statusleiste links; oben rechts ein Punkt/Badge
  (running = blauer Spinner wie `.spinner-border-sm`, done = grünes Häkchen, warning = gelb, error = rot,
  queued/skipped = grau, skipped zusätzlich blasser). `badge` steht neben dem Punkt, `message` ist der Tooltip.
- **Fortschritt:** dünner Balken am unteren Rand, solange `progress` gesetzt ist.
- **Meldung:** bei `error` und `warning` eine kleine Zeile unter dem Node; ein Klick klappt sie auf und löst
  `statusclick` aus. Sie startet weder Drag noch Auswahl (`nodrag`).
- **Edges:** Klasse `is-status-active|done|error` am Edge-Element. `active` läuft gestrichelt animiert
  (`prefers-reduced-motion` schaltet die Animation ab), `done` ist grün, `error` rot.
- **Tokens:** `--flowit-status-queued|running|done|warning|error` (Default auf `--tblr-*`, Light und Dark folgen Tabler).

Es werden keine `class`/`style` an `.flowit` oder `.flowit-viewport` geändert (siehe [performance.md](performance.md)).
Ein `setStatuses` an 1.000 Nodes kostet im Test 10 bis 30 ms im Skript (der erste Aufruf legt die Elemente an).

## Lauf verfolgen

Mit `follow: true` bzw. `follow: { padding, zoom, duration }` (FL-108) führt das Plugin den Viewport sanft zum Node, der
zuletzt `running` wurde, sofern er nicht schon mit `padding` (Default 48 px) Abstand sichtbar ist. Mit `zoom` steht der
Node immer mittig bei diesem Zoom; `duration` (Default 300 ms) ist die Dauer der Bewegung. Steckt der Node in einem
eingeklappten Rahmen (FL-107), zielt die Bewegung auf den Rahmen. Schiebt oder zoomt der Benutzer selbst (Pan, Rad,
Zoom-Knöpfe, jede fremde Viewport-Änderung), ist das Folgen aus, bis der nächste Lauf beginnt: `clearStatus()` ohne
Argument, wie es das Plugin `runner` bei jedem Start aufruft. Mehrere Starts im selben Frame führen zu einer Bewegung.

```js
const flow = createFlow(el, { plugins: [status({ follow: { padding: 80 } }), runner()] });
```

## Kopplung der Edges

Mit `edgesFollowNodes: true` setzt das Plugin Edges selbst: `active`, solange das Ziel läuft und die Quelle läuft oder
fertig ist; `done`, wenn beide fertig sind; `error`, wenn das Ziel fehlschlägt und die Quelle fertig war (`edgeAuto`).
Von Hand gesetzte Edge-Status (`setEdgeStatus`) bleiben unberührt, automatische verschwinden mit den Node-Status.
Bei Blueprint sind die Exec-Edges die natürlichen `active`-Kandidaten; Status funktioniert an Blueprint-Nodes wie an
anderen.

## Validierungsfehler anzeigen

```js
const result = Flowit.validate(json, { nodeTypes });
flow.showValidation(result, json);   // json: das geprüfte Dokument; Default: flow.toJSON()
```

Die Fehler werden über ihren JSON-Pointer (`/nodes/3/...`, `/edges/2/...`) den IDs im Dokument zugeordnet. Node-Fehler
setzen `error`, `pin-cycle` und `unknown-node-type` setzen `warning` (Option `severity` ändert das). Ein Edge-Fehler
färbt die Edge rot und hängt die Meldung als `warning` an ihren Ziel-Node. Ein neuer Aufruf ersetzt die zuvor so
gesetzten Status; `showValidation({ errors: [] })` räumt auf. Rückgabe: `{ nodes, edges, unmatched }` (Fehler ohne Bezug
zu einem Node oder einer Edge, z. B. `/version`).

## Events

| Event | Detail |
|---|---|
| `statuschange` | `{ id, kind: 'node' \| 'edge', status, prev }` (`'idle'` = kein Status); nur wenn sich der Status ändert, nicht bei Fortschritt oder Meldung. |
| `statusclick` | `{ id, kind: 'node', status, message, event }`: Klick auf die Meldung. |

## Barrierefreiheit

Der Node verweist per `aria-describedby` auf einen verborgenen Text („Status: Fehler. Zeile 42 …“). Wechsel auf `done`,
`warning` und `error` werden über die Live-Region angesagt, gedrosselt und zusammengefasst („3 Nodes: Fertig“). Texte
auf Englisch und Deutsch, überschreibbar über `messages` (`status.running`, `status.label`, ...).

## Web Component

`plugins="status"` aktiviert das Plugin; `setNodeStatus`, `setStatuses`, `setEdgeStatus`, `clearStatus`, `getStatus`
und `showValidation` stehen am Element (`el.setNodeStatus('a', 'running')`), die Events kommen als
`flowit:statuschange` und `flowit:statusclick`. `edgesFollowNodes` über `<script data-plugin-options>`:
`{ "status": { "edgesFollowNodes": true } }`.
