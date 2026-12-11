# Go-Engine für Flowit

Ausführungs-Engine für FlowJSON-Dokumente in Go: führt einen Flow nach der Semantik aus
[`docs/runner.md`](../../docs/runner.md) aus und meldet den Lauf im Laufprotokoll (`RunMessage`, JSON wie
`src/engine/protocol.ts`), das das Plugin `runner` im Editor versteht. Gegenstück zur JS-Referenz-Engine
`src/engine/engine.ts`; beide prüfen sich gegen dieselben Konformitätsfälle
[`tests/engine-cases/`](../../tests/engine-cases/README.md) (FL-81..FL-86, [`docs/plan-etappe4.md`](../../docs/plan-etappe4.md)).

```
go get github.com/mind-vm/flowit/go/engine
```

Nur Standardbibliothek, Go ≥ 1.24. Versionen als Tags `go/engine/vX.Y.Z` (FL-82); noch kein Release.

## Status

- **P46:** Modul, `flowjson`-Typen, `RunMessage`, Konformitäts-Harness, Dataflow.
- **P47 (dieser Stand):** Dataflow und Controlflow vollständig, alle 14 Konformitätsfälle grün. Controlflow: Exec-Pins
  (Blueprint und Subflow-Ports, auch im Ein-Pin-Format), Start-Nodes parallel, Ketten Tiefe zuerst, Exec-Ausgänge in
  Pin-Reihenfolge (Rückgabe `false` feuert nicht), Daten-Eingänge bei Bedarf gezogen, reine Nodes höchstens einmal je
  Lauf, letzte Ausgabe je Exec-Node, nicht gelaufene Exec-Nachfolger von Fehlern `skipped`. Stop, Kontext-Abbruch,
  Einzelschritt und Zyklen in beiden Betriebsarten.
- **P48:** Transporte `sse` (Paket `go/engine/sse`) und `websocket` (Modul `go/engine/ws`), Beispielserver
  `go/engine/ws/cmd/flowit-run`.

## Ausführung

Eine Goroutine je Lauf hält den Zustand und erzeugt alle Nachrichten; Node-Typen laufen je Aufruf in einer eigenen
Goroutine (unabhängige Nodes und Ketten parallel) und melden ihr Ergebnis zurück. Im Controlflow sind die Wartestellen
der JS-Engine (`await` in `fire`/`pull`) Fortsetzungen, die die Lauf-Goroutine nach dem Ergebnis aufruft. Bereite Nodes
beider Betriebsarten gehen durch dieselbe Warteschlange: im Einzelschritt startet je `Step()` genau einer, zuerst
bereit, zuerst dran (gleichzeitig bereit gewordene in Dokumentreihenfolge). Ein Exec-Node, den zwei Ketten auslösen,
läuft zweimal; jeder Aufruf hat seinen eigenen Kontext.

## Kurz

```go
e := engine.New(engine.NodeTypes{
	"add": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
		return engine.Values{"out": in["a"].(float64) + in["b"].(float64)}, nil
	},
})
flow, _ := flowjson.Parse(data)
run := e.Start(ctx, flow, engine.RunOptions{Inputs: map[string]engine.Values{"x": {"value": 2.0}}})
for m := range run.Messages() { /* an den Client streamen */ }
_, err := run.Wait() // *engine.RunError bei run.error
```

`Run.Stop()`, `Step()`, `Resume()`, `State()`; Nachrichten wahlweise per `Run.Messages()` (Kanal, von Anfang an,
beliebig viele Leser) oder `RunOptions.OnMessage` (Callback in Protokollreihenfolge). `e.Run(ctx, flow, opts)` liefert
alle Nachrichten auf einmal.

## Transporte

Die Server-Seite der Runner-Transporte (`docs/runner.md`, Abschnitt Transporte). Beide stoppen den Lauf, wenn der
Client die Verbindung schließt: Der Runner wertet das als Ende (`connection lost` bzw. `connection closed`), niemand
könnte den Lauf danach noch sehen oder steuern.

### `sse` (Paket `github.com/mind-vm/flowit/go/engine/sse`, nur Standardbibliothek)

```go
srv := sse.New(e, sse.Options{}) // Source, Heartbeat (15 s), ControlWait (5 s), OnStart
mux.Handle("/runs/", http.StripPrefix("/runs", srv))
```

| Route | Wirkung |
|---|---|
| `GET /stream?flow=…&inputs=…&step=1&runId=…` | Startet einen Lauf und streamt jede `RunMessage` als `data: {...}\n\n` (`text/event-stream`, Flush je Nachricht, `: ping` als Heartbeat). Ende des Stroms nach `run.end`/`run.error`. Ungültige Anfrage: 400 vor dem Strom, belegte `runId`: 409. |
| `POST /{runId}/{stop\|step\|resume}` | Rückkanal `control`: 204; 404, wenn kein Lauf mit der ID offen ist; 400 für unbekannte Befehle. |

So läuft es mit dem Runner (`transport: 'sse'`): Die Funktion `url(req)` des Hosts vergibt eine Lauf-ID und baut die
Query aus `req` (`flow` und `inputs` als JSON, `step` als `1`/`0`, `runId`); `control(cmd)` schickt
`POST …/{runId}/{cmd}` mit derselben ID. Die eigene ID ist nötig, weil der Runner im Einzelschritt `control('step')`
direkt nach dem Start aufruft, bevor `run.start` (und damit die Server-ID) angekommen ist; ein solcher Befehl wartet
bis zu `ControlWait`, bis der Strom den Lauf angelegt hat. Statt der Query kann `Options.Source` Flow und Eingaben
anders beschaffen (z. B. aus einer Datenbank per ID; `*sse.HTTPError` für eigene Status). Die `Registry()` hält die
offenen Läufe; ein Lauf wird beim Ende seines Stroms ausgetragen.

```js
let id;
runner({
  transport: 'sse',
  url: (req) => {
    id = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const q = new URLSearchParams({ flow: JSON.stringify(req.flow), inputs: JSON.stringify(req.inputs), step: req.step ? '1' : '0', runId: id });
    return `/runs/stream?${q}`;
  },
  control: (cmd) => fetch(`/runs/${id}/${cmd}`, { method: 'POST' }),
});
```

Die Query begrenzt die Flow-Größe (Go-Server: 1 MiB Header per Default, Proxys oft weniger); für große Flows den Flow
vorher selbst ablegen und per `Source` laden. Die Handler prüfen keine Berechtigung und keine Origin: Authentifizierung,
CSRF-Schutz für den Steuer-Endpunkt und CORS gehören in die Middleware des Hosts.

### `websocket` (Modul `github.com/mind-vm/flowit/go/engine/ws`)

Eigenes Go-Modul, damit `engine` und `sse` ohne Abhängigkeiten bleiben; einzige Abhängigkeit ist
`github.com/coder/websocket` (v1.8.15, die letzte Version für Go 1.24; v1.8.16 verlangt Go 1.26).

```go
mux.Handle("GET /ws", ws.New(e, ws.Options{OriginPatterns: []string{"localhost:5173"}}))
```

Eine Verbindung je Lauf: zuerst `{"type":"run","flow":…,"inputs":…,"step":false}` (optional `runId`), danach
`{"type":"stop"|"step"|"resume","runId":"…"}` (fehlende `runId` gilt für den Lauf der Verbindung, fremde werden
verworfen). Jede `RunMessage` geht als Text-Frame; nach dem Ende schließt der Server mit 1000. Ein ungültiger
Startbefehl (oder ein Fehler aus `Options.Prepare`) kommt als `run.error` mit `runId` `rejected` und Close 1008 zurück,
damit der Runner die Meldung zeigt. Origin: Browser-Verbindungen nur von der eigenen Origin, weitere per
`OriginPatterns` (Muster von coder/websocket, mit oder ohne Schema); Anfragen ohne `Origin` (keine Browser) sind
erlaubt. Weitere Optionen: `ReadLimit` (8 MiB), `StartTimeout` (30 s), `WriteTimeout` (10 s), `OnStart`.

## Beispielserver `flowit-run`

`go/engine/ws/cmd/flowit-run` führt die Node-Typen der Runner-Demo aus (`start`, `const`, `mul`, `slow`, `check`,
`show`, wie in `examples/runner/index.html`) und bedient `GET /healthz`, `GET /runs/stream`, `POST /runs/{runId}/{cmd}`
und `GET /ws`.

```
go run ./go/engine/ws/cmd/flowit-run -allow-origin http://localhost:5317
# dann http://localhost:5317/examples/runner/go.html?server=http://localhost:8787
```

Flags (Umgebungsvariable): `-addr` (`FLOWIT_RUN_ADDR`, Default `127.0.0.1:8787`, Port 0 = frei), `-allow-origin`
(`FLOWIT_RUN_ALLOW_ORIGIN`, Komma-getrennt, `*` nur zum Entwickeln; gilt für CORS und WebSocket), `-slow`
(`FLOWIT_RUN_SLOW`, Dauer eines der vier Teilschritte von `slow`, Default `400ms`). Die erste Zeile auf stdout ist
`flowit-run: listening on http://HOST:PORT`; `tests/e2e/runner-go.spec.ts` startet den Server so auf einem freien Port.

## Module beziehen

```
go get github.com/mind-vm/flowit/go/engine        # Engine, flowjson, sse
go get github.com/mind-vm/flowit/go/engine/ws     # WebSocket (zieht engine mit)
```

Im Repository verbindet `go.work` (Wurzelverzeichnis) beide Module: `go/engine/ws` nutzt `go/engine` aus dem
Arbeitsbaum, ohne `replace` in `go/engine/ws/go.mod`. Ein `replace` würde Nutzern nicht schaden (Go ignoriert es in
Abhängigkeiten), aber `go install github.com/mind-vm/flowit/go/engine/ws/cmd/flowit-run@version` lehnt Module mit
`replace` ab. Bis zum ersten Release verweist `go/engine/ws/go.mod` auf eine Pseudo-Version von `go/engine`; beim
Release wird zuerst `go/engine/vX.Y.Z` getaggt, dann die Anforderung in `go/engine/ws/go.mod` auf diese Version gesetzt
und `go/engine/ws/vX.Y.Z` getaggt. Außerhalb des Workspace (`GOWORK=off`) baut `ws` erst gegen ein Release, das `sse`
enthält.

## Prüfen

`npm run check:go` im Repository-Wurzelverzeichnis (oder `go vet ./... && go test ./...` hier und in `ws/`). Die Tests
lesen `../../tests/engine-cases/*.json` direkt. E2E gegen den Beispielserver: `tests/e2e/runner-go.spec.ts` (ohne Go
übersprungen).
