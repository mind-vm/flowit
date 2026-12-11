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
- **P48 (folgt):** Transporte `sse` und `ws`, Beispielserver `cmd/flowit-run`.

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

## Prüfen

`npm run check:go` im Repository-Wurzelverzeichnis (oder `go vet ./... && go test ./...` hier). Die Tests lesen
`../../tests/engine-cases/*.json` direkt.
