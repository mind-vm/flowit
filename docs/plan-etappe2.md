# Plan Etappe 2: Culling/LOD, Blueprint-Komfort

**Stand:** 10.12.2026 · Fortsetzung von [`plan.md`](plan.md) (Architektur Kap. 1, FL-01..FL-30, PR-Schnitt P1..P21).
Regeln, Arbeitsweise und Teststrategie aus `plan.md` gelten unverändert; dieses Dokument ergänzt Entscheidungen
FL-31.. und den PR-Schnitt P22..

Reihenfolge nach Benutzerentscheidung (10.12.2026):

1. **(a) Performance:** Viewport-Culling, Spatial Index, Detailstufen (LOD). Ziel 10.000 Nodes / 10.000 Edges flüssig.
2. **(b) Blueprint-Komfort:** Such-/Erstellmenü (Pin ins Leere, Schnellsuche), Reroute-Knoten, Kommentar-Rahmen.
3. **(c) React-Flow-Abgleich:** nur Ausblick (Kap. 5).

Eigene Datei statt neues Kapitel in `plan.md`: `plan.md` hat 770 Zeilen, Subagenten lesen nur ihren Teil. Die
Statustabelle in `plan.md` §3 führt P22.. mit und verweist hierher.

---

## 1. Ausgangslage und Messung

### 1.1 Mess-Spike (10.12.2026, lokal, nicht committet)

Stress-Demo mit Tabler, Headless Chromium, 61 Mausbewegungen ohne Taste über der Fläche (Hover). Werte je
Mausbewegung, Summen aus einem Chrome-Trace (Renderer-Main-Thread) bzw. `Performance.getMetrics` (`TaskDuration`).

| Fall | `HitTest` | `Layerize` | `Paint` | Task gesamt |
|---|---|---|---|---|
| 2.000/2.000, Ist | 8,6 ms | 2,6 ms | 1,7 ms | 16,5 ms |
| 2.000, Edges `display:none` | 10,0 ms | – | 0,1 ms | 10,0 ms |
| 2.000, `.flowit-edge-hit { pointer-events: none }` | 9,9 ms | 0,5 ms | 0,1 ms | 10,8 ms |
| 2.000, Nodes `pointer-events: none` | – | – | – | 17,6 ms |
| 2.000, Nodes `left/top` statt `transform` | 8,0 ms | 2,3 ms | 6,6 ms | 19,9 ms |
| 2.000, Nodes `contain: layout paint style` | 3,1 ms | 3,9 ms | 2,1 ms | 11,2 ms |
| 2.000, Nodes `display:none` (alle) | 1,1 ms | 1,1 ms | 3,8 ms | – |
| 2.000, Culling simuliert (168 sichtbar, Rest `display:none`) | – | – | – | 3,7 ms |
| 5.000/5.000, Ist | 24,3 ms | 6,7 ms | 2,6 ms | 37,9 ms |
| 10.000/10.000, Ist | – | – | – | 62,7 ms |
| 10.000/10.000, Culling simuliert (168 sichtbar) | – | – | – | 3,4 ms |

Ladezeit Ist: 5.000/5.000 `createFlow` 0,95 s, bis alle Edges gezeichnet 4,8 s; 10.000/10.000 `createFlow` 2,0 s,
bis alle Edges gezeichnet 11,5 s. `ResizeObserver` je Frame: 0,7 ms (2.000), 1,8 ms (5.000).

**Befund PaintLayer:** Die Hover-Kosten sind Blinks Hit-Test bei jeder Mausbewegung (für `:hover` und Cursor). Er
läuft über alle PaintLayer, und jeder Node ist einer, weil er **positioniert** ist (`position: absolute`), nicht
wegen `transform`: Mit `left/top` bleibt `HitTest` gleich (8,0 ms). `pointer-events: none` hilft nicht (der Baum
wird trotzdem durchlaufen), Edges spielen für den Hit-Test keine Rolle (sie kosten nur Repaint/Layerize beim
Edge-Hover). Nur weniger Layout-Objekte helfen: Nodes ohne Layout-Box (`display: none` oder nicht im DOM) fallen
aus dem Hit-Test, die Kosten werden O(sichtbar) statt O(n). `contain: paint` drittelt den Hit-Test, bleibt aber O(n)
und schneidet die über den Rand ragenden Handles ab; `content-visibility: auto` ebenso (plus falsche Messwerte im
übersprungenen Inhalt). Daraus folgen FL-31, FL-33 und FL-34.

### 1.2 O(n)-Stellen im Code (Stand `main`, 0.1.1)

| Stelle | Kosten | Abhilfe (PR) |
|---|---|---|
| `render/nodeLayer.ts` legt für jeden Node DOM, drei Effects und einen ResizeObserver an | Ladezeit, Hit-Test, RO | Culling, lazy Mount (P23) |
| `render/edgeLayer.ts` vier Effects je Edge, alle im DOM | Ladezeit, Paint | Culling (P23) |
| `nodeLayer.syncConnected` läuft über alle Edges und alle Handles bei jeder Edge-Änderung | Verbinden bei 10k | nur gemountete Nodes, inkrementell (P23) |
| `interaction/connect.ts` `findTarget` läuft über alle Nodes je Pointer-Move | Verbinden bei 10k | Index-Abfrage im Fangradius (P22) |
| `plugins/minimap` ein Effect über alle Nodes inkl. `flow.getNode` je Viewport-Änderung | Pan bei 10k | getrennte Effects, Sammelpfade (P25) |
| `plugins/box-select` `flow.getNodes()` je Pointer-Move | Box-Select bei 10k | Index (P25) |
| `plugins/helper-lines` `flow.getNodes()` je Drag-Frame | Drag bei 10k | Index-Abfrage um den Node (P25) |
| `context.ts` `fitView` über `getNodes()` ohne Größe ungemessener Nodes | falscher Rahmen bei Culling | `nodeRect` mit Schätzung (P22) |
| `blueprint/index.ts` Hervorhebung per `querySelectorAll` beim Verbindungsstart | später gemountete Nodes ohne Markierung | `ctx.culling.onMount` (P23) |

---

## 2. Entscheidungen FL-31..FL-43

| ID | Entscheidung | Quelle |
|---|---|---|
| FL-31 | **Viewport-Culling im Core, Default `'auto'`:** Option `culling: boolean \| 'auto' \| CullingOptions`; `'auto'` aktiviert Culling ab 1.000 Nodes (`threshold`), darunter bleibt das Verhalten exakt wie bisher (alle Nodes im DOM, synchroner Aufbau). Kein API-Bruch: alle Lese-/Schreib-APIs arbeiten auf dem Store; nur wer bei großen Flows Node-Elemente per DOM sucht, sieht weniger. `culling: false` stellt das alte Verhalten her. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-32 | **Spatial Index als eigene Grid-Hash-Struktur** (`src/geometry/spatial.ts`, ~0,6 kB), kein rbush: FL-02 erlaubt nur `@preact/signals-core`; Nodes sind ähnlich groß, ein festes Raster (Zelle 256 Flow-px) hat O(1)-Updates beim Drag (rbush: Entfernen + Einfügen mit Rebalancing) und O(Zellen + Treffer)-Abfragen. Elemente über 64 Zellen (lange Edges, große Kommentar-Rahmen) liegen in einer Zusatzliste, die jede Abfrage linear prüft. Zwei Indizes: Nodes (Rechteck) und Edges (Vereinigung beider Node-Rechtecke plus Rand für Kurvenbauch). Der Index wird immer gepflegt, auch ohne Culling (Box-Select, Helper Lines, Connect, LOD nutzen ihn). | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-33 | **Ursache Hover-Kosten:** ein PaintLayer je positioniertem Node, Hit-Test O(n) (Spike 1.1). Node-Position bleibt `transform` (gleich teuer wie `left/top`, aber ohne Layout). `contain: paint` und `content-visibility` werden nicht verwendet (schneiden Handles ab, verfälschen die Messung). Abhilfe ausschließlich über weniger Layout-Objekte (Culling, LOD). | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-34 | **Mount-Strategie:** Nodes werden erst gerendert, wenn sie sichtbar werden (lazy). Verlässt ein Node den Sichtbereich, bekommt er `hidden` (DOM, Zustand, Eingaben bleiben; ResizeObserver abgemeldet; Messwerte bleiben im Store). Über `maxHidden` (Default 3.000) baut ein LRU die ältesten versteckten Nodes ab (`NodeType.destroy`). Edges sind gemountet, wenn ihr Index-Rechteck den Sichtbereich schneidet; ihre beiden Endpunkt-Nodes werden dafür mitgemountet (auch außerhalb, damit Handles gemessen sind). **Nie gecullt:** selektierte, fokussierte, gezogene Nodes, Start-Node einer Verbindung, per `ctx.culling.pin(id)` gepinnte. Sichtbarkeit wird je Frame (rAF, nicht im Viewport-Effect) mit Überhang (`overscan` Default 0,1 Viewport je Seite; ursprünglich 0,5, geändert vom Teamlead 10.12.2026) und Hysterese (Verstecken erst außerhalb des doppelten Überhangs) berechnet; höchstens `mountsPerFrame` (Default 150) neue Nodes je Frame – das ist zugleich der gestückelte Erstaufbau. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-35 | **Geometrie aus dem Store, nie aus dem DOM:** `nodeRect(id)` = gemessene Größe → `width/height` aus den Node-Daten → `estimatedNodeSize` (Option, Größe oder Funktion je Node, Default 150×40). `fitView`, MiniMap, Box-Select, Helper Lines, Connect-Fangradius und LOD nutzen `nodeRect` bzw. den Index. `toJSON` enthält gemessene Größen bereits, große Flows laden also beim zweiten Mal mit echten Maßen. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-36 | **LOD als Plugin `lod()`, opt-in:** Stufe `simple` unter Zoom 0,6 (schlichte Karte: Titel und Rahmen; Handles, Formulare, Edge-Labels, Marker, Schatten aus; Edge-Hit-Pfade ohne `pointer-events`), Stufe `far` unter Zoom 0,3 (keine HTML-Nodes und -Edges außer Pins; Übersicht in einem SVG im Viewport als Sammelpfade: ein `<path>` je Node-Farbe, ein `<path>` für alle Edges als Geraden, Selektion als eigener Pfad; Klick selektiert über den Index, Doppelklick zoomt auf den Punkt, Drag/Verbinden erst nach Hineinzoomen). Wechsel der Stufe nur bei `viewportchangeend` mit Hysterese (±10 %), nie während einer Geste (Klassenwechsel an `.flowit-nodes`/`.flowit-edges` invalidiert deren Teilbaum, vgl. performance.md). Opt-in, weil es das Aussehen sichtbar ändert und das Core-Budget schont; Stress-Demo, Gesamtdemo und Doku empfehlen es ab 2.000 Nodes, `<flowit-editor plugins="lod">` geht ohne Code. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-37 | **Größenbudgets:** Core-ESM 24 → 26 kB gzip (nur für Culling, Index, Fokus-Navigation), IIFE 35 → 45 kB (**später auf 50 kB angehoben**, siehe unten), CSS 6 → 7 kB. `scripts/size.mjs` meldet zusätzlich die Größe jedes Plugins (nur eigener Code) und begrenzt sie auf 5 kB (`blueprint` 8 kB). **Plugins werden nicht aus der IIFE ausgelagert:** eine Datei bleibt der einfache Weg für CDN, tabler-templ und `<flowit-editor plugins="…">` (das Attribut setzt voraus, dass die Plugins geladen sind); getrennte Dateien kosten mehr Requests und schlechtere gzip-Quote, ESM-Nutzer tree-shaken ohnehin. Gemessen 10.12.2026: Core 20,9 kB, IIFE 33,05 kB, Plugins einzeln 0,9–3,2 kB; Etappe 2 bringt schätzungsweise +2 kB Core und +7 kB Plugins (≈ 42 kB IIFE). Steigt die IIFE später über 45 kB, wird die Auslagerung neu entschieden. **Nachtrag (Teamlead, 10.12.2026, P30):** Die IIFE lag nach P29 bei 44,99 von 45 kB; das IIFE-Budget wird auf **50 kB** angehoben (`scripts/size.mjs`). Core 26 kB, CSS 7 kB und die Plugin-Grenzen bleiben. **Nachtrag FL-44 (Teamlead, 10.12.2026, P35):** Die IIFE lag nach P31 bei ca. 48,8 kB; das IIFE-Budget wird auf **60 kB** angehoben (`scripts/size.mjs`); das Core-Budget bleibt bei 26 kB. **Nachtrag FL-46 (Teamlead, 10.12.2026, P35):** Events bleiben im Core (kein Auslagern in Plugins); das Core-Budget wird auf **28 kB** angehoben (`scripts/size.mjs`), Core nach P35 ca. 26,5 kB. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-38 | **Perf-Ziele und Messmethode Etappe 2:** Stress-Demo `?nodes=10000&edges=10000&lod=1` mit Tabler: Erstaufbau (Start `createFlow` bis Event `rendered`) < 2 s; Pan, Wheel-Zoom (inkl. LOD-Wechsel), Hover und Node-Drag ohne Long Task > 50 ms (bester von zwei Läufen, wie P18); Hover ≤ 5 ms `TaskDuration` je Mausbewegung (CDP `Performance.getMetrics`); gemountete Nodes ≤ 3× sichtbare, **inklusive der Edge-Endpunkt-Nodes** (Teamlead, 10.12.2026; vorher ≤ 2×). Die 2.000er-Specs aus P9/P18 bleiben und müssen grün bleiben. Messhilfen liegen gemeinsam in `tests/e2e/perf-helpers.ts`. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-39 | **Neue Verträge (additiv, P22):** `FlowOptions.culling`, `.estimatedNodeSize`; `ctx.culling` (Indizes, `nodeRect`, `pin`, `suppress`, `onMount/onUnmount`, `mounted`), `ctx.dragExpanders`; Event `connectend` zusätzlich mit `from`, `position` (Flow), `event`; neue Events `edgedblclick` und `rendered`; `flow.ensureVisible(id, opts)`; Blueprint-Optionen `palette`, `quickAddKey`, `reroute`. Alles optional, bestehender Code kompiliert und verhält sich unverändert. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-40 | **Blueprint-Palette (Such-/Erstellmenü):** Node-Vorlagen kommen vom Host als `blueprint({ palette: BlueprintTemplate[] })`. Das Menü ist Tabler-Markup (`dropdown-menu` mit `form-control form-control-sm` als Suchfeld, `dropdown-header` je Kategorie, `dropdown-item` je Vorlage) per DOM-API in `ctx.layers.ui`. Öffnen: Pin ins Leere ziehen (zeigt nur Vorlagen mit kompatiblem Pin nach `checkPins`, Konvertierungen nach direkten Treffern) oder Schnelltaste (`quickAddKey`, Default Leertaste, nur bei Fokus auf der Fläche, nicht in Nodes/Eingaben) an der Zeigerposition. **Nicht Tab:** Tab bleibt Fokusnavigation (A11y). Auswahl legt Node (passender Pin genau am Drop-Punkt) und Edge in **einem** ChangeSet an (ein Undo-Schritt). Texte en/de (FL-30). Ein Kontextmenü-Eintrag „Node hinzufügen…“ ist über `contextMenu({ items })` des Hosts möglich, `flow`-API `openPalette(at)` am Plugin-Objekt. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-41 | **Reroute-Knoten** sind Blueprint-Nodes vom Typ `bp-reroute` mit genau einem Ein- und einem Ausgang **festen** Pin-Typs (bei der Erzeugung vom Quell-Pin der Edge übernommen; keine dynamische Typ-Weitergabe). Einfügen per Doppelklick auf eine Blueprint-Edge (Event `edgedblclick`) oder über die Palette beim Ziehen ins Leere; immer ein ChangeSet (`edge.remove` + `node.add` + 2× `edge.add`). Kardinalität und Zyklusprüfung laufen unverändert über die normalen Regeln (Reroute ist ein Node). | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-42 | **Kommentar-Rahmen rein geometrisch, ohne `parentId`:** eigenes Plugin `comment` (auch ohne Blueprint nutzbar), Node-Typ `comment` mit `zIndex` −1 (hinter Nodes und Edges), Größe über `width/height` des Nodes. Beim Drag-Start des Rahmens nimmt ein `ctx.dragExpanders`-Eintrag alle Nodes mit, deren Rechteck ganz im Rahmen liegt (Index-Abfrage), auch innere Rahmen; ein ChangeSet für alles. Greifbar sind nur Kopfzeile und Rand, das Innere ist `pointer-events: none` (Pan und Box-Select im Rahmen funktionieren). Begründung: `parentId` macht Positionen relativ und betrifft Store, Pfade, Index, Serialisierung und Clipboard – das ist das Subflow-Thema aus (c). Rahmen und Subflows widersprechen sich so nicht: Subflows kommen später als eigener Node-Typ `group` mit `parentId`; ein Rahmen lässt sich dann in eine Gruppe umwandeln. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-43 | **Parallelität durch Vorab-Verträge wie in P1/P4:** P22 legt alle Typen, Kontext-Punkte, Stubs (`src/blueprint/palette-menu.ts`, `src/blueprint/reroute.ts`), leere CSS-Partials, die gemeinsame Demo `examples/blueprint-comfort/`, die Stress-Demo-Parameter und die Perf-Messhilfen an. Folge-PRs ändern nur ihre eigenen Dateien. Nutzer-Doku (README, `docs/*.md`, CHANGELOG) entsteht gesammelt im Abschluss-PR P30; Feature-PRs liefern JSDoc, Tests und die Zahlen im PR-Text. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |

---

## 3. Verträge (P22) im Überblick

```ts
// src/types.ts (additiv)
export interface CullingOptions {
  threshold?: number;        // ab so vielen Nodes aktiv bei 'auto'; Default 1000
  overscan?: number;         // Überhang je Seite als Anteil des Viewports; Default 0.5
  maxHidden?: number;        // versteckte Nodes, bevor LRU abbaut; Default 3000
  mountsPerFrame?: number;   // neue Nodes je Frame; Default 150
}
interface FlowOptions {
  culling?: boolean | 'auto' | CullingOptions;                 // Default 'auto'
  estimatedNodeSize?: Size | ((node: FlowNode) => Size);       // Default { width: 150, height: 40 }
}
interface FlowEventMap {
  connectend: { connection: Connection | null; from?: HandleRef; position?: XY; event?: PointerEvent | null };
  edgedblclick: { edge: FlowEdge; position: XY; event: MouseEvent };
  rendered: { mounted: number; total: number };              // Mount-Warteschlange leer
}
interface Flow {
  /** Pannt minimal, bis der Node sichtbar ist; mountet ihn; optional Fokus. */
  ensureVisible(id: string, opts?: { focus?: boolean; padding?: number; duration?: number }): void;
}

export interface SpatialIndex {
  set(id: string, r: Rect): void;  remove(id: string): void;  get(id: string): Rect | undefined;
  query(r: Rect, out?: string[]): string[];  readonly size: number;
}
export interface CullingApi {
  readonly nodes: SpatialIndex;  readonly edges: SpatialIndex;
  nodeRect(id: string): Rect | null;                         // FL-35
  readonly active: ReadonlySignal<boolean>;                  // Culling wirksam (Option/Schwelle)
  readonly mounted: ReadonlySignal<ReadonlySet<string>>;     // Nodes mit sichtbarem DOM
  readonly suppress: Signal<boolean>;                        // LOD 'far': nur Pins mounten
  pin(id: string): () => void;
  onMount(cb: (id: string, el: HTMLElement) => void): () => void;
  onUnmount(cb: (id: string, el: HTMLElement) => void): () => void;
}
export type DragExpander = (ids: readonly string[], ctx: FlowContext) => readonly string[];
interface FlowContext { readonly culling: CullingApi; dragExpanders: DragExpander[] }

export interface BlueprintTemplate {
  id: string; title: string; category?: string; keywords?: string[];
  type?: string;                                             // Default 'blueprint'
  data: BlueprintNodeData;
}
interface BlueprintOptions {
  palette?: BlueprintTemplate[];
  quickAddKey?: string | false;                              // Default ' ' (Leertaste)
  reroute?: boolean;                                         // Default true
}
```

---

## 4. PR-Schnitt P22..P30

```
P22 ──┬── P23 ──┬── P24
      │         └── P26
      ├── P25
      ├── P27
      ├── P28
      └── P29
alles ── P30
```

| PR | Titel | hängt ab von | parallel mit |
|---|---|---|---|
| P22 | Verträge Etappe 2, Spatial Index, Messhilfen | – | – (Fundament) |
| P23 | Viewport-Culling im Core | P22 | P25, P27, P28, P29 |
| P24 | Fokus, Tastatur und A11y mit Culling | P23 | P25–P29 |
| P25 | Plugins auf Store und Index (MiniMap, Box-Select, Helper Lines) | P22 | P23, P24, P26–P29 |
| P26 | Plugin `lod` (Detailstufen) | P23 | P24, P25, P27–P29 |
| P27 | Blueprint: Such-/Erstellmenü (Palette) | P22 | P23–P26, P28, P29 |
| P28 | Blueprint: Reroute-Knoten | P22 | P23–P27, P29 |
| P29 | Plugin `comment` (Kommentar-Rahmen) | P22 | P23–P28 |
| P30 | Doku, Demos, Release 0.2.0 | alle | – |

Status (Stand 10.12.2026):

| PR | Status | PR-Nr. |
|---|---|---|
| P22 | gemergt (Verträge, Spatial Index, Messhilfen) | #24 |
| P23 | gemergt (Viewport-Culling) | #28 |
| P24 | gemergt (Fokus, Tastatur, A11y mit Culling) | #31 |
| P25 | gemergt (Plugins auf Store und Index) | #29 |
| P26 | gemergt (Plugin `lod`) | #30 |
| P27 | gemergt (Blueprint-Palette) | #26 |
| P28 | gemergt (Reroute) | #25 |
| P29 | gemergt (Plugin `comment`) | #27 |
| P30 | gemergt (Doku, Demos, Version 0.2.0) | #32 |
| P31 | gemergt (FlowJSON-Schema, validate, Builder) | #33 |
| P32 | gemergt (`llms.txt`, Skill, Release-Vorbereitung 0.2.0) | #39 |
| P33 | gemergt (Plugin `layout`) | #36 |
| P34 | gemergt (fromJSON mit gleichen IDs, Nodes ohne type) | #34 |
| P35 | gemergt (Events vervollständigen) | #35 |
| P36 | gemergt (Plugin `status`) | #37 |
| P37 | gemergt (Core und Plugins als einzelne Dateien) | #38 |

Dateigrenzen (keine Überschneidung zwischen parallelen PRs):

| PR | eigene Dateien |
|---|---|
| P22 | `src/types.ts`, `src/context.ts`, `src/flow.ts`, `src/geometry/spatial.ts`, `src/store/spatial.ts`, `src/interaction/{drag,connect,select}.ts`, `src/render/nodeLayer.ts` (nur `onMount`-Aufruf), `src/blueprint/{index,palette-menu,reroute}.ts`, `src/css/{blueprint-menu,blueprint-reroute}.css` (leer), `scripts/{build,size}.mjs`, `examples/stress/**`, `examples/blueprint-comfort/**`, `tests/e2e/perf-helpers.ts`, `tests/e2e/perf.spec.ts` (nur Umzug der Helfer), `tests/e2e/connect.spec.ts`, `docs/api.md` (nur neue Optionen/Events) |
| P23 | `src/render/{culling,nodeLayer,edgeLayer,measure}.ts`, `src/css/{node,edge}.css`, `src/blueprint/index.ts` (nur Hervorhebung), `src/wc/flowit-editor.ts` (Attribut `culling`), `tests/e2e/{culling,perf}.spec.ts` |
| P24 | `src/interaction/keyboard.ts`, `src/a11y/live.ts`, `src/css/a11y.css`, `tests/e2e/a11y-culling.spec.ts` |
| P25 | `src/plugins/{minimap,box-select,helper-lines}/**`, `tests/e2e/perf-plugins.spec.ts` |
| P26 | `src/plugins/lod/**`, `tests/e2e/lod.spec.ts` |
| P27 | `src/blueprint/{palette,palette-menu}.ts` (+ Tests), `src/css/blueprint-menu.css`, `tests/e2e/blueprint-palette.spec.ts` |
| P28 | `src/blueprint/reroute.ts` (+ Test), `src/css/blueprint-reroute.css`, `tests/e2e/blueprint-reroute.spec.ts` |
| P29 | `src/plugins/comment/**`, `tests/e2e/comment.spec.ts` |
| P30 | `README.md`, `docs/*.md` (außer `fachkonzept.md`), `CHANGELOG.md`, `package.json` (Version), `examples/index.html`, `examples/full/**`, `tests/e2e/{examples,full}.spec.ts` |

Allgemein wie bisher: `npm run check` und `npm run e2e` grün, Demos in Light und Dark geprüft, Perf-Zahlen im
PR-Text (Tabelle wie in performance.md), Aktualisierung nur per `git merge origin/main`.

### P22 – Verträge Etappe 2, Spatial Index, Messhilfen
- **Ziel:** Alle Verträge und gemeinsamen Dateien von Etappe 2 stehen, damit P23–P29 parallel nur eigene Dateien ändern.
  Verhalten des Editors bleibt unverändert (Culling-Stub: alles gemountet).
- **Inhalt:**
  - `src/types.ts`: alles aus Kap. 3, mit JSDoc.
  - `src/geometry/spatial.ts`: `createSpatialIndex({ cell = 256, bigCells = 64 })` nach FL-32, pure.
  - `src/store/spatial.ts`: `syncIndex(store, culling, estimate)` – Effects je Node (Position, Größe) halten den
    Node-Index aktuell und aktualisieren die Edge-Rechtecke der angrenzenden Edges (`edgesByNode`); Edge-Rechteck =
    Vereinigung beider `nodeRect` plus Rand 40 Flow-px; `nodeRect` nach FL-35. DOM-frei.
  - `src/context.ts`: `ctx.culling` (Stub: `active` false, `mounted` = alle, `pin` merkt nur, `suppress` ohne
    Wirkung, `onMount/onUnmount` als Listener-Listen), `ctx.dragExpanders = []`; `fitView` über `nodeRect`;
    `ensureVisible` im Default-`viewportApi` (minimaler Pan per `setViewport`, mit `duration` über P5-Animation).
  - `src/flow.ts`: Optionen normalisieren, `syncIndex` verdrahten, `ensureVisible` an der Instanz, `rendered` nach
    dem ersten synchronen Aufbau einmal auslösen.
  - `src/render/nodeLayer.ts`: nur `onMount`/`onUnmount` an den bestehenden Stellen `create`/`remove` aufrufen.
  - `src/interaction/drag.ts`: Drag-Menge nach der Selektion durch `ctx.dragExpanders` laufen lassen (Ergebnis
    dedupliziert, nur `draggable`).
  - `src/interaction/connect.ts`: `connectend` mit `from`, `position`, `event`; `findTarget` fragt den Node-Index im
    Fangradius statt über alle Nodes zu laufen; `handleEl` sucht direkt per `data-id`.
  - `src/interaction/select.ts`: `edgedblclick` (Position in Flow-Koordinaten).
  - `src/blueprint/index.ts`: ruft `installPalette(ctx, options, tr)` und `installReroute(ctx, options, tr)` aus
    `palette-menu.ts` bzw. `reroute.ts` auf (beide Stubs, liefern Cleanup).
  - `scripts/build.mjs`: `blueprint-menu`, `blueprint-reroute` in `CORE_CSS` nach `blueprint`; `scripts/size.mjs`:
    Budgets nach FL-37 plus Bericht und Grenze je Plugin.
  - `examples/stress/`: Parameter `nodes`/`edges` bis 10.000, `culling=0|1|auto`, `lod=1` (nutzt
    `Flowit.plugins.lod?.lod()`, falls vorhanden), `minimap=1`, `boxselect=1`; Anzeige FPS, gemountete Nodes,
    `readyMs` (bis `rendered`) in `window.stress`.
  - `examples/blueprint-comfort/`: Blueprint-Demo mit Palette (≥ 12 Vorlagen in 4 Kategorien, de/en-Titel),
    `reroute`, Plugins `comment`, `history`, `contextMenu`, `minimap`, jeweils per `Flowit.plugins.x?.` (fehlende
    Plugins werden übersprungen); Light/Dark.
  - `tests/e2e/perf-helpers.ts`: `gesture`, `settle`, `best`, `openStress(page, {nodes, edges, lod, …})` (wartet auf
    `rendered`), `taskPerMove` (CDP `Performance.getMetrics`), `report`; `perf.spec.ts` importiert sie (sonst
    unverändert).
  - `docs/api.md`: neue Optionen und Events (kurz, Details in P30).
- **Nicht:** wirksames Culling, Plugins, Palette-/Reroute-Logik.
- **Akzeptanz:** Unit `spatial.test.ts`: set/update/remove/query, Rechtecke über Zellgrenzen, große Elemente,
  negative Koordinaten, 10.000 Zufallsrechtecke × 200 Abfragen identisch zur Brute-Force-Lösung;
  `store/spatial.test.ts`: Positionsänderung aktualisiert Node- und Edge-Rechteck, Schätzung vs. Messung,
  `node.remove` entfernt beide; Unit `drag.test.ts`: Expander erweitern die Menge, Duplikate entfernt.
  E2E `connect.spec.ts`: Drop ins Leere liefert `connectend` mit `from` und `position` (±1 px), Fangradius
  unverändert; `edgedblclick` kommt mit Flow-Position. Alle bestehenden Specs grün, Größen im Budget,
  Stress-Demo mit `?nodes=10000` lädt ohne Konsolenfehler, `blueprint-comfort` ohne Konsolenfehler in Light/Dark.
- **Dateien:** siehe Tabelle oben. **Umfang:** ca. 900 Zeilen.
- **Stand:** umgesetzt in PR #24

### P23 – Viewport-Culling im Core
- **Ziel:** 10.000 Nodes / 10.000 Edges: Pan, Hover und Drag flüssig, Erstaufbau < 2 s (FL-38, ohne LOD bei
  Zoom ≥ 0,6 nachweisbar).
- **Inhalt:**
  - `src/render/culling.ts`: ersetzt den Stub aus P22 (Kontext-Member werden befüllt, wie P5 den Viewport-Stub
    ersetzt); pure Funktion `computeVisible({ index, view, overscan, pins, prev })` → `{ show, hide }`
    (Hysterese); Planung je rAF nach Viewport-, Struktur- oder Größenänderung; Mount-Warteschlange mit
    `mountsPerFrame`, sichtbare zuerst, dann Endpunkte sichtbarer Edges; `rendered`, sobald die Warteschlange leer
    ist; Pins: Selektion, `focusin/focusout` im Node-Layer, `interaction === 'drag'` (gezogene Nodes),
    `connection.from`, `pin()`; `suppress` (nur Pins); `'auto'`-Schwelle gegen `nodeIds.length`, Wechsel ohne
    Neuaufbau.
  - `src/render/nodeLayer.ts`: Erzeugen nur auf Anforderung des Cullings (ohne Culling: alle, ab 500 in Stücken),
    `hidden` statt Entfernen, LRU-Abbau über `maxHidden`, `syncConnected` nur für gemountete Nodes und inkrementell
    je geänderter Edge.
  - `src/render/edgeLayer.ts`: Edge-Gruppe und Label nur für sichtbare Edges, Effects erst beim Mounten anlegen und
    beim Abbau stoppen (der `path`-Computed wird so für unsichtbare Edges nie berechnet).
  - `src/render/measure.ts`: `observe/unobserve` beim Ein-/Ausblenden.
  - `src/css/node.css`, `edge.css`: `[hidden] { display: none !important }` für Nodes, Edges, Labels.
  - `src/blueprint/index.ts`: Hervorhebung beim Verbinden auch für Nodes, die während der Geste gemountet werden
    (`ctx.culling.onMount`).
  - `src/wc/flowit-editor.ts`: Attribut `culling` (`on|off|auto`).
  - `tests/e2e/perf.spec.ts`: `open` wartet auf `rendered` statt auf alle Nodes im DOM.
- **Nicht:** LOD (P26), Tab-Navigation über gecullte Nodes (P24), Plugin-Anpassungen (P25).
- **Akzeptanz:** Unit (happy-dom) `culling.test.ts`: `computeVisible` mit Überhang/Hysterese, Pins bleiben,
  Endpunkte langer Edges werden angefordert. E2E `tests/e2e/culling.spec.ts` (Stress-Demo, Tabler):
  10.000/10.000 bei Zoom 1: `readyMs` < 2.000; gemountete (nicht `hidden`) Nodes ≤ 2× sichtbare;
  Pan 61 Bewegungen, Wheel-Zoom 60 Events (zwischen 0,6 und 2), Hover, Drag je ohne Long Task > 50 ms (bester von
  2); Hover ≤ 5 ms `TaskDuration` je Bewegung; selektierter Node bleibt nach Wegpannen im DOM und behält einen
  getippten Input-Wert; Edge zwischen sichtbarem und weit entferntem Node wird gezeichnet und endet an der
  Handle-Mitte (±1 px); `culling=0` bei 1.000 Nodes: alle im DOM (Altverhalten); `flow.getNodes()` liefert immer
  alle. Bestehende Specs inkl. `perf.spec.ts` grün.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 1.000 Zeilen.
- **Stand:** umgesetzt in PR #28

### P24 – Fokus, Tastatur und A11y mit Culling
- **Ziel:** Tastatur- und Screenreader-Bedienung bleibt vollständig, auch wenn Nodes nicht im DOM sind.
- **Inhalt:** `keyboard.ts`: Tab/Shift+Tab auf einem Node springt zum nächsten/vorigen Node in Dokumentreihenfolge
  (`nodeIds`), mountet ihn, `flow.ensureVisible(id, { focus: true })`; am Ende geht der Fokus regulär aus dem Editor
  heraus. Pfeiltasten-Verschieben hält den Node sichtbar. `a11y/live.ts`: Ansage „Node 12 von 10.000: Titel“ beim
  Fokuswechsel per Tab (nur bei aktivem Culling, sonst wie bisher). Fokus-Pin aus P23 genutzt. `a11y.css` falls
  nötig.
- **Nicht:** Reihenfolge nach Position (siehe offene Frage 3).
- **Akzeptanz:** E2E `tests/e2e/a11y-culling.spec.ts` (10.000 Nodes): Tab vom letzten sichtbaren Node fokussiert den
  nächsten (außerhalb des Viewports), Viewport pannt, Live-Region-Text; Shift+Tab zurück; Pfeiltasten am Rand
  pannen mit; Delete per Tastatur auf einem per Tab erreichten Node; `a11y.spec.ts` unverändert grün.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 350 Zeilen.
- **Stand:** umgesetzt in PR #31

### P25 – Plugins auf Store und Index
- **Ziel:** MiniMap, Box-Select und Helper Lines skalieren auf 10.000 Nodes und arbeiten nur auf Store/Index (FL-35).
- **Inhalt:** `minimap`: Node-Darstellung als Sammelpfade (ein `<path>` je Farbe, Selektion eigener Pfad), neu
  berechnet höchstens einmal je Frame nach Struktur-/Positions-/Größenänderung, getrennt vom Viewport-Rechteck
  (Viewport-Änderung berührt nur Rechteck und Maske); Bounds inkrementell. `box-select`: `ctx.culling.nodes.query`
  statt `getNodes()`, Rechteck aus `nodeRect`. `helper-lines`: Kandidaten per Index-Abfrage um den gezogenen Node
  (Toleranz plus Viewport), nicht über alle Nodes.
- **Nicht:** neue Optionen außer `minimap({ batch })` falls nötig; Culling selbst.
- **Akzeptanz:** Unit: Sammelpfad-Bau (`minimap/layout.ts`), Box-Select mit Index = Brute-Force. E2E
  `tests/e2e/perf-plugins.spec.ts` (10.000/10.000, `minimap=1&boxselect=1`): `ScriptDuration` je Pan-Bewegung
  ≤ 2 ms (CDP, unabhängig vom DOM-Culling); Box-Select über 1.000 Nodes ohne Long Task > 50 ms; Drag mit
  Helper Lines ohne Long Task > 50 ms; bestehende Specs `controls-minimap`, `box-helper` grün.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 500 Zeilen.
- **Stand:** umgesetzt in PR #29

### P26 – Plugin `lod` (Detailstufen)
- **Ziel:** Auch herausgezoomt (bis `minZoom`) bleibt der 10.000er-Flow flüssig und lesbar (FL-36).
- **Inhalt:** `src/plugins/lod/index.ts` (`lod({ simple = 0.6, far = 0.3, hysteresis = 0.1 })`): Stufe aus dem Zoom
  bei `viewportchangeend`; `simple` = Klasse `is-lod-simple` an `.flowit-nodes` und `.flowit-edges` (in `lod.css`:
  Node-Inhalt außer Titel/Kopfzeile `visibility: hidden`, Handles und Formulare aus, Labels/Marker aus,
  Edge-Hit ohne Pointer-Events); `far` = `ctx.culling.suppress = true` plus Übersichts-SVG im Viewport
  (`overview.ts`, pure: Sammelpfade aus `nodeRect` und Index-Abfrage des Sichtbereichs, Farben je Node-Typ bzw.
  Blueprint-Farbe über Option `color(node)`), Klick selektiert per Index, Doppelklick zoomt auf 1 am Punkt, Cursor
  `zoom-in`. Messung: dauert der Klassenwechsel bei 1.500 gemounteten Nodes > 50 ms, auf Klassen je Node in Stücken
  umstellen (Befund in den PR-Text).
- **Nicht:** Canvas-Renderer (FL-08), Edge-Bündelung.
- **Akzeptanz:** Unit `overview.test.ts`. E2E `tests/e2e/lod.spec.ts` (10.000/10.000, `lod=1`, Tabler):
  Wheel-Zoom von 1 auf `minZoom` und zurück (60 Events) ohne Long Task > 50 ms; Pan bei Zoom 0,4 und 0,15 ohne
  Long Task > 50 ms; bei Zoom 0,15 ≤ 50 HTML-Nodes im DOM sichtbar; Klick auf Übersichts-Node selektiert ihn,
  Doppelklick zoomt hinein; `simple` blendet Handles aus (berechneter Stil), Screenshot Light/Dark je Stufe;
  ohne Plugin unverändert.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 600 Zeilen.
- Stand: umgesetzt in PR #30 (`far` ist reine Übersicht, entschieden 10.12.2026).

### P27 – Blueprint: Such-/Erstellmenü (Palette)
- **Ziel:** Pin ins Leere ziehen oder Leertaste öffnet ein Suchmenü; Auswahl legt den Node an und verbindet (FL-40).
- **Inhalt:** `src/blueprint/palette.ts` (pure): `filterTemplates(templates, query, from?, registry, tr)` →
  Treffer mit passendem Pin (`checkPins`; direkte vor Konvertierung), Suche über Titel, Kategorie, `keywords`,
  normalisiert (Groß/Klein, Umlaute ä→a usw.); `placeNode(template, pinId, drop)` → Position so, dass der Pin am
  Drop-Punkt liegt (über `estimatedNodeSize` und Pin-Index; nach dem Messen nicht nachrücken).
  `src/blueprint/palette-menu.ts`: ersetzt den Stub; Menü per DOM-API (Tabler `dropdown-menu show`, Suchfeld,
  Kategorien, max. 50 Treffer mit „…“), Pfeiltasten, Enter, Escape, Klick außen; hört auf `connectend` ohne
  Verbindung (mit `from`) und auf `quickAddKey` (Keymap, nur Fokus auf der Fläche, Zeigerposition aus letztem
  `pointermove`); ein ChangeSet `node.add` + `edge.add`; `announce` „Node „X“ angelegt und verbunden“; API
  `openPalette(at, from?)` am Plugin-Objekt. Eigene Texttabelle en/de. `src/css/blueprint-menu.css` (nur
  Positionierung/Max-Höhe über Tokens, Rest Tabler-Klassen; ohne Tabler lesbar über `--flowit-*`-Fallbacks).
- **Nicht:** Kontextmenü-Plugin ändern, Favoriten/Zuletzt-benutzt.
- **Akzeptanz:** Unit `palette.test.ts`: Filtermatrix (Exec nur Exec, `any`, `accepts`, Richtung source/target,
  Suche mit Umlauten de/en), Platzierung. E2E `tests/e2e/blueprint-palette.spec.ts` (`blueprint-comfort`): Ziehen
  ins Leere öffnet Menü am Drop-Punkt mit fokussiertem Suchfeld; nur kompatible Einträge; Tippen filtert; Enter legt
  Node + Edge an, Pin sitzt am Drop-Punkt (±4 px nach Messung), Edge gültig; ein Undo entfernt beides; Escape legt
  nichts an; Leertaste auf der Fläche öffnet ungefiltert, Leertaste in einem Inline-Feld nicht; Texte de und en
  (`lang`); Screenshot Light/Dark mit und ohne Tabler.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 700 Zeilen.
- **Stand:** umgesetzt in PR #26.

### P28 – Blueprint: Reroute-Knoten
- **Ziel:** Edges lassen sich über Reroute-Punkte führen (FL-41).
- **Inhalt:** `src/blueprint/reroute.ts`: ersetzt den Stub; Node-Typ `bp-reroute` (Kreis 14 px in Pin-Farbe,
  Ein-/Ausgang übereinander in der Mitte, `aria-label` „Umleitung (Typ)“), registriert beim Install;
  `edgedblclick` auf einer Blueprint-Edge fügt einen Reroute am Klickpunkt ein (ein ChangeSet), Pin-Typ = Typ des
  Quell-Pins; Hilfsfunktion `insertReroute(flow, edgeId, at)` exportiert (für Palette und Hosts); Palette-Eintrag
  „Reroute“ beim Ziehen ins Leere, sobald P27 gemergt ist (Integration in P30, falls P27 später fertig wird).
  `src/css/blueprint-reroute.css`.
- **Nicht:** Bypass beim Löschen (Ausblick), dynamische Typ-Weitergabe.
- **Akzeptanz:** Unit: Einfüge-ChangeSet (IDs, Typen, Kardinalität Exec-Ausgang 1). E2E
  `tests/e2e/blueprint-reroute.spec.ts`: Doppelklick auf Daten-Edge erzeugt Reroute am Punkt (±2 px) und zwei
  Edges in Pin-Farbe; Reroute ist ziehbar, Edges folgen; Undo stellt die ursprüngliche Edge her; Exec-Reroute:
  zweiter Ausgang ersetzt (Kardinalität); Daten-Zyklus über Reroute wird abgelehnt; Doppelklick auf Nicht-Blueprint-
  Edge tut nichts.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 400 Zeilen.
- **Stand:** umgesetzt in PR #25

### P29 – Plugin `comment` (Kommentar-Rahmen)
- **Ziel:** Rahmen gruppieren Nodes optisch und verschieben sie mit (FL-42).
- **Inhalt:** `src/plugins/comment/index.ts` (`comment({ colors, defaultColor, key = 'c' })`): Node-Typ `comment`
  (Tabler-Card-Rahmen mit getönter Fläche `--tblr-<farbe>-lt`, Kopfzeile mit Titel), `zIndex` −1 beim Anlegen;
  `frame.ts` (pure: enthaltene Nodes, Rahmen um Auswahl mit Rand); Drag-Expander (enthaltene Nodes inkl. innerer
  Rahmen); Größe per Eckgriff (nutzt `resize.ts` aus `node-resizer`, schreibt `width/height` als ein ChangeSet);
  Titel per Doppelklick editierbar (Input, Enter übernimmt, Escape verwirft, ein `node.update`); Farbe über
  Farbpunkte in der Kopfzeile bei Selektion (Tabler-Farben); Taste `c` mit Auswahl legt einen Rahmen um die Auswahl;
  API `createAround(ids, data?)`; Texte en/de; `comment.css`.
- **Nicht:** `parentId`, Einklappen, Rahmen in Rahmen automatisch verschachteln beim Anlegen.
- **Akzeptanz:** Unit `frame.test.ts`. E2E `tests/e2e/comment.spec.ts` (`blueprint-comfort`): Rahmen liegt hinter
  Nodes und Edges (Klick auf überdeckten Node trifft den Node); Drag an der Kopfzeile bewegt enthaltene Nodes und
  Edges mit, ein Undo-Schritt; Node halb im Rahmen bleibt stehen; Pan und Shift-Box-Select im Inneren funktionieren;
  Titel editieren; Farbe wechseln; Resize; `c` um zwei selektierte Nodes; ein Rahmen um 1.500 Nodes (Culling
  aktiv, Teil der Nodes außerhalb des Viewports) zieht auch die gecullten Nodes mit (`flow.getNode` danach
  verschoben); Screenshot Light/Dark.
- **Dateien:** siehe Tabelle. **Umfang:** ca. 600 Zeilen.
- **Stand:** umgesetzt in PR #27

### P30 – Doku, Demos, Release 0.2.0
- **Zusätze (Teamlead, 10.12.2026):** IIFE-Budget 50 kB (FL-37), Overscan-Default 0,1 (FL-34), Mount-Ziel ≤ 3× inkl.
  Edge-Endpunkte (FL-38), Reroute als Eintrag der Palette (beim Ziehen aus einem Pin), Dark-Fallback-Tokens für
  Exec-Pins/-Edges ohne Tabler, `ResizeObserver`-Messung im nächsten Frame (Konsolenwarnung „loop completed with
  undelivered notifications“), bekannte Grenzen und Messwerte in `performance.md`.
- **Inhalt:** `docs/performance.md` (Etappe-2-Zahlen, Culling/LOD-Empfehlung, Faustregel ergänzt: „Plugins fragen
  Geometrie über `ctx.culling`, nie über das DOM“), `docs/api.md` (Optionen, Events, `ensureVisible`),
  `docs/plugins.md` (`lod`, `comment`, Erweiterungspunkte `ctx.culling`, `ctx.dragExpanders`), `docs/blueprint.md`
  (Palette, Reroute), `docs/templ.md` (Attribute `culling`, `plugins="lod,comment"`), README, CHANGELOG 0.2.0,
  `examples/index.html`, `examples/full/` (LOD, Kommentar, Palette), Integration Reroute in der Palette falls offen.
- **Akzeptanz:** `examples.spec.ts` und `full.spec.ts` grün, alle Budgets, Doku-Beispiele durch Demo oder Test gedeckt.
- **Umfang:** ca. 600 Zeilen.
- **Stand:** umgesetzt in PR #32

---

## 4a. Nachträge (nach 0.2.0-Schnitt)

Entscheidungen des Teamleads im Auftrag des Benutzers, 10.12.2026. FL-44 (IIFE-Budget 60 kB) setzt P35 in `scripts/size.mjs`;
P33 hat es vorab ebenfalls gesetzt, weil das Layout den Stand auf 54,7 kB hebt.

### P33 – Auto-Layout (Plugin `layout`)

| ID | Entscheidung |
|---|---|
| FL-45 | **Richtungen** `LR`, `RL`, `TB`, `BT` vollständig (`layoutLayered`/`layoutGraph`, `flow.layout`, Builder `graph({ direction })`). |
| FL-46 | **Node-Hinweise** in `node.layout` (optional, im FlowJSON gespeichert, in Schema und `validate`): `rank: 'first' \| 'last' \| number`, `place: 'before' \| 'after' \| 'below'` relativ zum Parent (Quelle der ersten eingehenden Edge, bei Blueprint bevorzugt Exec), `sameRank: '<id>'`, `fixed: true`, `order: number`. Widersprüche werden deterministisch aufgelöst (`rank` vor `sameRank` vor `place`, Zyklen, unbekannte Referenzen) und als Warnungen zurückgegeben. `FlowNode.layout` ist dafür Teil von Store, `node.update` und `toJSON` (Schnittstellenänderung, additiv). |
| FL-47 | **Blueprint:** Exec-Edges haben Vorrang (Exec-Pfad gerade, gleiche Querposition über die Lage des Exec-Pins); die Ordnung innerhalb der Ebene folgt der Pin-Reihenfolge. |
| FL-48 | **Kommentar-Rahmen** bleiben zusammen (Inhalt wird als Cluster gelegt) und werden danach an den Inhalt angepasst (Bounding-Box + Rand); Reroute-Knoten sind kleine Nodes. |
| FL-49 | **Plugin `layout`:** `flow.layout(opts)` (additive, optionale Methode, nur mit installiertem Plugin) → ein ChangeSet, optional animiert über transiente Changes (~250 ms, `prefers-reduced-motion` respektiert), danach optional `fitView`; `selectionOnly` ordnet nur die Auswahl, der Rest ist fix. Controls: Option `showLayout` (Button „Anordnen“), Kontextmenü-Eintrag, Tastenkürzel `Mod+Shift+L`; Web Component: Token `layout`, Attribut `layout-direction`. |
| FL-50 | **Grenzen:** kein Edge-Routing, kein elkjs; ein elk-Adapter ist ein späteres optionales Plugin. Das Layout liegt nicht im Core (Core nur um das Hinweis-Feld größer, Plugin `layout` 1,5 kB, Engine zählt zur IIFE). |

### P37 – Core und Plugins als einzelne Dateien

| ID | Entscheidung |
|---|---|
| FL-56 | **Dateien:** zusätzlich zu `flowit.iife.js` und `flowit.js` (unverändert) erzeugt der Build `dist/flowit.core.iife.js` (Core, `Flowit.plugins = {}`, Web Component, `loadPlugins`, `config`), `dist/plugins/<name>.iife.js` je Plugin (Auto-Discovery) und `dist/integrity.json`. Plugin-Dateien bündeln den Core nicht: Core-Module kommen zur Laufzeit aus `Flowit.__internal` (nur Namen, die Plugins nutzen und die im Core schon stecken; Signals immer geteilt); Namen, die nur Plugins brauchen, und Plugin-eigener Code (z. B. Blueprint-Kompatibilität in `format`) stehen in der Plugin-Datei (Duplikate erlaubt). Ohne Core wirft ein Plugin „braucht den Core“. **Budgets (gzip):** Core-IIFE ≤ 28 kB, gemessen ohne die eingebettete SRI-Tabelle (wächst mit der Plugin-Zahl, ca. 1 kB, wird gesondert ausgewiesen); Plugin-Datei ≤ 6 kB, `blueprint` ≤ 9 kB; Ausnahmen `format` 10 kB (enthält die Blueprint-Kompatibilität) und `layout` 7 kB (enthält die Layout-Engine). |
| FL-57 | **`Flowit.loadPlugins(names)`:** Script relativ zum Core-Skript (`document.currentScript`, Basis `plugins/`), überschreibbar per `Flowit.config({ pluginBase })` oder `data-flowit-plugin-base`; `nonce` des Core-Skripts, `integrity` (sha384, **in den Core eingebettet**, kein zusätzlicher Request) und `crossorigin="anonymous"`; jede Datei höchstens einmal, parallele Aufrufe teilen das Promise, Fehler lehnen mit dem Plugin-Namen ab und erlauben einen neuen Versuch. |
| FL-58 | **Web Component:** fehlen für `plugins`/`blueprint` die Fabriken und ist `Flowit.loadPlugins` da, lädt sie nach, bis dahin `aria-busy="true"` und kein Editor; Fehler → `flowit:error`, danach Aufbau ohne die fehlenden Plugins (kein erneuter Versuch bis das Attribut wechselt). Mit `flowit.iife.js` ändert sich nichts. |
| FL-59 | **IIFE-Budget gesamt 60 → 70 kB** (Teamlead, 10.12.2026): `flowit.iife.js` ist nur noch die Bequem-Variante; maßgeblich sind Core-IIFE und Plugin-Dateien. CSS bleibt eine Datei (`flowit.css`, 7 kB). |
| FL-60 | **Dev-Server:** `vite.config.ts` liefert `/dist/**.js` unverändert aus (Vite hängt sonst eine Inline-Sourcemap an und die SRI-Hashes passen nicht). |

### P36 – Plugin `status` (Node-Status)

Wunsch des Benutzers (10.12.2026): Workflow-Apps sollen den Ausführungszustand im Editor zeigen. Entscheidungen des Teamleads:

| ID | Entscheidung |
|---|---|
| FL-51 | **Plugin `status`** (`src/plugins/status/`), nicht im Core. API am Plugin und additiv am Flow: `setNodeStatus`, `setStatuses`, `clearStatus`, `getStatus`, `setEdgeStatus`; Status `idle`, `queued`, `running`, `done`, `warning`, `error`, `skipped`, Edges `active`, `done`, `error`; Optionen `message`, `progress`, `badge`. Core-Änderung nur additiv: Events `statuschange`, `statusclick` in `FlowEventMap`. |
| FL-52 | **Darstellung im Tabler-Look:** Statuspunkt/Badge oben rechts (Spinner, Häkchen), farbiger Rand und Statusleiste, Fortschrittsbalken unten, Meldung als Tooltip und bei `error`/`warning` als aufklappbare Zeile unter dem Node; aktive Edges laufen gestrichelt (`prefers-reduced-motion` respektiert). Option `edgesFollowNodes`. |
| FL-53 | **Laufzeitzustand:** nicht in FlowJSON, keine Changes, kein Undo; übersteht Culling (`ctx.culling.onMount`) und `fromJSON` mit gleichen IDs; keine class/style-Änderung an `.flowit`/`.flowit-viewport`; 1.000 Nodes per `setStatuses` ohne Long Task über 50 ms (Perf-Test). |
| FL-54 | **`showValidation(result, json?)`** ordnet `Flowit.validate`-Fehler über den JSON-Pointer Nodes und Edges zu (Fehler `error`, `pin-cycle`/`unknown-node-type` `warning`); Edge-Fehler hängen die Meldung zusätzlich als `warning` an den Ziel-Node. |
| FL-55 | **Events, a11y, Web Component:** `statuschange` nur bei Statuswechsel, `statusclick` beim Klick auf die Meldung; Ansagen für done/warning/error gedrosselt und zusammengefasst, `aria-describedby` am Node; Token `status` und Methoden am Element, Events als `flowit:<name>`. |

---

## 5. Ausblick (c): React-Flow-Abgleich, grob

- **Edge-Reconnect:** Ende einer selektierten Edge greifen (Griff im Overlay), über die Connect-Logik aus P7 neu
  verbinden, ein ChangeSet `edge.update` (`source/target`-Felder in `EdgePatch` ergänzen), Event `reconnect`.
  Edge-Grenzen von P22 (Index) bleiben gültig.
- **Gruppen/Subflows mit `parentId`:** `NodeState.parentId` plus abgeleitetes Signal `absPosition`; Pfade, Index,
  Culling, Box-Select und MiniMap nutzen `absPosition`; `extent: 'parent'` als DragModifier; Node-Typ `group`
  (kein Kommentar-Rahmen, siehe FL-42), Kinder rendern im Node-Layer weiter flach (kein verschachteltes DOM, damit
  Culling und Hit-Test gleich bleiben). Clipboard trägt `parentId` bereits mit. Umwandeln Rahmen → Gruppe als
  Aktion im `comment`-Plugin.
- **Auto-Layout-Plugin:** `autoLayout({ engine })`, der Host übergibt `dagre` oder `elkjs` (optionale
  Peer-Dependency, nie in der IIFE; ESM-Nutzer importieren selbst, IIFE-Nutzer laden das Skript der Engine).
  Layout liest `nodeRect` (FL-35), schreibt ein ChangeSet mit Positionen, animiert per `setViewport`/fitView.
- Weiter offen aus `plan.md`: Edge-Routing orthogonal, Export SVG/PNG, Ausführungs-Engine, Yjs.

---

## 6. Offene Fragen an den Benutzer

**Entschieden am 10.12.2026 (Teamlead im Auftrag des Benutzers):** Alle drei wie empfohlen: 1 `far` ist reine Übersicht, 2 `'auto'` ab 0.2.0 (abschaltbar, CHANGELOG-Hinweis), 3 Tab-Reihenfolge nach Dokumentreihenfolge (`nodeIds`).

| # | Frage | Empfehlung |
|---|---|---|
| 1 | Darf die Übersichtsstufe `far` (unter Zoom 0,3) eine reine Übersicht sein (Pan, Zoom, Klick-Selektion, Box-Select, aber kein Ziehen/Verbinden einzelner Nodes, bis man hineinzoomt)? | Ja. So bleibt 10.000/10.000 ohne Canvas (FL-08) flüssig; Werkzeuge wie yEd und UE verhalten sich ähnlich. |
| 2 | Culling ist ab 1.000 Nodes automatisch an (FL-31). Für Hosts, die Node-Elemente per DOM abfragen, ist das eine Verhaltensänderung. Release als 0.2.0 mit Hinweis im CHANGELOG, oder Default `false` bis 1.0? | `'auto'` ab 0.2.0. Wer große Flows hat, will Culling; kleine Flows merken nichts; `culling: false` bzw. `culling="off"` stellt das Alte her. |
| 3 | Tab-Reihenfolge über gecullte Nodes: Dokumentreihenfolge (`nodeIds`, wie heute) oder räumlich (Zeilen von oben links)? | Dokumentreihenfolge: unverändert, vorhersagbar und vom Host über die Reihenfolge der Nodes steuerbar; räumliche Navigation später per Alt+Pfeiltasten. |
