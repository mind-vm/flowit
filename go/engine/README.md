# Go-Engine für Flowit

Ausführungs-Engine für FlowJSON-Dokumente in Go: führt einen Flow nach der Semantik aus
[`docs/runner.md`](../../docs/runner.md) aus und meldet den Lauf im Laufprotokoll (`RunMessage`, JSON wie
`src/engine/protocol.ts`), das das Plugin `runner` im Editor versteht. Gegenstück zur JS-Referenz-Engine
`src/engine/engine.ts`; beide prüfen sich gegen dieselben Konformitätsfälle
[`tests/engine-cases/`](../../tests/engine-cases/README.md).

**Anleitung: [`docs/go-engine.md`](../../docs/go-engine.md)** (Node-Typen, `Run`/`Start`, SSE- und WebSocket-Handler,
Steuerung, Origin/CORS, Beispielserver, Konformität, Versionierung, Grenzen).

```
go get github.com/mind-vm/flowit/go/engine@v0.2.0      # Engine, flowjson, sse (nur Standardbibliothek)
go get github.com/mind-vm/flowit/go/engine/ws@v0.2.0   # WebSocket (eigenes Modul, github.com/coder/websocket)
```

Go ≥ 1.24. Versionen als Tags `go/engine/vX.Y.Z` bzw. `go/engine/ws/vX.Y.Z` (FL-82).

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

mux.Handle("/runs/", http.StripPrefix("/runs", sse.New(e, sse.Options{}))) // Transport sse
mux.Handle("GET /ws", ws.New(e, ws.Options{}))                            // Transport websocket (Modul ws)
```

## Aufbau

| Pfad | Inhalt |
|---|---|
| `engine.go`, `run.go`, `graph.go`, `control.go`, `loop.go`, `subflow.go`, `protocol.go` | Engine: eine Goroutine je Lauf hält den Zustand und erzeugt alle Nachrichten; Node-Typen laufen je Aufruf in einer eigenen Goroutine. Im Controlflow sind die Wartestellen der JS-Engine Fortsetzungen, die die Lauf-Goroutine nach dem Ergebnis aufruft. Bereite Nodes beider Betriebsarten gehen durch dieselbe Warteschlange (Einzelschritt: je `Step()` genau einer, zuerst bereit, zuerst dran). Schleifen-Nodes `loop.for-each`/`loop.while` (`loop.go`, FL-88) laufen in der Lauf-Goroutine selbst; ihr Start geht ebenfalls durch die Warteschlange. Unter-Flows (`subflow.go`, FL-90/FL-91): Ein Lauf besteht aus Ebenen (`level`: Wurzel und je ausgeführtem Subflow-Node eine innere mit eigenem Zustand); Warteschlange, Einzelschritt und Stop teilen sich alle Ebenen, Nachrichten innerer Ebenen tragen `Path`. Der Resolver (`WithResolver`, je Lauf `RunOptions.Resolver` mit Vorrang) läuft in einer eigenen Goroutine. `bundle.go`: `TakeBundle` macht aus dem mitgeschickten Feld `flow.flows` (Runner-Option `resolve`) einen Resolver je Lauf. |
| `flowjson/` | FlowJSON-Typen |
| `sse/` | Transport `sse`: `POST /` (Lauf anlegen), `GET /stream` (streamen), `POST /{runId}/{cmd}` (Steuerung); Resolver je Lauf über `Request.Resolver` (wie `ws.Request`) |
| `ws/` | eigenes Modul: Transport `websocket` und Beispielserver `ws/cmd/flowit-run` |
| `conformance_test.go`, `testops_test.go` | Harness für `tests/engine-cases/*.json` |

Im Repository verbindet `go.work` (Wurzelverzeichnis) beide Module: `go/engine/ws` nutzt `go/engine` aus dem
Arbeitsbaum, ohne `replace` in `go/engine/ws/go.mod` (ein `replace` würde `go install …/flowit-run@version` brechen).
`GOWORK=off` baut gegen die in `go/engine/ws/go.mod` angeforderte Version.

## Prüfen

`npm run check:go` im Repository-Wurzelverzeichnis (oder `go vet ./... && go test ./...` hier und in `ws/`). E2E gegen
den Beispielserver: `tests/e2e/runner-go.spec.ts` (ohne Go übersprungen).
