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
    dabei ausgewertet, und zwar höchstens einmal je Lauf (das Ergebnis wird gemerkt). Kommt der Wert von einem Exec-Node,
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
als `node.output`, **nach Handle-ID sortiert** (Code-Einheiten), vor `node.status: done`.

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

### Zyklen

Vor dem Start sucht die Engine Zyklen über alle Edges (Daten und Exec, Selbstschleifen zählen). Gibt es einen, laufen
keine Nodes: Die Zyklus-Nodes bekommen `error` mit Meldung `cycle`, der Lauf endet mit `run.error` und
`cycle: <ids>`. Schleifen (erlaubte Exec-Zyklen, Blueprint `allowCycles.exec`) führt die Engine in dieser Version nicht aus.

## Laufprotokoll

Definiert in `src/engine/protocol.ts` (Typ `RunMessage`, aus dem Core exportiert; Prüfung `isRunMessage` aus
`Flowit.plugins.engine`). Jede Nachricht trägt die `runId` des Laufs.

| Nachricht | Felder | Bedeutung |
|---|---|---|
| `run.start` | – | erste Nachricht eines Laufs |
| `node.status` | `id`, `status`, `message?`, `progress?` | `queued`, `running`, `done`, `warning`, `error`, `skipped` (Status des Plugins `status`); wiederholtes `running` mit `progress`/`message` ist ein Zwischenstand |
| `edge.status` | `id`, `status` | `active` (Wert/Auslösung unterwegs), `done`, `error` |
| `node.output` | `id`, `handle`, `value` | Ausgabewert (JSON) |
| `run.end` | – | Ende ohne Fehler |
| `run.error` | `message` | Ende mit Fehler: `stopped`, `failed: …`, `cycle: …` (Runner zusätzlich `connection lost`, `connection closed`) |

Folge je Node: `queued` → `running` (→ Zwischenstände) → `node.output`* → `done` | `error`; oder direkt `skipped`.
Edges: `active`, sobald ein Wert über sie geliefert oder sie ausgelöst wird; sie enden mit dem Ergebnis ihres Ziels
(`done`, wenn das Ziel fertig ist, sonst `error`). Kein `active` bleibt am Ende stehen.

Die Referenz-Engine meldet nach einem fertigen Node in dieser Reihenfolge: `node.output` (sortiert), `done`, eingehende
Edges `done`, ausgehende Edges `active`, dann `queued` bzw. `skipped` der Ziele. Andere Engines dürfen anders
verschränken, solange die Regeln der Konformitätsfälle gelten.

## Plugin `runner`

```js
runner({
  transport: 'local',          // 'local' | 'sse' | 'websocket' | eigene Funktion
  engine,                      // für 'local'
  url: (req) => '/runs?...',   // für 'sse'/'websocket' (Text oder Funktion der Anfrage)
  control: (cmd, runId) => {}, // Rückkanal für 'sse': 'stop' | 'step' | 'resume'
  lockWhileRunning: false,     // readonly während des Laufs, danach vorheriger Wert
  clearOnRun: true,            // vor jedem Lauf alle Status löschen
  outputBadge: false,          // Ausgabewerte als Badge am fertigen Node (oder Funktion (id, outputs) => Text)
  onMessage: (m) => {},        // jede gültige Nachricht
});
```

| API | Wirkung |
|---|---|
| `run(inputs?)` | Startet einen Lauf; Rückgabe: Promise mit `{ runId, ok, error?, outputs }`. Läuft schon einer, kommt dessen Promise zurück; im Einzelschritt läuft er frei weiter. |
| `step(inputs?)` | Ohne Lauf: startet im Einzelschritt und führt den ersten Node aus. Sonst: nächster Node (schaltet einen freien Lauf in den Einzelschritt). |
| `stop()` | Bricht ab (Ende `run.error` mit `stopped`). |
| `state` | `idle`, `running`, `paused` (Einzelschritt, kein Node läuft). |
| `runId`, `outputs` | des aktuellen bzw. letzten Laufs; `outputs = { [nodeId]: { [handle]: wert } }`. |

Der Runner braucht das Plugin `status` (sonst wirft `run()` einen Fehler mit Hinweis). Er schreibt `node.status` und
`edge.status` dorthin, der Laufzustand bleibt außerhalb des Dokuments (keine Changes, kein Undo, nicht in FlowJSON).
Nachrichten mit fremder `runId` und ungültige Nachrichten verwirft er. Schickt er einen Lauf ab, geht `flow.toJSON()` an
die Engine; Änderungen danach wirken erst im nächsten Lauf.

**Mit `subflows`:** Der Runner merkt sich den Status seines Laufs je Node und Edge. Angezeigt wird er nur auf der Ebene,
auf der der Lauf gestartet wurde; wechselt man während (oder nach) dem Lauf in einen Unter-Flow, entfernt er seine Status
dort (gleiche IDs bekommen keinen fremden Status) und stellt sie beim Zurückkehren wieder her, auch den Endstand eines
inzwischen beendeten Laufs. Nachrichten, die unterwegs eintreffen, landen im gemerkten Stand. Der Wechsel bleibt erlaubt
(`lockWhileRunning` sperrt nur das Bearbeiten).

**Events** am Flow (in `FlowEventMap` seit P45a, typisiert): `runmessage` (jede gültige `RunMessage`) und
`runstatechange` (`{ state, prev, runId }`; beim Wechsel auf `running` ist `runId` noch `undefined`, die ID kommt mit
`run.start`). `RunnerEventMap` bleibt als veralteter Alias.

```js
flow.on('runstatechange', ({ state, runId }) => console.log(state, runId));
flow.on('runmessage', (m) => { if (m.type === 'node.status') console.log(m.id, m.status); });
```

## Als Web Component

Token `runner` im Attribut `plugins`; es bringt `status` mit und, beim Transport `local` (Default), die Referenz-Engine
(Token `engine`, mit der Core-Datei nachgeladen). Optionen aus JSON per `data-plugin-options` unter `runner`
(`transport`, `url`, `lockWhileRunning`, `clearOnRun`, `outputBadge: true`); Funktionen (eigener Transport, `control`,
`url(req)`, `outputBadge(id, outputs)`) gibt es nur über JavaScript mit `createFlow`. Die Node-Typen der Engine setzt der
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

Am Element: `run(inputs?)`, `step(inputs?)`, `stop()`, `runState`. Mit Server statt lokaler Engine:
`{ "runner": { "transport": "sse", "url": "/runs/stream" } }` (dann wird `engine` nicht geladen). Demo:
`examples/web-component/subflows-runner.html`.

## Transporte

### `local`

Die Engine läuft im selben Thread, Nachrichten kommen synchron. Rechenintensive Node-Typen sollten selbst in einen
Worker auslagern oder einen eigenen Transport nutzen (unten).

### `sse`

`new EventSource(url(req))`; jede `message` ist eine `RunMessage` als JSON (`data: {...}\n\n`). Der Host baut die URL
und übergibt dort Flow und Eingaben (z. B. eine zuvor per `fetch` angelegte Lauf-ID). Bricht die Verbindung vor
`run.end`/`run.error` ab, endet der Lauf mit `run.error` `connection lost` (laufende Nodes `skipped`). SSE hat keinen
Rückkanal: `stop()`, `step()` und `resume()` rufen `control(cmd, runId)` auf (z. B. `fetch('/runs/' + id + '/stop')`), der
Server meldet das Ende über den Strom. Ohne `control` beendet `stop()` den Lauf lokal (`stopped`) und schließt den
Strom; `step()` wirft.

### `websocket`

`new WebSocket(url)`; nach dem Öffnen schickt der Runner `{ "type": "run", "flow": FlowJSON, "inputs": {…}, "step": false }`,
danach Befehle `{ "type": "stop" | "step" | "resume", "runId": "…" }` (vor dem Öffnen gesendete werden nachgereicht).
Eingehend ist jeder Frame eine `RunMessage` als JSON. Schließt der Server vor dem Ende, endet der Lauf mit
`connection closed`.

### Eigener Transport

```js
const viaWorker = (req, sink) => {
  const w = new Worker('/engine-worker.js');
  w.onmessage = (e) => sink.message(e.data);   // RunMessage
  w.onerror = () => sink.fail('worker failed');
  w.postMessage({ type: 'run', ...req });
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
  nodeTypes: {
    // Name = data.op, sonst node.type (eigene Zuordnung: typeOf(node))
    fetch: {
      async run(inputs, ctx) {
        ctx.progress(0.1);                                  // node.status running, progress 0.1
        const r = await fetch(inputs.url, { signal: ctx.signal });
        ctx.message(`HTTP ${r.status}`);                    // Meldung am laufenden Node
        return { body: await r.text(), status: r.status };  // Ausgänge
      },
    },
    upper: (inputs) => String(inputs.in).toUpperCase(),    // kein Objekt: gilt als { out: wert }
  },
});
const run = engine.start(flow.toJSON(), { inputs, step: false, onMessage: (m) => {} });
run.stop(); run.step(); run.resume(); run.state; await run.done;   // letzte Nachricht
const messages = await engine.run(flow.toJSON());                  // alle Nachrichten
```

`ctx`: `node`, `runId`, `signal` (AbortSignal), `progress(0..1)`, `message(text)`, `log(...args)` (an `onLog`).

## Konformität und Go-Engine

Die produktive Engine soll serverseitig in Go laufen: als Go-Modul `go/engine/` in diesem Repository (FL-81,
[`plan-etappe4.md`](plan-etappe4.md)). Sie
hält sich an dasselbe Protokoll und an die Fälle in `tests/engine-cases/` (Format, Test-Operationen und Vergleichsregeln:
[README](../tests/engine-cases/README.md)). Hinweise:

- Map-Reihenfolge ist in Go zufällig: `node.output` nach Handle-ID sortieren, Ziele und Edges in Dokumentreihenfolge.
- Fehlermeldungen in `run.error` exakt wie oben (`stopped`, `failed: a, b`, `cycle: a, b`).
- Parallele Ausführung ist erlaubt; die Fälle prüfen nur die Ordnung, die die Semantik festlegt.
- Transport: SSE (`data:` je Nachricht) oder WebSocket mit den Befehlen oben; der Runner braucht nichts weiter.

### Server-Seite in Go (P48)

- **SSE:** Paket `github.com/mind-vm/flowit/go/engine/sse`. `GET …/stream?flow=…&inputs=…&step=1&runId=…` startet den
  Lauf und streamt die Nachrichten, `POST …/{runId}/{stop|step|resume}` ist der Rückkanal. Weil `control` im
  Einzelschritt schon vor `run.start` gerufen wird, vergibt der Host die Lauf-ID in `url(req)` und nutzt sie in
  `control` (Beispiel in [`go/engine/README.md`](../go/engine/README.md#transporte)); der Server wartet kurz auf einen
  Lauf, dessen Strom noch nicht steht.
- **WebSocket:** Modul `github.com/mind-vm/flowit/go/engine/ws` (eigenes `go.mod`, `github.com/coder/websocket`), genau
  der Befehlssatz oben; Origin-Prüfung per Default gleiche Origin.
- Schließt der Client die Verbindung, stoppt der Server den Lauf.
- Beispielserver `go run ./go/engine/ws/cmd/flowit-run -allow-origin http://localhost:5317` mit den Node-Typen der
  Runner-Demo; Seite `examples/runner/go.html?transport=sse|websocket&server=http://localhost:8787`.
