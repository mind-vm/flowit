# Plan Etappe 5: Warnungen, Schleifen, Subflow-Ausführung in der Engine

**Stand:** 11.12.2026 · Fortsetzung von [`plan-etappe4.md`](plan-etappe4.md) (FL-81..FL-86, P46..P49, Release 0.5.x,
`go/engine` v0.1.0). Regeln, Arbeitsweise und Teststrategie aus [`plan.md`](plan.md) gelten unverändert; dieses Dokument
ergänzt Entscheidungen FL-87.. und den PR-Schnitt P50..

Alle drei Themen ändern Semantik oder Laufprotokoll der Engine. Nach **FL-83** ändert jeder PR README der
Konformitätsfälle, mindestens einen Fall, JS-Engine (`src/engine/`) und Go-Engine (`go/engine/`) gemeinsam.

---

## 1. Ausgangslage (Stand `main`, 0.5.1)

| Stelle | Heute | Folge |
|---|---|---|
| `NodeStatus` (`src/plugins/status/model.ts`, `protocol.ts`, Go `RunMessage`) | `warning` ist erlaubter Status, Plugin `status` zeigt ihn | Node-Typen können ihn nicht auslösen → `ctx.warn` (P50) |
| Zyklen (`docs/runner.md`) | Jeder Zyklus (Daten und Exec) wird vor dem Start abgelehnt; der Blueprint-Editor kann Exec-Zyklen per `allowCycles.exec` zeichnen | Schleifen brauchen eine Entscheidung (FL-88, Frage 1) |
| Reine Nodes | laufen höchstens einmal je Lauf (FL-79) | in Schleifen pro Durchlauf neu auswerten, wenn sie vom Durchlauf abhängen |
| Subflows | Plugin `subflows` (Editor), Ausführung nur über einen Node-Typ des Hosts mit zweiter Engine (`examples/pipeline/`) | Engine löst `subflow`-Nodes selbst auf (P52) |
| Runner/Status je Ebene (FL-80) | Status nur auf der Start-Ebene | mit `path` in den Nachrichten auch Status der Unter-Flows anzeigen (P53) |

---

## 2. Entscheidungen FL-87..FL-91 (Fragen in Kap. 6 entschieden am 12.12.2026)

| Nr. | Entscheidung |
|---|---|
| FL-87 | **Endstatus `warning`:** Node-Typen rufen `ctx.warn(text)` (JS) bzw. `Ctx.Warn(text)` (Go). Der Node endet mit `warning` statt `done`, Ausgänge fließen normal weiter, Edge-Ende `done`. Mehrere Warnungen: die letzte Meldung gilt (alle über `log`). Der Lauf endet mit `run.end` (Warnungen sind kein Fehler). Kein Einfluss auf `skipped`. |
| FL-88 | **Schleifen über eingebaute Schleifen-Nodes, nicht über Zyklen im Graphen** (Frage 1, entschieden): Die Engine kennt die Typen `loop.for-each` (Exec-Eingang, Daten-Eingang `items`; Exec-Ausgänge `body` und `done`; Daten-Ausgänge `item`, `index`) und `loop.while` (Exec-Eingang, Daten-Eingang `cond`, wird vor jedem Durchlauf neu gezogen; Exec-Ausgänge `body`, `done`). Der Durchlauf feuert die `body`-Kette bis zu deren Ende, danach den nächsten Durchlauf, am Schluss `done`. Graph-Zyklen bleiben verboten. Präzisiert in P51: Jede Prüfung ist ein eigener Lauf des Schleifen-Nodes (`queued` → `running` → `done`, bei n Durchläufen n + 1 Prüfungen), damit der Einzelschritt (`paused` = kein Node `running`) funktioniert; die eingehenden Edges bleiben bis zum Ende `active`. Fehler im Körper: Durchlauf endet, nächste Prüfung `error` `body: <ids>`, `done`-Kette `skipped`. Grenze `maxIterations` (Default 10.000, Option je Lauf) → Node `error` mit Meldung `max iterations`. |
| FL-89 | **Reine Nodes in Schleifen:** Ein reiner Node, der (transitiv) von `item`/`index` einer Schleife abhängt, wird je Durchlauf neu ausgewertet; alle anderen weiterhin einmal je Lauf. Exec-Nodes im Körper laufen je Durchlauf (wie heute „mehrfach ausgelöst“). Status je Durchlauf: `queued`/`running`/`done` wiederholen sich; Prüfer-Regeln dafür in der README (z. B. Zählung statt Gleichheit bei wiederholten Status). |
| FL-90 | **Subflow-Ausführung in der Engine:** Option `resolve(flowId) → Flow` (JS: Promise; Go: `func(ctx, flowID) (flowjson.Flow, error)`). Ein `subflow`-Node läuft, indem die Engine den Unter-Flow auflöst und als eigene Ebene ausführt: Eingänge des Subflow-Nodes → Ausgänge der `subflow-input`-Ports, Eingänge der `subflow-output`-Ports → Ausgänge des Subflow-Nodes; Exec über die Exec-Ports. Fehler innen → Subflow-Node `error` (Meldung `subflow: <innere ids>`), `skipped` wie gewohnt. Zyklen über Ebenen (A → B → A) werden beim Auflösen erkannt (`error`, Meldung `cycle`). Tiefe begrenzt (Default 16). Ohne `resolve` verhält sich `subflow` wie heute (unbekannter Typ, es sei denn, der Host liefert einen Node-Typ). |
| FL-91 | **`path` im Laufprotokoll:** `node.status`, `edge.status` und `node.output` bekommen ein optionales Feld `path: string[]` (IDs der Subflow-Nodes von der Wurzel bis zur Ebene; fehlt oder `[]` = Wurzel). `run.*` bleibt ohne `path`. Einzelschritt gilt für alle Ebenen (jeder innere Node ist ein Schritt), Stop für alle. Der Runner zeigt Status je Ebene: auf der Ebene, die gerade im Editor offen ist (FL-80 erweitert). Ältere Clients ignorieren `path` und sehen nur die Wurzel-Nachrichten korrekt; der Runner filtert künftig nach Ebene. |
| FL-90/91 (Ergänzung P52/P53) | **Präzisiert in P52/P53:** `resolve` auch je Lauf (JS `start(flow, { resolve })`, `EngineRunOptions.resolve`, Vorrang vor `createEngine({ resolve })`; Go `RunOptions.Resolver` mit Vorrang vor `WithResolver`, P54). Runner-Option `resolve` (Funktion oder `true` = `resolve` des Plugins `subflows`): Transport `local` gibt sie je Lauf an die Engine; Server-Transporte bekommen alle erreichbaren Unter-Flows als Bündel `flow.flows = { [flowId]: FlowJSON }` (Go-Beispielserver löst daraus je Lauf auf). Runner `outputs` (auch im Ergebnis von `run()`) enthält nur die Start-Ebene; innere Ebenen über `outputsAt(path)`. `paused` gilt in Engine und Runner, wenn außer Subflow-Nodes mit laufender Ebene kein Node läuft. |

---

## 3. Verträge im Überblick

```ts
// JS (src/engine/engine.ts, protocol.ts)
interface EngineCtx { /* … */ warn(text: string): void }
interface EngineOptions {
  /* … */
  resolve?(flowId: string): FlowJSON | Promise<FlowJSON>;  // FL-90
  maxIterations?: number;                                  // FL-88, Default 10000
  maxDepth?: number;                                       // FL-90, Default 16
}
type RunMessage =
  | { type: 'node.status'; runId: string; id: string; status: NodeStatus; path?: string[]; /* … */ }
  | { type: 'edge.status'; runId: string; id: string; status: EdgeStatus; path?: string[] }
  | { type: 'node.output'; runId: string; id: string; handle: string; value: unknown; path?: string[] }
  /* run.* unverändert */;
```

```go
// Go (go/engine)
type Ctx interface { /* … */ Warn(text string) }
type Resolver func(ctx context.Context, flowID string) (flowjson.Flow, error)
func WithResolver(r Resolver) Option
func WithMaxIterations(n int) Option
func WithMaxDepth(n int) Option
type RunMessage struct { /* … */ Path []string `json:"path,omitempty"` }
```

Eingebaute Node-Typen der Engine (FL-88): `loop.for-each`, `loop.while` (Namensraum `loop.`, damit sie nicht mit
Host-Typen kollidieren). Pins wie in FL-88; die Blueprint-Palette bekommt passende Vorlagen.

---

## 4. PR-Schnitt P50..P54

| PR | Inhalt | hängt ab von |
|---|---|---|
| P50 | `warning` (FL-87): `ctx.warn`/`Ctx.Warn`, README, Fall `warning.json`, JS, Go, Doku | – |
| P51 | Schleifen (FL-88, FL-89): `loop.for-each`, `loop.while`, `maxIterations`, Neuauswertung reiner Nodes, README-Regeln für wiederholte Status, Fälle (`loop-for-each`, `loop-while`, `loop-max`, `loop-pure`, `loop-error`), JS, Go, Palette-Vorlagen, Doku | P50 |
| P52 | Subflow-Ausführung (FL-90, FL-91): `resolve`, `path`, Tiefe, Zyklen über Ebenen, Einzelschritt über Ebenen; Fälle (Format um `flows: { [flowId]: Flow }` für Unter-Flows erweitern); JS, Go (inkl. `sse`/`ws` reichen `path` durch) | P50 (P51 unabhängig, Reihenfolge nach Bedarf) |
| P53 | Runner und Status je Ebene mit `path` (FL-80 erweitert); Demo `examples/pipeline/` ohne zweite Engine; tabler-templ-Beispiel profitiert automatisch | P52 |
| P54 | Doku, `llms-full.txt`, Skill, Release 0.6.0 und `go/engine` v0.2.0 (+ `ws` v0.2.0), tabler-templ-Update | P50..P53 |

Status (Stand 12.12.2026, Etappe 5 abgeschlossen):

| PR | Status | PR-Nr. |
|---|---|---|
| – | Plan Etappe 5 | #66 |
| P50 | gemergt | #67 |
| P51 | gemergt | #68 |
| – | Plan: Status P51, FL-88 präzisiert | #69 |
| – | Fix `runner-go.spec` (macOS) | #70 |
| P52 | gemergt | #71 |
| P53 | gemergt | #72 |
| P54 | gemergt (Doku, CHANGELOG, Go `RunOptions.Resolver`) | #73 |
| – | Release 0.6.0, Tags `go/engine/v0.2.0` und `go/engine/ws/v0.2.0` | #74 |
| – | tabler-templ auf Flowit 0.6.0 (`RunnerOptions.Resolve`, `examples/flowrun` auf `go/engine` v0.2.0) | mind-vm/tabler-templ#271 |
| – | Restpunkte: Web Component `runOutputs`/`outputsAt` (#76), Go-Transporte mit Resolver je Lauf und `engine.TakeBundle` (#77), tabler-templ-Beispiel Subflows + Runner (mind-vm/tabler-templ#273) | #76, #77 |
| – | Release 0.6.1, Tags `go/engine/v0.3.0` und `go/engine/ws/v0.3.0` | #78 |
| – | Port-Nodes beschriften die Pin-Zeile mit dem Namen (Fix), Budget `flowit.iife.js` 85 kB, Release 0.6.2 (Go-Module unverändert v0.3.0) | #79, #80 |

Die zuvor offenen Punkte (Browser-Test `RunnerOptions.Resolve`, Resolver je Lauf in den Go-Transporten, `outputsAt` an der Web Component) sind mit 0.6.1 erledigt.

Dateigrenzen: P50..P52 je `src/engine/**`, `go/engine/**` (ohne `ws`, außer P52 für `path`), `tests/engine-cases/**`,
`docs/runner.md`, `docs/go-engine.md`; P51 zusätzlich Blueprint-Palette-Vorlagen in Demos; P53 `src/plugins/runner/**`,
`src/plugins/subflows/**` (nur Anbindung), `examples/pipeline/**`, E2E. Parallel nur P51 und P52 (beide ändern
`engine.ts`/`run.go` – deshalb nacheinander, P51 zuerst).

---

## 5. Ausblick (nicht geplant)

- Erlaubte Zyklen im Graphen (falls Frage 1 anders entschieden wird, oder zusätzlich später).
- Parallele Ausführung von Schleifen-Durchläufen (`for-each` parallel mit Grenze).
- Persistenz von Läufen in Go (Wiederaufnahme nach Neustart), Mandanten, Scheduling – Anlass, `go/engine` in ein eigenes Repository zu ziehen (FL-81).
- Gruppen mit `parentId`, Yjs, Persistenz-Helfer (aus `plan-etappe3.md` Kap. 5).

---

## 6. Fragen an den Benutzer (entschieden am 12.12.2026)

| # | Frage | Empfehlung | Entscheidung |
|---|---|---|---|
| 1 | Schleifen als **eingebaute Schleifen-Nodes** (`loop.for-each`, `loop.while`, kein Zyklus im Graphen) oder als **erlaubte Exec-Zyklen im Graphen** (Blueprint `allowCycles.exec`, Abbruch über `maxIterations`)? | Schleifen-Nodes: klare Semantik (Durchlauf = Körper-Kette bis zum Ende), gut testbar, gleich in JS und Go, kein Raten, wann ein Zyklus „fertig“ ist; so arbeiten auch Unreal-Blueprints (`ForEachLoop`, `WhileLoop`). Zyklen im Graphen später optional. | Schleifen-Nodes |
| 2 | Release-Schnitt: alles zusammen als 0.6.0 / `go/engine` v0.2.0, oder `warning` (P50) vorab als 0.5.2 / v0.1.1? | Alles zusammen; P50 ist klein und hat ohne Schleifen/Subflows wenig Eigenwert. | Alles zusammen als 0.6.0 / v0.2.0 |
