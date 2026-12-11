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

- **P46 (dieser Stand):** Modul, `flowjson`-Typen, `RunMessage`, Konformitäts-Harness, Dataflow vollständig
  (inkl. Stop und Einzelschritt im Dataflow). Flows mit Exec-Pins enden vorerst mit `run.error`
  `unsupported: controlflow`.
- **P47:** Controlflow (Exec-Pins, auch an Subflow-Ports): alle Fälle grün.
- **P48:** Transporte `sse` und `ws`, Beispielserver.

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

## Prüfen

`npm run check:go` im Repository-Wurzelverzeichnis (oder `go vet ./... && go test ./...` hier). Die Tests lesen
`../../tests/engine-cases/*.json` direkt.
