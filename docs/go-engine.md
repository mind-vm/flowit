# Go-Engine

Flows auf dem Server ausführen: Die Go-Engine führt FlowJSON-Dokumente nach der Semantik aus [`runner.md`](runner.md)
aus und meldet den Lauf im Laufprotokoll (`RunMessage`), das das Plugin `runner` im Editor versteht. Sie ist das
Gegenstück zur JS-Referenz-Engine (`Flowit.plugins.engine`) und prüft sich gegen dieselben Konformitätsfälle
(`tests/engine-cases/`). Entscheidungen: FL-81..FL-86 in [`plan-etappe4.md`](plan-etappe4.md).

Wann die Go-Engine, wann die JS-Engine:

| Lage | Engine |
|---|---|
| Node-Typen brauchen Server-Ressourcen (Datenbank, Dateien, Geheimnisse, lange Laufzeit), mehrere Nutzer, Läufe müssen das Schließen des Browsers überleben können | Go-Engine hinter `sse` oder `websocket` |
| Demo, Prototyp, reine Rechnung im Browser, offline | JS-Engine mit Transport `local` |

## Module und Importpfade

| Importpfad | Inhalt | Abhängigkeiten |
|---|---|---|
| `github.com/mind-vm/flowit/go/engine` | Engine (`New`, `Start`, `Run`), `RunMessage`, `NodeType`, `Ctx` | nur Standardbibliothek |
| `github.com/mind-vm/flowit/go/engine/flowjson` | FlowJSON-Typen, `Parse` (unbekannte Felder bleiben erhalten) | – (gleiches Modul) |
| `github.com/mind-vm/flowit/go/engine/sse` | Server-Seite des Transports `sse` (`http.Handler`) | – (gleiches Modul) |
| `github.com/mind-vm/flowit/go/engine/ws` | Server-Seite des Transports `websocket` (`http.Handler`), **eigenes Modul** | `github.com/coder/websocket` |
| `github.com/mind-vm/flowit/go/engine/ws/cmd/flowit-run` | Beispielserver mit beiden Transporten | – (im Modul `ws`) |

`engine`, `flowjson` und `sse` sind ein Modul ohne Abhängigkeiten; WebSocket liegt in einem eigenen Modul, weil die
Standardbibliothek keinen WebSocket-Server hat. Go ≥ 1.24.

## Installation

```
go get github.com/mind-vm/flowit/go/engine@v0.2.0      # Engine, flowjson, sse
go get github.com/mind-vm/flowit/go/engine/ws@v0.2.0   # nur für WebSocket (zieht engine mit)
```

Das npm-Paket enthält `go/` nicht; JS-Nutzer merken von der Go-Engine nichts.

## Node-Typen und ein Lauf

Ein Node-Typ ist eine Funktion: Eingänge nach Handle-ID rein, Ausgänge nach Handle-ID raus. Welcher Typ zu einem Node
gehört, steht in `data.op` (sonst `node.type`; eigene Zuordnung mit `engine.WithTypeOf`). Ein Fehler macht den Node
`error` (Meldung = `err.Error()`, ein `panic` ebenso); nachgelagerte Nodes werden `skipped`.

```go
package main

import (
	"context"
	"fmt"
	"os"

	"github.com/mind-vm/flowit/go/engine"
	"github.com/mind-vm/flowit/go/engine/flowjson"
)

func main() {
	e := engine.New(engine.NodeTypes{
		"const": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			return engine.Values{"out": in["value"]}, nil
		},
		"add": func(_ engine.Ctx, in engine.Values) (engine.Values, error) {
			a, _ := in["a"].(float64) // JSON-Zahlen sind float64
			b, _ := in["b"].(float64)
			return engine.Values{"out": a + b}, nil
		},
		"fetch": func(ctx engine.Ctx, in engine.Values) (engine.Values, error) {
			ctx.Progress(0.1)         // node.status running, progress 0.1
			ctx.Message("verbinde …") // Meldung am laufenden Node
			select {                  // auf Stop hören
			case <-ctx.Context().Done():
				return nil, ctx.Context().Err()
			default:
			}
			return engine.Values{"body": "…"}, nil
		},
	})

	data, _ := os.ReadFile("flow.json") // FlowJSON, z. B. aus flow.toJSON()
	flow, err := flowjson.Parse(data)
	if err != nil {
		panic(err)
	}

	// Alles auf einmal: Nachrichten des ganzen Laufs, *engine.RunError bei run.error.
	msgs, err := e.Run(context.Background(), flow, engine.RunOptions{
		Inputs: map[string]engine.Values{"x": {"value": 5.0}}, // überschreiben data.values
	})
	fmt.Println(len(msgs), err)

	// Oder gestartet und gesteuert.
	run := e.Start(context.Background(), flow, engine.RunOptions{Step: true, RunID: "eigene-id"})
	go func() {
		for m := range run.Messages() { // von Anfang an, beliebig viele Leser
			fmt.Println(m.Type, m.ID, m.Status)
		}
	}()
	run.Step()   // nächster Node (Einzelschritt)
	run.Resume() // frei weiterlaufen
	last, err := run.Wait()
	fmt.Println(last.Type, err)
}
```

`Ctx`: `Context()` (endet bei Stop oder Abbruch des Start-Kontexts), `Node()`, `NodeID()`, `RunID()`, `Progress(0..1)`,
`Message(text)`, `Log(...)` (an `RunOptions.OnLog`), `Warn(text)` (Endstatus `warning` statt `done`, `message` = letzte
Warnung; jede Warnung zusätzlich an `OnLog` mit den Argumenten `"warning", text`; siehe
[Warnungen](runner.md#warnungen); ab `go/engine` v0.2.0). `RunOptions`: `Inputs`, `Step`, `RunID` (vorgegebene
Lauf-ID; leer: zufällig), `OnMessage` (Callback in Protokollreihenfolge statt Kanal), `OnLog`, `MaxIterations` (Grenze je Schleife für
diesen Lauf; < 1: Wert der Engine), `MaxDepth` (Verschachtelung der Unter-Flows für diesen Lauf; < 1: Wert der
Engine), `Resolver` (Unter-Flows für diesen Lauf; Vorrang vor `WithResolver`; nil: der der Engine). `Run`: `ID()`,
`Messages()`, `History()`, `State()` (`idle`, `running`, `paused`), `Stop()`, `Step()`, `Resume()`, `Done()`, `Wait()`.

Unabhängige Nodes und Ketten laufen parallel (eine Goroutine je Aufruf); die Reihenfolge der Nachrichten ist so streng,
wie die Semantik und die Konformitätsfälle es verlangen. Controlflow (Exec-Pins im Blueprint und an Subflow-Ports),
Zyklen-Prüfung vor dem Start, Stop und Einzelschritt gelten wie in [`runner.md`](runner.md#semantik).

**Schleifen** (ab `go/engine` v0.2.0, FL-88/FL-89): Die Typen `loop.for-each` (`engine.LoopForEach`) und `loop.while`
(`engine.LoopWhile`) sind eingebaut; ein Node mit diesem `data.op` und Exec-Pins (`body`, `done`) braucht keinen
Eintrag in `NodeTypes` (ein gleichnamiger wird nie aufgerufen). `items` darf jeder Slice sein (`[]any` aus JSON, aber
auch `[]string` aus einem Node-Typ). Grenze je Schleife: `engine.New(types, engine.WithMaxIterations(1000))`, je Lauf
`RunOptions.MaxIterations`, Default `engine.MaxIterations` (10000); darüber endet die Schleife mit `error`
`max iterations`. Semantik (Durchläufe, Neuauswertung reiner Nodes, Fehler im Körper, Stop, Einzelschritt):
[Schleifen](runner.md#schleifen).

```go
e := engine.New(types, engine.WithMaxIterations(1000))
run := e.Start(ctx, flow, engine.RunOptions{MaxIterations: 50}) // dieser Lauf: höchstens 50 Durchläufe je Schleife
```

**Unter-Flows** (ab `go/engine` v0.2.0, FL-90/FL-91): Mit `engine.WithResolver` führt die Engine Nodes vom Typ
`subflow` (`engine.Subflow`) selbst aus, mit `RunOptions.Resolver` nur für einen Lauf (Vorrang vor `WithResolver`, wie
`start(flow, { resolve })` in JS): Der `Resolver` (`func(ctx context.Context, flowID string) (flowjson.Flow,
error)`, eigene Goroutine, `ctx` endet bei Stop) liefert das Dokument zu `data.flowId`, der Unter-Flow läuft als eigene
Ebene. Ports `subflow-input`/`subflow-output` sind dort eingebaut (Pins wie im Plugin `subflows`, `engine.SubflowPorts`).
Nachrichten innerer Ebenen tragen `RunMessage.Path` (JSON `path`, IDs der Subflow-Nodes von der Wurzel; Wurzel: leer und
nicht geschrieben). Verschachtelung höchstens `engine.WithMaxDepth(n)` bzw. `RunOptions.MaxDepth`, Default
`engine.MaxDepth` (16); darüber `error` `max depth`. Weitere Meldungen am Subflow-Node: `missing flowId`, `cycle`
(Zyklus über Ebenen), `resolve: <Fehler>`, `subflow: <innere IDs>`. Ohne Resolver ist `subflow` ein gewöhnlicher
Node-Typ. Semantik (Status des Subflow-Nodes, Exec, Einzelschritt und Stop über Ebenen): [Subflows](runner.md#subflows).
Die Pakete `sse` und `ws` reichen `path` unverändert durch; das Plugin `runner` zeigt damit den Status jeder Ebene
([Unter-Flows mit dem Runner](runner.md#unter-flows-mit-dem-runner)). Woher der Resolver die Dokumente nimmt, entscheidet
der Server: eigene Ablage (Beispiel unten) oder die Unter-Flows, die der Runner mit der Option `resolve` im Feld
`flow.flows` mitschickt (so der [Beispielserver](#beispielserver-flowit-run)).

```go
e := engine.New(types,
	engine.WithResolver(func(ctx context.Context, flowID string) (flowjson.Flow, error) {
		b, err := os.ReadFile(filepath.Join("flows", filepath.Base(flowID)+".json"))
		if err != nil {
			return flowjson.Flow{}, err
		}
		return flowjson.Parse(b)
	}),
	engine.WithMaxDepth(8),
)

// Je Lauf, z. B. für die Unter-Flows, die der Runner mit diesem Lauf im Feld `flows` geschickt hat:
r, err := engine.TakeBundle(&flow) // nimmt `flows` aus flow; nil, wenn das Feld fehlt
if err != nil {
	return err
}
run := e.Start(ctx, flow, engine.RunOptions{Resolver: r})
```

`engine.TakeBundle(&flow)` (Feldname `engine.BundleField`) prüft jedes Dokument des Bündels einmal, entfernt das Feld aus
`flow.Extra` und liefert einen Resolver, der je Aufruf eine eigene Kopie liefert (unbekannte ID: `unknown flow
"<flowId>"`). Fehlt das Feld, sind Resolver und Fehler nil, der Lauf nutzt den Resolver der Engine. Die Server-Transporte
nehmen einen Resolver je Lauf im Feld `Resolver` von `sse.Request` bzw. `ws.Request` an (siehe unten).

## SSE-Handler einhängen

```go
import "github.com/mind-vm/flowit/go/engine/sse"

srv := sse.New(e, sse.Options{})
mux.Handle("/runs/", http.StripPrefix("/runs", srv))
```

| Route (unter `/runs/`) | Wirkung |
|---|---|
| `POST /runs/` | Lauf anlegen: Body `{"runId":"…","flow":{…},"inputs":{…},"step":false}` (JSON, `runId` optional). 201 `{"runId":"…"}`; 400 ungültig, 409 ID angelegt oder in Lauf, 413 zu groß. Der Lauf startet erst mit dem Strom. |
| `GET /runs/stream?runId=…` | Angelegten Lauf starten und streamen (einmalig); 404, wenn er nie angelegt wurde, verfallen oder schon abgeholt ist. |
| `GET /runs/stream?flow=…&inputs=…&step=1&runId=…` | Lauf aus der Query starten und streamen (`runId` optional); 400 ungültig, 409 ID in Lauf. |
| `POST /runs/{runId}/{stop\|step\|resume}` | Steuerung (Runner-Option `controlUrl: '/runs/{runId}/{cmd}'` oder `control`): 204; 404 kein Lauf mit der ID; 400 unbekannter Befehl. |

Der Strom ist `text/event-stream`: je `RunMessage` eine Zeile `data: {...}` mit Flush, `: ping` als Heartbeat, Ende
nach `run.end`/`run.error`. Schließt der Client den Strom, stoppt der Lauf.

Im Editor (Runner seit P49, der die Lauf-ID selbst vergibt; `controlUrl` seit 0.5.1), empfohlene Konfiguration:

```js
runner({
  transport: 'sse',
  startUrl: '/runs/',                // POST { runId, flow, inputs, step }
  url: '/runs/stream',               // der Runner hängt ?runId=… an
  controlUrl: '/runs/{runId}/{cmd}', // POST /runs/<ID>/stop|step|resume, Platzhalter URL-kodiert
});
```

Das sind nur Texte, also dasselbe als JSON für die Web Component (z. B. aus einer templ-Komponente erzeugt):

```html
<flowit-editor blueprint plugins="runner">
  <script type="application/json" data-plugin-options>
    { "runner": { "transport": "sse", "url": "/runs/stream", "startUrl": "/runs/", "controlUrl": "/runs/{runId}/{cmd}" } }
  </script>
</flowit-editor>
```

Eine eigene `control(cmd, runId)`-Funktion braucht es nur noch für Sonderfälle (eigene Header, Token im Body); sie hat
Vorrang vor `controlUrl`. Schlägt ein Befehl an `controlUrl` fehl (z. B. 404, weil der Lauf schon vorbei ist), endet der
Lauf im Editor (`stopped` bzw. `control failed: HTTP 404`). Demos: `examples/runner/go.html`,
`examples/web-component/runner-go.html`.

Ohne `startUrl` baut `url(req)` die Query selbst (`flow`, `inputs` als JSON, `step` als `1`/`0`); das reicht für
kleine Flows, die Query begrenzt die Größe (Go-Server 1 MiB Header, Proxys oft weniger).

| Option | Default | Bedeutung |
|---|---|---|
| `Source` | `QuerySource` | liest Flow, Eingaben, Einzelschritt und `runId` aus dem GET (z. B. gespeicherten Flow per ID aus der Datenbank; `*sse.HTTPError` für eigenen Status) |
| `Prepare` | – | prüft oder ändert einen per POST angelegten Lauf (Berechtigung, Flow aus eigener Quelle); Fehler: 400 bzw. Status des `*sse.HTTPError` |
| `ClaimTimeout` | 30 s | Frist, in der ein angelegter Lauf abgeholt werden muss; negativ: `POST /` abgeschaltet (404) |
| `MaxBody` | 8 MiB | größter Body beim Anlegen |
| `ControlWait` | 5 s | so lange wartet ein Steuerbefehl auf einen Lauf, dessen Strom noch nicht steht (der Runner schickt `step` direkt nach dem Start); negativ: nicht warten |
| `Heartbeat` | 15 s | Abstand der `: ping`-Zeilen; negativ: aus |
| `OnStart` | – | wird mit jedem gestarteten Lauf aufgerufen (Logging) |

`srv.Registry()` liefert die laufenden Läufe (`Get(id)`, `Len()`), `srv.Pending()` die Zahl der angelegten, noch nicht
abgeholten.

**Resolver je Lauf:** `sse.Request` (und `ws.Request`) hat das Feld `Resolver engine.Resolver`; `Source` oder `Prepare`
setzen es, der Lauf startet mit `RunOptions.Resolver` (Vorrang vor `engine.WithResolver`, nil: der der Engine). So
nutzt ein Server die Unter-Flows, die der Runner mit der Option `resolve` in `flow.flows` mitschickt:

```go
take := func(req *sse.Request) (err error) {
	req.Resolver, err = engine.TakeBundle(&req.Flow)
	return err
}
srv := sse.New(e, sse.Options{
	Source: func(r *http.Request) (sse.Request, error) { // Lauf aus der Query
		req, err := sse.QuerySource(r)
		if err == nil {
			err = take(&req)
		}
		return req, err
	},
	Prepare: func(_ *http.Request, req *sse.Request) error { return take(req) }, // Lauf per POST angelegt
})
```

## WebSocket-Handler einhängen

```go
import "github.com/mind-vm/flowit/go/engine/ws"

mux.Handle("GET /ws", ws.New(e, ws.Options{OriginPatterns: []string{"localhost:5173"}}))
```

Eine Verbindung je Lauf: zuerst `{"type":"run","runId":"…","flow":…,"inputs":…,"step":false}`, danach
`{"type":"stop"|"step"|"resume","runId":"…"}` (fremde `runId` werden verworfen). Jede `RunMessage` geht als
Text-Frame; nach dem Ende schließt der Server mit 1000. Ein ungültiger Startbefehl (oder ein Fehler aus
`Options.Prepare`) kommt als `run.error` mit `runId` `rejected` und Close 1008 zurück. Weitere Optionen: `ReadLimit`
(8 MiB), `StartTimeout` (30 s), `WriteTimeout` (10 s), `OnStart`. Im Editor: `runner({ transport: 'websocket', url:
'wss://…/ws' })`. Resolver je Lauf wie bei SSE: `Prepare` setzt `req.Resolver` (etwa
`req.Resolver, err = engine.TakeBundle(&req.Flow)`).

## Steuerung

| Runner | SSE | WebSocket | Go |
|---|---|---|---|
| `stop()` | `POST /runs/{runId}/stop` (über `controlUrl` oder `control`) | `{"type":"stop"}` | `Run.Stop()`: Ende `run.error` `stopped`, Kontext der Nodes beendet |
| `step()` | `POST /runs/{runId}/step` | `{"type":"step"}` | `Run.Step()`: genau ein bereiter Node startet |
| `run()` im Einzelschritt | `POST /runs/{runId}/resume` | `{"type":"resume"}` | `Run.Resume()` |
| Verbindung zu | – | – | Lauf wird gestoppt |

## Origin, CORS, Berechtigung

- **WebSocket:** Browser-Verbindungen nur von der eigenen Origin (Schutz vor Cross-Site-WebSocket-Hijacking); weitere
  per `OriginPatterns`. Anfragen ohne `Origin` (keine Browser) sind erlaubt.
- **SSE:** Die Handler prüfen weder Origin noch Berechtigung. Liegen Editor und Server auf verschiedenen Origins, braucht
  es CORS für `GET` (EventSource), `POST` mit `Content-Type: application/json` (Preflight `OPTIONS`) und den
  Steuer-Endpunkt. Authentifizierung, CSRF-Schutz für die POST-Routen und Begrenzung der angelegten Läufe gehören in
  die Middleware des Hosts (`Prepare` hilft beim Prüfen je Lauf).
- Lauf-IDs: 1..128 Zeichen aus `A-Za-z0-9_.:-` (`sse.ValidRunID`). Der Runner vergibt UUIDs; wer die ID kennt, kann den
  Lauf steuern, also Steuer-Endpunkte wie die übrigen Routen schützen.

## Beispielserver `flowit-run`

```
go install github.com/mind-vm/flowit/go/engine/ws/cmd/flowit-run@v0.2.0
flowit-run -allow-origin http://localhost:5317
# im Repository: go run ./go/engine/ws/cmd/flowit-run -allow-origin http://localhost:5317
# Seite: http://localhost:5317/examples/runner/go.html?transport=sse-post&server=http://localhost:8787
```

Führt die Node-Typen der Runner-Demo (`start`, `const`, `mul`, `slow`, `check`, `show`) und der Pipeline-Demo
(`source`, `filter`, `normalize`, `enrich`, `aggregate`, `output`, `log`, `sort`, `bp-reroute`; Seite
`examples/pipeline/?transport=websocket|sse&server=http://localhost:8787`) aus und bedient
`GET /healthz`, `POST /runs/`, `GET /runs/stream`, `POST /runs/{runId}/{cmd}` und `GET /ws`.

**Unter-Flows** (ab P53): Der Server nimmt die Dokumente aus dem Feld `flows` des mitgeschickten Flows
(`{ "flows": { "<flowId>": FlowJSON } }`), wie es das Plugin `runner` mit der Option `resolve` für `sse` und `websocket`
schickt: `engine.TakeBundle` macht daraus beim Anlegen (WebSocket: `ws.Options.Prepare`; SSE: `sse.Options.Prepare` für
POST, eine `Source` um `sse.QuerySource` für den GET) den Resolver des Laufs (`Request.Resolver`). Jeder Lauf sieht so
nur seine eigenen Unter-Flows, `data.flowId` bleibt unverändert, und mit dem Lauf fällt das Bündel weg. Läufe ohne
`flows` nutzen den Resolver der Engine (`engine.WithResolver`), der hier nur `unknown flow "<flowId>"` meldet; ein
fehlender Unter-Flow endet am Subflow-Node mit `resolve: unknown flow "<flowId>"`. Für einen eigenen Server mit fester
Ablage reicht ein Resolver wie im Beispiel oben; `flows` lässt er dann unbeachtet. Flags (Umgebungsvariable):
`-addr` (`FLOWIT_RUN_ADDR`, Default `127.0.0.1:8787`, Port 0 = frei), `-allow-origin` (`FLOWIT_RUN_ALLOW_ORIGIN`,
Komma-getrennt, `*` nur zum Entwickeln; gilt für CORS und WebSocket), `-slow` (`FLOWIT_RUN_SLOW`, Default `400ms`).
Erste Zeile auf stdout: `flowit-run: listening on http://HOST:PORT`. Der Quelltext (`main.go`, `demo.go`,
`pipeline.go`) ist die Vorlage für einen eigenen Server.

## Konformität (FL-83)

Die Go-Tests lesen `tests/engine-cases/*.json` direkt (kein Kopieren) und bilden die Test-Operationen aus dem
[README der Fälle](../tests/engine-cases/README.md) nach; die JS-Engine läuft gegen dieselben Dateien. Alle 33 Fälle sind
für beide Engines grün. Regel: Wer Semantik oder Protokoll ändert, ändert README, mindestens einen Fall, JS-Engine und
Go-Engine im selben PR. Prüfen im Repository: `npm run check:go` (`go vet` und `go test` in allen Go-Modulen unter
`go/`, Teil von `npm run check`).

## Versionierung (FL-82)

Tags mit Modulpräfix, unabhängig von den npm-Versionen: `go/engine/vX.Y.Z` für Engine, `flowjson` und `sse`,
`go/engine/ws/vX.Y.Z` für WebSocket und `flowit-run`. Beim Release wird zuerst `go/engine` getaggt, dann die Anforderung
in `go/engine/ws/go.mod` auf diese Version gehoben und `go/engine/ws` getaggt. Im Repository verbindet `go.work` beide
Module (`ws` nutzt `engine` aus dem Arbeitsbaum); `GOWORK=off` baut gegen die veröffentlichten Versionen. Vor 1.0 können
sich APIs mit Minor-Versionen ändern; der CHANGELOG hat je Go-Release einen eigenen Abschnitt.

## Grenzen

- Keine Persistenz: Läufe leben im Speicher des Prozesses; ein Neustart oder das Schließen der Verbindung beendet sie.
  Ein Lauf ist an genau einen Strom bzw. eine Verbindung gebunden (kein Wiederverbinden, kein zweiter Zuschauer).
- Unter-Flows nur mit Resolver (`engine.WithResolver` oder `RunOptions.Resolver`, ab v0.2.0); woher die Dokumente
  kommen, legt der Server fest (eigene Ablage oder `flow.flows` per `engine.TakeBundle` wie im Beispielserver). Schleifen nur über die
  Schleifen-Nodes, keine Zyklen im Graphen; Durchläufe laufen nacheinander, nicht parallel.
- Kein Scheduling, keine Mandanten, keine Begrenzung paralleler Läufe; das bleibt beim Host.
- Ein Steuerbefehl kann vor dem Strom kommen und wartet höchstens `ControlWait`; ein angelegter Lauf verfällt nach
  `ClaimTimeout`, wenn der Strom nicht kommt.
