# Plan: Flowit

**Stand:** 10.12.2026 · Grundlage: [`fachkonzept.md`](fachkonzept.md) (Kapitelverweise „FK x.y“)

Flowit ist ein framework-freier Node-Editor (DOM + SVG) mit Blueprint-Modus (Exec-Pins, typisierte Daten-Pins).
Er sieht auf Tabler-Seiten aus wie ein Tabler-Bestandteil, läuft aber auch ohne Tabler.
Dieser Plan legt Architektur, Entscheidungen und den PR-Schnitt fest. Umgesetzt wird PR für PR durch Subagenten.

---

## 1. Architektur

### 1.1 Schichten

```
Public API  createFlow() · Flow-Instanz · Plugins · <flowit-editor>
Store       Signals (@preact/signals-core): Nodes, Edges, Viewport, Selektion, Connection
            Changes (serialisierbar) → applyChanges() → Signals
Interaktion Pointer-Arbiter → PanZoom · Drag · Connect · Select · Keyboard
Renderer    NodeLayer · EdgeLayer · Background · Overlay · Measure (ResizeObserver)
Erweiterung Plugins (Controls, MiniMap, …) · Blueprint (Pin-Typen, Kompatibilität)
Geometrie   pure functions: Koordinaten, Bounds, Pfade, Snap
```

Regel: Geometrie und Store sind DOM-frei (Unit-Tests). Nur `render/`, `interaction/`, `plugins/`, `blueprint/render`
und `wc/` fassen das DOM an.

### 1.2 Dateilayout

| Pfad | Verantwortung | PR |
|---|---|---|
| `src/index.ts` | öffentliche ESM-Exporte (Core + Blueprint + Plugins) | P1 (Gerüst), P4 |
| `src/iife.ts` | Eintrag für `window.Flowit` (re-exportiert `index.ts`) | P1 |
| `src/types.ts` | Datenmodell, Optionen, Event-Map, Change-Typen (Verträge für alle PRs) | P1 |
| `src/geometry/coords.ts` | `screenToFlow`, `flowToScreen`, `zoomAt`, `clampZoom`, `panBy` | P1 |
| `src/geometry/bounds.ts` | `Rect`, `nodesBounds`, `fitViewport`, `rectsIntersect`, `rectContains` | P1 |
| `src/geometry/paths.ts` | `bezierPath`, `straightPath`, `stepPath`, `smoothStepPath` → `{ d, labelX, labelY }` | P1 |
| `src/geometry/snap.ts` | `snapPoint`, `snapToGrid` | P1 |
| `src/store/store.ts` | Signal-Struktur (1.4), Lesen/Queries, `batch` | P2 |
| `src/store/changes.ts` | Change-Typen anwenden (`applyChanges`), Inverse bilden (`invertChange`) | P2 |
| `src/store/serialize.ts` | `toJSON`/`fromJSON`, Validierung, `version: 1` | P2 |
| `src/events.ts` | typisierter Emitter (`on/off/once/emit`) | P2 |
| `src/ids.ts` | `createId()` (crypto.randomUUID, Fallback) | P2 |
| `src/flow.ts` | `createFlow()`: baut DOM, Store, Renderer, Interaktionen, Plugins zusammen | P4 |
| `src/context.ts` | `FlowContext` + Erweiterungspunkte (1.8) | P4 |
| `src/render/dom.ts` | `h(tag, attrs, children)`, `svg(...)`; nie `innerHTML` | P4 |
| `src/render/nodeLayer.ts` | Node-Elemente anlegen/entfernen, Transform per Effect, Render-Lifecycle | P4 |
| `src/render/handles.ts` | Handle-Elemente, `ctx.handle(id)`, Auto-Platzierung | P4 |
| `src/render/measure.ts` | ResizeObserver, Node-Größe und Handle-Offsets in Flow-Koordinaten | P4 |
| `src/render/edgeLayer.ts` | SVG-Pfade je Edge (computed), Interaktions-Pfad, Edge-Types | P4, P10 |
| `src/render/background.ts` | Dots/Lines/Cross per CSS-Variablen, aus Viewport berechnet | P4 |
| `src/render/overlay.ts` | Overlay-Layer (Connection-Line, Selektionsbox) | P4 (leer), P7 |
| `src/registry.ts` | Node- und Edge-Type-Registry inkl. Default-Node | P4 |
| `src/interaction/pointer.ts` | Pointer-Arbiter: Zielklassifizierung, Gesten, `.nodrag/.nopan/.nowheel` | P4 |
| `src/interaction/panzoom.ts` | Pan, Wheel-Zoom, Trackpad-Pinch, Touch-Pinch, `fitView`, `setViewport` | P4 (Stub), P5 |
| `src/interaction/drag.ts` | Node-Drag (Threshold, Multi-Drag, Snap, Drag-Modifier) | P4 (Stub), P6 |
| `src/interaction/select.ts` | Klick-Selektion Nodes/Edges, Toggle, Clear | P4 (Stub), P6 |
| `src/interaction/keyboard.ts` | Delete/Backspace, später Pfeiltasten, Escape | P4 (Stub), P6, P9 |
| `src/interaction/connect.ts` | Handle-Drag, Validierung, Edge anlegen | P4 (Stub), P7 |
| `src/a11y/live.ts` | ARIA-Live-Region, Ansagen | P9 |
| `src/blueprint/pinTypes.ts` | Pin-Typ-Registry | P8 |
| `src/blueprint/compat.ts` | Kompatibilitätsregeln (pure) | P8 |
| `src/blueprint/node.ts` | Blueprint-Node-Renderer (Header, Pin-Zeilen) | P8 |
| `src/blueprint/index.ts` | `blueprint(options)`-Plugin | P8 |
| `src/plugins/<name>/index.ts` | je Stufe-2-Feature ein Plugin-Ordner | P11–P14 |
| `src/wc/flowit-editor.ts` | Custom Element `<flowit-editor>` | P15 |
| `src/css/*.css` | CSS-Partials (siehe 1.7); Build fügt sie zu `dist/flowit.css` zusammen | P1 (leer), jeweils PR |
| `scripts/build.mjs` | esbuild (ESM + IIFE + CSS) + `tsc` für d.ts, Plugin-/CSS-Auto-Discovery | P1 |
| `scripts/size.mjs` | gzip-Größen prüfen (Budget) | P1 |
| `examples/<demo>/index.html` | statische Demos (Tabler per CDN, Light/Dark-Umschalter) | je PR |
| `examples/shared/` | Demo-Shell: Theme-Umschalter, gemeinsame Demo-Styles | P3 |
| `tests/e2e/<feature>.spec.ts` | Playwright-Specs, eine Datei je PR | je PR |
| `src/**/*.test.ts` | Vitest-Unit-Tests neben dem Modul | je PR |

### 1.3 Öffentliche API (Skizze)

```ts
// src/types.ts
export type XY = { x: number; y: number };
export type Size = { width: number; height: number };
export type Viewport = { x: number; y: number; zoom: number };
export type Side = 'top' | 'right' | 'bottom' | 'left';

export interface FlowNode<T = unknown> {
  id: string; type: string; position: XY; data: T;
  width?: number; height?: number;            // gemessen, nicht serialisiert-pflichtig
  selected?: boolean; draggable?: boolean; deletable?: boolean; connectable?: boolean;
  parentId?: string; zIndex?: number;         // parentId: reserviert für Stufe 3
}
export interface HandleDef {
  id: string; kind: 'source' | 'target'; side: Side;
  dataType?: string;                          // Blueprint: Pin-Typ-ID, 'exec' reserviert
  label?: string; maxConnections?: number;
}
export interface FlowEdge<T = unknown> {
  id: string; source: string; sourceHandle: string; target: string; targetHandle: string;
  type?: 'bezier' | 'straight' | 'step' | 'smoothstep' | (string & {});
  label?: string; animated?: boolean; selected?: boolean;
  markerEnd?: 'arrow' | 'arrow-closed' | 'none'; data?: T;
}
export interface FlowJSON { version: 1; nodes: FlowNode[]; edges: FlowEdge[]; viewport: Viewport }
export interface Connection { source: string; sourceHandle: string; target: string; targetHandle: string }

export interface NodeRenderContext {
  flow: Flow;
  handle(id: string): HTMLElement;            // Handle-Element holen und selbst platzieren
  setData(patch: Partial<unknown>): void;     // erzeugt node.update-Change
}
export interface NodeType<T = unknown> {
  render(node: Readonly<FlowNode<T>>, el: HTMLElement, ctx: NodeRenderContext): void; // einmal
  update?(node: Readonly<FlowNode<T>>, el: HTMLElement, ctx: NodeRenderContext): void; // bei data-Änderung; fehlt → leeren + render
  destroy?(el: HTMLElement): void;
  handles?: HandleDef[] | ((node: FlowNode<T>) => HandleDef[]);
  className?: string;
}
export interface EdgeType { path(p: EdgePathInput): { d: string; labelX: number; labelY: number } }

export interface FlowOptions {
  nodes?: FlowNode[]; edges?: FlowEdge[]; viewport?: Viewport;
  nodeTypes?: Record<string, NodeType<any>>; edgeTypes?: Record<string, EdgeType>;
  defaultEdgeType?: string;                   // 'bezier'
  minZoom?: number; maxZoom?: number;         // 0.1 / 4
  snapToGrid?: [number, number] | false;
  background?: 'dots' | 'lines' | 'cross' | false;
  fitView?: boolean | FitViewOptions;
  isValidConnection?: (c: Connection, flow: Flow) => boolean;
  filterChanges?: (changes: FlowChange[]) => FlowChange[];   // Veto/Umbau vor dem Anwenden
  deleteKeys?: string[];                      // ['Backspace', 'Delete']
  readonly?: boolean;
  generateId?: () => string;
  plugins?: FlowPlugin[];
  ariaLabel?: string;
}

export interface Flow {
  readonly container: HTMLElement;
  // Lesen
  getNodes(): FlowNode[]; getNode(id: string): FlowNode | undefined;
  getEdges(): FlowEdge[]; getEdge(id: string): FlowEdge | undefined;
  getViewport(): Viewport; getSelection(): { nodes: string[]; edges: string[] };
  // Schreiben (alles läuft intern über Changes)
  addNodes(n: FlowNode | FlowNode[]): void; updateNode(id: string, patch: Partial<FlowNode>): void;
  updateNodeData(id: string, patch: object): void; removeNodes(ids: string[]): void;
  addEdges(e: FlowEdge | FlowEdge[]): void; updateEdge(id: string, patch: Partial<FlowEdge>): void;
  removeEdges(ids: string[]): void;
  applyChanges(changes: FlowChange[], origin?: ChangeOrigin): void;
  setSelection(sel: { nodes?: string[]; edges?: string[] }): void;
  // Viewport
  setViewport(v: Viewport, opts?: { duration?: number }): void;
  zoomIn(): void; zoomOut(): void; zoomTo(z: number): void;
  fitView(opts?: FitViewOptions): void;
  screenToFlow(p: XY): XY; flowToScreen(p: XY): XY;
  // Serialisierung
  toJSON(): FlowJSON; fromJSON(json: FlowJSON): void;
  // Events, Erweiterung, Lebenszyklus
  on<K extends keyof FlowEventMap>(name: K, cb: (e: FlowEventMap[K]) => void): () => void;
  off<K extends keyof FlowEventMap>(name: K, cb: (e: FlowEventMap[K]) => void): void;
  use(plugin: FlowPlugin): () => void;
  registerNodeType(name: string, t: NodeType<any>): void;
  setReadonly(on: boolean): void;
  destroy(): void;
}
export function createFlow(container: HTMLElement, options?: FlowOptions): Flow;

export interface FlowPlugin { name: string; install(flow: Flow, ctx: FlowContext): void | (() => void) }
```

`FlowContext` (intern, aber exportiert für Plugins) beschreibt 1.8.

### 1.4 Store / Signals

```ts
interface NodeState {                 // je Node, fein-granular
  id: string; type: string;
  position: Signal<XY>; data: Signal<unknown>; size: Signal<Size | null>;
  selected: Signal<boolean>; zIndex: Signal<number>; flags: Signal<NodeFlags>;   // draggable, deletable, …
  handles: Signal<HandleBounds[]>;    // gemessen: id, kind, side, dataType, x, y, w, h relativ zum Node
}
interface EdgeState {
  id: string; source: string; sourceHandle: string; target: string; targetHandle: string;
  props: Signal<EdgeProps>;           // type, label, animated, markerEnd, data
  selected: Signal<boolean>;
  path: ReadonlySignal<PathResult>;   // computed aus Positionen + Handle-Bounds beider Nodes
}
interface Store {
  nodeIds: Signal<readonly string[]>;           // nur strukturelle Änderungen (add/remove)
  nodes: Map<string, NodeState>;
  edgeIds: Signal<readonly string[]>;
  edges: Map<string, EdgeState>;
  edgesByNode: Map<string, Set<string>>;        // Index für Löschen/Validierung
  viewport: Signal<Viewport>;
  selectedNodeIds: ReadonlySignal<readonly string[]>;   // computed
  selectedEdgeIds: ReadonlySignal<readonly string[]>;
  connection: Signal<ConnectionDraft | null>;   // laufendes Verbinden: from, pointer(Flow), valid
  interaction: Signal<'idle' | 'pan' | 'drag' | 'connect' | 'select'>;
  readonly: Signal<boolean>;                    // alle Interaktionen prüfen das
}
```

- Drag eines Nodes ändert genau ein `position`-Signal; die `path`-Computeds der angrenzenden Edges ziehen nach (FK 5.2).
- Viewport ist ein Signal; ein Effect setzt das `transform` von `.flowit-viewport` und die Background-Position.
- Mehrfachänderungen (Multi-Drag, Import, Löschen) laufen in `batch()`.

### 1.5 Change-Objekte

Nur das **Dokument** (Nodes, Edges, deren Felder) wird über Changes geändert. Selektion, Viewport und gemessene
Größen sind lokaler Editor-State mit eigenen Events (FL-15). Changes sind JSON-serialisierbar und tragen den
alten Wert (`prev`), damit Undo (Stufe 3) und Yjs (Stufe 4) ohne Umbau darauf aufsetzen.

```ts
export type ChangeOrigin = 'user' | 'api' | 'remote' | 'history';
export type FlowChange =
  | { type: 'node.add'; node: FlowNode }
  | { type: 'node.remove'; id: string; prev: FlowNode }
  | { type: 'node.update'; id: string; patch: NodePatch; prev: NodePatch }   // position, data, zIndex, Flags
  | { type: 'edge.add'; edge: FlowEdge }
  | { type: 'edge.remove'; id: string; prev: FlowEdge }
  | { type: 'edge.update'; id: string; patch: EdgePatch; prev: EdgePatch };
export interface ChangeSet { changes: FlowChange[]; origin: ChangeOrigin; transient: boolean }
```

- `transient: true` während eines Drags (jedes Frame), am Ende ein ChangeSet mit `transient: false` und dem
  Gesamt-Delta (`prev` = Startposition). Persistenz und spätere History hören nur auf nicht-transiente Sets.
- `node.remove` erzeugt vorher `edge.remove` für angrenzende Edges im selben ChangeSet.
- `data`-Patches ersetzen `data` vollständig (kein Deep-Merge im Core; `updateNodeData` merged flach).

### 1.6 Events

| Event | Payload | Zeitpunkt |
|---|---|---|
| `changes` | `ChangeSet` | nach dem Anwenden jeder Dokumentänderung |
| `connectstart` / `connectend` | `{ nodeId, handleId, kind }` / `{ connection \| null }` | Handle-Drag |
| `connect` | `Connection` | gültige Verbindung, vor `edge.add` |
| `nodeclick` / `nodedblclick` | `{ node, event }` | |
| `nodedragstart` / `nodedrag` / `nodedragstop` | `{ nodes, event }` | |
| `edgeclick` | `{ edge, event }` | |
| `paneclick` | `{ position: XY, event }` | Klick ins Leere (Flow-Koordinaten) |
| `contextmenu` | `{ target: 'node' \| 'edge' \| 'pane', id?, position, event }` | |
| `selectionchange` | `{ nodes: string[], edges: string[] }` | |
| `viewportchange` / `viewportchangeend` | `Viewport` | jedes Frame / Ende der Geste |
| `init` / `destroy` | `Flow` | |

Callback-Optionen aus FK 6 (`onConnect` …) werden **nicht** zusätzlich angeboten; einheitlich `flow.on(...)`
(FL-17). Die Web Component spiegelt jedes Event als `CustomEvent('flowit:<name>', { detail, bubbles: true })`.

### 1.7 CSS-Konventionen

- Präfix `flowit-` für alle Klassen; Zustände als `is-selected`, `is-dragging`, `is-connecting`, `is-valid`,
  `is-invalid`, `is-connected`, `is-readonly` (Bootstrap-Stil).
- Opt-out-Klassen ohne Präfix, kompatibel zu React Flow: `.nodrag` (kein Node-Drag), `.nopan` (kein Pan),
  `.nowheel` (Wheel scrollt das Element statt zu zoomen). Formularelemente (`input, textarea, select, button,
  [contenteditable]`) gelten automatisch als `.nodrag`.
- DOM-Struktur:

```html
<div class="flowit" tabindex="0" role="application" aria-label="…">
  <div class="flowit-bg"></div>
  <div class="flowit-viewport">                       <!-- transform: translate() scale() -->
    <svg class="flowit-edges"><defs>…marker…</defs>
      <g class="flowit-edge" data-id="e1"><path class="flowit-edge-hit"/><path class="flowit-edge-path"/></g>
    </svg>
    <div class="flowit-nodes">
      <div class="flowit-node" data-id="a" data-type="llm" tabindex="0">…
        <div class="flowit-handle" data-handle="out" data-kind="source" data-side="right" data-pin="text"></div>
      </div>
    </div>
    <div class="flowit-edge-labels"></div>            <!-- HTML-Labels (P10) -->
  </div>
  <svg class="flowit-overlay"></svg>                  <!-- Connection-Line, Selektionsbox (Screen-Koord.) -->
  <div class="flowit-ui"></div>                       <!-- Controls, MiniMap: nicht transformiert -->
  <div class="flowit-live visually-hidden" aria-live="polite"></div>
</div>
```

- **Tokens** (`src/css/tokens.css`), jeweils mit Tabler-Variable und Fallback; ein Block
  `[data-bs-theme=dark] .flowit, .flowit[data-bs-theme=dark]` setzt Dark-Fallbacks für Seiten ohne Tabler:

| Token | Default |
|---|---|
| `--flowit-bg` | `var(--tblr-bg-surface-secondary, #f6f8fb)` |
| `--flowit-grid-color` / `--flowit-grid-gap` | `var(--tblr-border-color, #dce1e7)` / `20px` |
| `--flowit-node-bg` / `--flowit-node-color` | `var(--tblr-bg-surface, #fff)` / `var(--tblr-body-color, #182433)` |
| `--flowit-node-border` / `--flowit-node-radius` | `var(--tblr-border-color, #dce1e7)` / `var(--tblr-border-radius, 4px)` |
| `--flowit-node-shadow` | `var(--tblr-shadow-card, 0 0 4px rgba(24,36,51,.04))` |
| `--flowit-accent` | `var(--tblr-primary, #066fd1)` (Selektion, Fokus, gültige Verbindung) |
| `--flowit-danger` | `var(--tblr-danger, #d63939)` (ungültige Verbindung) |
| `--flowit-edge-color` / `--flowit-edge-width` | `var(--tblr-secondary, #6c7a91)` / `1.5px` |
| `--flowit-handle-size` / `--flowit-handle-bg` | `10px` / `var(--tblr-bg-surface, #fff)` |
| `--flowit-font` / `--flowit-font-size` | `var(--tblr-font-sans-serif, system-ui, sans-serif)` / `var(--tblr-font-size, .875rem)` |
| `--flowit-pin-<typ>` | Blueprint-Pin-Farben, siehe 1.9 |

- **Partials** (FL-14): `src/css/tokens.css`, `base.css` (Container, Layer, Background), `node.css`, `edge.css`,
  `handle.css`, `connect.css`, `a11y.css`, `blueprint.css`, `wc.css`; Plugins: `src/plugins/<name>/<name>.css`.
  `scripts/build.mjs` hängt sie in fester Reihenfolge an (`tokens, base, node, handle, edge, connect, a11y,
  blueprint, wc`, dann Plugins alphabetisch) → `dist/flowit.css`. P1 legt die Core-Partials leer an.

### 1.8 Erweiterungspunkte (Registrierungspunkte gegen Dateikonflikte)

`FlowContext` (P4) enthält von Anfang an alle Punkte, die spätere PRs füllen. Damit ändert kein Folge-PR `flow.ts`
oder `context.ts`, sondern nur das eigene Modul.

| Punkt | Typ | Genutzt von |
|---|---|---|
| `ctx.store`, `ctx.flow`, `ctx.emit` | Store, Instanz, Emitter | alle |
| `ctx.layers` | `{ root, bg, viewport, edges, nodes, edgeLabels, overlay, ui, live }` | Renderer, Plugins |
| `ctx.gestures.register(g: PaneGesture)` | Pane-Gesten nach Priorität (z. B. Shift+Drag = Box-Select vor Pan) | P5, P12 |
| `ctx.dragModifiers: DragModifier[]` | `(pos, node, ctx) => XY` (Snap, Helper Lines) | P6, P12 |
| `ctx.connectionValidators: ConnectionValidator[]` | Kette, alle müssen `true` liefern; danach `options.isValidConnection` | P7, P8 |
| `ctx.edgeDecorators: EdgeDecorator[]` | `(edge) => { className?, style? }` (z. B. Pin-Farbe) | P8, P10 |
| `ctx.handleDecorators: HandleDecorator[]` | `(handle, el) => void` (Pin-Form/Farbe) | P8 |
| `ctx.keymap.register(key, handler)` | Tastaturbefehle, nur bei Fokus im Container und nicht in Inputs | P6, P9, P14 |
| `ctx.announce(text)` | ARIA-Live | P9 und alle |

Interaktionen sind interne Module mit Signatur `(ctx: FlowContext) => () => void`. P4 legt `panzoom`, `drag`,
`select`, `keyboard`, `connect` als No-op-Stubs an und verdrahtet sie in `flow.ts`; P5–P7 ersetzen nur den Stub.

### 1.9 Blueprint-Erweiterung

Blueprint ist ein Plugin (`blueprint(options)`) plus Node-Typ `blueprint`. Konzept übernommen, Look nicht:
Nodes bleiben Tabler-Cards (Surface, Border, Radius), der Header ist eine Card-Kopfzeile mit Farbtönung
(`--tblr-<farbe>-lt` als Hintergrund, 3-px-Akzentlinie oben in der Vollfarbe), keine dunklen Verläufe.

**Pin-Typen**

```ts
export interface PinType {
  id: string;                         // 'exec' ist reserviert und immer registriert
  label?: string;
  color?: string;                     // Default: var(--flowit-pin-<id>)
  shape?: 'circle' | 'square' | 'diamond' | 'exec';   // exec = Chevron
  accepts?: string[];                 // implizite Konvertierung: dieser Ziel-Typ akzeptiert diese Quell-Typen
}
export interface BlueprintOptions {
  pinTypes: PinType[];
  allowCycles?: { data?: boolean; exec?: boolean };   // Default: data false, exec true (Schleifen)
}
export interface BlueprintNodeData {
  title: string; subtitle?: string;
  color?: 'blue' | 'azure' | 'indigo' | 'purple' | 'pink' | 'red' | 'orange' | 'yellow' | 'lime' | 'green' | 'teal' | 'cyan' | 'secondary';
  icon?: string;                      // CSS-Klasse, z. B. 'ti ti-bolt' (Tabler Icons, optional)
  pins: Array<HandleDef & { dataType: string; label?: string }>;  // links target, rechts source
  fields?: Array<{ pin: string; kind: 'text' | 'number' | 'checkbox' | 'select'; options?: string[] }>; // Inline-Werte für unverbundene Daten-Eingänge
}
```

- **Exec- und Daten-Pins** sind beide Handles; `dataType: 'exec'` macht einen Exec-Pin. Zeilenlayout:
  Exec-Pins in der ersten Zeile, Daten-Pins darunter, Eingänge links, Ausgänge rechts, Label neben dem Pin.
- **Default-Kardinalität** (überschreibbar per `maxConnections`): Exec-Ausgang 1, Exec-Eingang ∞,
  Daten-Eingang 1, Daten-Ausgang ∞. Ziehen auf einen belegten Eingang mit Max 1 ersetzt die alte Edge
  (ein ChangeSet: `edge.remove` + `edge.add`).
- **Kompatibilität** (`compat.ts`, pure, in `ctx.connectionValidators`): source→target; nicht derselbe Node;
  `exec` nur mit `exec`; gleicher Typ ok; `any` auf einer Seite ok; sonst `target.accepts` enthält Quelltyp;
  Daten-Zyklen verboten (DFS über Daten-Edges), Exec-Zyklen erlaubt. Ergebnis `{ ok: boolean; reason?: string }`
  – `reason` wird als Tooltip an der Connection-Line und per `announce` ausgegeben.
- **Farben**: `--flowit-pin-exec: var(--tblr-body-color)`, `--flowit-pin-any: var(--tblr-secondary)`,
  vordefiniert für Beispiel-Typen `bool → --tblr-red`, `int → --tblr-teal`, `float → --tblr-lime`,
  `string → --tblr-pink`, `object → --tblr-azure`, `vector → --tblr-yellow` (jeweils mit Hex-Fallback).
  Eigene Typen setzen `color` oder definieren `--flowit-pin-<id>` in CSS.
- **Edges** übernehmen die Farbe des Quell-Pins (`edgeDecorators`), Exec-Edges sind dicker (`--flowit-exec-width`).
  Pins zeigen gefüllt = verbunden (`is-connected`), hohl = frei.
- Während des Verbindens werden inkompatible Pins abgeblendet (`is-incompatible`), kompatible hervorgehoben.

---

## 2. Entscheidungen

| ID | Entscheidung | Quelle |
|---|---|---|
| FL-01 | Quelle in TypeScript (strict), ausgeliefert als ESM-Bundle + IIFE (`window.Flowit`) + `.d.ts`; Konsumenten brauchen keinen Build. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-02 | Einzige Runtime-Abhängigkeit `@preact/signals-core` (Fein-Reaktivität nach FK 5.2). | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-03 | Build mit esbuild (+ tsc für d.ts), Dev-Server/Demos mit Vite. Unit-Tests Vitest, E2E Playwright (Chromium vorinstalliert, nicht installieren). Lint siehe FL-12. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-04 | Theming nur über `--flowit-*`, Defaults auf Tabler-Variablen mit Fallback; läuft ohne Tabler; Dark Mode über `[data-bs-theme=dark]`. Eine CSS-Datei `flowit.css`. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-05 | Core rendert per DOM-API, kein `innerHTML` mit Daten; Node-Render-Funktionen bekommen ein Element. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-06 | MVP-Scope wie FK Kap. 2; danach Blueprint-Modus (typisierte Handles, Exec-Pins, Kompatibilität) früh, vor dem Rest von Stufe 3. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-07 | Web Component `<flowit-editor>` erst nach dem Core, light DOM (Tabler-Styles greifen). | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-08 | Zielgröße DOM-Rendering bis ~2.000 Nodes; Canvas-Renderer außer Scope. Pointer Events von Anfang an, Pinch im MVP. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-09 | Demos unter `examples/` als statische HTML-Seiten mit Tabler per CDN und Light/Dark-Umschalter (basic, blueprint, weitere); zugleich Ziel der Playwright-Tests. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-10 | GitHub Actions baut nur (`npm ci && npm run build`); Tests/Lint lokal vor jedem PR. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-11 | Annahmen zu FK 14: Use Case allgemein (Workflow/AI-Agent-Builder); keine Collaboration im ersten Schritt, aber Änderungen als serialisierbare Change-Objekte (später Yjs); Host-Framework beliebig. | Teamlead im Auftrag des Benutzers, 10.12.2026 |
| FL-12 | **Biome** statt ESLint: ein Werkzeug für Lint + Format, ohne Plugin-Konfiguration, schnell; typbezogene Prüfungen deckt `tsc --strict` ab. `npm run lint` = `biome check .` | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-13 | Modulgrenzen und Registrierungspunkte vorab: `types.ts` (P1) und `FlowContext` (P4) definieren alle Verträge; Interaktionen als Stubs in P4; Folge-PRs ändern nur eigene Dateien. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-14 | CSS als Partials je Modul/Plugin, vom Build in fester Reihenfolge zu `dist/flowit.css` verbunden; Klassen-Präfix `flowit-`, Zustände `is-*`, Opt-out `.nodrag/.nopan/.nowheel`. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-15 | Changes nur für das Dokument (Nodes/Edges) mit `prev`-Werten, `origin` und `transient`; Selektion, Viewport und Messwerte sind lokaler State mit eigenen Events. Uncontrolled: Flowit wendet Changes selbst an, `filterChanges` erlaubt Veto. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-16 | Plugin-API `flow.use(plugin)` / `options.plugins`; Stufe-2-Features sind Plugins unter `src/plugins/<name>/`, vom Build automatisch gefunden und in ESM (benannte Exporte, tree-shakebar) und IIFE (`Flowit.plugins.*`) aufgenommen. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-17 | Events nur über `flow.on(name, cb)` (Namen klein, ohne Präfix, Tabelle 1.6), keine `onX`-Optionen außer Validierung/Filter; Web Component spiegelt als `flowit:<name>`. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-18 | Render-Lebenszyklus `render` (einmal) / `update` (bei `data`-Änderung, sonst leeren + `render`) / `destroy`; Handles per `ctx.handle(id)` selbst platzierbar, sonst automatisch an `side`. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-19 | Messung in Flow-Koordinaten über `offsetWidth/offsetHeight` und `offsetLeft/Top`-Kette (vom Transform unbeeinflusst, kein ÷ zoom); ResizeObserver je Node. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-20 | Ein Pointer-Arbiter (ein `pointerdown`-Listener am Container, `touch-action: none`): Ziel-Reihenfolge Handle → Formular/`.nodrag` → Node → Edge → Pane; zwei aktive Pointer = Pinch und brechen andere Gesten ab. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-21 | Blueprint: `dataType` der Handles ist die Pin-Typ-ID, `exec` reserviert; Pin-Typ-Registry mit `accepts` für Konvertierungen; Farben über `--flowit-pin-<id>` auf Tabler-Farben; Tabler-Card-Look statt UE-Look (1.9). | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-22 | CSP-tauglich (tabler-templ setzt Nonces): kein `eval`, kein injiziertes `<style>`, Styles nur per Stylesheet und `el.style` (CSSOM). | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-23 | Ziel ES2022, nur Evergreen-Browser, keine Polyfills. Ausgaben: `dist/flowit.js` (ESM, `@preact/signals-core` als Import), `dist/flowit.iife.js` (alles gebündelt, minifiziert), `dist/flowit.css`, `dist/types/`. Kein CJS. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-24 | Größenbudget per `npm run size` (Teil von `check`): Core-ESM ohne Plugins ≤ 15 kB gzip (FK 8), IIFE gesamt ≤ 35 kB gzip, CSS ≤ 6 kB gzip. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-25 | Tests: Vitest-Specs neben dem Modul (`*.test.ts`, Umgebung `happy-dom` nur wo nötig); Playwright-Specs `tests/e2e/<feature>.spec.ts` gegen Vite (`--host 0.0.0.0`, Port aus `FLOWIT_PORT`, Default 5317). CDN-Anfragen werden in E2E auf `node_modules/@tabler/core/dist` umgeleitet (devDependency) – offline und deterministisch. Nur Chromium, Touch per `hasTouch`-Kontext. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-26 | Demos laden `/dist/flowit.css` und `/dist/flowit.iife.js` (Vite liefert Repo-Root aus, `npm run dev` = esbuild-Watch + Vite); jede Demo nutzt die Demo-Shell aus `examples/shared/`. Je PR eine eigene Demo-Seite statt gemeinsamer Seiten. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-27 | IDs per `crypto.randomUUID()`, überschreibbar mit `options.generateId`. `fromJSON` prüft Version und Referenzen (Edges auf fehlende Nodes/Handles werden verworfen und gemeldet). | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-28 | Core-Budget (FL-24) von 15 auf 20 kB gzip angehoben; IIFE (35 kB) und CSS (6 kB) bleiben. | Teamlead, 10.12.2026 |
| FL-29 | Core-Budget darf für die Texte auf bis zu 24 kB gzip steigen (`scripts/size.mjs`), bleibt aber schlank: kompakte Texttabellen, Englisch Default, Deutsch als zweite Tabelle; Plugins tragen ihre eigenen Texte im Plugin-Bundle. | Teamlead, 10.12.2026 |
| FL-30 | Sprache = `lang` des nächsten Vorfahren (bzw. Option `locale` bei `createFlow`), Default Englisch; nur `en`/`de`; eigene Texte per Option `messages` überschreibbar. Die Demos unter `examples/` setzen `<html lang="de">`. Das native `change`-Event der Web Component feuert nur für nicht-transiente Änderungen (für `hx-trigger="change"` ohne eval-Filter). | Teamlead, 10.12.2026 |
| FL-31..FL-43 | Etappe 2 (Culling, Spatial Index, LOD, Budgets, Blueprint-Palette, Reroute, Kommentar-Rahmen): siehe [plan-etappe2.md](plan-etappe2.md) Kap. 2. | Claude (Planung) im Auftrag des Benutzers, 10.12.2026 |
| FL-92..FL-96 | Etappe 6 (Inline-Felder mit `readonly`/`hint`/`initial`, Pin-`description`, Nur-Lese-Semantik der Felder und `layout({ allowReadonly })`, Rahmen per `parentId` und `frameFlow`, kompakte Nodes): siehe [plan-etappe6.md](plan-etappe6.md) Kap. 2. | Teamlead (Empfehlung, Fragen in Kap. 9 offen), 15.12.2026 |
| FL-87..FL-91 | Etappe 5 (Endstatus `warning`, Schleifen-Nodes, Subflow-Ausführung in der Engine, `path` im Laufprotokoll): siehe [plan-etappe5.md](plan-etappe5.md) Kap. 2. | Teamlead (Empfehlung), 11.12.2026 |
| FL-81..FL-86 | Etappe 4 (Go-Engine als Modul `go/engine/` im flowit-Repository, Versionierung, Konformitätspflicht, Go-API, Transporte, Prüfen): siehe [plan-etappe4.md](plan-etappe4.md) Kap. 2. | Benutzer, 11.12.2026 |
| FL-61..FL-80 | Etappe 3 (Edge-Reconnect, Export SVG/PNG, orthogonales Routing, Subflows mit Breadcrumbs, Laufprotokoll und Runner): siehe [plan-etappe3.md](plan-etappe3.md) Kap. 2. | Benutzer, 11.12.2026 |

---

## 3. PR-Schnitt

Übersicht und Parallelität:

```
P1 ──┬── P2 ──┐
     └── P3 ──┴── P4 ──┬── P5 ──┬── P11
                       ├── P6 ──┼── P9 (nach P5+P6)
                       │        ├── P12, P13, P14
                       ├── P7 ──┴── P8
                       └── P10
          P5+P6+P7 ── P15 ;  alles ── P16
```

| PR | Titel | hängt ab von | parallel mit |
|---|---|---|---|
| P1 | Gerüst, Typen, Geometrie | – | – |
| P2 | Store, Changes, Serialisierung, Events | P1 | P3 |
| P3 | Theme-Tokens und Demo-Shell | P1 | P2 |
| P4 | Renderer und `createFlow` | P2, P3 | – |
| P5 | Pan, Zoom, Pinch, Fit View | P4 | P6, P7, P10 |
| P6 | Node-Drag, Selektion, Löschen | P4 | P5, P7, P10 |
| P7 | Verbinden | P4 | P5, P6, P10 |
| P8 | Blueprint-Modus | P7 | P9–P14 |
| P9 | Barrierefreiheit, Tastatur, Stress-Demo | P5, P6 | P8, P10–P14 |
| P10 | Edge-Labels, Marker, Edge-Types | P4 | P5–P9, P11–P14 |
| P11 | Plugins Controls + MiniMap | P5 | P8–P10, P12–P14 |
| P12 | Plugins Box-Select + Helper Lines | P6 | P8–P11, P13, P14 |
| P13 | Plugins Node-Toolbar + Node-Resizer | P6 | P8–P12, P14 |
| P14 | Plugins Copy/Paste + Kontextmenü | P6 | P8–P13 |
| P15 | Web Component `<flowit-editor>` | P5, P6, P7 | P8–P14 |
| P16 | Doku, Demo-Übersicht, Release-Vorbereitung | alle | – |

Status (Stand 10.12.2026):

| PR | Status | PR-Nr. |
|---|---|---|
| P1 | gemergt | #2 |
| P2 | gemergt | #4 |
| P3 | gemergt | #3 |
| P4 | gemergt (lokal gesquasht) | #5 |
| P5 | gemergt | #7 |
| P6 | gemergt | #8 |
| P7 | gemergt | #9 |
| P8 | gemergt | #14 |
| P9 | gemergt | #15 |
| P10 | gemergt | #6 |
| P11 | gemergt | #10 |
| P12 | gemergt | #12 |
| P13 | gemergt | #11 |
| P14 | gemergt | #13 |
| P15 | gemergt | #16 |
| P16 | in Arbeit (dieser PR) | #18 |
| P17 | gemergt (History, Undo/Redo) | #17 |
| P18 | gemergt (Performance, Pan/Zoom) | #19 |
| P19 | gemergt (MIT-Lizenz, Release v0.1.0) | #20 |
| P20 | in Arbeit (dieser PR: Web Component – Plugins, Höhe, Sprache) | #21 |
| P21 | in Arbeit (dieser PR: defer-Fix, fitView-Rand, 0.1.1) | #22 |
| P22 | gemergt (Etappe 2: Verträge, Spatial Index, Messhilfen; Schnitt in [plan-etappe2.md](plan-etappe2.md)) | #24 |
| P23 | gemergt (Viewport-Culling) | #28 |
| P24 | gemergt (Fokus, Tastatur, A11y mit Culling) | #31 |
| P25 | gemergt (MiniMap, Box-Select, Helper Lines auf Store und Index) | #29 |
| P26 | gemergt (Plugin `lod`) | #30 |
| P27 | gemergt (Blueprint-Palette) | #26 |
| P28 | gemergt (Blueprint-Reroute) | #25 |
| P29 | gemergt (Plugin `comment`) | #27 |
| P30 | gemergt (Doku, Demos, Version 0.2.0) | #32 |
| P34 | gemergt (fromJSON mit gleichen IDs, Nodes ohne type) | #34 |
| P31 | gemergt (FlowJSON-Schema, validate, Builder mit Auto-Anordnung), Doku [format.md](format.md) | #33 |
| P37 | gemergt (Core und Plugins als einzelne Dateien, Plugins dynamisch nachladen), Doku [loading.md](loading.md) | #38 |
| P35 | gemergt (Events vervollständigen: Hover, Einzel-Events, `connectreject`, `beforedelete`, `drop`), Doku [events.md](events.md) | #35 |
| P33 | gemergt (Plugin `layout`, Richtungen, Node-Hinweise), Doku [layout.md](layout.md) | #36 |
| P36 | gemergt (Plugin `status`, Node-Status, laufende Edges, Meldungen am Node), Doku [status.md](status.md) | #37 |
| P32 | gemergt (`llms.txt`, `llms-full.txt`, Skill `skills/flowit/`, Rezepte, Release-Vorbereitung 0.2.0) | #39 |
| P38 | gemergt (Verträge Etappe 3, Endpunkt-Updates im Store) | #44 |
| P39 | gemergt (Edge-Reconnect) | #45 |
| P41 | gemergt (Plugin `routing`) | #46 |
| P40 | gemergt (Plugin `export`) | #47 |
| – | Release 0.3.0 (Etappe 3 Teil 1) | #49 |
| P42..P45 | gemergt (Etappe 3 Teil 2: Subflows, Runner, Pipeline, Web Component; Schnitt in [plan-etappe3.md](plan-etappe3.md)) | #51..#55 |
| – | Release 0.4.0 (Etappe 3 abgeschlossen) | #56 |
| P46..P49 | gemergt (Etappe 4: Go-Engine, Schnitt in [plan-etappe4.md](plan-etappe4.md)) | #58..#61 |
| – | Release 0.5.0, `go/engine` v0.1.0, `go/engine/ws` v0.1.0 | #62 |
| P50..P53 | gemergt (Etappe 5: `warning`, Schleifen-Nodes, Subflow-Ausführung in der Engine, Runner je Ebene; Schnitt in [plan-etappe5.md](plan-etappe5.md); Fix `runner-go.spec` #70) | #67..#72 |
| P54 | gemergt (Release-Vorbereitung Etappe 5) | #73 |
| – | Release 0.6.0, `go/engine` v0.2.0, `go/engine/ws` v0.2.0 | #74 |
| – | Restpunkte Etappe 5, Release 0.6.1, `go/engine` v0.3.0, `go/engine/ws` v0.3.0 | #76..#78 |
| – | Pin-Beschriftung der Subflow-Port-Nodes, Budget `flowit.iife.js` 85 kB, Release 0.6.2 | #79, #80 |
| P55 | Plan Etappe 6 (P55..P60, Release 0.7.0; Schnitt in [plan-etappe6.md](plan-etappe6.md)) | #81 |
| P56..P59 | gemergt (Etappe 6: Felder mit Ausgangswert, Nur-Lese-Semantik der Felder, Rahmen per `parentId` und `frameFlow`, kompakte Nodes; Schnitt in [plan-etappe6.md](plan-etappe6.md)) | #82, #83, #87, #86 |
| P61 | gemergt (Etappe 7: React-App unter `web/`, `go/server`, Connect RPC; Schnitt in [plan-etappe7.md](plan-etappe7.md); Biome-Format #85) | #84, #85 |
| P60 | Release-Vorbereitung Etappe 6 (Doku, CHANGELOG, Version 0.7.0) | dieser PR |
| – | Release 0.7.0 (Tag `v0.7.0`; Go-Module unverändert, `go/engine` und `go/engine/ws` v0.3.0, keine Tags) | – |
| P68..P74 | gemergt (Etappe 8: Inhalt an Kanten, `edge-actions`, `hidden`, Rahmen einklappen, `translateExtent`/`dragHandle`, `status({ follow })`, Adapter-Hooks; Schnitt in [plan-etappe8.md](plan-etappe8.md)) | #90..#96 |
| P75 | gemergt (Etappe 9: Floating Edges, Netzwerk-Layout; [plan-etappe9.md](plan-etappe9.md)) | #97 |
| P76 | gemergt (Release-Vorbereitung 0.8.0) | #98 |
| – | Release 0.8.0 (Tag `v0.8.0`; Go-Module unverändert, `go/engine` und `go/engine/ws` v0.3.0, keine Tags) | – |
| P77 | gemergt (Kleine Rahmen kompakt im Netzwerk-Layout, FL-111, `FlowWithLayout`, Version 0.9.0) | #99 |
| – | Release 0.9.0 (Tag `v0.9.0`; Go-Module unverändert) | – |
| P78 | gemergt (`network.frameGap`, FL-112, Version 0.10.0) | #100 |
| – | Release 0.10.0 (Tag `v0.10.0`; Go-Module unverändert) | – |
| P79 | Netzwerk-Layout und Floating Edges als eigene Plugins (FL-113), Version 0.11.0 | dieser PR |
| – | Release 0.11.0 (Tag `v0.11.0`; Go-Module unverändert) | – |
| P80 | Etappe 10: Plugins `edge-traffic` und `edge-width`, Thema `shadcn` (FL-114..FL-116; [plan-etappe10.md](plan-etappe10.md)) | dieser PR |

Allgemein für jeden PR: `npm run check` und `npm run e2e` grün, neue Demo-Seite (falls UI) in Light und Dark
geprüft, keine Änderungen an Dateien anderer PRs außer den genannten. `src/index.ts` bekommt Exporte nur in
P1/P4/P8/P10/P15 (Plugins werden automatisch gefunden).

### P1 – Gerüst, Typen, Geometrie
- **Stand:** umgesetzt in PR #2
- **Ziel:** lauffähiges Repo mit Build, Checks und den Verträgen, auf denen alle anderen PRs aufsetzen.
- **Inhalt:** `package.json` (Scripts aus Kap. 4, `type: module`, `exports`, `files`), `tsconfig.json` (strict,
  ES2022, `noUncheckedIndexedAccess`), `tsconfig.build.json` (d.ts), `biome.json`, `vite.config.ts`
  (Root = Repo, `server.host 0.0.0.0`), `vitest.config.ts`, `playwright.config.ts` (webServer, Chromium,
  CDN-Umleitung als Fixture `tests/e2e/fixtures.ts`), `scripts/build.mjs` (ESM, IIFE, CSS-Verbund,
  Plugin-Auto-Discovery, d.ts), `scripts/size.mjs`, `.github/workflows/build.yml` (nur `npm ci && npm run build`),
  `.gitignore`; `src/types.ts` vollständig nach 1.3/1.5/1.6 (nur Typen); `src/geometry/*` mit Tests;
  leere CSS-Partials (1.7); `src/index.ts`, `src/iife.ts` (exportieren Geometrie + `version`);
  `examples/basic/index.html` minimal (lädt dist, zeigt `Flowit.version`); `tests/e2e/smoke.spec.ts`.
- **Nicht:** Store, DOM-Rendering, Tokens, Demo-Shell.
- **Akzeptanz:** `npm ci && npm run build` erzeugt alle Ausgaben aus FL-23; `npm run check` grün; Unit-Tests für
  `screenToFlow`/`flowToScreen` (Hin-Rück-Identität), `zoomAt` (Punkt unter Cursor bleibt fix), `clampZoom`,
  `fitViewport` (Padding, min/max), `nodesBounds`, alle vier Pfadarten (Start/Ende, Labelpunkt, Seitenkombis),
  `snapPoint`; `npm run e2e` lädt die Basic-Demo ohne Konsolenfehler und findet `window.Flowit.version`.
- **Dateien:** Root-Configs, `scripts/`, `.github/workflows/build.yml`, `src/types.ts`, `src/geometry/**`,
  `src/index.ts`, `src/iife.ts`, `src/css/*.css` (leer), `examples/basic/index.html`, `tests/e2e/{fixtures,smoke}*`.
- **Umfang:** ca. 900 Zeilen.

### P2 – Store, Changes, Serialisierung, Events
- **Ziel:** DOM-freier Kern: Zustand, Änderungen, JSON.
- **Inhalt:** `src/store/store.ts` (1.4, inkl. `edgesByNode`, Selektion-Computeds), `src/store/changes.ts`
  (`applyChanges`, `invertChange`, Kaskade Node→Edges, `filterChanges`-Hook), `src/store/serialize.ts`
  (FL-27), `src/events.ts`, `src/ids.ts`; Tests.
- **Nicht:** Edge-Pfade als Computed (braucht Messung → P4), DOM.
- **Akzeptanz:** Unit-Tests: Add/Update/Remove für Nodes und Edges, Kaskade beim Node-Löschen, `prev` korrekt,
  `invertChange(apply(c))` stellt Zustand her, `transient`-Durchreichung, `toJSON(fromJSON(x))` = x
  (normalisiert), ungültige Edges verworfen, falsche Version → Fehler, Emitter (on/off/once, Unsubscribe),
  `batch` löst Effects einmal aus.
- **Dateien:** `src/store/**`, `src/events.ts`, `src/ids.ts` (+ Tests). **Umfang:** ca. 800 Zeilen.
- Stand: umgesetzt in PR #4

### P3 – Theme-Tokens und Demo-Shell
- **Ziel:** Tabler-passendes Aussehen der Grundelemente und eine einheitliche Demo-Umgebung.
- **Inhalt:** `src/css/tokens.css` (Tabelle 1.7, Dark-Fallbacks), `src/css/base.css` (Container, Layer,
  Background-Varianten), `node.css`, `handle.css`, `edge.css` (Grundstil, Selektion, Fokus-Ring wie Tabler
  `--tblr-focus-ring`); `examples/shared/shell.js` (Theme-Umschalter Light/Dark/System, setzt
  `data-bs-theme` auf `<html>`, merkt sich Wahl), `examples/shared/demo.css`, `examples/style/index.html`:
  statisches Markup nach 1.7 (zwei Nodes, Edge, Handles) ohne JS-Logik als Stil-Referenz, mit und ohne Tabler
  (`?tabler=0`).
- **Nicht:** TS-Code in `src/`.
- **Akzeptanz:** E2E `tests/e2e/theme.spec.ts`: Umschalter setzt `data-bs-theme`; berechnete Farben von
  `.flowit-node` unterscheiden sich in Light/Dark mit und ohne Tabler; Screenshot-Vergleich (`toHaveScreenshot`)
  Light/Dark der Stil-Seite. `npm run size` CSS im Budget.
- **Dateien:** `src/css/{tokens,base,node,handle,edge}.css`, `examples/shared/**`, `examples/style/**`,
  `tests/e2e/theme.spec.ts`. **Umfang:** ca. 400 Zeilen.
- **Stand:** umgesetzt in PR #3

### P4 – Renderer und `createFlow`
- **Ziel:** Ein Flow wird aus Optionen gerendert, folgt dem Store, ist per API änderbar und erweiterbar.
- **Inhalt:** `src/flow.ts`, `src/context.ts` (alle Punkte aus 1.8), `src/registry.ts` (Default-Node: Titel aus
  `data.label` per `textContent`, Handles links/rechts), `src/render/{dom,nodeLayer,handles,measure,edgeLayer,
  background,overlay}.ts` (Edge-Typen bezier/straight/step/smoothstep über Geometrie; `path`-Computed im Store
  ergänzt), `src/interaction/pointer.ts` (FL-20, Klassifizierung + Gestenregister, noch ohne Gesten),
  Stubs `src/interaction/{panzoom,drag,select,keyboard,connect}.ts`, Anwenden von `edgeDecorators` und
  `handleDecorators`, `setReadonly`, Plugin-Installation, `destroy()` räumt
  Effects/Listener/Observer ab, `toJSON/fromJSON` an der Instanz, `examples/basic/index.html` mit 5 Nodes
  (einer mit `<input>` und `<select>`), Edges aller vier Typen, Theme-Umschalter.
- **Nicht:** Pan/Zoom-Gesten, Drag, Selektion per Klick, Verbinden, Labels/Marker.
- **Akzeptanz:** Unit (happy-dom): Render-Lebenszyklus (`render` einmal, `update` bei `data`), kein
  `innerHTML` im Core (Test grept `src/` außer Tests); E2E `tests/e2e/render.spec.ts`: Nodes an richtiger
  Position, Edge-Pfad endet an Handle-Mitte (±1 px) auch bei Zoom 0.5/2 (über `setViewport`),
  `updateNode` verschiebt Node und Edge, `removeNodes` entfernt angrenzende Edges, Größenänderung eines Nodes
  (Text wächst) zieht Edges nach, `destroy()` hinterlässt leeren Container, Plugin `install`/Cleanup wird
  aufgerufen.
- **Dateien:** `src/flow.ts`, `src/context.ts`, `src/registry.ts`, `src/render/**`, `src/interaction/**`,
  `src/store/store.ts` (nur `path`-Computed), `src/index.ts`, `examples/basic/**`, `tests/e2e/render.spec.ts`.
- **Umfang:** ca. 1.400 Zeilen.
- **Stand:** umgesetzt in PR #5

### P5 – Pan, Zoom, Pinch, Fit View
- **Inhalt:** `src/interaction/panzoom.ts`: Pan per Pane-Drag (Geste über `ctx.gestures`, niedrigste Priorität),
  Wheel-Zoom um Cursor, `ctrlKey`-Wheel = Trackpad-Pinch, Touch-Pinch (zwei Pointer, Mittelpunkt pannt),
  Wheel ohne Modifier optional als Pan (`panOnScroll`-Option), `.nopan/.nowheel`, `minZoom/maxZoom`,
  `fitView` (Option beim Start und API), `zoomIn/zoomOut/zoomTo`, `setViewport({duration})` mit rAF-Animation,
  `viewportchange`/`viewportchangeend`; Demo `examples/basic` unverändert nutzbar.
- **Nicht:** Controls-UI (P11).
- **Akzeptanz:** E2E `tests/e2e/panzoom.spec.ts`: Pane-Drag verschiebt um Δ; Wheel-Zoom hält Flow-Punkt unter
  Cursor (±1 px); Clamp; Wheel über `.nowheel`-Element scrollt dieses; Drag auf `.nopan` pannt nicht;
  Pinch mit zwei Touch-Pointern (CDP `Input.dispatchTouchEvent`) zoomt; `fitView` umschließt alle Nodes.
- **Dateien:** `src/interaction/panzoom.ts` (+ Test), `src/css/base.css` (Cursor-Zustände), `tests/e2e/panzoom.spec.ts`.
- **Umfang:** ca. 600 Zeilen.
- **Stand:** umgesetzt in PR #7

### P6 – Node-Drag, Selektion, Löschen
- **Inhalt:** `drag.ts` (Threshold 3 px, Δ/zoom, Multi-Drag aller selektierten Nodes in `batch`, `snapToGrid` als
  erster `dragModifier`, transiente/finale ChangeSets, `nodedrag*`-Events, `draggable:false`, `is-dragging`),
  `select.ts` (Klick, Shift/Cmd/Ctrl-Toggle, Klick ins Leere = Clear, Edge-Klick über `.flowit-edge-hit`,
  `selectionchange`, `nodeclick`/`edgeclick`/`paneclick`/`nodedblclick`, `contextmenu`-Event),
  `keyboard.ts` (`ctx.keymap`, Delete/Backspace löscht Selektion außer `deletable:false`, Escape = Clear;
  nicht bei Fokus in Inputs).
- **Nicht:** Box-Select, Helper Lines, Pfeiltasten (P9).
- **Akzeptanz:** E2E `tests/e2e/drag-select.spec.ts`: Drag bewegt Node und Edge mit; Klick < 3 px = kein Drag;
  Drag aus `<input>` oder `.nodrag` bewegt nicht; Multi-Drag; Snap rastet ein; genau ein nicht-transientes
  ChangeSet pro Drag; Toggle-Selektion; Delete entfernt Nodes + Edges, Tippen von „Backspace“ im Input löscht
  nichts; Selektion sichtbar (`is-selected`). Unit: Modifier-Kette.
- **Dateien:** `src/interaction/{drag,select,keyboard}.ts` (+ Tests), `tests/e2e/drag-select.spec.ts`.
- **Umfang:** ca. 900 Zeilen.
Stand: umgesetzt in PR #8

### P7 – Verbinden
- **Inhalt:** `connect.ts`: Drag von Handle (beide Richtungen, Ziel-Handle-Drag startet rückwärts),
  Connection-Line im Overlay (`render/overlay.ts`, Pfad gemäß `defaultEdgeType`), Trefferfindung per
  `elementFromPoint` + Fangradius (`connectionRadius`, Default 20 px, nächster Handle), Validierung:
  Richtung, `connectable`, `maxConnections` (Ersetzen bei Max 1 als Option `replaceOnMax`),
  Duplikate, `ctx.connectionValidators`, `options.isValidConnection`; `is-valid`/`is-invalid` am Ziel-Handle;
  `connectstart`/`connect`/`connectend`; Edge per Change. Touch-tauglich. CSS `src/css/connect.css`.
- **Nicht:** Edge-Reconnect (Stufe 3), Pin-Typen (P8).
- **Akzeptanz:** E2E `tests/e2e/connect.spec.ts`: Source→Target legt Edge an; Drop daneben (innerhalb Radius)
  trifft; Drop ins Leere legt nichts an; `isValidConnection` false verhindert; Max-Connections; keine Duplikate;
  Connection-Line folgt dem Pointer und verschwindet danach; per Touch.
Stand: umgesetzt in PR #9
- **Dateien:** `src/interaction/connect.ts`, `src/render/overlay.ts` (+ Tests), `src/css/connect.css`,
  `tests/e2e/connect.spec.ts`. **Umfang:** ca. 700 Zeilen.

### P8 – Blueprint-Modus
- **Inhalt:** nach 1.9: `src/blueprint/{pinTypes,compat,node,index}.ts`, `src/css/blueprint.css`,
  Exporte in `src/index.ts` (`blueprint`, `definePinType`), Demo `examples/blueprint/index.html`
  (Event → Branch → Print, Mathe-Nodes mit int/float/bool/string, ein Node mit Inline-Feldern, Konvertierung
  int→float, Legende der Pin-Typen).
- **Nicht:** Ausführungs-Engine (Stufe 4), Reroute-Nodes, Kommentar-Boxen (Ausblick).
- **Akzeptanz:** Unit `compat.test.ts`: Matrix aller Regeln inkl. `any`, `accepts`, Exec↔Daten verboten,
  Daten-Zyklus erkannt, Exec-Zyklus erlaubt, Kardinalitäts-Defaults; E2E `tests/e2e/blueprint.spec.ts`:
  kompatible Pins hervorgehoben/inkompatible abgeblendet beim Ziehen, ungültige Verbindung abgelehnt mit
  `reason`, Ersetzen am belegten Daten-Eingang, Edge-Farbe = Quell-Pin, Inline-Feld verschwindet bei
  Verbindung, Screenshot Light/Dark.
- **Dateien:** `src/blueprint/**`, `src/css/blueprint.css`, `src/index.ts`, `examples/blueprint/**`,
  `tests/e2e/blueprint.spec.ts`. **Umfang:** ca. 1.200 Zeilen.
- **Stand:** umgesetzt in PR #14 (Export über `src/plugins/blueprint/index.ts` statt `src/index.ts`, damit das Core-Budget unberührt bleibt).

### P9 – Barrierefreiheit, Tastatur, Stress-Demo
- **Inhalt:** `src/a11y/live.ts` (`ctx.announce`), Nodes fokussierbar mit `aria-label` (Option
  `nodeAriaLabel(node)`), Pfeiltasten verschieben (1 px bzw. Grid, Shift = 10×) als ein ChangeSet je Taste,
  Tab-Reihenfolge, Enter/Space selektiert, Ansagen bei Connect/Delete/Move, `src/css/a11y.css`
  (`:focus-visible`), `prefers-reduced-motion` für Animationen; `examples/stress/index.html`
  (Parameter `?nodes=2000&edges=2000`, FPS-Anzeige).
- **Nicht:** Culling (Stufe 3).
- **Akzeptanz:** E2E `tests/e2e/a11y.spec.ts`: Tab erreicht Node, Pfeiltaste bewegt, Live-Region-Text,
  Delete per Tastatur; `tests/e2e/perf.spec.ts`: 2.000 Nodes rendern < 2 s, Pan von 60 Frames ohne
  Long Task > 50 ms, Drag eines Nodes bei 500 Nodes/1.000 Edges ändert nur dessen Edges (Mutation-Zähler).
- **Dateien:** `src/a11y/**`, `src/interaction/keyboard.ts`, `src/css/a11y.css`, `examples/stress/**`,
  `tests/e2e/{a11y,perf}.spec.ts`. **Umfang:** ca. 600 Zeilen.
- Stand: umgesetzt in PR #15

### P10 – Edge-Labels, Marker, Edge-Types
- **Inhalt:** HTML-Labels in `.flowit-edge-labels` am Labelpunkt (per `textContent`), `markerEnd`
  (`arrow`, `arrow-closed`, Farbe folgt Edge), `animated` (CSS-Dash, `prefers-reduced-motion`),
  eigene Edge-Types über `edgeTypes`; Demo `examples/edges/index.html`.
- **Akzeptanz:** E2E `tests/e2e/edges.spec.ts`: Label sitzt am Mittelpunkt und folgt beim Verschieben
  (über API), Marker vorhanden, eigener Edge-Type rendert, Decorator-Klasse gesetzt.
- **Dateien:** `src/render/edgeLayer.ts`, `src/css/edge.css`, `src/index.ts`, `examples/edges/**`,
  `tests/e2e/edges.spec.ts`. **Umfang:** ca. 500 Zeilen.
- Stand: umgesetzt in PR #6

### P11 – Plugins Controls + MiniMap
- **Stand:** umgesetzt in PR #10
- **Inhalt:** `src/plugins/controls/` (Zoom +/−, Fit View, Lock = `readonly`; Tabler-Button-Optik über Tokens,
  Icons als inline-SVG per DOM-API, Position per Option), `src/plugins/minimap/` (eigenes SVG in `ctx.layers.ui`,
  Rechtecke je Node, Viewport-Rechteck, Klick/Drag verschiebt Viewport, Pin-/Node-Farbe per Callback);
  Demo `examples/comfort-view/index.html`.
- **Akzeptanz:** E2E `tests/e2e/controls-minimap.spec.ts`: Buttons ändern Zoom, Lock verhindert Drag,
  MiniMap-Klick zentriert, MiniMap folgt Node-Drag.
- **Dateien:** `src/plugins/{controls,minimap}/**`, `examples/comfort-view/**`, Spec. **Umfang:** ca. 700 Zeilen.

### P12 – Plugins Box-Select + Helper Lines
- **Stand:** umgesetzt in PR #12
- **Inhalt:** `src/plugins/box-select/` (Shift+Drag im Leeren über `ctx.gestures` mit höherer Priorität als Pan;
  Option `mode: 'partial' | 'full'`; Selektionsbox im Overlay), `src/plugins/helper-lines/` (DragModifier:
  Kanten/Mitten anderer Nodes in Toleranz, Linien im Overlay, Einrasten); Demo `examples/comfort-edit/index.html`.
- **Akzeptanz:** E2E `tests/e2e/box-helper.spec.ts`: Box wählt Nodes (partial/full), Shift+Klick weiterhin Toggle,
  Pan ohne Shift unverändert; Helper-Line erscheint und Node rastet ein. Unit: Ausrichtungs-Berechnung.
- **Dateien:** `src/plugins/{box-select,helper-lines}/**`, `examples/comfort-edit/**`, Spec. **Umfang:** ca. 700 Zeilen.

### P13 – Plugins Node-Toolbar + Node-Resizer
- **Stand:** umgesetzt in PR #11
- **Inhalt:** `src/plugins/node-toolbar/` (Overlay über selektiertem Node in `ui`-Layer, Position aus
  `flowToScreen`, Inhalt per Render-Callback mit Element), `src/plugins/node-resizer/` (Ecken-/Kanten-Griffe,
  min/max, schreibt `width/height` als `node.update`, Node-Element bekommt feste Größe);
  Demo `examples/comfort-node/index.html`.
- **Akzeptanz:** E2E `tests/e2e/toolbar-resizer.spec.ts`: Toolbar folgt Node bei Pan/Zoom/Drag, verschwindet
  bei Deselect; Resize respektiert min/max, Edges folgen, ein ChangeSet je Resize.
- **Dateien:** `src/plugins/{node-toolbar,node-resizer}/**`, `examples/comfort-node/**`, Spec.
  **Umfang:** ca. 700 Zeilen.

### P14 – Plugins Copy/Paste + Kontextmenü
- **Inhalt:** `src/plugins/clipboard/` (Cmd/Ctrl+C/X/V/D über `ctx.keymap`, Selektion inkl. interner Edges als
  FlowJSON-Fragment, `navigator.clipboard` mit In-Memory-Fallback, neue IDs, Offset bzw. an Pointer-Position),
  `src/plugins/context-menu/` (auf `contextmenu`-Event, Menü als Tabler-`dropdown-menu`-Markup per DOM-API,
  Einträge je Ziel per Callback, Tastatur und Escape); Demo `examples/comfort-menu/index.html`.
- **Akzeptanz:** E2E `tests/e2e/clipboard-menu.spec.ts`: Kopieren/Einfügen erzeugt neue IDs und Edges zwischen
  kopierten Nodes, Duplizieren, Einfügen aus fremdem Text wird ignoriert; Menü öffnet an Position, Eintrag
  führt Aktion aus, schließt bei Escape/Klick außen.
- **Dateien:** `src/plugins/{clipboard,context-menu}/**`, `examples/comfort-menu/**`, Spec. **Umfang:** ca. 700 Zeilen.
- Stand: umgesetzt in PR #13

### P15 – Web Component `<flowit-editor>`
- **Stand:** umgesetzt in PR #16.
- **Inhalt:** `src/wc/flowit-editor.ts` (light DOM; Startdaten aus Kind `<script type="application/json">`
  oder Property `value`; Attribute `min-zoom`, `max-zoom`, `snap-grid`, `background`, `readonly`, `fit-view`,
  `blueprint` (Pin-Typen aus JSON-Kind `<script type="application/json" data-pin-types>`), `name` → verstecktes
  `<input>` mit aktuellem JSON für Formulare; Properties `flow`, `nodeTypes`; Events `flowit:<name>`;
  Aufräumen in `disconnectedCallback`), Registrierung `customElements.define` beim Laden der IIFE bzw. per
  `defineFlowitEditor()` im ESM, `src/css/wc.css`; Demo `examples/web-component/index.html` (reines HTML,
  Formular-Submit zeigt JSON).
- **Akzeptanz:** E2E `tests/e2e/web-component.spec.ts`: rendert aus eingebettetem JSON, Attributänderung wirkt,
  Events kommen an, Formular sendet aktuelles JSON, Entfernen aus dem DOM räumt auf, Tabler-Styles greifen
  (berechnete Farbe = Tabler-Variable).
- **Dateien:** `src/wc/**`, `src/css/wc.css`, `src/index.ts`, `src/iife.ts`, `examples/web-component/**`, Spec.
  **Umfang:** ca. 500 Zeilen.

### P16 – Doku, Demo-Übersicht, Release-Vorbereitung
- **Stand:** umgesetzt in PR #18
- **Inhalt:** `README.md` (Einbindung per `<link>/<script>` und ESM, Schnellstart), `docs/api.md` (aus 1.3,
  Events, Changes), `docs/theming.md` (Tokens, Tabler, ohne Tabler, Dark), `docs/blueprint.md`,
  `docs/plugins.md` (eigenes Plugin schreiben, Erweiterungspunkte), `docs/security.md` (XSS-Hinweis für
  Render-Funktionen, CSP), Abschnitt „Einbindung in Go/templ-Apps“ (Assets ausliefern wie tabler-templ:
  CDN oder eigene Kopie, Web Component mit JSON aus templ), `examples/index.html` (Übersicht aller Demos),
  `examples/full/index.html` (alle Plugins zusammen), `CHANGELOG.md`, `package.json`-Metadaten für Publish.
- **Akzeptanz:** `tests/e2e/examples.spec.ts` öffnet jede Demo der Übersicht ohne Konsolenfehler in Light und
  Dark; alle Code-Beispiele der Doku sind als Demo-Seite oder Test abgedeckt; Größenbudgets eingehalten.
- **Dateien:** `README.md`, `docs/*.md` (außer `fachkonzept.md`, `plan.md`), `examples/index.html`,
  `examples/full/**`, `CHANGELOG.md`, `package.json`, Spec. **Umfang:** ca. 900 Zeilen.

### P17 – Plugin history
- **Ziel:** Undo/Redo als Plugin auf Basis der Changes (`invertChange`, `origin: 'history'`), ohne Core-Änderung
  (vorgezogen aus dem Ausblick, Entscheidung Teamlead 10.12.2026).
- **Inhalt:** `src/plugins/history/` (`stack.ts` DOM-frei, `index.ts`). Nimmt nicht-transiente ChangeSets mit
  `origin` `user`/`api` auf; `history` und `remote` werden nicht aufgezeichnet, `fromJSON` leert den Stapel.
  Undo = invertiertes ChangeSet in einem Schritt, Redo. Mod+Z, Mod+Shift+Z, Mod+Y über `ctx.keymap`. Optionen
  `maxSize` (100), `mergeMs` (500; fasst schnelle `data`-Änderungen desselben Nodes zusammen), `onChange`.
  API `canUndo/canRedo/undo/redo/clear/subscribe`. Demo `examples/history/` (Undo/Redo-Buttons).
- **Akzeptanz:** Drag, Resize, Connect mit `replaceOnMax`, Löschen mit Kaskade und Paste je ein Schritt;
  Unit-Tests am Plugin, E2E `tests/e2e/history.spec.ts`.
- **Dateien:** `src/plugins/history/**`, `examples/history/**`, Spec.
- **Stand:** umgesetzt in PR #17.

### P18 – Performance
- **Inhalt:** Pan/Zoom bei 2.000 Nodes ohne Style-Neuberechnung des ganzen Baums (Tabler-Selektoren
  `[style*=…]`): Viewport-Transform per WAAPI (`render/background.ts`), `is-panning`, `is-connecting`,
  `is-bp-*` und `--flowit-bp-line` am Overlay statt am Root. Perf-Specs mit und ohne Tabler, Wheel-Zoom, Hover, Drag.
- **Akzeptanz:** Pan und Wheel-Zoom 2.000/2.000 ohne Long Task über 50 ms (`perf.spec.ts`).
- **Dateien:** `src/render/background.ts`, `src/interaction/panzoom.ts`, `connect.ts`, `src/blueprint/index.ts`,
  CSS (`base`, `connect`, `blueprint`, `node-resizer`), `tests/e2e/*`, `docs/performance.md`.
- **Stand:** umgesetzt in PR #19. Befund, Zahlen und Faustregel: [performance.md](performance.md).

### P20 – Web Component: Plugins, Höhe, Sprache, Aufbau nach dem Parsen
- **Ziel:** `<flowit-editor>` für das tabler-templ-Paket `flowit` tauglich machen (CSP-fest, ohne JavaScript konfigurierbar).
- **Inhalt:** Aufbau erst nach `DOMContentLoaded`; Attribute `plugins` (+ `data-plugin-options`), `height`
  (CSSOM), `replace-on-max`; Plugin `context-menu` mit eingebauten Standard-Einträgen; UI-Texte en/de (FL-29, FL-30,
  `src/i18n.ts`); natives `change`-Event; Lizenz-Banner in `dist/`; Doku (`api.md`, `templ.md`), CHANGELOG 0.1.0.
- **Akzeptanz:** `tests/e2e/web-component.spec.ts` (Plugins, Höhe, Sprache, `change`, Script im Head ohne `defer`,
  strikte CSP mit Style-Nonce); Größenbudget (Core 24 kB).
- **Dateien:** `src/wc/**`, `src/i18n.ts`, Texte in Core und Plugins, `scripts/build.mjs`, `scripts/size.mjs`, Docs, Spec.
- **Stand:** umgesetzt in PR #21.

### P21 – Web Component mit `defer`, fitView-Rand (0.1.1)
- **Ziel:** `<flowit-editor>` baut sich in allen Ladevarianten nach dem Setzen von `window.Flowit` auf; fitView lässt Platz für Controls.
- **Stand:** umgesetzt in PR #22

### Ausblick (Stufe 3/4, nicht geplant)
Culling, LOD, Reroute-Nodes und Kommentar-Rahmen sind in Etappe 2 eingeplant ([plan-etappe2.md](plan-etappe2.md)); Edge-Reconnect, Subflows und Auto-Layout skizziert dort Kap. 5. Etappe 3 (Reconnect, Export, orthogonales Routing, Subflows, Ausführung) plant [plan-etappe3.md](plan-etappe3.md).

- Undo/Redo auf Basis der Changes (`invertChange`, `origin: 'history'`)
- Auto-Layout (elkjs/dagre) als optionales Plugin-Paket
- Subflows/Gruppen (`parentId`), Collapse
- Viewport-Culling mit Spatial Index
- Edge-Reconnect, Edge-Routing orthogonal
- Persistenz-Helfer (Autosave debounced), Schema-Migrationen
- Export SVG/PNG
- Blueprint: Reroute-Nodes, Kommentar-Boxen, Ausführungs-Engine (Dataflow/Controlflow, Status je Node)
- Yjs-Store-Backend, Awareness
- Plugin-Lifecycle-Hooks erweitert, AI-Assist (Prompt → FlowJSON)

---

## 4. Teststrategie

| Befehl | Inhalt | Wann |
|---|---|---|
| `npm run build` | esbuild (ESM, IIFE, CSS) + `tsc` (d.ts) | CI und lokal |
| `npm run dev` | Build-Watch + Vite auf `0.0.0.0:${FLOWIT_PORT:-5317}`, Demos unter `http://dolphin:<port>/examples/` | lokal |
| `npm run lint` | `biome check .` | in `check` |
| `npm run typecheck` | `tsc --noEmit` | in `check` |
| `npm test` | `vitest run` (Geometrie, Store, Changes, Kompatibilität, DOM-Einheiten mit happy-dom) | in `check` |
| `npm run size` | gzip-Budgets (FL-24) nach Build | in `check` |
| `npm run check` | `build` + `lint` + `typecheck` + `test` + `size` | vor jedem PR |
| `npm run e2e` | `build` + `playwright test` (Chromium, Demos als Ziel, CDN lokal umgeleitet) | vor jedem PR |

- Pure Logik (Geometrie, Store, Changes, Kompatibilität) per Unit-Test; alles mit Pointer, Layout und Messung per
  Playwright gegen die Demo-Seiten.
- Screenshots (`toHaveScreenshot`) nur für Stil-Seite und Blueprint-Demo, Light und Dark.
- Echte Geräte (iPad, Safari, Firefox) manuell vor einem Release.

---

## 5. Offene Fragen an den Benutzer

| # | Frage | Empfehlung |
|---|---|---|
| 1 | Lizenz und Öffentlichkeit: privat bleiben oder öffentlich als Open Source? | MIT, öffentlich ab dem MVP-Release (P1–P7); Wettbewerber sind durchweg MIT, und jsDelivr/npm funktionieren nur öffentlich. |
| 2 | npm-Name und Publish? | `@mind-vm/flowit` auf npm (der Name `flowit` ist vermutlich belegt); bis dahin `dist/` als GitHub-Release-Asset. |
| 3 | Soll tabler-templ ein Paket `flowit` bekommen (Assets wie `assets.Head()`, templ-Komponente für `<flowit-editor>`)? | Ja, nach P15/P16 als eigener PR in tabler-templ. |
| 4 | Undo/Redo vorziehen (eigentlich Stufe 3)? | Ja, direkt nach P16 als P17 – die Changes tragen `prev` bereits, Aufwand gering, Nutzer erwarten es. |
| 5 | Browser-Abdeckung: reicht Chromium in Playwright plus manueller iPad/Safari-Test vor Releases? | Ja; WebKit/Firefox in Playwright erst, wenn Fehlerberichte das nahelegen. |
