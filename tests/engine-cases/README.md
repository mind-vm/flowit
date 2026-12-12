# Konformitätsfälle für Ausführungs-Engines

Diese Fälle prüfen, ob eine Engine das Laufprotokoll und die Ausführungs-Semantik von Flowit einhält (FL-71, FL-73,
`docs/plan-etappe3.md`). Die JS-Referenz-Engine (`src/engine/engine.ts`) läuft in Vitest gegen alle Dateien hier
(`src/engine/cases.test.ts`, Vergleich in `src/engine/cases.ts`); eine Engine in einer anderen Sprache (die Go-Engine unter
`go/engine/` in diesem Repository, FL-81) liest dieselben Dateien und prüft dieselben Regeln. Die Nachrichten sind in
`src/engine/protocol.ts` definiert (`RunMessage`, Prüfung mit `isRunMessage`); die Semantik steht ausführlich in
[`docs/runner.md`](../../docs/runner.md). **Die Fälle sind die Spezifikation**: Wo Text und Fall sich widersprechen,
gilt der Fall.

## Datei

Je Fall eine Datei `<kurzname>.json` (Kleinbuchstaben, Bindestriche), UTF-8, ohne Kommentare:

```json
{
  "name": "dataflow: Zusammenführung",
  "description": "optional, ein Satz, was der Fall zeigt",
  "flow": { "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } },
  "inputs": { "a": { "value": 2 } },
  "options": { "step": true, "steps": 3 },
  "expect": [
    { "type": "run.start", "runId": "$run" },
    { "type": "node.status", "runId": "$run", "id": "a", "status": "queued" },
    { "type": "run.end", "runId": "$run" }
  ]
}
```

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `name` | ja | Kurzer Titel, eindeutig über alle Fälle (Testname). |
| `description` | nein | Was der Fall zeigt. |
| `flow` | ja | Ein gültiges `FlowJSON` (`schema/flowit.schema.json`). Das Verhalten eines Nodes steht in `data.op` (Tabelle unten). |
| `inputs` | ja | Eingaben des Laufs: Objekt `{ [nodeId]: { [handleId]: Wert } }`, Werte JSON. `{}`, wenn der Flow keine braucht. |
| `options` | nein | Laufoptionen, Schlüssel unten. |
| `expect` | ja | Erwartete Nachrichten als `RunMessage[]`, Regeln unten. |

`runId` ist in den Fällen immer der Platzhalter `"$run"`: Die Engine vergibt die echte ID, der Vergleich ersetzt sie
durch `"$run"`. Alle Nachrichten eines Laufs müssen dieselbe `runId` tragen. Gibt der Aufrufer eine Lauf-ID vor (das
Plugin `runner` tut das seit P49 bei jedem Lauf: JS `start(flow, { runId })`, Go `RunOptions.RunID`), trägt jede
Nachricht genau diese ID; das prüfen die Unit-Tests der Engines und Transporte, nicht die Fälle.

### Optionen (`options`)

| Schlüssel | Typ | Bedeutung für den Prüfer |
|---|---|---|
| `step` | `boolean` | Lauf im Einzelschritt starten. Der Prüfer ruft `step()` auf, sobald die Engine wartet (Zustand `paused`: Einzelschritt und kein Node läuft), bis der Lauf endet. |
| `steps` | `number` | Nur mit `step`: so viele `step()`-Aufrufe muss der Lauf brauchen (einer je ausgeführtem Node). |
| `stopAt` | `string` | Node-ID. Sobald `node.status` mit `status: "running"` für diesen Node zum ersten Mal ankommt, ruft der Prüfer `stop()` auf, asynchron (nach dem aktuellen Aufruf, z. B. `setTimeout(0)`). Der Node muss so lange laufen, dass der Abbruch ihn sicher trifft (`delay`). |
| `maxIterations` | `number` | Laufoption `maxIterations` (Höchstzahl der Durchläufe je Schleife, FL-88; JS `start(flow, { maxIterations })`, Go `RunOptions.MaxIterations`). Fehlt sie, gilt der Default 10000. |

### Test-Operationen (`data.op`)

Die Node-Typen der Fälle sind deklarativ; jede Engine bildet sie in ihrem Test-Harness nach. Eingänge sind die
Werte nach den Regeln aus [`docs/runner.md`](../../docs/runner.md#eingänge) (Inline-Werte `data.values`, dann
Lauf-Eingaben, dann Edge-Werte; mehrere Edges auf denselben Eingang ergeben ein Array in Dokumentreihenfolge der Edges).

| `op` | Ausgänge | Verhalten |
|---|---|---|
| `const` | `out` | `out = value` (Eingang `value`, meist aus `data.values` oder `inputs`). |
| `add` | `out` | Summe aller Eingangswerte, Arrays werden aufgelöst. |
| `mul` | `out` | Produkt aller Eingangswerte, Arrays werden aufgelöst. |
| `divmod` | `q`, `r` | `q` = ganzzahliger Quotient `a / b` (Richtung 0), `r` = Rest `a % b`. |
| `fail` | – | Scheitert mit der Meldung `data.message` (Default `fail`). |
| `delay` | `out` | Wartet `data.ms` Millisekunden, dann `out = in`; bricht bei `stop()` ab. |
| `gate` | `out` | `out = in`, nur wenn Eingang `open` wahr ist; sonst kein Ausgang. |
| `warn` | `out` (Exec, falls Pins) | Ruft `warn(data.message)` (Default `warn`; JS `ctx.warn`, Go `Ctx.Warn`), dann `out = value`; endet mit `warning`. Mit Exec-Pins feuert er seinen Exec-Ausgang wie `print`. |
| `sink` | – | Kein Ausgang. |
| `start` | Exec | Start-Node im Controlflow (nur Exec-Ausgang). |
| `print` | `out`, Exec | `out = value`; feuert seinen Exec-Ausgang. |
| `branch` | Exec `true`/`false` | Feuert `true`, wenn `cond` wahr ist, sonst `false` (Rückgabe `{ true: cond, false: !cond }`). |
| `sequence` | Exec `then0`, `then1` … | Feuert alle Exec-Ausgänge nacheinander in Pin-Reihenfolge. |
| `set` | `out` (Exec, falls Pins) | Setzt die Lauf-Variable `data.name` auf den Eingang `value` (fehlt er, wird sie gelöscht), dann `out = value`. Lauf-Variablen gelten je Lauf (getrennt nach `runId`), anfangs gibt es keine. Mit Exec-Pins feuert er seinen Exec-Ausgang wie `print`. |
| `get` | `out` | `out` = Lauf-Variable `data.name`; nicht gesetzt: kein Ausgang. Als reiner Node (ohne Exec-Pins) liest er bei jeder Auswertung den aktuellen Wert (für `loop.while`). |

Die Schleifen-Typen `loop.for-each` und `loop.while` sind keine Test-Operationen, sondern in jede Engine eingebaut
(Abschnitt [Schleifen](#schleifen)); in den Fällen stehen sie in `data.op` wie andere Typen.

„Wahr“ heißt JS-Truthiness auf JSON-Werten: `false`, `0`, `""`, `null` und fehlend sind falsch.

## Exec-Pins

Ob ein Lauf Controlflow ist und welche Edges Exec-Edges sind, folgt aus den Exec-Pins der Nodes (Pins mit
`dataType: "exec"`). Eine Engine leitet sie so ab (JS: `execPins` in `src/engine/engine.ts`):

| Node | Pins | Richtung |
|---|---|---|
| `type: "subflow-input"` | `data.pins[]` (`id`, `dataType`), sonst ein Pin mit Handle `out` und `data.dataType` | nur Ausgänge; ein `kind` am Pin wird ignoriert |
| `type: "subflow-output"` | `data.pins[]` (`id`, `dataType`), sonst ein Pin mit Handle `in` und `data.dataType` | nur Eingänge; ein `kind` am Pin wird ignoriert |
| jeder andere Typ | `data.pins[]` (`id`, `kind`, `dataType`) | `kind: "source"` = Ausgang, sonst Eingang |

Eine Edge ist eine Exec-Edge, wenn ihr `sourceHandle` ein Exec-Ausgang der Quelle ist; alle anderen sind Daten-Edges.
Ports sind die Ein-/Ausgänge eines Unter-Flows (Plugin `subflows`, [`docs/subflows.md`](../../docs/subflows.md)); in den
Fällen tragen sie wie andere Nodes ein `data.op`.

## Schleifen

Eingebaute Typen der Engine (FL-88; Name wie bei allen Nodes aus `data.op`, sonst `node.type`; der Namensraum `loop.`
ist reserviert, gleichnamige Node-Typen des Hosts werden nie aufgerufen). Schleifen gibt es nur im Controlflow: Der
Node braucht Exec-Pins in `data.pins` (Exec-Eingang beliebiger ID, Exec-Ausgänge `body` und `done`). Graph-Zyklen
bleiben verboten.

| Typ | Daten-Eingang | Daten-Ausgänge | Verhalten |
|---|---|---|---|
| `loop.for-each` | `items` (Array) | `index`, `item` | Je Element ein Durchlauf: `node.output` `index` (ab 0) und `item` (nach Handle sortiert), dann die Kette am Pin `body`. |
| `loop.while` | `cond` | – | Vor jeder Prüfung wird `cond` neu gezogen; wahr (JS-Truthiness) → Durchlauf über `body`, sonst Ende. |

- **Prüfung = Node-Lauf:** Jede Prüfung ist ein Lauf des Schleifen-Nodes: `queued` → (bei `loop.while` `cond`
  ziehen) → `running` (ein Schritt im Einzelschritt) → bei einem Durchlauf `node.output` (for-each) und `done`, dann
  feuert er die Exec-Edges am Pin `body` (Dokumentreihenfolge) und wartet, bis ihre Ketten ganz zu Ende sind; danach
  folgt die nächste Prüfung (wieder ab `queued`). Die letzte Prüfung (keine Elemente mehr, `cond` falsch) endet `done`
  ohne Ausgaben und feuert die Kette am Pin `done`. Bei n Durchläufen gibt es also n + 1 Prüfungen. Zwischen zwei
  Prüfungen ist die Schleife `done` (der Lauf ist im Einzelschritt `paused`, sobald der nächste Node wartet).
- **Edges:** Die eingehenden Edges der Schleife (Exec und Daten) bleiben `active`, bis die Schleife endet, und enden
  dann mit ihr (`done` bzw. `error`). Ein Daten-Eingang, der bei einer weiteren Prüfung neu gezogen wird, meldet kein
  zweites `active`. Die Edges am Pin `body` werden je Durchlauf `active` → `done`.
- `loop.for-each` zieht `items` nur zur ersten Prüfung.
- **Grenze** `maxIterations` (Default 10000, Option je Lauf): `loop.for-each` mit mehr Elementen endet bei der ersten
  Prüfung mit `error`, Meldung `max iterations`, ohne Durchlauf; `loop.while` endet so bei der Prüfung, bei der `cond`
  nach `maxIterations` Durchläufen noch wahr ist.
- `items` fehlt oder ist kein Array: `error` mit `items is not an array` (erste Prüfung). Scheitert das Ziehen von
  `cond` (ein reiner Vorgänger scheitert), wird die Schleife `skipped` wie jeder Exec-Node, dessen Eingang scheitert.
- **Fehler im Körper:** Endet ein Node der `body`-Kette mit `error` oder `skipped`, läuft der Durchlauf nach den
  üblichen Regeln zu Ende (die Kette endet am fehlerhaften Node). Die nächste Prüfung (`queued` → `running`, ohne `cond`
  zu ziehen) endet mit `error` und der Meldung `body: <ids>` (IDs der Exec-Nodes des Durchlaufs, die `error` oder
  `skipped` wurden, sortiert, `, `-getrennt). Weitere Durchläufe entfallen; die Kette am Pin `done` läuft nicht und wird
  am Ende `skipped` (wie jeder Exec-Nachfolger eines `error`-Nodes). Eine Schleife im Körper einer anderen zählt dabei
  wie jeder Exec-Node.
- **Stop:** Eine Schleife, die nicht zu Ende ist, wird `skipped` mit `stopped` (auch wenn sie zwischen zwei Prüfungen
  `done` ist); es beginnt kein weiterer Durchlauf.
- **Reine Nodes (FL-89):** Reine Nodes werden einmal je Lauf ausgewertet, außer sie hängen vom Durchlauf ab. Zu jeder
  Schleife gehört die Menge ihrer **Durchlauf-Nodes**: alle reinen Nodes, die über Daten-Edges (transitiv, nur über
  reine Nodes) von einem Daten-Ausgang der Schleife (`item`, `index`) oder eines Exec-Nodes im Körper abhängen
  (Körper = alle Exec-Nodes, die vom Pin `body` über Exec-Edges erreichbar sind, auch innere Schleifen und deren
  Körper); bei `loop.while` zusätzlich alle reinen Nodes, von denen `cond` (transitiv) abhängt, und deren reine
  Nachfolger. Vor jedem Durchlauf von `loop.for-each` und vor jeder Prüfung von `cond` (auch der ersten) vergisst die
  Engine die gemerkten Ergebnisse der Durchlauf-Nodes; der nächste Zieher wertet sie neu aus, innerhalb eines Durchlaufs
  höchstens einmal. Nach der Schleife gilt das Ergebnis des letzten Durchlaufs (bzw. der letzten Prüfung).
- Exec-Nodes im Körper laufen je Durchlauf (wie mehrfach ausgelöste Exec-Nodes). Ihre Status, Ausgaben und die Status
  ihrer Edges wiederholen sich je Durchlauf (`queued` → `running` → `done`, Edges `active` → `done`), ebenso die der
  neu ausgewerteten reinen Nodes.

## Vergleich und Reihenfolge

Ein Lauf ist konform, wenn die tatsächliche Nachrichtenfolge `actual` zur Liste `expect` passt:

1. **Rahmen streng:** `actual[0]` ist `run.start`; die letzte Nachricht ist `run.end` oder `run.error`, und genau eine
   davon kommt vor. Danach kommt nichts mehr.
2. **Je Node streng geordnet:** Die Teilfolge aller Nachrichten mit derselben Node-`id` (`node.status` und
   `node.output`) muss in `actual` in genau der Reihenfolge aus `expect` stehen, z. B. `queued` → `running` →
   `node.output` → `done`.
3. **Je Edge streng geordnet:** ebenso für `edge.status` mit derselben Edge-`id`.
4. **Ursache vor Wirkung:** Für jede Edge von A nach B gilt: Steht in `expect` die Ursache vor dem ersten `edge.status`
   dieser Edge oder vor `node.status: running` von B, muss das auch in `actual` gelten. Ursache ist bei einer Daten-Edge
   das `node.output` von A am Quell-Handle, bei einer Exec-Edge `node.status: done` (oder `warning`) von A.
5. **Streng geordnete Läufe:** Im Einzelschritt (`options.step`) ist die Folge aller `node.status: running` streng wie
   in `expect`. Im Controlflow ist die Folge der `running` aller Exec-Nodes, die vom selben Start-Node über Exec-Edges
   erreichbar sind, streng wie in `expect` (eine Exec-Kette läuft der Reihe nach).
6. **Sonst ungeordnet:** Nachrichten unabhängiger Nodes und Edges dürfen beliebig verschränkt sein. Eine Engine darf
   parallel ausführen.
7. **Vollständig:** `actual` enthält als Multimenge genau die Nachrichten aus `expect`, nicht mehr und nicht weniger.
   Verglichen wird feldweise mit tiefer Gleichheit; die optionalen Felder `message` und `progress` an `node.status`
   nur, wenn `expect` sie angibt (`run.error.message` immer). Vorher entfernt werden Zwischenstände: ein `node.status`,
   das den vorigen Status desselben Nodes nur mit anderem `progress`/`message` wiederholt.
8. **Werte:** `node.output.value` wird als JSON verglichen (Zahlen exakt; Fälle vermeiden Gleitkomma-Rundung).

**Wiederholte Nachrichten** (Schleifen, mehrfach ausgelöste Exec-Nodes): Gleiche Nachrichten werden nach ihrer Zählung
zugeordnet, nicht als Menge: Das k-te Vorkommen einer Nachricht in `expect` entspricht dem k-ten gleichen in `actual`
(Regel 7 zählt also, wie oft jede Nachricht vorkommt). Regeln 2 und 3 prüfen die ganze Folge je Node bzw. Edge
einschließlich aller Wiederholungen, Regel 5 die ganze `running`-Folge; Regel 4 vergleicht das erste Vorkommen von
Ursache und Wirkung. Zwischenstände (Regel 7) sind nur unmittelbare Wiederholungen desselben Status; ein neuer
Durchlauf beginnt immer mit einem anderen Status (`done` → `queued`), wird also nie als Zwischenstand entfernt.

Zusätzlich gelten die Ordnungsregeln der Engine aus `docs/runner.md` (z. B. `node.output` nach Handle-ID sortiert),
soweit sie über die Regeln 2 bis 5 sichtbar werden.

## Fehler und Ende

- Ein Node, der scheitert, bekommt `node.status` mit `status: "error"` und der Fehlermeldung als `message`.
- **Warnung** (FL-87): Ein Node, der `warn(text)` gerufen hat und ohne Fehler endet, bekommt `status: "warning"` statt
  `"done"`, `message` = letzte Warnung (leerer Text: ohne `message`). Sonst gilt `warning` wie `done`: Ausgänge fließen
  weiter, Exec-Ausgänge feuern, eingehende Edges enden `done` (eine Edge endet `done`, wenn ihr Ziel `done` oder
  `warning` ist), nichts wird deshalb `skipped`. Wirft der Node nach einer Warnung, gilt `error`.
- **Ein Fehler bricht den Lauf nicht ab**: unabhängige Zweige laufen weiter. Abhängige Nodes werden `skipped`.
- Ende: `run.end`, wenn kein Node `error` hat (auch wenn Nodes `warning` oder `skipped` sind, z. B. weil ein Ausgang keinen Wert
  hatte); sonst `run.error`. Die Meldung ist maschinenlesbar:
  - `stopped` – Abbruch mit `stop()` (hat Vorrang vor Fehlern),
  - `failed: <ids>` – Nodes mit `error`, IDs nach Code-Einheiten sortiert, getrennt durch `, `,
  - `cycle: <ids>` – Zyklus vor dem Start erkannt, IDs der Zyklus-Nodes sortiert, getrennt durch `, `.

## Fälle

| Datei | Prüft |
|---|---|
| `linear.json` | Dataflow linear, Lauf-Eingabe vor Inline-Wert |
| `fan-out.json` | Verzweigung: ein Ausgang, zwei Ziele |
| `merge.json` | Zusammenführung: Node wartet auf alle Eingänge |
| `merge-same-handle.json` | mehrere Edges auf einen Eingang ergeben ein Array |
| `multi-output.json` | mehrere Ausgänge eines Nodes |
| `missing-output.json` | Ausgang ohne Wert: Ziel `skipped`, Ende `run.end` |
| `error-skipped.json` | Fehler, nachgelagert `skipped`, unabhängiger Zweig läuft weiter |
| `stop.json` | Abbruch mit `stop()` |
| `step.json` | Einzelschritt |
| `cycle.json` | Zyklus abgelehnt |
| `exec-order.json` | Controlflow: Sequence, Exec-Kette, reine Nodes bei Bedarf gezogen |
| `exec-branch.json` | Controlflow: Verzweigung, nur ein Zweig läuft |
| `exec-error.json` | Controlflow: Fehler beendet die Kette, Nachfolger `skipped` |
| `warning.json` | Dataflow: Node mit Warnung endet `warning` (mit Meldung), Nachfolger läuft, Edges `done`, `run.end` |
| `warning-exec.json` | Controlflow: Exec-Node mit Warnung löst seinen Exec-Ausgang aus, die Kette läuft weiter, `run.end` |
| `loop-for-each.json` | Schleife `loop.for-each`: Durchläufe mit `item`/`index`, wiederholte Status, danach `done`, letzte Ausgabe gilt |
| `loop-while.json` | Schleife `loop.while`: `cond` je Prüfung neu gezogen (Lauf-Variable mit `set`/`get`) |
| `loop-max.json` | `maxIterations` erreicht: Schleife `error` (`max iterations`), `done`-Kette `skipped` |
| `loop-pure.json` | Reine Nodes: abhängig von `item` je Durchlauf, sonst einmal je Lauf |
| `loop-error.json` | Fehler im Körper: nächste Prüfung endet `error` (`body: …`), kein weiterer Durchlauf, `done`-Kette `skipped` |
| `loop-nested.json` | Verschachtelte Schleifen, reiner Node abhängig von beiden `item` |
| `loop-step.json` | Einzelschritt in einer Schleife: jede Prüfung der Schleife und jeder Körper-Node ein Schritt |
| `loop-stop.json` | Abbruch im ersten Durchlauf |
| `subflow-ports.json` | Controlflow im Unter-Flow: Exec-Pins an `subflow-input`/`subflow-output` (Pins ohne `kind`, Ein-Pin-Format) |

## Regeln für neue Fälle

- Ein Fall prüft eine Sache (Dataflow, Exec-Reihenfolge, Fehlerweitergabe, Abbruch, Einzelschritt, Zyklus …).
- Kleine Flows (unter 10 Nodes), sprechende IDs (`sum`, `const-a`), Positionen sind egal.
- Nur die Operationen aus der Tabelle oben; eine neue Operation zuerst hier beschreiben und in `src/engine/cases.ts`
  nachbilden.
