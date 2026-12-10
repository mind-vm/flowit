# Fachkonzept: Node-basierter Flow-Editor in Vanilla HTML/JS

**Stand:** 10.12.2026 · **Status:** Entwurf v0.1
**Ziel:** Eine eigenständige, framework-freie Komponente für node-basierte Editoren (à la React Flow) – einbettbar in beliebige Web-Apps, ohne React/Vue/Svelte-Abhängigkeit.

> Legende: **[F]** = recherchierte Fakten · **[A]** = Annahme/Einschätzung

---

## 1. Ausgangslage & Motivation

- React Flow (xyflow) ist de facto Standard für Node-Editoren im React-Ökosystem (MIT, aktuell v13). [F]
- Für Vanilla-JS / Web-Components gibt es **keine offiziell unterstützte** xyflow-Variante. Der Kern `@xyflow/system` ist framework-agnostisch, aber laut README ausdrücklich nur als Utility-Layer für React Flow und Svelte Flow gedacht. [F]
- Motivation für Eigenbau [A]:
  - Kein Framework-Lock-in, einbettbar in jede App (auch als Web Component)
  - Kleine Bundle-Size (< 15 kB gzip Ziel)
  - Volle Kontrolle über Rendering, Datenmodell und Erweiterungen
  - Eigene Produkt-Differenzierung (z. B. AI-Agent-Builder, Workflow-Automation)

## 2. Scope

### In Scope (MVP)
- Unendliche Canvas mit Pan & Zoom
- Nodes als HTML-Elemente (beliebiger Inhalt, Formulare, Buttons)
- Handles (Ports) für Ein-/Ausgänge
- Edges als SVG (Bezier, Straight, Step)
- Interaktives Verbinden per Drag
- Node-Drag, Selektion, Löschen
- Serialisierung (JSON in/out)
- Event-/Callback-API

### Out of Scope (MVP) → siehe Erweiterungen (Kap. 9)
- Auto-Layout, Undo/Redo, Collaboration, Subflows, Minimap, Edge-Routing, Ausführungs-Engine

## 3. Begriffe

| Begriff | Bedeutung |
|---|---|
| **Flow** | Gesamter Graph: Nodes + Edges + Viewport |
| **Node** | Knoten mit Position, Typ, Daten, gerendertem HTML |
| **Handle** | Anschlusspunkt an einem Node (`source` / `target`), optional typisiert |
| **Edge** | Verbindung von Source-Handle zu Target-Handle |
| **Viewport** | Transformation `{x, y, zoom}` der Canvas |
| **Flow-Koordinaten** | Koordinatensystem des Graphen (unabhängig von Zoom) |
| **Screen-Koordinaten** | Pixel im Browserfenster |
| **Node-Type** | Registrierte Render-Funktion + Handle-Definition + Validierung |

## 4. Datenmodell

```ts
type Node<T = any> = {
  id: string;
  type: string;                 // Verweis auf registrierten Node-Type
  position: { x: number; y: number };   // Flow-Koordinaten
  data: T;                      // fachliche Nutzdaten
  width?: number; height?: number;      // gemessen (ResizeObserver)
  selected?: boolean;
  draggable?: boolean; deletable?: boolean; connectable?: boolean;
  parentId?: string;            // Erweiterung: Subflows/Gruppen
  zIndex?: number;
};

type Handle = {
  id: string;
  kind: 'source' | 'target';
  side: 'top' | 'right' | 'bottom' | 'left';
  dataType?: string;            // für typisierte Verbindungen
  maxConnections?: number;
};

type Edge = {
  id: string;
  source: string; sourceHandle: string;
  target: string; targetHandle: string;
  type?: 'bezier' | 'straight' | 'step' | 'smoothstep' | string;
  label?: string; animated?: boolean; selected?: boolean;
  data?: any;
};

type Viewport = { x: number; y: number; zoom: number };

type FlowJSON = { version: 1; nodes: Node[]; edges: Edge[]; viewport: Viewport };
```

**Regeln**
- IDs sind stabil und eindeutig (UUID/nanoid).
- `data` ist das einzige fachliche Feld; alles andere ist Editor-State.
- Serialisierung = `FlowJSON` – versioniert für spätere Migrationen.

## 5. Architektur

```
┌──────────────────────────────────────────────┐
│  Public API  (createFlow, addNode, on(...))  │
├──────────────────────────────────────────────┤
│  Store  (Signals: nodes, edges, viewport,    │
│          selection, connection-in-progress)  │
├───────────────┬──────────────┬───────────────┤
│ Interaction   │  Renderer    │  Plugins      │
│ - PanZoom     │  - NodeLayer │  - MiniMap    │
│ - Drag        │  - EdgeLayer │  - Controls   │
│ - Connect     │  - Overlay   │  - Layout     │
│ - Select      │              │  - History    │
│ - Keyboard    │              │  - ...        │
└───────────────┴──────────────┴───────────────┘
```

### 5.1 DOM-Struktur

```html
<div class="flow" tabindex="0">                 <!-- Container, fängt Events -->
  <div class="flow-bg"></div>                   <!-- Grid/Dots, eigene Transform -->
  <div class="flow-viewport" style="transform: translate(x,y) scale(z)">
    <svg class="flow-edges"> … <path/> … </svg> <!-- overflow: visible -->
    <div class="flow-nodes">
      <div class="flow-node" data-id="a" style="transform: translate(px,py)">
        …custom HTML…
        <div class="handle" data-handle="out" data-kind="source"></div>
      </div>
    </div>
  </div>
  <div class="flow-overlay"></div>              <!-- Selektionsbox, Connection-Line -->
</div>
```

**Prinzipien**
- Pan/Zoom ändert **nur ein** `transform` auf `.flow-viewport` → GPU-composited, O(1).
- Node-Positionen via `transform: translate()` statt `left/top` (kein Layout-Reflow).
- Edges in **einer** SVG-Ebene innerhalb des Viewports → automatisch mitskaliert.
- Background-Grid: CSS `background-image` (radial-gradient), Position/Größe aus Viewport berechnet.

### 5.2 Reaktivität: Signals

**Empfehlung:** `@preact/signals-core` (≈1,6 kB) oder `alien-signals`. [A]

| Ansatz | Bewertung |
|---|---|
| Manuelles Event-/Dirty-Tracking | Möglich, wird bei Edges/Selektion/Plugins schnell fehleranfällig |
| VDOM (lit-html, Preact) | Overhead bei 60-fps-Drag unnötig |
| **Signals** | Fine-grained: Node-Drag aktualisiert genau 1 Node + angrenzende Edges |
| TC39 Signals Polyfill | Standard noch nicht final → nur für Experimente [A] |

Muster:
- `nodePositions: Map<id, Signal<{x,y}>>`
- `edgePath = computed(() => bezier(handlePos(src), handlePos(tgt)))`
- `effect(() => pathEl.setAttribute('d', edgePath.value))`
- Viewport als ein Signal → ein Effect setzt das `transform`.
- Batch-Updates (`batch()`) bei Multi-Drag und Import.

### 5.3 Koordinaten

```
screenToFlow(sx, sy) = ((sx - rect.left - vp.x) / vp.zoom, (sy - rect.top - vp.y) / vp.zoom)
flowToScreen(fx, fy) = (fx * vp.zoom + vp.x + rect.left, fy * vp.zoom + vp.y + rect.top)
```

Handle-Position (Flow) = Node-Position + Handle-Offset im Node (einmal gemessen via `getBoundingClientRect` / Zoom, bei Resize neu).

## 6. Interaktionen (MVP)

| Interaktion | Umsetzung |
|---|---|
| **Pan** | `pointerdown` auf Hintergrund → `setPointerCapture` → `vp.x/y += Δ` |
| **Zoom (Wheel/Trackpad)** | Zoom um Cursor: `x' = cx − (cx − x)·z'/z`; Clamp `minZoom..maxZoom`; `ctrlKey` = Trackpad-Pinch |
| **Pinch (Touch)** | Zwei Pointer tracken, Distanz-Ratio → Zoom, Mittelpunkt → Pan |
| **Node-Drag** | `pointerdown` auf Node (nicht auf Inputs/`.nodrag`) → Δ / zoom; Threshold 3 px gegen Klick-Konflikte |
| **Verbinden** | Drag von Source-Handle → temporärer Pfad im Overlay → `elementFromPoint` beim Loslassen → `isValidConnection()` → Edge anlegen |
| **Selektion** | Klick = single, Shift/Cmd+Klick = toggle, Klick ins Leere = clear |
| **Löschen** | `Backspace/Delete` auf Selektion; Edges angrenzender Nodes mit löschen |
| **Fit View** | Bounding-Box aller Nodes → Viewport mit Padding berechnen |

**Event-API:** `onNodesChange`, `onEdgesChange`, `onConnect`, `onNodeClick`, `onSelectionChange`, `onViewportChange`, `isValidConnection`.

## 7. Public API (Entwurf)

```js
const flow = createFlow(container, {
  nodes, edges,
  nodeTypes: {
    llm: {
      render: (node, el) => { el.innerHTML = `<b>${node.data.model}</b>`; },
      handles: [
        { id: 'in',  kind: 'target', side: 'left',  dataType: 'text' },
        { id: 'out', kind: 'source', side: 'right', dataType: 'text' },
      ],
    },
  },
  minZoom: 0.1, maxZoom: 4,
  snapToGrid: [16, 16],
  isValidConnection: (c) => c.source !== c.target,
});

flow.addNode({...}); flow.removeNodes(['a']);
flow.addEdge({...});
flow.fitView({ padding: 0.1 });
flow.on('connect', (c) => …);
const json = flow.toJSON(); flow.fromJSON(json);
flow.destroy();
```

Optional: Kapselung als **Web Component** `<flow-editor>` (Shadow DOM, CSS-Custom-Properties für Theming).

## 8. Nicht-funktionale Anforderungen

| Bereich | Ziel |
|---|---|
| Performance | 60 fps bei Drag mit 500 Nodes / 1.000 Edges; Pan/Zoom flüssig bei 2.000 Nodes (mit Culling) |
| Bundle | Core < 15 kB gzip (ohne Plugins) [A] |
| Browser | Evergreen (Chrome, Firefox, Safari, Edge), iPadOS Touch |
| A11y | Nodes fokussierbar, Pfeiltasten verschieben, ARIA-Labels, Screenreader-Ansagen bei Connect/Delete |
| Theming | CSS Custom Properties, Light/Dark |
| Sicherheit | Kein `innerHTML` mit Nutzerdaten im Core; Render-Funktionen sind verantwortlich (XSS-Hinweis in Doku) |
| Testbarkeit | Store & Geometrie als pure Functions (Unit-Tests), Interaktionen via Playwright |

## 9. Erweiterungen (Roadmap)

### Stufe 2 – Komfort
| Feature | Ansatz | Aufwand [A] |
|---|---|---|
| Box-Selection | Shift+Drag im Leeren, AABB-Test gegen Node-Bounds | 0,5 T |
| Multi-Drag | Δ auf alle selektierten Nodes in `batch()` | 0,5 T |
| Snap-to-Grid | Position runden auf Grid | 0,25 T |
| Helper Lines / Alignment Guides | Nächste Kanten/Mitten anderer Nodes in Toleranz | 1–2 T |
| MiniMap | Zweites SVG: Rechtecke für Nodes + Viewport-Rect, klick-/dragbar | 1 T |
| Controls | Zoom +/−, Fit View, Lock | 0,25 T |
| Edge-Labels & Marker | `<text>`/HTML-Label am Bezier-Mittelpunkt, `<marker>` für Pfeile | 0,5 T |
| Node-Toolbar | Overlay über selektiertem Node, Position aus `flowToScreen` | 0,5 T |
| Node-Resizer | Ecken-Handles, Min/Max | 1 T |
| Copy/Paste | Selektion → JSON in Clipboard, IDs neu vergeben, Offset | 0,5 T |
| Kontextmenü | `contextmenu`-Event, eigenes Overlay | 0,5 T |

### Stufe 3 – Professionell
| Feature | Ansatz | Aufwand [A] |
|---|---|---|
| Undo/Redo | Command-Pattern oder Patch-basierte History (Immer-Patches / eigene Diffs) | 2–3 T |
| Auto-Layout | `elkjs` (layered, Ports-fähig) oder `@dagrejs/dagre` (einfacher) | 1–2 T |
| Typisierte Handles | `dataType` + Kompatibilitätsmatrix in `isValidConnection`, farbige Ports | 1 T |
| Subflows / Gruppen | `parentId`, relative Positionen, Extent-Clamping, Collapse | 3–5 T |
| Viewport-Culling | Nur Nodes/Edges im sichtbaren Bereich rendern (Spatial Index, z. B. RBush) | 2 T |
| Edge-Routing | Orthogonal um Hindernisse (A* auf Grid oder libavoid-js) | 5+ T |
| Edge-Reconnect | Edge-Ende greifen und neu verbinden | 1 T |
| Persistenz | `toJSON` + Autosave (debounced), Schema-Versionierung | 1 T |
| Export | SVG/PNG (`html-to-image` o. ä.) | 1 T |

### Stufe 4 – Plattform
| Feature | Ansatz | Aufwand [A] |
|---|---|---|
| Realtime-Collaboration | Yjs (CRDT) als Store-Backend, Awareness für Cursor/Selektion | 1–2 W |
| Ausführungs-Engine | Topologische Sortierung, Dataflow vs. Controlflow, Status pro Node (running/done/error) | 1–2 W |
| AI-Assist | Prompt → Flow-JSON generieren, Node-Vorschläge | 1 W+ |
| Plugin-System | Lifecycle-Hooks (`onInit`, `onNodeRender`, `onPointer…`), Middleware für Changes | 3–5 T |
| Canvas/WebGL-Renderer | Für > 5.000 Nodes; HTML nur für fokussierten Node | 2–4 W |

## 10. Bestehende Open-Source-Alternativen

| Library | Rendering | Framework | Lizenz | Stärken | Schwächen / Status |
|---|---|---|---|---|---|
| **React Flow** (xyflow) | DOM + SVG | React | MIT | Standard, riesiges Ökosystem, v13 aktuell [F] | React-Pflicht |
| **Svelte Flow** (xyflow) | DOM + SVG | Svelte 5 | MIT | Gleiche Architektur wie React Flow [F] | Svelte-Pflicht |
| **Vue Flow** | DOM + SVG | Vue 3 | MIT | React-Flow-ähnliche API | Community-Projekt, nicht xyflow [A] |
| **@xyflow/system** | – (Logik) | keins | MIT | Pan/Zoom, Drag, Handles, MiniMap, Edge-Pfade fertig [F] | Laut README nicht für Fremdnutzung gedacht → API kann brechen [F] |
| **LiteGraph.js** (Original, jagenjo) | Canvas 2D | keins | MIT | Blueprint-Stil (Unreal), Ausführungs-Engine eingebaut, läuft auch in Node.js, sehr performant bei vielen Nodes | Original kaum gepflegt [A]; Nodes sind Canvas-Zeichnungen, kein HTML → Custom UI aufwendig |
| **LiteGraph (ComfyUI-Fork)** | Canvas 2D | keins (TS) | MIT | Hunderte Verbesserungen, Grundlage von ComfyUI [F] | Seit 5.8.2025 ins ComfyUI-Frontend-Monorepo gemerged, kein eigenständiges Paket mehr gepflegt; laut Maintainern weitgehend inkompatibel zum Original [F] |
| **Rete.js v2** | DOM (Render-Plugins) | React/Vue/Angular/Svelte/Lit | MIT | TS-first, Dataflow- & Controlflow-Engine, modular per Plugins [F] | Höhere Einstiegskomplexität; Vanilla nur indirekt (Lit) [A] |
| **Drawflow** | DOM + SVG | keins | MIT | Echter Vanilla-Editor, sehr klein, schnell startklar | Wenig Pflege, eingeschränkt erweiterbar [A] |
| **Baklava.js** | DOM | Vue | MIT | Node-Editor mit Engine, Interface-Typen | Vue-gebunden |
| **JointJS** (Core) | SVG | keins | MPL-2.0 | Sehr ausgereift, Diagramme aller Art, Routing | Editor-Features (Stencil, Inspector) nur in kommerziellem JointJS+ [A] |
| **maxGraph** | SVG | keins (TS) | Apache-2.0 | Nachfolger von mxGraph (Basis von draw.io), Diagramm-Editor-Klasse | Eher klassische Diagramme als Node-Editor [A] |
| **AntV X6** | SVG/HTML | keins (+ React/Vue-Shapes) | MIT | Vollständig: Undo, Minimap, Snapline, Routing | Doku/Community vorwiegend chinesisch [A] |
| **Cytoscape.js / Sigma.js / G6** | Canvas/WebGL | keins | MIT | Graph-*Visualisierung* großer Netze | Keine Node-Editoren im engeren Sinn |
| **Blockly** | SVG | keins | Apache-2.0 | Block-basierte visuelle Programmierung | Anderes Paradigma (Puzzle-Blöcke) |

**Hilfsbibliotheken**
- Reaktivität: `@preact/signals-core`, `alien-signals`
- Layout: `elkjs` (EPL-2.0), `@dagrejs/dagre` (MIT), `d3-force`
- Spatial Index: `rbush`
- Collaboration: `yjs`
- Export: `html-to-image`

## 11. Build-vs-Buy-Bewertung

| Option | Aufwand | Wirkung | Risiko |
|---|---|---|---|
| **A: Eigenbau MVP + Signals** | 1–2 W bis MVP, 6–10 W bis Stufe 3 [A] | Volle Kontrolle, minimales Bundle, framework-frei | Wartungslast, Edge-Cases (Touch, A11y, Performance) |
| **B: Eigenbau auf `@xyflow/system`** | 1 W bis MVP [A] | Bewährte Interaktionslogik, MIT | Nicht offiziell supportet, Breaking Changes möglich |
| **C: Drawflow / LiteGraph adaptieren** | Tage | Sofort lauffähig | Pflegezustand, Grenzen bei Custom UI (LiteGraph: Canvas) |
| **D: React Flow nutzen (ggf. als Insel/Web Component)** | Tage | Sofort Pro-Niveau | React im Bundle (~45 kB+) [A] |

**Empfehlung [A]:**
- Ist der Node-Editor **Kern-Differenzierung** des Produkts und ist ein Framework-Lock-in kritisch → **A**. Geometrie-Helpers (Bezier, Smoothstep) von `@xyflow/system` dabei als Referenz lesen, nicht als Dependency nutzen.
- Ist der Editor nur ein **Feature** → **D**. Eigenbau lohnt sich dann nicht.
- Braucht es **Blueprint-Stil mit tausenden Nodes und Ausführung** (à la ComfyUI) → LiteGraph-Ansatz (Canvas) prüfen.

## 12. Umsetzungsplan (Option A)

| Phase | Inhalt | Dauer [A] |
|---|---|---|
| 0 – Spike | Eine HTML-Datei: Pan/Zoom, Drag, Bezier-Edges, Connect mit Signals | 1 T |
| 1 – Core | Store, Datenmodell, Node-Types, Selektion, Delete, JSON, Events, Tests | 1 W |
| 2 – Komfort | Box-Select, Multi-Drag, Snap, MiniMap, Controls, Labels, Copy/Paste | 1–2 W |
| 3 – Pro | Undo/Redo, ELK-Layout, typisierte Handles, Culling, Subflows | 3–4 W |
| 4 – Plattform | Yjs, Engine, Plugin-API | nach Bedarf |

## 13. Risiken

| Risiko | Gegenmaßnahme |
|---|---|
| Unterschätzter Aufwand für Edge-Cases (Touch, Trackpad, Safari) | Früh auf echten Geräten testen; Pointer Events konsequent nutzen |
| Performance bei großen Graphen | Culling und Spatial Index ab Stufe 3 einplanen; Benchmarks mit 2.000 Nodes in CI |
| Input-Elemente in Nodes kollidieren mit Drag/Pan | `.nodrag` / `.nopan` / `.nowheel`-Klassen (wie bei React Flow) |
| Messung von Node-Größen (Fonts laden, Zoom) | `ResizeObserver`, Messung in Flow-Koordinaten (÷ zoom) |
| XSS durch Custom Render | Render-API mit Elementen statt HTML-Strings, Doku-Hinweis |
| Wartung bindet Team | Scope hart begrenzen, Plugins statt Core-Features |

## 14. Offene Fragen

1. Konkreter Use Case (AI-Agent-Builder, Workflow-Automation, Datenpipeline)? → bestimmt Engine- und Typisierungsbedarf.
2. Erwartete Graphgröße (< 200, < 2.000, > 5.000 Nodes)? → DOM vs. Canvas.
3. Collaboration nötig? → Store-Design von Anfang an Yjs-kompatibel.
4. Ziel-Framework der Host-App? → Web Component vs. reine JS-API.
5. Mobile/Touch als Pflicht oder Nice-to-have?

---

**Quellen**
- reactflow.dev (Features, v13, Lizenz)
- npm/unpkg `@xyflow/system` README (Zweck & Einschränkung)
- Comfy-Org/litegraph.js (Archivierungshinweis, Merge in ComfyUI_frontend am 05.08.2025)
- Rete.js v2 Doku (retejs.org)
