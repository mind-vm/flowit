# Konformitätsfälle für Ausführungs-Engines

Diese Fälle prüfen, ob eine Engine das Laufprotokoll und die Ausführungs-Semantik von Flowit einhält (FL-71, FL-73,
`docs/plan-etappe3.md`). Die JS-Referenz-Engine (`src/engine/`, P43) läuft in Vitest gegen alle Dateien hier; eine
Engine in einer anderen Sprache (z. B. Go, eigenes Repository) liest dieselben Dateien und prüft dieselben Regeln.
Die Nachrichten sind in `src/engine/protocol.ts` definiert (`RunMessage`, Prüfung mit `isRunMessage`).

Stand P38: nur das Format, noch keine Fälle. Die Fälle kommen mit P43.

## Datei

Je Fall eine Datei `<kurzname>.json` (Kleinbuchstaben, Bindestriche), UTF-8, ohne Kommentare:

```json
{
  "name": "dataflow: Summe aus zwei Konstanten",
  "description": "optional, ein Satz, was der Fall zeigt",
  "flow": { "version": 1, "nodes": [], "edges": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } },
  "inputs": { "a": { "value": 2 } },
  "expect": [
    { "type": "run.start", "runId": "$run" },
    { "type": "node.status", "runId": "$run", "id": "a", "status": "running" },
    { "type": "run.end", "runId": "$run" }
  ]
}
```

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `name` | ja | Kurzer Titel, eindeutig über alle Fälle (Testname). |
| `description` | nein | Was der Fall zeigt. |
| `flow` | ja | Ein gültiges `FlowJSON` (`schema/flowit.schema.json`). Node-Typen und ihre Bedeutung stehen in der Engine-Doku (P43). |
| `inputs` | ja | Eingaben des Laufs: Objekt `{ [nodeId]: { [handleId]: Wert } }`, Werte JSON. `{}`, wenn der Flow keine braucht. |
| `expect` | ja | Erwartete Nachrichten als `RunMessage[]`, Regeln unten. |
| `options` | nein | Laufoptionen, z. B. `{ "stopAfter": "node-id" }` für Abbruch oder `{ "step": true }` für Einzelschritt (P43 legt die Schlüssel fest). |

`runId` ist in den Fällen immer der Platzhalter `"$run"`: Die Engine vergibt die echte ID, der Vergleich ersetzt sie
durch `"$run"`. Alle Nachrichten eines Laufs müssen dieselbe `runId` tragen.

## Vergleich und Reihenfolge

Ein Lauf ist konform, wenn die tatsächliche Nachrichtenfolge `actual` zur Liste `expect` passt:

1. **Rahmen streng:** `actual[0]` ist `run.start`; die letzte Nachricht ist `run.end` oder `run.error`, und genau eine
   davon kommt vor. Danach kommt nichts mehr.
2. **Je Node streng geordnet:** Die Teilfolge aller Nachrichten mit derselben Node-`id` (`node.status` und
   `node.output`) muss in `actual` in genau der Reihenfolge aus `expect` stehen, z. B. `queued` → `running` →
   `node.output` → `done`.
3. **Je Edge streng geordnet:** ebenso für `edge.status` mit derselben Edge-`id`.
4. **Ursache vor Wirkung:** Steht in `expect` ein `node.output` von A vor einem `edge.status` der davon ausgehenden Edge
   oder vor `node.status: running` eines Nodes, der diesen Wert als Eingang braucht, muss das auch in `actual` gelten.
   Dataflow: Ein Node läuft erst, wenn alle verbundenen Eingänge Werte haben. Controlflow (Blueprint): Exec-Pins bestimmen
   die Reihenfolge; die Nachrichten zweier Exec-Ketten sind nur über ihre Exec-Verbindung geordnet.
5. **Sonst ungeordnet:** Nachrichten unabhängiger Nodes und Edges (keine Verbindung, kein gemeinsamer Exec-Pfad) dürfen
   beliebig verschränkt sein. Eine Engine darf parallel ausführen.
6. **Vollständig:** `actual` enthält als Multimenge genau die Nachrichten aus `expect`, nicht mehr und nicht weniger.
   Verglichen wird feldweise mit tiefer Gleichheit; die optionalen Felder `message` und `progress` nur, wenn `expect`
   sie angibt. Vorher entfernt werden Zwischenstände: ein `node.status`, das den vorigen Status desselben Nodes nur mit
   anderem `progress`/`message` wiederholt.
7. **Werte:** `node.output.value` wird als JSON verglichen (Zahlen exakt; Fälle vermeiden Gleitkomma-Rundung).

## Regeln für neue Fälle

- Ein Fall prüft eine Sache (Dataflow, Exec-Reihenfolge, Fehlerweitergabe, Abbruch, Einzelschritt, Zyklus …).
- Kleine Flows (unter 10 Nodes), sprechende IDs (`sum`, `const-a`), keine Positionen-Logik (Positionen sind egal).
- Fehlerfälle erwarten `node.status` mit `status: "error"` am verursachenden Node und am Ende `run.error` oder `run.end`
  (P43 legt fest, wann ein Lauf mit Fehler-Nodes noch als beendet gilt).
