# Runner: Flows ausführen

Flowit führt Flows nicht selbst aus, sondern spricht ein **Laufprotokoll** (FL-71): JSON-Nachrichten, die eine Engine
während eines Laufs schickt. Das Plugin `runner` verbindet den Editor mit einer Engine und zeigt den Lauf über das Plugin
`status` an. Die Engine kann im Browser laufen (JS-Referenz-Engine, Plugin `engine`) oder auf einem Server (z. B. Go)
über SSE oder WebSocket. Demo: `examples/runner/`.

![Lauf mit laufender Edge](screenshots/p43/runner-light-desktop.png)

```js
const { createFlow } = Flowit;
const { status } = Flowit.plugins.status;
const { runner } = Flowit.plugins.runner;
const { createEngine } = Flowit.plugins.engine;

const engine = createEngine({
  nodeTypes: {
    const: (inputs) => ({ out: inputs.value }),
    add: (inputs) => ({ out: inputs.a + inputs.b }),
  },
});
const run = runner({ engine, lockWhileRunning: true });
const flow = createFlow(el, { nodes, edges, plugins: [status(), run] });

const result = await run.run();   // { runId, ok, error?, outputs }
```

## Semantik

### Betriebsart

- **Dataflow**, wenn kein Node einen Exec-Pin hat (normale Flows). Ein Node läuft, sobald **alle verbundenen Eingänge**
  einen Wert haben; Nodes ohne eingehende Edge (Quellen) starten sofort. Unabhängige Nodes laufen parallel.
- **Controlflow**, sobald ein Node einen Exec-Pin hat (Blueprint: Pin mit `dataType: 'exec'` in `data.pins`, Richtung
  aus `kind`; Port-Nodes `subflow-input`/`subflow-output` des Plugins `subflows`: Pins ohne `kind`, Richtung aus dem
  Node-Typ, Ein-Pin-Format über `data.dataType`, siehe [Exec-Pins](../tests/engine-cases/README.md#exec-pins)). Dann:
  - **Start-Nodes** sind Nodes mit Exec-Ausgang und ohne Exec-Eingang (Ereignis-Nodes). Sie starten parallel.
  - Ein Exec-Node läuft, wenn eine Exec-Edge ihn auslöst. Danach feuert er seine Exec-Ausgänge **in Pin-Reihenfolge**;
    jeder Ausgang löst seine Ziele nacheinander aus (Edges in Dokumentreihenfolge), und eine ausgelöste Kette läuft
    **ganz zu Ende** (Tiefe zuerst), bevor der nächste Ausgang feuert (wie `Sequence` in Unreal Blueprints).
  - Ein Exec-Ausgang feuert, sofern die Rückgabe des Nodes ihn nicht mit `false` belegt (`branch` liefert
    `{ true: cond, false: !cond }`).
  - **Daten-Eingänge werden bei Bedarf gezogen**, in Dokumentreihenfolge der Edges: Ein reiner Node (ohne Exec-Pin) wird
    dabei ausgewertet, und zwar höchstens einmal je Lauf (das Ergebnis wird gemerkt; in Schleifen je Durchlauf, wenn er
    vom Durchlauf abhängt, siehe [Schleifen](#schleifen)). Kommt der Wert von einem Exec-Node,
    gilt dessen letzte Ausgabe; ist er noch nicht gelaufen, fehlt der Eingang.
  - Exec-Nodes, die nichts auslöst, und reine Nodes, die niemand zieht, laufen nicht und erscheinen nicht im Protokoll.
  - Ein Exec-Node, den zwei Ketten auslösen, läuft zweimal.

### Eingänge

Ein Node bekommt ein Objekt `{ [handleId]: Wert }`, zusammengesetzt in dieser Reihenfolge (spätere überschreiben):

1. Inline-Werte `data.values` (Blueprint-Felder),
2. Lauf-Eingaben `inputs[nodeId]` (`run(inputs)`),
3. Werte der eingehenden Edges am Ziel-Handle. Mehrere Edges auf **denselben** Eingang ergeben ein Array in
   Dokumentreihenfolge der Edges.

Werte fließen über Edges von Handle zu Handle: Eine Edge trägt den Wert, den die Quelle an `sourceHandle` geliefert hat.
Werte sind JSON. Exec-Pins tragen keine Werte.

### Ausgänge

Ein Node-Typ liefert `{ [ausgangsHandle]: Wert }` (auch als Promise). `undefined` heißt „kein Wert“: Im Dataflow werden
Ziele, deren Eingang so nie einen Wert bekommt, `skipped` (der Lauf endet trotzdem mit `run.end`). Jeder Wert erscheint
als `node.output`, **nach Handle-ID sortiert** (Code-Einheiten), vor `node.status: done` (bzw. `warning`).

### Warnungen

Ein Node-Typ meldet mit `ctx.warn(text)` (Go: `Ctx.Warn(text)`) eine Warnung (FL-87). Endet er danach ohne Fehler, endet
er mit `node.status: warning` statt `done`, `message` ist die **letzte** Warnung (jede Warnung geht zusätzlich an
`onLog`, Argumente `'warning', text`). Sonst zählt `warning` wie `done`:

- Ausgänge erscheinen als `node.output` und fließen normal weiter; im Controlflow feuert der Node seine Exec-Ausgänge.
- Eingehende Edges enden `done` (ein Ziel mit `warning` ist fertig), Nachfolger laufen normal, nichts wird `skipped`.
- Der Lauf endet mit `run.end`, wenn es nur Warnungen und keinen `error` gibt.
- Wirft der Node nach einer Warnung, gilt `error` mit der Fehlermeldung (die Warnung entfällt).
- Eine Warnung nach dem Ende des Nodes (oder nach `stop()`) wird ignoriert; `warn('')` ergibt `warning` ohne `message`.

### Fehler

- Wirft `run`, wird der Node `error` (Meldung = Fehlertext). **Der Lauf läuft weiter**: unabhängige Zweige werden fertig.
- Dataflow: Ziele des fehlerhaften Nodes werden `skipped`, transitiv, sobald feststeht, dass ein Eingang nie kommt.
- Controlflow: Die Kette endet am fehlerhaften Node. Scheitert ein gezogener reiner Node, wird der ziehende Exec-Node
  `skipped`. Am Ende werden alle Nodes `skipped`, die über Exec-Edges von einem `error`- oder `skipped`-Node erreichbar
  sind und nicht gelaufen sind.
- Ende: `run.end`, wenn kein Node `error` hat; sonst `run.error` mit `failed: <ids>` (sortiert, `, `-getrennt).

### Abbruch und Einzelschritt

- `stop()`: Laufende Nodes werden `skipped` mit Meldung `stopped`, wartende (`queued`) `skipped`; im Dataflow werden alle
  übrigen Nodes `skipped`, im Controlflow die nicht gelaufenen Exec-Nachfolger. Aktive Edges enden `error`. Ende
  `run.error` mit `stopped`. Ergebnisse, die nach dem Abbruch eintreffen, werden verworfen. `ctx.signal` meldet den
  Abbruch an die Node-Typen.
- **Einzelschritt** (`step`): Vor jedem `running` wartet die Engine auf `step()`. Bereit gewordene Nodes warten in einer
  Warteschlange (zuerst bereit, zuerst dran; gleichzeitig bereit gewordene in Dokumentreihenfolge). `step()` während
  eines freien Laufs schaltet in den Einzelschritt; `resume()` (im Runner: `run()`) läuft frei weiter.

### Schleifen

Schleifen sind eingebaute Node-Typen der Engine (FL-88), keine Zyklen im Graphen. Sie gibt es nur im Controlflow; der
Node braucht Exec-Pins wie jeder Blueprint-Node: einen Exec-Eingang (ID beliebig) und die Exec-Ausgänge `body` und
`done`. Der Namensraum `loop.` ist reserviert: Gleichnamige `nodeTypes` des Hosts werden nie aufgerufen.

| Typ | Daten-Eingang | Daten-Ausgänge | Durchlauf |
|---|---|---|---|
| `loop.for-each` | `items` (Array) | `index` (ab 0), `item` | je Element; `index` und `item` erscheinen je Durchlauf als `node.output` |
| `loop.while` | `cond` | – | solange `cond` wahr ist (JS-Truthiness); `cond` wird vor jedem Durchlauf neu gezogen |

```js
// Blueprint-Node (data.pins wie bei jedem Exec-Node); die Engine braucht keinen Node-Typ dafür
{ id: 'each', type: 'blueprint', position: { x: 0, y: 0 }, data: { op: 'loop.for-each', title: 'Für jedes', pins: [
  { id: 'exec', kind: 'target', dataType: 'exec' }, { id: 'items', kind: 'target', dataType: 'array' },
  { id: 'body', kind: 'source', dataType: 'exec' }, { id: 'done', kind: 'source', dataType: 'exec' },
  { id: 'item', kind: 'source', dataType: 'any' }, { id: 'index', kind: 'source', dataType: 'number' },
] } }
```

- **Ablauf:** Jede Prüfung ist ein Lauf des Schleifen-Nodes wie bei einem Exec-Node (`queued`, bei `loop.while`
  `cond` ziehen, `running`, bei for-each `node.output` `index`/`item`, `done`). Gibt es einen Durchlauf, löst die
  Schleife danach die Exec-Edges am Pin `body` aus und wartet, bis ihre Ketten ganz zu Ende sind; dann folgt die nächste
  Prüfung. Die letzte Prüfung (keine Elemente mehr bzw. `cond` falsch) endet `done` und löst die Kette am Pin `done`
  aus. Die eingehenden Edges der Schleife bleiben bis zu ihrem Ende `active`.
- **Grenze:** höchstens `maxIterations` Durchläufe (Default 10000; `createEngine({ maxIterations })` oder je Lauf
  `start(flow, { maxIterations })`, Go `WithMaxIterations`/`RunOptions.MaxIterations`). Mehr: Schleife `error` mit
  `max iterations` (`loop.for-each` prüft die Länge von `items` vor dem ersten Durchlauf, `loop.while`, ob `cond` nach
  `maxIterations` Durchläufen noch wahr ist). `items` kein Array: `error` `items is not an array`. Scheitert ein reiner
  Vorgänger von `cond`, wird die Schleife `skipped`.
- **Fehler im Körper:** Endet ein Exec-Node eines Durchlaufs mit `error` oder `skipped`, läuft der Durchlauf zu Ende,
  dann bricht die Schleife ab: Ihre nächste Prüfung endet `error` mit `body: <ids>` (diese Nodes, sortiert). Weitere Durchläufe entfallen, die
  `done`-Kette läuft nicht (am Ende `skipped`), der Lauf endet mit `run.error` `failed: …`.
- **Reine Nodes** (FL-89): Ein reiner Node wird je Durchlauf neu ausgewertet, wenn er über Daten-Edges (transitiv, über
  reine Nodes) von `item`/`index` der Schleife oder von einem Ausgang eines Exec-Nodes im Körper abhängt; bei
  `loop.while` außerdem alle reinen Nodes vor `cond` (und ihre reinen Nachfolger), damit `cond` vor jeder Prüfung frisch
  ist (z. B. ein Node, der eine Variable liest). Alle anderen reinen Nodes laufen weiterhin einmal je Lauf. Nach der
  Schleife gilt das Ergebnis des letzten Durchlaufs.
- Exec-Nodes im Körper laufen je Durchlauf; ihre Status, Ausgaben und Edge-Status wiederholen sich (`queued` →
  `running` → `done` je Durchlauf). Der Runner zeigt so den aktuellen Durchlauf.
- **Einzelschritt:** Jeder Node-Lauf ist ein Schritt, also auch jede Prüfung der Schleife (bei n Durchläufen n + 1).
  Zwischen den Prüfungen ist die Schleife `done`, der Lauf also `paused`, sobald der nächste Node wartet. **Stop:** Eine
  Schleife, die nicht zu Ende ist, wird `skipped` mit `stopped`; es beginnt kein weiterer Durchlauf.
- Verschachteln geht: Eine Schleife im Körper einer anderen läuft je äußerem Durchlauf ganz durch.

Die genaue Semantik legen die Fälle `tests/engine-cases/loop-*.json` fest ([README](../tests/engine-cases/README.md#schleifen)).
Demo: `examples/runner/?flow=loop` (Schleife über `[1, 2, 3]`); die Palette der Runner-Demo (Leertaste) hat Vorlagen
für beide Schleifen-Nodes.

### Subflows

Die Engine kann Unter-Flows (Plugin [`subflows`](subflows.md)) selbst ausführen (FL-90): Mit der Option `resolve`
(an `createEngine` oder je Lauf an `start`; Go `engine.WithResolver` bzw. `RunOptions.Resolver`) läuft ein Node vom
Typ `subflow` (Name aus `data.op`, sonst `node.type`), indem die Engine `data.flowId` auflöst und den Unter-Flow als
**eigene Ebene** ausführt. Ohne `resolve` bleibt `subflow` ein gewöhnlicher
Node-Typ des Hosts. Mit dem Plugin `runner` geht `resolve` als Runner-Option an die Engine (siehe
[Unter-Flows mit dem Runner](#unter-flows-mit-dem-runner)); Demo `examples/pipeline/`.

```js
const docs = { double: { nodes: [/* subflow-input x → mul → subflow-output y */], edges: [/* … */] } };
const engine = createEngine({
  nodeTypes,
  resolve: (flowId) => structuredClone(docs[flowId]),   // auch async: fetch(`/flows/${flowId}`).then((r) => r.json())
  maxDepth: 16,                                          // Default; je Lauf start(flow, { maxDepth })
});
```

- **Ein- und Ausgänge:** Die Eingänge des Subflow-Nodes kommen an den Ausgängen der `subflow-input`-Ports an, die
  Eingänge der `subflow-output`-Ports werden zu Ausgängen des Subflow-Nodes; Pin-IDs wie im Plugin `subflows` (ein Pin
  je Port: außen die Node-ID; `data.pins`: deren `id`). Auf der inneren Ebene sind die Ports eingebaut, auf der Wurzel
  nicht. Lauf-Eingaben (`inputs`) gelten nur auf der Wurzel.
- **Exec:** Löst eine Exec-Edge den Subflow-Node an Pin `p` aus, startet im Unter-Flow der `subflow-input` mit dem
  Exec-Pin `p` (dazu alle übrigen Start-Nodes der Ebene). Am Ende der Ebene feuern die Exec-Ausgänge des Subflow-Nodes,
  deren `subflow-output` innen erreicht wurde, in Pin-Reihenfolge, je einmal. Reine `subflow-output`-Ports (ohne
  Exec-Pin) zieht die Engine nach dem Ende aller Ketten.
- **Status des Subflow-Nodes:** `queued` → `running` (ein Schritt) → die innere Ebene läuft, der Subflow-Node bleibt
  `running` → `node.output` (Ausgaben der Ports) → `done`. Ein `error` innen macht ihn `error` mit `subflow: <ids>`
  (IDs der inneren Ebene, sortiert); Nachfolger werden wie bei jedem Fehler `skipped`.
- **Fehler beim Auflösen:** `missing flowId`, `cycle` (die `flowId` ist schon eine der aufgelösten Ebenen darüber,
  A → B → A; `resolve` wird nicht gerufen), `max depth` (tiefer als `maxDepth`, Default 16), `resolve: <Meldung>`
  (`resolve` wirft). Die Wurzel selbst hat keine `flowId`. Zyklen im Graphen eines Unter-Flows werden wie auf der Wurzel
  abgelehnt (Zyklus-Nodes `error` `cycle`), der Subflow-Node endet dann mit `subflow: <ids>`.
- **Ebenen im Protokoll** (FL-91): `node.status`, `edge.status` und `node.output` einer inneren Ebene tragen
  `path: string[]`, die IDs der Subflow-Nodes von der Wurzel bis zur Ebene. Gleiche IDs auf verschiedenen Ebenen sind
  normal; eindeutig ist erst `path` + `id`.
- **Einzelschritt** gilt über alle Ebenen: jeder innere Node ist ein Schritt (auch die Ports), dazu der Start des
  Subflow-Nodes. Ein Subflow-Node, dessen Ebene läuft, zählt nicht als laufend; `paused` heißt also „kein Node läuft
  außer Subflow-Nodes mit laufender Ebene“ (ein Client erkennt sie an Nachrichten mit `path` `[…, id]`). **Stop** gilt
  für alle Ebenen.
- **Schleifen:** Schleifen in Unter-Flows laufen wie auf der Wurzel; ein Subflow-Node im Körper einer Schleife führt
  seinen Unter-Flow je Durchlauf neu aus.

Die genaue Semantik legen die Fälle `tests/engine-cases/subflow-*.json` fest
([README](../tests/engine-cases/README.md#subflows)).

### Zyklen

Vor dem Start sucht die Engine Zyklen über alle Edges (Daten und Exec, Selbstschleifen zählen). Gibt es einen, laufen
keine Nodes: Die Zyklus-Nodes bekommen `error` mit Meldung `cycle`, der Lauf endet mit `run.error` und
`cycle: <ids>`. Wiederholung geht über [Schleifen-Nodes](#schleifen); erlaubte Exec-Zyklen (Blueprint
`allowCycles.exec`) führt die Engine nicht aus.

## Laufprotokoll

Definiert in `src/engine/protocol.ts` (Typ `RunMessage`, aus dem Core exportiert; Prüfung `isRunMessage` aus
`Flowit.plugins.engine`). Jede Nachricht trägt die `runId` des Laufs.

| Nachricht | Felder | Bedeutung |
|---|---|---|
| `run.start` | – | erste Nachricht eines Laufs |
| `node.status` | `id`, `status`, `message?`, `progress?`, `path?` | `queued`, `running`, `done`, `warning`, `error`, `skipped` (Status des Plugins `status`); wiederholtes `running` mit `progress`/`message` ist ein Zwischenstand |
| `edge.status` | `id`, `status`, `path?` | `active` (Wert/Auslösung unterwegs), `done`, `error` |
| `node.output` | `id`, `handle`, `value`, `path?` | Ausgabewert (JSON) |
| `run.end` | – | Ende ohne Fehler |
| `run.error` | `message` | Ende mit Fehler: `stopped`, `failed: …`, `cycle: …` (Runner zusätzlich `connection lost`, `connection closed`) |

In Schleifen wiederholen sich `node.status`, `node.output` und `edge.status` derselben IDs je Durchlauf.

`path` (FL-91): Ebene eines Unter-Flows, den die Engine selbst ausführt ([Subflows](#subflows)), als IDs der
Subflow-Nodes von der Wurzel (`["s1", "s2"]`); fehlt (oder `[]`) = Wurzel. `run.*` tragen nie `path`. Clients, die
`path` nicht kennen, sehen Nachrichten innerer Ebenen wie Wurzel-Nachrichten; das Plugin `runner` ordnet sie seit P53
ihrer Ebene zu ([Unter-Flows mit dem Runner](#unter-flows-mit-dem-runner)).

Folge je Node: `queued` → `running` (→ Zwischenstände) → `node.output`* → `done` | `warning` | `error`; oder direkt
`skipped`. Edges: `active`, sobald ein Wert über sie geliefert oder sie ausgelöst wird; sie enden mit dem Ergebnis ihres
Ziels (`done`, wenn das Ziel fertig ist, also `done` oder `warning`; sonst `error`). Kein `active` bleibt am Ende stehen.

Die Referenz-Engine meldet nach einem fertigen Node in dieser Reihenfolge: `node.output` (sortiert), `done` bzw. `warning`, eingehende
Edges `done`, ausgehende Edges `active`, dann `queued` bzw. `skipped` der Ziele. Andere Engines dürfen anders
verschränken, solange die Regeln der Konformitätsfälle gelten.

## Plugin `runner`

```js
runner({
  transport: 'local',          // 'local' | 'sse' | 'websocket' | eigene Funktion
  engine,                      // für 'local'
  url: (req) => '/runs?...',   // für 'sse'/'websocket' (Text oder Funktion der Anfrage)
  control: (cmd, runId) => {}, // Rückkanal für 'sse': 'stop' | 'step' | 'resume'
  controlUrl: '/runs/{runId}/{cmd}', // nur 'sse', JSON-tauglich statt control: Befehl per POST; control hat Vorrang
  startUrl: '/runs/',          // nur 'sse': Lauf vorher per POST anlegen (große Flows), dann Strom `url?runId=…`
  lockWhileRunning: false,     // readonly während des Laufs, danach vorheriger Wert
  clearOnRun: true,            // vor jedem Lauf alle Status löschen
  outputBadge: false,          // Ausgabewerte als Badge am fertigen Node (oder Funktion (id, outputs) => Text)
  onMessage: (m) => {},        // jede gültige Nachricht
  resolve: (flowId) => doc,    // Subflow-Nodes in der Engine ausführen (oder true = resolve des Plugins subflows)
  subflows: sf,                // Plugin subflows, falls nicht in plugins (sonst automatisch gefunden)
});
```

| API | Wirkung |
|---|---|
| `run(inputs?)` | Startet einen Lauf; Rückgabe: Promise mit `{ runId, ok, error?, outputs }`. Läuft schon einer, kommt dessen Promise zurück; im Einzelschritt läuft er frei weiter. |
| `step(inputs?)` | Ohne Lauf: startet im Einzelschritt und führt den ersten Node aus. Sonst: nächster Node (schaltet einen freien Lauf in den Einzelschritt). |
| `stop()` | Bricht ab (Ende `run.error` mit `stopped`). |
| `state` | `idle`, `running`, `paused` (Einzelschritt, kein Node läuft; ein Subflow-Node, dessen Ebene läuft, zählt nicht). |
| `runId`, `outputs` | des aktuellen bzw. letzten Laufs; `outputs = { [nodeId]: { [handle]: wert } }`, nur die Start-Ebene (seit P53). |
| `outputsAt(path)` | Ausgabewerte einer Ebene, `path` wie im Laufprotokoll (`['s']`, `['s', 't']`; `[]` = `outputs`). |

Der Runner braucht das Plugin `status` (sonst wirft `run()` einen Fehler mit Hinweis). Er schreibt `node.status` und
`edge.status` dorthin, der Laufzustand bleibt außerhalb des Dokuments (keine Changes, kein Undo, nicht in FlowJSON).
Nachrichten mit fremder `runId` und ungültige Nachrichten verwirft er. Schickt er einen Lauf ab, geht `flow.toJSON()` an
die Engine; Änderungen danach wirken erst im nächsten Lauf.

**Lauf-ID:** Der Runner vergibt die `runId` jedes Laufs selbst (seit P49; `crypto.randomUUID()`, außerhalb sicherer
Kontexte Zeit + Zufall) und schickt sie in der Anfrage mit (`RunRequest.runId`); Engine und Server übernehmen sie. So
tragen Steuerbefehle schon vor `run.start` die richtige ID (Einzelschritt: `step()` geht direkt nach dem Start an die
Engine). Antwortet eine Engine mit einer eigenen ID (ältere Server), gilt die aus ihrer ersten Nachricht, auch für
`control`/`controlUrl` und WebSocket-Befehle.

**Mit `subflows`:** Der Runner merkt sich den Stand seines Laufs je Ebene (`path` + `id`, siehe unten) und zeigt immer
die Ebene, die gerade im Editor offen ist. Ein Wechsel per Doppelklick, Breadcrumb oder Alt+Pfeil hoch entfernt die
Status der bisherigen Ebene (gleiche IDs bekommen keinen fremden Status) und zeigt den gemerkten Stand der neuen, auch
nach dem Ende des Laufs. Nachrichten, die unterwegs eintreffen, landen im gemerkten Stand. Der Wechsel bleibt erlaubt
(`lockWhileRunning` sperrt nur das Bearbeiten).

### Unter-Flows mit dem Runner

Mit der Option `resolve` führt die Engine Subflow-Nodes selbst aus ([Subflows](#subflows), FL-90), der Runner zeigt den
Status jeder Ebene (FL-80 erweitert, FL-91):

```js
const sf = plugins.subflows.subflows({ resolve: (id) => structuredClone(docs[id]), save: (id, json) => { docs[id] = json; } });
const run = plugins.runner.runner({
  engine: plugins.engine.createEngine({ nodeTypes }),
  resolve: (flowId) => structuredClone(docs[flowId]), // oder true: resolve des Plugins subflows
});
createFlow(el, { plugins: [plugins.status.status(), sf, run], nodes, edges });
const r = await run.run();
r.outputs;                // nur die Start-Ebene
run.outputsAt(['prep']);  // Ausgaben im Unter-Flow des Subflow-Nodes `prep`
```

- **`resolve`:** Funktion `(flowId) => FlowJSON` (auch Promise) oder `true` (das `resolve` des Plugins `subflows`, also
  der gespeicherte Stand jeder Ebene; ohne `subflows` wirft `run()`). Transport `local`: geht je Lauf an
  `engine.start(flow, { resolve })` und hat Vorrang vor `createEngine({ resolve })`. Andere Transporte (`sse`,
  `websocket`, eigene): der Runner lädt vor dem Start alle von der Start-Ebene aus erreichbaren Unter-Flows (je `flowId`
  einmal, rekursiv; was `resolve` nicht liefert, fehlt) und schickt sie im Flow mit:
  `RunRequest.flow.flows = { [flowId]: FlowJSON }`. Ein Server kann sie nutzen (Go: `engine.TakeBundle` macht daraus
  den Resolver des Laufs für `RunOptions.Resolver` bzw. `sse.Request`/`ws.Request`, so der Beispielserver,
  [go-engine.md](go-engine.md)) oder
  ignorieren und selbst auflösen (`engine.WithResolver` mit eigener Ablage). Ohne `resolve` schickt der Runner nichts
  mit; ein Server mit eigenem Resolver führt Subflow-Nodes trotzdem aus, die Anzeige je Ebene gilt dann ebenso.
- **Ebenen:** Nachrichten mit `path` gehören zur Ebene `path` (IDs der Subflow-Nodes ab der Start-Ebene des Laufs).
  Angezeigt wird die Ebene, die im Plugin `subflows` offen ist (`nodePath()`, die IDs der Subflow-Nodes, über die man
  hineingeklickt hat). Startet der Lauf in einer Unter-Ebene, ist diese seine Wurzel. Öffnet man einen Unter-Flow über
  einen anderen Subflow-Node (gleiche `flowId`, anderer Node), sieht man dessen Ebene, nicht die des anderen.
- **Ausgaben:** `outputs` (auch im Ergebnis von `run()`) enthält nur die Start-Ebene, innere Ausgaben gibt
  `outputsAt(path)`. Badges (`outputBadge`) nutzen die Ausgaben der eigenen Ebene.
- **Einzelschritt:** `paused` wie in der Engine: kein Node läuft außer Subflow-Nodes, deren Ebene schon läuft. Der Runner
  erkennt das an Nachrichten mit `path` `[…, id]`, die nach dem `running` des Subflow-Nodes eintreffen; das gilt für alle
  Transporte. `step()` schaltet auf jeder Ebene weiter, auch wenn man gerade im Unter-Flow ist.
- **Eigener Filter:** Wer `onMessage`/`runmessage` selbst auswertet, unterscheidet Ebenen über `m.path`.

**Events** am Flow (in `FlowEventMap` seit P45a, typisiert): `runmessage` (jede gültige `RunMessage`) und
`runstatechange` (`{ state, prev, runId }`; schon beim Wechsel auf `running` mit der vom Runner vergebenen Lauf-ID).
`RunnerEventMap` bleibt als veralteter Alias.

```js
flow.on('runstatechange', ({ state, runId }) => console.log(state, runId));
flow.on('runmessage', (m) => { if (m.type === 'node.status') console.log(m.id, m.status); });
```

## Als Web Component

Token `runner` im Attribut `plugins`; es bringt `status` mit und, beim Transport `local` (Default), die Referenz-Engine
(Token `engine`, mit der Core-Datei nachgeladen). Optionen aus JSON per `data-plugin-options` unter `runner`
(`transport`, `url`, `startUrl`, `controlUrl`, `lockWhileRunning`, `clearOnRun`, `outputBadge: true`); Funktionen (eigener
Transport, `control`, `url(req)`, `controlUrl(cmd, runId)`, `outputBadge(id, outputs)`) gibt es nur über JavaScript mit
`createFlow`. Die Node-Typen der Engine setzt der
Host per Property `engineNodeTypes` (Funktionen); sie wird bei jedem Lauf gelesen, kann also jederzeit gesetzt werden.

```html
<flowit-editor id="ed" plugins="controls runner">
  <script type="application/json">{ "version": 1, "nodes": [/* data.op je Node */], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } }</script>
  <script type="application/json" data-plugin-options>{ "runner": { "lockWhileRunning": true, "outputBadge": true } }</script>
</flowit-editor>
<script>
  const ed = document.getElementById('ed');
  ed.engineNodeTypes = { num: () => 21, double: ({ in: x }) => x * 2 };
  ed.addEventListener('flowit:runstatechange', (e) => (state.textContent = e.detail.state));
  ed.addEventListener('flowit:runmessage', (e) => console.log(e.detail));
  runBtn.onclick = () => ed.run().then((r) => console.log(r.ok, r.outputs));
</script>
```

Mit dem Token `subflows` führt `{ "runner": { "resolve": true } }` Subflow-Nodes in der Engine aus (über
`subflowResolver.resolve`, auch für Server-Transporte als `flow.flows`); ohne die Option läuft ein Node-Typ `subflow` aus
`engineNodeTypes` wie bisher. Am Element: `run(inputs?)`, `step(inputs?)`, `stop()`, `runState`, `runOutputs` (wie
`outputs`, Start-Ebene) und `outputsAt(path)` (wie oben, z. B. `ed.outputsAt(['s'])` für den Unter-Flow des
Subflow-Nodes `s`); ohne das Plugin liefern beide `{}`. Mit Server statt lokaler Engine:
`{ "runner": { "transport": "sse", "url": "/runs/stream", "startUrl": "/runs/", "controlUrl": "/runs/{runId}/{cmd}" } }`
(dann wird `engine` nicht geladen). Stopp, Einzelschritt und Weiter gehen per POST an `controlUrl`, ganz ohne
JavaScript-Funktion (seit 0.5.1; vorher brauchte SSE dafür `control`). Demos: `examples/web-component/subflows-runner.html`
(lokal), `examples/web-component/runner-go.html` (Go-Server, nur JSON).

## Transporte

Jeder Transport bekommt die Anfrage `RunRequest = { runId, flow, inputs, step }` (`runId` vom Runner vergeben, `flow` =
`flow.toJSON()`, `step` = im Einzelschritt starten) und reicht sie an die Engine weiter. Mit der Runner-Option `resolve`
trägt `flow` bei allen Transporten außer `local` zusätzlich `flows: { [flowId]: FlowJSON }` (Unter-Flows); der Lauf
startet dann erst, wenn sie geladen sind (Befehle bis dahin merkt sich der Runner, Stopp beendet sofort).

### `local`

Die Engine läuft im selben Thread, Nachrichten kommen synchron; `engine.start(flow, { runId, inputs, step, onMessage })`,
mit der Runner-Option `resolve` zusätzlich `resolve`.
Rechenintensive Node-Typen sollten selbst in einen Worker auslagern oder einen eigenen Transport nutzen (unten).

### `sse`

`new EventSource(url)`; jede `message` ist eine `RunMessage` als JSON (`data: {...}\n\n`). Die URL ist Text oder
`url(req)`; der Runner hängt `runId=<ID>` als Query-Parameter an, falls die URL ihn nicht schon enthält. Den Lauf auf
dem Server gibt es auf zwei Wegen:

| Start | Client | Server |
|---|---|---|
| GET (Default) | `url(req)` trägt Flow und Eingaben selbst, z. B. `/runs/stream?flow=…&inputs=…&step=1` | `GET /stream` legt den Lauf aus der Query an und streamt ihn |
| POST (`startUrl`) | `fetch(startUrl, { method: 'POST', body: JSON.stringify({ runId, flow, inputs, step }) })` mit `Content-Type: application/json`; nach einer 2xx-Antwort `new EventSource(url + '?runId=…')` | `POST /` legt den Lauf an (201 `{ "runId": "…" }`, 409 bei belegter ID), `GET /stream?runId=…` startet und streamt ihn; nie abgeholt verfällt er |

POST ist für Flows, die nicht in eine URL passen (Browser, Proxys und der Go-Server begrenzen Header auf wenige KB bis
1 MiB). Lehnt der Server den POST ab, endet der Lauf mit `run.error` `start failed: HTTP <status>`; ist er nicht
erreichbar, mit `connection lost`. Bricht der Strom vor `run.end`/`run.error` ab (auch 4xx/5xx beim Öffnen), endet der
Lauf mit `run.error` `connection lost` (laufende Nodes `skipped`).

**Steuerung:** SSE hat keinen Rückkanal; `stop()`, `step()` und `resume()` (`run()` im Einzelschritt) gehen auf einem
dieser Wege an den Server, der das Ende über den Strom meldet:

| Option | Client | Server |
|---|---|---|
| `controlUrl` (Text, JSON-tauglich) | `fetch(url, { method: 'POST' })` ohne Body; `{runId}` und `{cmd}` (`stop`, `step`, `resume`) ersetzt der Runner URL-kodiert (`encodeURIComponent`), z. B. `'/runs/{runId}/{cmd}'` | `POST /{runId}/{cmd}`: 2xx angenommen (Go: 204) |
| `controlUrl(cmd, runId)` (Funktion) | wie oben, die Funktion liefert die URL (Werte roh, Kodierung ist Sache der Funktion) | wie oben |
| `control(cmd, runId)` (Funktion) | beliebig (eigene Header, Body, Bibliothek); hat Vorrang vor `controlUrl` | frei |

Schlägt ein Befehl an `controlUrl` fehl, schließt der Runner den Strom (der Server stoppt den Lauf dann selbst) und
beendet den Lauf: `stop` mit `run.error` `stopped`, `step`/`resume` mit `control failed: HTTP <status>` (kein 2xx) bzw.
`connection lost` (Netz). Fehler einer eigenen `control`-Funktion behandelt der Host selbst. Steuerbefehle können vor
dem POST-Ende und vor `run.start` kommen (Einzelschritt); der Server muss einen solchen Befehl kurz halten, bis der Lauf
steht (Go: `ControlWait`). Ohne `control` und `controlUrl` beendet `stop()` den Lauf lokal (`stopped`) und schließt den
Strom; `step()` wirft.

```js
runner({
  transport: 'sse',
  startUrl: '/runs/',              // POST { runId, flow, inputs, step }
  url: '/runs/stream',             // GET /runs/stream?runId=…
  controlUrl: '/runs/{runId}/{cmd}', // POST /runs/<ID>/stop|step|resume
});
```

### `websocket`

`new WebSocket(url)`; nach dem Öffnen schickt der Runner
`{ "type": "run", "runId": "…", "flow": FlowJSON, "inputs": {…}, "step": false }`, danach Befehle
`{ "type": "stop" | "step" | "resume", "runId": "…" }` (vor dem Öffnen gesendete werden nachgereicht, schon mit der
Lauf-ID). Eingehend ist jeder Frame eine `RunMessage` als JSON. Schließt der Server vor dem Ende, endet der Lauf mit
`connection closed`.

### Eigener Transport

```js
const viaWorker = (req, sink) => {
  const w = new Worker('/engine-worker.js');
  w.onmessage = (e) => sink.message(e.data);   // RunMessage
  w.onerror = () => sink.fail('worker failed');
  w.postMessage({ type: 'run', ...req });     // req = { runId, flow, inputs, step }
  return {
    stop: () => w.postMessage({ type: 'stop' }),
    step: () => w.postMessage({ type: 'step' }),
    resume: () => w.postMessage({ type: 'resume' }),
    close: () => w.terminate(),
  };
};
runner({ transport: viaWorker });
```

## Referenz-Engine (`engine`)

Eigene Datei `dist/plugins/engine.iife.js` (`Flowit.plugins.engine`), im ESM-Bundle benannte Exporte, nicht im Core.
Kein `eval`, keine Abhängigkeiten, ohne DOM (läuft auch in einem Worker oder in Node).

```js
const engine = createEngine({
  maxIterations: 10000,                                     // Grenze je Schleife (Default), je Lauf überschreibbar
  resolve: (flowId) => docs[flowId],                        // optional: Subflow-Nodes selbst ausführen (auch async)
  maxDepth: 16,                                             // Verschachtelung der Unter-Flows (Default), je Lauf
  nodeTypes: {
    // Name = data.op, sonst node.type (eigene Zuordnung: typeOf(node)); loop.for-each/loop.while sind eingebaut
    fetch: {
      async run(inputs, ctx) {
        ctx.progress(0.1);                                  // node.status running, progress 0.1
        const r = await fetch(inputs.url, { signal: ctx.signal });
        ctx.message(`HTTP ${r.status}`);                    // Meldung am laufenden Node
        if (r.status >= 300) ctx.warn(`HTTP ${r.status}`);   // Endstatus warning statt done
        return { body: await r.text(), status: r.status };  // Ausgänge
      },
    },
    upper: (inputs) => String(inputs.in).toUpperCase(),    // kein Objekt: gilt als { out: wert }
  },
});
const run = engine.start(flow.toJSON(), { inputs, step: false, maxIterations: 100, maxDepth: 4, onMessage: (m) => {} });
// je Lauf auch resolve: engine.start(json, { resolve }) hat Vorrang vor createEngine({ resolve })
run.stop(); run.step(); run.resume(); run.state; await run.done;   // letzte Nachricht
const messages = await engine.run(flow.toJSON());                  // alle Nachrichten
```

`ctx`: `node`, `runId`, `signal` (AbortSignal), `progress(0..1)`, `message(text)`, `log(...args)` (an `onLog`),
`warn(text)` (Endstatus `warning` mit der letzten Warnung als `message`, siehe [Warnungen](#warnungen)).

## Konformität und Go-Engine

Die produktive Engine läuft serverseitig in Go: als Go-Modul `go/engine/` in diesem Repository (FL-81,
[`plan-etappe4.md`](plan-etappe4.md)), Anleitung in [`go-engine.md`](go-engine.md). Sie hält sich an dasselbe Protokoll
und an die Fälle in `tests/engine-cases/` (Format, Test-Operationen und Vergleichsregeln:
[README](../tests/engine-cases/README.md)). Hinweise für jede weitere Engine:

- Map-Reihenfolge ist in Go zufällig: `node.output` nach Handle-ID sortieren, Ziele und Edges in Dokumentreihenfolge.
- Fehlermeldungen in `run.error` exakt wie oben (`stopped`, `failed: a, b`, `cycle: a, b`).
- Nachrichten innerer Ebenen mit `path`; Transporte reichen das Feld unverändert durch (Go `sse`/`ws` tun das).
- Parallele Ausführung ist erlaubt; die Fälle prüfen nur die Ordnung, die die Semantik festlegt.
- Transport: SSE (`data:` je Nachricht) oder WebSocket mit den Befehlen oben; eine mitgeschickte `runId` übernehmen.

### Server-Seite in Go

- **SSE:** Paket `github.com/mind-vm/flowit/go/engine/sse` (nur Standardbibliothek), eingehängt z. B. unter `/runs/`:
  `POST /runs/` legt einen Lauf an (Runner-Option `startUrl`), `GET /runs/stream?runId=…` streamt einen angelegten Lauf,
  `GET /runs/stream?flow=…&inputs=…&step=1&runId=…` startet einen Lauf aus der Query, `POST /runs/{runId}/{stop|step|resume}`
  ist der Rückkanal. Ein Steuerbefehl für einen Lauf, dessen Strom noch nicht steht, wartet bis zu `ControlWait` (5 s);
  ein angelegter Lauf, den binnen `ClaimTimeout` (30 s) kein Strom abholt, verfällt.
- **WebSocket:** Modul `github.com/mind-vm/flowit/go/engine/ws` (eigenes `go.mod`, `github.com/coder/websocket`), genau
  der Befehlssatz oben; Origin-Prüfung per Default gleiche Origin.
- Fehlt die `runId` (ältere Clients), vergibt der Server eine; der Runner übernimmt sie aus der ersten Nachricht.
- Schließt der Client die Verbindung, stoppt der Server den Lauf.
- Beispielserver `go run ./go/engine/ws/cmd/flowit-run -allow-origin http://localhost:5317` mit den Node-Typen der
  Runner- und der Pipeline-Demo; Seiten `examples/runner/go.html?transport=sse|sse-post|websocket&server=http://localhost:8787`
  und `examples/pipeline/?transport=websocket|sse&server=http://localhost:8787`. Unter-Flows löst er aus `flow.flows`
  auf (Runner-Option `resolve`), siehe [go-engine.md](go-engine.md#beispielserver-flowit-run).
