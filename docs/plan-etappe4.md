# Plan Etappe 4: Go-Engine im flowit-Repository

**Stand:** 11.12.2026 · Fortsetzung von [`plan-etappe3.md`](plan-etappe3.md) (FL-61..FL-80, P38..P45, Release 0.4.0).
Regeln, Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten unverändert; dieses Dokument ergänzt
Entscheidungen FL-81.. und den PR-Schnitt P46..

Umfang nach Benutzerentscheidung (11.12.2026): Die produktive Ausführungs-Engine in Go entsteht **als eigenes Go-Modul
in diesem Repository**, nicht als eigenes Repository (ersetzt den Repository-Teil von FL-73 und Kap. 6 Frage 1 in
`plan-etappe3.md`). Weitere Kandidaten für Etappe 4 (Subflow-Ausführung in der Engine, Exec-Schleifen) stehen in Kap. 5
und werden erst nach der Go-Engine geschnitten.

---

## 1. Ausgangslage (Stand `main`, 0.4.0)

| Stelle | Heute | Folge |
|---|---|---|
| `src/engine/engine.ts` | JS-Referenz-Engine (Dataflow, Controlflow, Stop, Einzelschritt, Zyklen) | Vorbild für die Go-Umsetzung, gleiche Semantik (FL-79) |
| `src/engine/protocol.ts` | `RunMessage`-Typen | Go-Typen spiegeln sie 1:1 (JSON-Namen) |
| `tests/engine-cases/*.json` (14 Fälle) + README | Spezifikation: Format, Test-Operationen, Vergleichsregeln | Go-Tests lesen **dieselben Dateien** (kein Kopieren) |
| `src/engine/cases.ts` | Test-Operationen (`const`, `add`, `mul`, `divmod`, `fail`, `delay`, `gate`, `sink`, `start`, `print`, `branch`, `sequence`) und Vergleich | im Go-Harness nachbauen |
| Plugin `runner` | Transporte `local`, `sse` (`data:` je Nachricht, Rückkanal `control`), `websocket` (`{type:'run'\|'stop'\|'step'\|'resume'}`) | Go liefert die Server-Seite für `sse` und `websocket` |
| CI (`.github/workflows/build.yml`) | nur `npm ci` + `npm run build` | Go-Build ergänzen |
| npm-Paket | `files` listet nur `dist/**` | `go/` landet nie im npm-Paket |

---

## 2. Entscheidungen FL-81..FL-86

| Nr. | Entscheidung |
|---|---|
| FL-81 | **Go-Engine als Modul im flowit-Repository** (Benutzer, 11.12.2026): Ordner `go/engine/` mit eigenem `go.mod`, Importpfad `github.com/mind-vm/flowit/go/engine`. Ersetzt den Satz „Eine Go-Engine ist ein eigenes Repository“ in FL-73. Grund: Die Konformitätsfälle sind der Vertrag; Semantik-Änderungen ändern README, Fall, JS-Engine und Go-Engine in **einem** PR. JS-Nutzer merken nichts (npm `files`), Go-Nutzer laden nur dieses Modul. Ein eigenes Repository erst, wenn die Engine weit über das Protokoll hinauswächst (Persistenz, Scheduling, Mandanten). |
| FL-82 | **Versionierung:** Tags mit Modulpräfix `go/engine/vX.Y.Z` (Go-Konvention für Module in Unterordnern), unabhängig von den npm-Versionen `vX.Y.Z`. Start mit `go/engine/v0.1.0`. Der CHANGELOG bekommt einen eigenen Abschnitt je Go-Release. |
| FL-83 | **Konformität ist Pflicht für beide Engines:** Die Go-Tests lesen `../../tests/engine-cases/*.json` direkt; ein Go-Harness bildet die Test-Operationen aus dem README nach. Regel für alle PRs: Wer Semantik oder Protokoll ändert, ändert README, mindestens einen Fall, JS-Engine und Go-Engine im selben PR (in `CLAUDE.md`). |
| FL-84 | **Go-API** (stdlib, keine Abhängigkeiten im Kern-Paket): `engine.New(types engine.NodeTypes, opts ...Option)`; `NodeType` als Funktion `func(ctx engine.Ctx, in engine.Values) (engine.Values, error)` mit `Ctx` (`context.Context` für Abbruch, `Progress(float64)`, `Message(string)`, `Log(...any)`); `e.Start(ctx, flow, engine.RunOptions{Inputs, Step}) *Run` mit `Run.Messages() <-chan RunMessage` bzw. Callback, `Stop()`, `Step()`, `Resume()`, `State()`, `Wait()`; `e.Run(ctx, flow, opts) ([]RunMessage, error)`. FlowJSON-Typen in `go/engine/flowjson` (nur, was die Engine braucht; unbekannte Felder bleiben erhalten). Parallele Ausführung unabhängiger Nodes erlaubt, Reihenfolge der Nachrichten nur so streng wie FL-79 und das README verlangen. |
| FL-85 | **Transporte als Unterpakete:** `go/engine/sse` (stdlib `net/http`: `Handler` startet einen Lauf aus dem Request-Body bzw. einer Host-Funktion und streamt `data:` je Nachricht; Steuer-Endpunkt für `control`) und `go/engine/ws` (WebSocket mit dem Befehlssatz des Runners). WebSocket braucht eine Bibliothek (stdlib hat keinen Server-WebSocket) – Auswahl ist Frage 1 in Kap. 6; `ws` bekommt dann ein **eigenes** `go.mod`, damit `engine` und `sse` abhängigkeitsfrei bleiben. |
| FL-86 | **Prüfen:** neues Skript `npm run check:go` (`go vet ./... && go test ./...` in allen Go-Modulen unter `go/`), Teil von `npm run check`. Go ≥ 1.24 ist damit Voraussetzung für Beiträge (vorhanden lokal und auf dolphin). CI ergänzt `actions/setup-go` und `go build ./...` (CI baut nur, Tests laufen lokal, wie bisher). E2E: ein Playwright-Test fährt die Runner-Demo mit Transport `sse` gegen einen kleinen Go-Testserver (`go run ./go/engine/cmd/flowit-run`). |

---

## 3. Verträge im Überblick

```go
package engine // github.com/mind-vm/flowit/go/engine

type Values map[string]any

type Ctx interface {
	Context() context.Context
	NodeID() string
	RunID() string
	Progress(p float64)
	Message(text string)
	Log(args ...any)
}

type NodeType func(ctx Ctx, in Values) (Values, error)
type NodeTypes map[string]NodeType

type RunMessage struct { // JSON wie src/engine/protocol.ts
	Type     string  `json:"type"`
	RunID    string  `json:"runId"`
	ID       string  `json:"id,omitempty"`
	Status   string  `json:"status,omitempty"`
	Message  string  `json:"message,omitempty"`
	Progress *float64 `json:"progress,omitempty"`
	Handle   string  `json:"handle,omitempty"`
	Value    any     `json:"value,omitempty"`
}

func New(types NodeTypes, opts ...Option) *Engine
func (e *Engine) Start(ctx context.Context, flow flowjson.Flow, o RunOptions) *Run
func (e *Engine) Run(ctx context.Context, flow flowjson.Flow, o RunOptions) ([]RunMessage, error)
```

Genaue Felder von `RunMessage` folgen `protocol.ts` (P46 gleicht ab und ergänzt einen Go-Test, der jede Nachricht der
Fälle gegen `isRunMessage`-Regeln prüft).

---

## 4. PR-Schnitt P46..P49

| PR | Inhalt | hängt ab von |
|---|---|---|
| P46 | Go-Modul-Gerüst, `flowjson`-Typen, `RunMessage`, Konformitäts-Harness (liest `tests/engine-cases/`, Test-Operationen, Vergleich nach README), Dataflow-Teil der Engine; `npm run check:go`; CI-Schritt; `CLAUDE.md`-Regel FL-83 | – |
| P47 | Controlflow (Exec-Pins inkl. Subflow-Ports), Fehler/`skipped`, Stop, Einzelschritt, Zyklen: **alle 14 Fälle grün** | P46 |
| P48 | Transporte `sse` (+ Steuer-Endpunkt) und `ws` (nach Frage 1), Beispielserver `go/engine/cmd/flowit-run`, E2E Runner-Demo gegen Go per SSE | P47 |
| P49 | Doku (`docs/runner.md` Abschnitt Go, neue `docs/go-engine.md`, `llms-full.txt`, Skill), CHANGELOG, Release-Vorbereitung `go/engine/v0.1.0` (Tags nach dem Merge). Dazu die beiden in P48 gefundenen Lücken im Runner-Protokoll (JS-Client, Go-Server, Doku in einem PR): **Lauf-ID vom Client** (`RunRequest.runId`, alle Transporte reichen sie weiter; Einzelschritt rief `control('step')` vor `run.start` ohne ID) und **SSE-Start per POST** (Runner-Option `startUrl`, Go `POST /` + `GET /stream?runId=…`, Verfall nach `ClaimTimeout`) für Flows, die nicht in eine URL passen | P48 |

Status (Stand 11.12.2026):

| PR | Status | PR-Nr. |
|---|---|---|
| – | Plan Etappe 4 | #57 |
| P46 | gemergt | #58 |
| P47 | gemergt | #59 |
| P48 | gemergt | #60 |
| P49 | gemergt | #61 |
| – | Release 0.5.0, Tags `go/engine/v0.1.0` und `go/engine/ws/v0.1.0` | #62 |

Dateigrenzen:

| PR | eigene Dateien |
|---|---|
| P46 | `go/engine/go.mod`, `go/engine/*.go` (Typen, Dataflow), `go/engine/flowjson/**`, `go/engine/conformance_test.go`, `go/engine/testops_test.go`, `package.json` (Skript `check:go`), `.github/workflows/build.yml`, `CLAUDE.md` (Regel und Befehl) |
| P47 | `go/engine/*.go` (Controlflow, Stop, Step, Zyklen) und Tests |
| P48 | `go/engine/sse/**`, `go/engine/ws/**` (eigenes `go.mod`, darin der Beispielserver `cmd/flowit-run`, weil er beide Transporte zeigt), `go.work`, `tests/e2e/runner-go.spec.ts` (startet den Server selbst), `examples/runner/go.html` (+ Link in der Runner-Demo), `scripts/check-go.mjs`, CI |
| P49 | `docs/**`, `llms.txt`, `llms-full.txt`, `skills/flowit/**`, `CHANGELOG.md`, `CLAUDE.md` (Hinweis `go.work`), `tests/engine-cases/README.md`, `go/engine/README.md`; für die Protokoll-Lücken zusätzlich `src/plugins/runner/**`, `src/engine/engine.test.ts`, `go/engine/sse/**`, `go/engine/ws/cmd/flowit-run/**`, `examples/runner/go.html`, `tests/e2e/runner-go.spec.ts` (Kommentar in `src/types.ts`) |

---

## 5. Ausblick Etappe 4 (nach der Go-Engine; geschnitten in [plan-etappe5.md](plan-etappe5.md))

Jeder dieser Punkte ändert die Semantik und folgt FL-83 (README, Fall, JS und Go in einem PR):

- **Subflow-Ausführung in der Engine:** Die Engine löst `subflow`-Nodes über einen Resolver selbst auf, statt dass der
  Host einen Node-Typ mit zweiter Engine-Instanz baut (heute in `examples/pipeline/`); Nachrichten tragen den Pfad
  der Ebene; Einzelschritt auch in Unter-Flows.
- **Erlaubte Exec-Schleifen** (z. B. `for-each`, `while`) mit Neuauswertung reiner Nodes je Durchlauf.
- **Endstatus `warning`** aus Node-Typen (`ctx.warn`).
- Gruppen mit `parentId`, Yjs, Persistenz-Helfer (aus `plan-etappe3.md` Kap. 5).

---

## 6. Offene Fragen an den Benutzer

| # | Frage | Empfehlung |
|---|---|---|
| 1 | WebSocket in Go braucht eine Bibliothek. Welche? **Entschieden am 11.12.2026 (Benutzer): `github.com/coder/websocket` im Untermodul `go/engine/ws` mit eigenem `go.mod`.** | `github.com/coder/websocket` (früher nhooyr): klein, `context`-basiert, gepflegt. Nur im Untermodul `go/engine/ws` mit eigenem `go.mod`; `engine` und `sse` bleiben ohne Abhängigkeiten. Alternativ zunächst nur SSE ausliefern und WebSocket später. |
| 2 | Soll tabler-templ die Go-Engine später einbinden (z. B. `flowit.RunHandler` neben dem Editor)? **Entschieden am 11.12.2026 (Benutzer): Nein.** tabler-templ bleibt UI; weder das Paket `flowit` noch das Wurzelmodul importieren `go/engine`. tabler-templ bettet Flowit 0.5.0 ein und bietet höchstens einen JSON-Helfer für die Runner-Optionen (`transport`, `url`, `startUrl`); die Verbindung zeigt ein eigenständiges Beispiel `examples/flowrun/` mit eigenem `go.mod` (Editor + `go/engine/sse`). | Gründe: andere Aufgabe (UI vs. Ausführung), keine Abhängigkeiten (`go/engine`, `coder/websocket`) für alle Nutzer, keine gekoppelten Versionen; Apps importieren beides nebeneinander, dazwischen steht nur das Laufprotokoll. |
