# FlowJSON: Format, Schema, `validate` und Builder

Ein Flowit-Dokument ist ein JSON-Objekt (`FlowJSON`, `version: 1`). Es entsteht mit `flow.toJSON()`, wird mit
`flow.fromJSON(doc)` geladen und lässt sich von Menschen, Programmen und Coding-Agenten/LLMs von Hand oder per Code
erzeugen. Dieses Dokument beschreibt das Format, das JSON Schema, die Prüfung mit `validate` und den Builder.
Demo: `examples/format/`.

## 1. Das Format

Minimales Beispiel (zwei Standard-Nodes, eine Kante):

```json
{
  "version": 1,
  "nodes": [
    { "id": "a", "type": "default", "position": { "x": 0, "y": 0 }, "data": { "label": "Start" } },
    { "id": "b", "type": "default", "position": { "x": 240, "y": 0 }, "data": { "label": "End" } }
  ],
  "edges": [
    { "id": "e1", "source": "a", "sourceHandle": "out", "target": "b", "targetHandle": "in" }
  ],
  "viewport": { "x": 0, "y": 0, "zoom": 1 }
}
```

- `nodes[]`: `id` (eindeutig), `type` (`default`, `blueprint`, `comment`, `bp-reroute` oder ein eigener Typ),
  `position` (linke obere Ecke), `data` (Nutzdaten, hängen vom Typ ab); optional `width`/`height`, `draggable`,
  `deletable`, `connectable`, `zIndex`, `layout` (Hinweise für das Auto-Layout, siehe [layout.md](layout.md)) und
  `parentId` (Id eines `comment`-Rahmens: der Node gehört zu diesem Rahmen, das Auto-Layout ordnet ihn darin an, der
  Rahmen nimmt ihn beim Ziehen mit; Positionen bleiben absolut. Andere Eltern sind für Gruppen reserviert) und `hidden`
  (reine Ansicht, FL-106: Node und seine Edges werden nicht gezeichnet, nicht auswählbar, zählen nicht für Fit View,
  MiniMap, Box-Select, Tab-Reihenfolge und Verbinden; Engines führen ihn aus, das Auto-Layout platziert ihn trotzdem) und
  `extent: 'parent'` (FL-105: beim Ziehen im Rahmen `parentId` bleiben; Plugin `comment`, ohne `parentId` wirkungslos).
  Am Rahmen selbst steht `data.collapsed: true`, wenn er eingeklappt ist (FL-107).
- `edges[]`: `id`, `source`/`target` (Node-IDs) und `sourceHandle`/`targetHandle` (Handle- bzw. Pin-IDs). Standard-Nodes
  haben die Handles `out` (Ausgang) und `in` (Eingang). Optional `type` (`bezier`, `straight`, `step`, `smoothstep`),
  `label`, `animated`, `markerEnd`, `data`, `reconnectable`, `hidden` (wie bei Nodes).
- `viewport` ist optional (`x`, `y`, `zoom`). Der Auswahlzustand (`selected`) gehört nicht ins Dokument.

Blueprint-Beispiel (Pins, Inline-Wert, Kategorie-Farbe):

```json
{
  "version": 1,
  "nodes": [
    {
      "id": "request", "type": "blueprint", "position": { "x": 0, "y": 0 },
      "data": {
        "title": "On request", "color": "blue",
        "pins": [
          { "id": "then", "kind": "source", "side": "right", "dataType": "exec", "label": "" },
          { "id": "body", "kind": "source", "side": "right", "dataType": "string", "label": "body" }
        ]
      }
    },
    {
      "id": "log", "type": "blueprint", "position": { "x": 300, "y": 0 },
      "data": {
        "title": "Log", "color": "green",
        "pins": [
          { "id": "exec", "kind": "target", "side": "left", "dataType": "exec", "label": "" },
          { "id": "text", "kind": "target", "side": "left", "dataType": "string", "label": "text" }
        ],
        "fields": [{ "pin": "text", "kind": "text" }],
        "values": { "text": "hello" }
      }
    }
  ],
  "edges": [
    { "id": "e1", "source": "request", "sourceHandle": "then", "target": "log", "targetHandle": "exec" },
    { "id": "e2", "source": "request", "sourceHandle": "body", "target": "log", "targetHandle": "text" }
  ]
}
```

Pins: `kind: "source"` ist ein Ausgang (rechts), `"target"` ein Eingang (links); `dataType: "exec"` ist der
Ausführungsfluss, alles andere ein Daten-Typ aus den `pinTypes` des Editors. Siehe [blueprint.md](blueprint.md).
Kommentar-Rahmen (`type: "comment"`, `data: { title, color }`, `width`/`height`, `zIndex: -1`) und Reroute-Knoten
(`type: "bp-reroute"`, zwei Pins `in`/`out` gleichen Typs) haben eigene Definitionen im Schema.

## 2. JSON Schema

[`schema/flowit.schema.json`](../schema/flowit.schema.json) (JSON Schema 2020-12), `$id`
`https://raw.githubusercontent.com/mind-vm/flowit/main/schema/flowit.schema.json`. Es beschreibt Dokument, Node,
Edge, Viewport, Blueprint-Node-Daten (Pins, Felder, Werte, Farben), Kommentar-Rahmen und Reroute. Die
`description`-Texte (englisch) sind so geschrieben, dass ein LLM daraus gültiges JSON erzeugen kann: Schema in den
Prompt geben (oder als Structured-Output-Schema verwenden), Ergebnis mit `validate` prüfen und Fehlermeldungen
zurückspielen.

Das Schema prüft Struktur und Typen. Ob Edges auf vorhandene Nodes/Handles zeigen, ob IDs eindeutig sind und ob Pins
zusammenpassen, kann JSON Schema nicht ausdrücken, das übernimmt `validate`. Als Validator im eigenen Projekt eignet
sich jede Draft-2020-12-Bibliothek (Flowit selbst testet mit Ajv, nur als devDependency).

## 3. `validate`

```js
import { validate } from '@mind-vm/flowit';          // ESM
const { ok, errors } = Flowit.validate(doc, opts);   // IIFE
```

Ohne Schema-Engine, ohne Laufzeit-Abhängigkeit, wirft nie. `opts` (alle optional):

- `nodeTypes`: bekannte Node-Typen (`{ name: { handles } }`, wie bei `createFlow`); `default` und `comment` sind
  immer bekannt. Damit werden Handles und unbekannte Typen geprüft. Nodes mit `data.pins` (Blueprint, Reroute) werden
  ohne Angabe über ihre Pins geprüft.
- `pinTypes`: die `PinType[]` des Blueprint-Editors; schaltet Pin-Typ- und Kompatibilitätsprüfung ein (Regeln aus
  `blueprint/compat.ts`: Exec nur mit Exec, `accepts`-Konvertierungen) und Zyklen (`allowCycles`, Default Daten
  `false`, Exec `true`).

Ergebnis: `{ ok, errors: [{ path, code, message }] }`. `path` ist ein JSON-Pointer (`/edges/2/targetHandle`), `code`
ist stabil, `message` ein englischer Satz (nicht stabil).

| code | Bedeutung |
|---|---|
| `not-object`, `bad-version`, `nodes-not-array`, `edges-not-array`, `bad-viewport` | Wurzel: kein Objekt, `version` ≠ 1, Felder fehlen oder haben den falschen Typ |
| `node-id`, `node-type`, `node-position`, `bad-field` | Node ohne ID/Typ/Position, Feld mit falschem Typ |
| `layout-hint`, `layout-ref` | `layout` ist kein Objekt, hat einen unbekannten Schlüssel oder falschen Wert; `layout.sameRank` zeigt auf einen Node, den es nicht gibt |
| `parent-ref` | `parentId` zeigt auf einen Node, den es nicht gibt, auf den Node selbst oder bildet einen Kreis (`a` → `b` → `a`). Ein `parentId` auf einen Node, der kein Rahmen ist, ist erlaubt (reserviert für Gruppen); das Layout ignoriert es. `parentId` ohne Text ist `bad-field` |
| `duplicate-node-id`, `duplicate-edge-id` | ID doppelt |
| `edge-id`, `edge-handle` | Edge ohne ID, ohne `source`/`target` bzw. ohne Handle-IDs |
| `edge-source-missing`, `edge-target-missing` | Edge zeigt auf einen Node, den es nicht gibt |
| `unknown-node-type` | Typ nicht in `nodeTypes` |
| `unknown-handle`, `handle-kind` | Handle/Pin fehlt am Node, oder ein Eingang wird als Ausgang benutzt |
| `pin-invalid`, `pin-duplicate`, `pin-unknown-type` | Pin ohne `id`/`kind`/`dataType`, Pin-ID doppelt, Pin-Typ nicht in `pinTypes` |
| `pin-incompatible`, `pin-cycle` | Pin-Typen passen nicht, Verbindung würde einen Zyklus erzeugen |

`fromJSON` verwirft ungültige Nodes/Edges still (mit Warnung in der Konsole). Wer Fehler anzeigen will, ruft vorher
`validate` auf, wie die Demo.

## 4. Builder

`graph()` (auch `createGraph()`) erzeugt FlowJSON aus Code, ohne Editor und ohne DOM, im ESM und als
`Flowit.graph` in der IIFE:

```js
const doc = graph()
  .node('a', { label: 'Start' })
  .node('b', { label: 'End' })
  .edge('a:out', 'b:in')
  .toJSON();
```

- `node(id, { label, type, data, position, ... })` oder `node({ label })` mit automatischer ID (`n1`, `n2`, ...);
  `.last` liefert die ID des zuletzt angelegten Nodes.
- `blueprint(id, { title, color, subtitle, icon, inputs, outputs, position })`: Pin-Kurzform `'name:typ'`
  (`'then:exec'`, `'text:string'`) oder `{ id, type, label, field, options, value }` (`field` = Inline-Feld am
  Eingang, `value` = Startwert). Eingänge stehen links, Ausgänge rechts.
- `edge('a:out', 'b:in', { type, label, animated, markerEnd, id })`: `'node:handle'`, getrennt am letzten Doppelpunkt;
  ohne Handle gilt `out` (Quelle) bzw. `in` (Ziel). Edge-IDs sind `e1`, `e2`, ...
- `viewport({ x, y, zoom })`, `validate(opts)` (prüft die Ausgabe).
- Doppelte Node-ID wirft sofort; alles Weitere meldet `validate`.

### Auto-Anordnung

Nodes ohne `position` ordnet `toJSON()` an (`layout: 'layered'`, Default; `graph({ layout: false })` oder
`toJSON({ layout: false })` schaltet ab, dann stehen sie auf 0/0). Vorgegebene Positionen bleiben unverändert.
Richtung (`graph({ direction: 'TB' })`, `toJSON({ direction })`: `LR` Default, `RL`, `TB`, `BT`), Abstände
(`spacing: { gapX, gapY }`) und Hinweise je Node (`node(id, { layout: { rank, place, sameRank, fixed, order } })`)
sind in [layout.md](layout.md) beschrieben, ebenso Exec-Vorrang bei Blueprint und Kommentar-Rahmen.

Kurz: Zyklen werden toleriert (Rückkanten zählen nicht für die Ebenen), Ebene = längster Pfad, Abstände aus
geschätzten Node-Größen, das Ergebnis ist deterministisch. Die Funktion steht auch einzeln zur Verfügung:
`layoutLayered(nodes, edges, opts)` (Positionen) und `layoutGraph(nodes, edges, opts)` (mit Rahmen-Größen und
Warnungen), pur in `src/layout/layered.ts`. Für ein Dokument mit Blueprint-Pins macht `layoutInput(nodes, edges)` die
Eingabe (Exec-Kanten, Pin-Reihenfolge). Im Editor selbst ordnet das Plugin `layout` an.

## 5. Go-Seite

In Go-Apps (tabler-templ) gibt es dazu `flowit.Doc`, `flowit.Parse` und `flowit.Validate`; sie prüfen dasselbe
Format serverseitig. Einbindung: [templ.md](templ.md).

## 6. Versionierung

`version` ist die Format-Version, aktuell `1`; `fromJSON` und `validate` lehnen andere Werte ab. Neue optionale Felder
ändern die Version nicht (unbekannte Felder in `data` bleiben erhalten). Ein inkompatibler Schnitt erhöht `version`;
dann liefert Flowit eine Migration `1 → 2` (reine Funktion auf dem JSON) und das Schema bekommt eine eigene Datei je
Version. Dokumente also immer mit `version` speichern und vor dem Laden gegen die passende Version prüfen.
