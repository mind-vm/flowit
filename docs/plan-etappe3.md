# Plan Etappe 3: Reconnect, Export, Routing, Subflows, Ausführung

**Stand:** 11.12.2026 · Fortsetzung von [`plan.md`](plan.md) (FL-01..FL-30, P1..P21) und
[`plan-etappe2.md`](plan-etappe2.md) (FL-31..FL-60, P22..P37). Regeln, Arbeitsweise und Teststrategie aus `plan.md`
gelten unverändert; dieses Dokument ergänzt Entscheidungen FL-61.. und den PR-Schnitt P38..

Umfang nach Benutzerwunsch (11.12.2026):

| Thema | Gewicht | Bemerkung |
|---|---|---|
| Edge-Reconnect | **wichtig** | bestehende Edges an einem Ende greifen und neu verbinden, nicht nur löschen und neu ziehen |
| Export SVG/PNG | ja | |
| Orthogonales Edge-Routing | ja | |
| Ausführungs-Engine | ja | Protokoll + JS-Referenz hier, produktive Engine in Go (Kap. 6, Frage 1) |
| Subflows mit Breadcrumbs | wahrscheinlich | Hineinklicken öffnet den Unter-Flow, Breadcrumb zeigt den Pfad |
| Gruppen (`parentId`, visuell) | unsicher | zurückgestellt, siehe FL-69 |
| Yjs | nein | vorerst nicht |

---

## 1. Ausgangslage (Stand `main`, 0.2.0)

| Stelle | Heute | Folge für Etappe 3 |
|---|---|---|
| `EdgePatch` (`src/types.ts`) | nur `type`, `label`, `animated`, `markerEnd`, `data`; Kommentar „Reconnect = remove + add“ | Reconnect über remove+add verliert ID, `data` und Bezüge (Status, Auswahl); Vertrag erweitern (FL-61) |
| `EdgeType.path(p)` | kennt nur Start, Ziel und Seiten | orthogonales Routing braucht Hindernisse; Kontext übergeben (FL-65) |
| Pfade `step`/`smoothstep` (`src/geometry/paths.ts`) | rechtwinklig, aber ohne Ausweichen | Grundlage und Fallback für das Routing |
| `FlowNode.parentId` | reserviert, ignoriert | bleibt reserviert (FL-69) |
| Plugin `status` | Node-/Edge-Status, Meldungen, Fortschritt | Anzeige der Ausführung; die Engine schreibt nur Status (FL-72) |
| Spatial Index (P22) | Abfrage von Rechtecken | Hindernissuche für Routing, Fangradius für Reconnect |

---

## 2. Entscheidungen FL-61..FL-80

| Nr. | Entscheidung |
|---|---|
| FL-61 | **Reconnect ist `edge.update`:** `EdgePatch` bekommt `source`, `sourceHandle`, `target`, `targetHandle`. ID, `data`, Label und Laufzeitzustand bleiben erhalten; Undo kehrt ein Change um statt zwei. Der Store prüft dieselben Regeln wie beim Verbinden (`isValidConnection`, Pin-Typen im Blueprint, keine Dublette). |
| FL-62 | **Bedienung Reconnect:** Bei einer ausgewählten Edge erscheinen an beiden Enden Griffe im Overlay (nicht in der Edge-Schicht, Culling bleibt unberührt). Ziehen nutzt die Connect-Logik aus P7 inkl. Fangradius über den Index. Loslassen auf gültigem Handle: ein ChangeSet `edge.update`. Loslassen im Leeren: Option `reconnectToEmpty: 'cancel' \| 'delete' \| 'palette'` (Default `'cancel'`; Blueprint: `'palette'` öffnet das Such-/Erstellmenü wie beim Ziehen vom Pin). Escape bricht ab. Events `reconnectstart`, `reconnect`, `reconnectend`; pro Edge abschaltbar über `reconnectable: false`. Tastatur: Edge fokussiert, `R` startet Reconnect am Ziel-Ende, Pfeile wählen Kandidaten (A11y wie P24). |
| FL-63 | **Export als Plugin `export`**, nicht im Core: `toSVG(opts)`, `toPNG(opts)`, `download(name, opts)`. Optionen `area: 'all' \| 'viewport' \| 'selection'`, `padding`, `scale`, `background`, `theme: 'current' \| 'light' \| 'dark'`. |
| FL-64 | **Export als echtes Vektor-SVG ohne `foreignObject`:** Edges übernehmen die vorhandenen Pfade, Nodes werden als Rechteck mit Titel gezeichnet, Farben aus den berechneten `--flowit-*`-Tokens. Node-Typen können `exportSVG(node, api)` liefern (Hook im `NodeType`), um eigenen Inhalt zu zeichnen. PNG rastert dieses SVG über `Image` + `canvas`; ohne `foreignObject` bleibt das Canvas sauber (kein Tainting, Safari-tauglich). Keine neue Runtime-Abhängigkeit, kein `innerHTML` (SVG über `src/render/dom.ts`). |
| FL-65 | **Routing über erweiterten Edge-Type-Vertrag:** `EdgeType.path(p, ctx?)` bekommt optional einen Routing-Kontext (`obstacles(rect)` über den Spatial Index, `nodeRect(id)`). Bestehende Edge-Types bleiben unverändert gültig. |
| FL-66 | **Plugin `routing`** registriert den Edge-Type `orthogonal`: rechtwinklige Pfade, die Nodes ausweichen (A* auf einem dünnen Gitter aus Node-Kanten plus Abstand, Kosten für Länge und Knicke), abgerundete Ecken optional. Parallel laufende Edges werden aufgefächert. |
| FL-67 | **Routing und Leistung:** Während eines Drags nur die Edges des bewegten Nodes neu routen, sonst `smoothstep` als Zwischenstand; volle Neuberechnung beim Loslassen, gebündelt per `requestIdleCallback`. Ergebnis je Edge gecacht (Schlüssel aus Endpunkten und betroffenen Hindernissen). Bei LOD `far` immer `smoothstep`. Ziel: 1.000 Edges routen ohne Long Task über 50 ms (Perf-Test `@perf`). Pfade sind Laufzeitzustand, nicht im FlowJSON. |
| FL-68 | **Subflows sind eigene Dokumente:** Ein Node vom Typ `subflow` verweist mit `data.flowId` auf ein anderes FlowJSON. Der Host lädt und speichert über einen Resolver (`resolve(flowId) → FlowJSON`, `save(flowId, json)`); flowit legt keine Ablage fest. Ein- und Ausgänge des Subflows sind Nodes vom Typ `subflow-input`/`subflow-output` im Unter-Flow; deren Handles erscheinen als Pins am Subflow-Node (bei Änderung aktualisiert). |
| FL-69 | **Gruppen mit `parentId` zurückgestellt:** Rein visuelle Gruppen (Kinder bewegen sich mit, `extent: 'parent'`) erst, wenn sie gebraucht werden; der Kommentar-Rahmen (P29) deckt das Gruppieren optisch ab. `parentId` bleibt reserviert. |
| FL-70 | **Navigation mit Breadcrumbs:** Plugin `subflows`: Doppelklick oder Enter auf einen Subflow-Node öffnet den Unter-Flow **in derselben Editor-Instanz** (`fromJSON`, Viewport je Ebene gemerkt), Breadcrumb im Tabler-Stil (`.breadcrumb`) oben links; Klick auf eine Ebene oder Alt+Pfeil hoch springt zurück. Ungespeicherte Änderungen gehen über `save` vor dem Wechsel an den Host. Events `subflowenter`, `subflowleave`. Undo-Verlauf je Ebene. Zyklische Verweise werden beim Öffnen erkannt und abgelehnt. |
| FL-71 | **Ausführung über ein Protokoll, nicht über eine eingebaute Engine:** flowit definiert ein sprachneutrales Laufprotokoll (JSON-Nachrichten: `run.start`, `node.status`, `edge.status`, `node.output`, `run.end`, `run.error`) und eine Ausführungs-Semantik (Dataflow: Node läuft, wenn alle Eingänge Werte haben; Controlflow: Exec-Pins im Blueprint bestimmen die Reihenfolge). Die Engine selbst kann in JS oder Go laufen. |
| FL-72 | **Plugin `runner`** verbindet Editor und Engine: Transport austauschbar (`local` für eine JS-Engine im Browser/Worker, `sse`/`websocket` für eine Server-Engine), schreibt eingehende Nachrichten in das Plugin `status`, sperrt bei Bedarf das Bearbeiten während eines Laufs (`readonly`), bietet `run()`, `stop()`, `step()`. Laufzustand bleibt außerhalb des Dokuments (wie FL-53). |
| FL-73 | **Referenz-Engine in JS** (`src/engine/`, als eigene Datei `dist/plugins/engine.iife.js`, nicht im Core): kleine, testbare Umsetzung der Semantik aus FL-71 für Demos, Tests und reine Browser-Fälle; Node-Typen liefern `run(inputs, ctx)`. Eine Go-Engine folgt demselben Protokoll und denselben Konformitätstests (JSON-Fälle unter `tests/engine-cases/`). ~~Eigenes Repository~~ → ersetzt durch FL-81 ([plan-etappe4.md](plan-etappe4.md)): Go-Modul `go/engine/` in diesem Repository. |
| FL-74 | **Core-Budget 30 kB gzip** (Core-ESM und Core-IIFE, vorher 28 kB, FL-28/FL-56): P38 bringt den Core-IIFE auf 28,5 kB (Endpunkt-Updates im Store, Prüfung, Routing-Kontext, Events), P39 (Reconnect, FL-62) gehört ebenfalls in den Core. IIFE gesamt (70 kB), CSS (7 kB) und Plugin-Grenzen bleiben. Teamlead, 11.12.2026. |
| FL-75 | **Core-Budget 31 kB gzip** (Core-ESM und Core-IIFE, vorher 30 kB, FL-74): P39 (Reconnect) und P41 (`registerEdgeType`) bringen den Core über 30 kB; P40 ergänzt `ctx.nodeType`. IIFE gesamt, CSS und Plugin-Grenzen bleiben. Benutzer, 11.12.2026. |
| FL-76 | **Budget IIFE gesamt 75 kB gzip** (vorher 70 kB): `flowit.iife.js` bündelt alle Plugins; mit `export` (P40) liegt es bei ca. 71,6 kB. Wer klein laden will, nutzt Core-IIFE und einzelne Plugin-Dateien (P37). Core-, CSS- und Plugin-Grenzen bleiben. Teamlead, 11.12.2026. |
| FL-77 | **Budgets Etappe 3 Teil 2** (Benutzer: Wachstum ist in Ordnung, 11.12.2026): Core-ESM und Core-IIFE 32 kB gzip (Web Component mit `subflows`/`runner`/`engine`, Reconnect-Kandidaten), `flowit.iife.js` 84 kB (mit `subflows`, `runner`, `engine`). CSS 7 kB und Plugin-Grenzen bleiben. |
| FL-78 | **Subflows (P42):** Pins des Subflow-Nodes stehen zwischengespeichert in `data.pins` (Dokument ohne Resolver ladbar); `subflow-input` hat nur Ausgänge, `subflow-output` nur Eingänge, Exec über `dataType: 'exec'`. Edges an entfallenen Pins werden beim Verlassen bzw. `refresh()` im selben ChangeSet entfernt (Warnung, Ansage). `save` vor jedem Wechsel; schlägt es fehl, bleibt die Ebene (`subflowerror`). Undo je Ebene über `history.snapshot()`/`restore()`. Zyklen beim Öffnen abgelehnt, beim Anlegen gemeldet. |
| FL-79 | **Semantik der Engine (P43, verbindlich auch für die Go-Engine, `tests/engine-cases/`):** Controlflow, sobald ein Node Exec-Pins hat, sonst Dataflow. Ein Fehler bricht den Lauf nicht ab: abhängige Nodes `skipped`, unabhängige Zweige laufen weiter; `run.end` ohne `error`, sonst `run.error` (`failed`, `stopped`, `cycle`). Reine Nodes laufen höchstens einmal je Lauf. Edge-Ende `done`, wenn das Ziel `done` ist, sonst `error`. Zyklen (Daten und Exec) werden vor dem Start abgelehnt. Stop: laufende und wartende Nodes `skipped`. |
| FL-80 | **Runner und Ebenen (P45a):** Der Runner zeigt den Status nur auf der Ebene, auf der der Lauf gestartet wurde, und stellt ihn bei `subflowenter`/`subflowleave` wieder her (statt den Wechsel während eines Laufs zu verbieten). Web Component: `value` lesen und setzen gilt immer dem Start-Dokument; Setzen in einem Unter-Flow speichert die Ebene und kehrt zur Wurzel zurück. Events `runmessage`, `runstatechange`, `subflowerror` in `FlowEventMap`. |

---

## 3. Verträge (P38) im Überblick

```ts
// src/types.ts
export type EdgePatch = Partial<Pick<FlowEdge,
  'type' | 'label' | 'animated' | 'markerEnd' | 'data' |
  'source' | 'sourceHandle' | 'target' | 'targetHandle'>>;       // FL-61

interface FlowEdge { reconnectable?: boolean; }                   // FL-62

interface FlowEventMap {
  reconnectstart: { edge: FlowEdge; end: 'source' | 'target' };
  reconnect: { edge: FlowEdge; prev: Connection; next: Connection };
  reconnectend: { edge: FlowEdge; end: 'source' | 'target'; result: 'reconnected' | 'cancelled' | 'deleted' | 'palette' };
  subflowenter: { flowId: string; path: string[] };
  subflowleave: { flowId: string; path: string[] };
}

export interface RoutingContext {                                  // FL-65
  obstacles(area: Rect): { id: string; rect: Rect }[];
  nodeRect(id: string): Rect | undefined;
}
export interface EdgeType { path(p: EdgePathInput, ctx?: RoutingContext): PathResult; }

export interface NodeType<D> {
  exportSVG?(node: FlowNode<D>, api: SvgExportApi): SVGElement;  // FL-64
}

// Laufprotokoll (FL-71), eigene Datei src/engine/protocol.ts
export type RunMessage =
  | { type: 'run.start'; runId: string }
  | { type: 'node.status'; runId: string; id: string; status: NodeStatus; message?: string; progress?: number }
  | { type: 'edge.status'; runId: string; id: string; status: EdgeStatus }
  | { type: 'node.output'; runId: string; id: string; handle: string; value: unknown }
  | { type: 'run.end'; runId: string }
  | { type: 'run.error'; runId: string; message: string };
```

`src/context.ts`: Overlay-Griffe für Reconnect (`ctx.overlay`), Routing-Kontext für Edge-Types, Hook zum Austausch
des Dokuments ohne Neuaufbau der Plugins (für Subflow-Navigation).

---

## 4. PR-Schnitt P38..P45

Reihenfolge: Verträge zuerst, dann parallel. Reconnect ist Benutzerpriorität und kommt direkt nach den Verträgen.

| PR | Inhalt | hängt ab von | parallel zu |
|---|---|---|---|
| P38 | Verträge Etappe 3 (Kap. 3), Store-Prüfung für Endpunkt-Updates, Konformitätsfälle-Format | – | – |
| P39 | Edge-Reconnect (Core) | P38 | P40, P41 |
| P40 | Plugin `export` (SVG/PNG) | P38 | P39, P41 |
| P41 | Plugin `routing` (orthogonal) | P38 | P39, P40 |
| P42 | Plugin `subflows` mit Breadcrumbs | P38 | P43 |
| P43 | Laufprotokoll, Plugin `runner`, Referenz-Engine JS | P38 | P42 |
| P44 | Demo „Pipeline“: Subflows + Runner + Status + Export zusammen | P39..P43 | – |
| P45 | Doku, `llms-full.txt`, Skill, Release 0.4.0 | alle | – |

Status (Stand 11.12.2026):

| PR | Status | PR-Nr. |
|---|---|---|
| P38 | gemergt (Verträge Etappe 3) | #44 |
| P39 | gemergt (Edge-Reconnect) | #45 |
| P41 | gemergt (Plugin `routing`) | #46 |
| P40 | gemergt (Plugin `export`) | #47 |
| – | gemergt (routing: keine Long Tasks auf langsameren CPUs) | #48 |
| – | Release 0.3.0 | #49 |
| P42 | gemergt (Plugin `subflows`) | #51 |
| P43 | gemergt (Laufprotokoll, `runner`, Referenz-Engine) | #52 |
| P44 | gemergt (Demo Pipeline) | #53 |
| P45a | gemergt (Web Component, Events, Palette per Element) | #54 |
| – | gemergt (Web Component `routing`/`export`, Reconnect-Kandidaten) | #50 |
| – | gemergt (Exec-Pins an Subflow-Ports, Export-Titel, Reconnect-Griffe) | #55 |
| P45 | Release 0.4.0 | #56 |

**Release vorgezogen (Benutzer, 11.12.2026):** 0.3.0 erscheint mit P38..P41; Subflows (P42), Runner (P43), Pipeline-Demo
(P44) und P45 folgen als 0.4.0.

Die Go-Engine entsteht als Go-Modul in diesem Repository (FL-81, P46..P49 in [plan-etappe4.md](plan-etappe4.md)) gegen `tests/engine-cases/`.

Dateigrenzen:

| PR | eigene Dateien |
|---|---|
| P38 | `src/types.ts`, `src/context.ts`, `src/store/**` (Endpunkt-Updates), `src/engine/protocol.ts`, `tests/engine-cases/README.md` |
| P39 | `src/interaction/reconnect.ts` (+ Test), `src/interaction/connect.ts` (Wiederverwendung), `src/render/overlay.ts`, `src/css/reconnect.css`, `src/blueprint/palette-menu.ts` (nur Einstieg `'palette'`), `examples/reconnect/**`, `tests/e2e/reconnect.spec.ts` |
| P40 | `src/plugins/export/**`, `examples/export/**`, `tests/e2e/export.spec.ts` |
| P41 | `src/plugins/routing/**`, `src/geometry/route.ts` (+ Test), `examples/routing/**`, `tests/e2e/routing.spec.ts`, `tests/e2e/perf-routing.spec.ts` |
| P42 | `src/plugins/subflows/**`, `examples/subflows/**`, `tests/e2e/subflows.spec.ts` |
| P43 | `src/plugins/runner/**`, `src/engine/**` (außer `protocol.ts`), `tests/engine-cases/*.json`, `examples/runner/**`, `tests/e2e/runner.spec.ts` |

### P38 – Verträge Etappe 3
- `EdgePatch` mit Endpunkten; Store lehnt ungültige Endpunkte ab (Node/Handle fehlt, `isValidConnection`, Dublette) und hält `prev` für Undo.
- Index und `nodeLayer.syncConnected` reagieren auf geänderte Endpunkte (bisher nur add/remove).
- Unit-Tests: Endpunkt-Update, Undo/Redo über `history`, `fromJSON`-Kompatibilität.
- **Nicht:** Bedienung (P39).

### P39 – Edge-Reconnect
- Griffe an beiden Enden der ausgewählten Edge (Overlay), Ziehen mit Vorschau-Linie, Fangradius über den Index.
- `reconnectToEmpty` (`cancel`/`delete`/`palette`), Escape, Tastatur `R`, Events aus FL-62.
- Blueprint: Pin-Typen gelten, Exec-Pins nur auf Exec-Pins; Reroute-Knoten als Ziel erlaubt.
- E2E: Ende umhängen (ein ChangeSet, ID bleibt), ungültiges Ziel bleibt alt, Undo, Culling (Ziel außerhalb des Bilds nach Pan), Touch, Light/Dark.

### P40 – Plugin `export`
- `toSVG`, `toPNG`, `download`; Bereich, Rand, Maßstab, Hintergrund, Theme.
- Standard-Nodes, Blueprint-Nodes (Kopf, Pins), Kommentar-Rahmen, Reroute; Status optional mit exportieren.
- E2E: SVG ist gültig und enthält alle Nodes/Edges, PNG hat erwartete Größe, kein Tainting, 10k-Flow in vertretbarer Zeit (`@perf`).

### P41 – Plugin `routing`
- `src/geometry/route.ts`: reine Funktion (Gitter, A*, Knickkosten, Auffächern) mit Unit-Tests.
- Edge-Type `orthogonal`, Leistung nach FL-67.
- E2E: Edge weicht einem Node aus, Neuberechnung nach Drag, Fallback bei LOD `far`; Perf-Test 1.000 Edges.

### P42 – Plugin `subflows`
- Node-Typ `subflow`, `subflow-input`, `subflow-output`; Pins aus dem Unter-Flow.
- Resolver/Save vom Host, Breadcrumb, Viewport und Undo je Ebene, Zyklus-Erkennung, Web-Component-Attribut für die Breadcrumb-Position.
- E2E: hinein, ändern, zurück (Save aufgerufen), Breadcrumb-Sprung über zwei Ebenen, Pins aktualisieren sich.

### P43 – Laufprotokoll, `runner`, Referenz-Engine
- Semantik Dataflow und Controlflow (Exec-Pins), Fehlerweitergabe, Abbruch, Einzelschritt.
- Transporte `local` (Worker optional), `sse`, `websocket`; Nachrichten nach FL-71 in Plugin `status`.
- Konformitätsfälle `tests/engine-cases/*.json` (Flow, Eingaben, erwartete Nachrichtenfolge), gegen die JS-Engine geprüft; dieselben Fälle für eine Go-Engine nutzbar.
- E2E: Lauf in der Demo, Status und laufende Edges sichtbar, Stop, Fehler am Node.

---

## 5. Ausblick (nicht geplant)

- Gruppen mit `parentId` (FL-69), Collapse von Gruppen.
- Subflows inline aufklappen statt Navigation.
- Yjs-Store-Backend, Awareness.
- Persistenz-Helfer (Autosave), Schema-Migrationen.
- Subflow-Ausführung in der Engine (heute über einen Node-Typ des Hosts mit zweiter Engine-Instanz, siehe Demo
  `examples/pipeline/`); Einzelschritt in Unter-Flows.
- Erlaubte Exec-Schleifen und Neuauswertung reiner Nodes in Schleifen; Endstatus `warning` aus Node-Typen (`ctx.warn`).
- Go-Engine als Go-Modul `go/engine/` in diesem Repository gegen `tests/engine-cases/` (FL-79, FL-81, [plan-etappe4.md](plan-etappe4.md)).

---

## 6. Offene Fragen an den Benutzer

**Entschieden am 11.12.2026 (Benutzer):** Alle fünf wie empfohlen: 1 Protokoll und JS-Referenz-Engine in flowit, produktive Engine in Go als eigenes Repository (am 11.12.2026 geändert: Go-Modul in diesem Repository, FL-81); 2 Subflows als eigene Dokumente mit Resolver; 3 dieselbe Editor-Instanz mit Breadcrumb; 4 `reconnectToEmpty: 'cancel'` als Default; 5 Vektor-Export zuerst, Schnappschuss nur bei Bedarf.

| # | Frage | Empfehlung |
|---|---|---|
| 1 | **Engine in Go oder JS?** | Beides, getrennt über das Protokoll (FL-71): In flowit nur Protokoll, `runner` und eine kleine JS-Referenz-Engine (Demos, Tests, reine Browser-Fälle). Die produktive Engine in Go als eigenes Repository (z. B. `flowit-engine-go`), weil Ausführung meist serverseitig läuft (Zugriff auf Dienste, Geheimnisse, lange Läufe) und Go dort zu den übrigen Diensten passt. Die gemeinsamen Konformitätsfälle halten beide gleich. |
| 2 | Wo leben Subflows: als eigene Dokumente mit Resolver beim Host (FL-68) oder eingebettet im FlowJSON des Eltern-Flows? | Eigene Dokumente: wiederverwendbar (ein Subflow an mehreren Stellen), kleine Dateien, Navigation lädt nur, was man sieht. Eingebettet nur als spätere Option für Export/Austausch. |
| 3 | Subflow öffnen: dieselbe Editor-Instanz mit Breadcrumb (FL-70) oder ein zweiter Editor (z. B. Tab/Dialog)? | Dieselbe Instanz: Plugins, Theme und Auswahl-Zustand bleiben, kein doppelter Speicher; ein Host, der Tabs will, kann über `subflowenter` selbst einen zweiten Editor öffnen. |
| 4 | Reconnect ins Leere: Default `'cancel'` (Edge bleibt) oder `'delete'` (wie React Flow)? | `'cancel'`: Nichts geht versehentlich verloren; Löschen bleibt Entf. Blueprint-Demo nutzt `'palette'`. |
| 5 | Export: reicht der Vektor-Export mit Rechteck und Titel für eigene Node-Typen ohne `exportSVG`, oder wird ein pixelgenauer Schnappschuss (HTML über `foreignObject`) gebraucht? | Vektor-Export zuerst; Schnappschuss nur bei Bedarf als Option (nicht in Safari zuverlässig, Canvas-Tainting bei externen Bildern). |
