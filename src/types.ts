/**
 * Flowit – Typvertrag.
 *
 * Diese Datei ist der gemeinsame Vertrag aller Module, Plugins und Folge-PRs (plan.md 1.3 bis 1.9).
 * Sie enthaelt ausschliesslich Typen (kein Laufzeitcode) und darf nur additiv geaendert werden.
 *
 * Gliederung:
 *   1. Grundtypen und Datenmodell (FlowNode, FlowEdge, FlowJSON)
 *   2. Changes (Dokumentaenderungen, 1.5)
 *   3. Events (1.6)
 *   4. Node-/Edge-Typen und Render-Kontext (1.3, FL-18)
 *   5. Optionen und Flow-Instanz (1.3)
 *   6. Store-Zustand (1.4)
 *   7. Plugin-API und FlowContext mit Erweiterungspunkten (1.8, FL-16)
 *   8. Blueprint (1.9, FL-21)
 *
 * Etappe 2 (plan-etappe2.md, FL-31..FL-43) ergaenzt additiv: Culling-/Index-Vertraege, `ensureVisible`,
 * `connectend`-Felder, Events `edgedblclick`/`rendered`, `dragExpanders`, Blueprint-Palette und Reroute.
 *
 * Etappe 3 (plan-etappe3.md, FL-61..FL-73, P38) ergaenzt additiv: Endpunkte in `EdgePatch` (Reconnect als
 * `edge.update`), `FlowEdge.reconnectable`, Events `reconnect*`/`subflow*`, `RoutingContext` fuer
 * `EdgeType.path`, `NodeType.exportSVG` mit `SvgExportApi`, `EdgeState.ends`, `ctx.routing`.
 */

import type { ReadonlySignal, Signal } from '@preact/signals-core';
import type { RunMessage } from './engine/protocol.ts';
import type { FlowLayoutOptions, FlowLayoutResult } from './layout/layered.ts';

// ---------------------------------------------------------------------------
// 1. Grundtypen und Datenmodell
// ---------------------------------------------------------------------------

/** Punkt oder Vektor. Je nach Kontext in Flow- oder Screen-Koordinaten. */
export type XY = { x: number; y: number };

/** Groesse in Flow-Koordinaten (Pixel bei Zoom 1). */
export type Size = { width: number; height: number };

/** Sichtbarer Ausschnitt: Verschiebung `x`/`y` in Screen-Pixeln, `zoom` als Faktor. */
export type Viewport = { x: number; y: number; zoom: number };

/** Seite eines Nodes, an der ein Handle sitzt. */
export type Side = 'top' | 'right' | 'bottom' | 'left';

/** Rechteck in Flow-Koordinaten (Ursprung links oben). */
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Layout-Hinweise eines Nodes (P33, FL-46), im FlowJSON gespeichert und vom Auto-Layout (Plugin `layout`, Builder)
 * gelesen. Alle Felder optional. Der Parent ist die Quelle der ersten eingehenden Edge (Blueprint: bevorzugt Exec).
 */
export interface NodeLayoutHints {
  /** Ebene: `'first'` (erste), `'last'` (letzte) oder eine feste Ebenennummer (ab 0). */
  rank?: 'first' | 'last' | number;
  /** Relativ zum Parent: `'before'`/`'after'` = Ebene davor/danach, `'below'` = gleiche Ebene direkt unter dem Parent. */
  place?: 'before' | 'after' | 'below';
  /** Gleiche Ebene wie der Node mit dieser ID. */
  sameRank?: string;
  /** `true`: Position bleibt, andere Nodes werden darum herum gelegt. */
  fixed?: boolean;
  /** Reihenfolge innerhalb der Ebene (0 = zuerst). */
  order?: number;
}

/**
 * Ein Node im Dokument. Serialisierbar (JSON); `width`/`height` sind gemessene Werte,
 * `selected` ist lokaler Editor-State (FL-15) und wird beim Serialisieren nicht benoetigt.
 */
export interface FlowNode<T = unknown> {
  /** Eindeutige ID innerhalb des Flows. */
  id: string;
  /** Schluessel in der Node-Type-Registry (`nodeTypes`), z. B. `'default'` oder `'blueprint'`. */
  type: string;
  /** Position der linken oberen Ecke in Flow-Koordinaten. */
  position: XY;
  /** Beliebige, JSON-serialisierbare Nutzdaten. Wird von `node.update` vollstaendig ersetzt. */
  data: T;
  /** Gemessene Breite (nicht pflichtig). Plugins wie der Resizer duerfen sie setzen. */
  width?: number;
  /** Gemessene Hoehe (nicht pflichtig). */
  height?: number;
  /** Selektionszustand (lokaler State, siehe `Flow.getSelection`). */
  selected?: boolean;
  /** `false` verbietet das Verschieben. Default: `true`. */
  draggable?: boolean;
  /** `false` verbietet das Loeschen. Default: `true`. */
  deletable?: boolean;
  /** `false` verbietet das Verbinden ueber Handles dieses Nodes. Default: `true`. */
  connectable?: boolean;
  /**
   * Zugehoerigkeit zu einem Kommentar-Rahmen (`comment`-Node, FL-95): das Auto-Layout ordnet den Node in diesem
   * Rahmen an, der Rahmen nimmt ihn beim Ziehen mit. Positionen bleiben absolut. Andere Eltern: reserviert (Gruppen).
   */
  parentId?: string;
  /**
   * Ansicht, nicht Semantik (FL-106): der Node wird nicht gerendert, seine Edges auch nicht; er zaehlt nicht fuer
   * `fitView`, Box-Select, MiniMap, Tab-Reihenfolge, Hit-Test und Helper Lines. Engines fuehren ihn aus.
   */
  hidden?: boolean;
  /**
   * `'parent'` (FL-105): beim Ziehen im Rahmen `parentId` bleiben (Plugin `comment`). Ohne `parentId` wirkungslos.
   */
  extent?: 'parent';
  /** Stapelreihenfolge; hoeher liegt oben. */
  zIndex?: number;
  /** Layout-Hinweise fuer das Auto-Layout (P33). */
  layout?: NodeLayoutHints;
}

/** Beschreibung eines Handles (Anschlusspunkt) eines Node-Typs. */
export interface HandleDef {
  /** ID, eindeutig innerhalb des Nodes. Edges referenzieren sie als `sourceHandle`/`targetHandle`. */
  id: string;
  /** `source` = Ausgang, `target` = Eingang. Verbunden wird immer source nach target. */
  kind: 'source' | 'target';
  /** Seite, an der das Handle automatisch platziert wird. */
  side: Side;
  /** Blueprint: Pin-Typ-ID. `'exec'` ist reserviert fuer Ausfuehrungs-Pins. */
  dataType?: string;
  /** Beschriftung (Blueprint-Pins, Tooltips). */
  label?: string;
  /**
   * Laengerer Text fuer Tooltip und Screenreader (FL-93): wird `title` (statt `label`) und `aria-description` des
   * Handles. `label` bleibt die sichtbare Beschriftung.
   */
  description?: string;
  /** Maximale Anzahl Verbindungen. Blueprint hat Defaults je Pin-Art (siehe `BlueprintOptions`). */
  maxConnections?: number;
}

/** Verbindung zwischen zwei Handles im Dokument. */
export interface FlowEdge<T = unknown> {
  /** Eindeutige ID innerhalb des Flows. */
  id: string;
  /** ID des Quell-Nodes. */
  source: string;
  /** ID des Quell-Handles (kind `source`). */
  sourceHandle: string;
  /** ID des Ziel-Nodes. */
  target: string;
  /** ID des Ziel-Handles (kind `target`). */
  targetHandle: string;
  /** Pfadart oder Name eines eigenen Edge-Types (`edgeTypes`). Default: `FlowOptions.defaultEdgeType`. */
  type?: 'bezier' | 'straight' | 'step' | 'smoothstep' | (string & {});
  /** Text am Labelpunkt der Kante (P10). */
  label?: string;
  /** Animierte Strichlinie (P10). */
  animated?: boolean;
  /** Selektionszustand (lokaler State). */
  selected?: boolean;
  /** Pfeilspitze am Ende (P10). Default: `'none'`. */
  markerEnd?: 'arrow' | 'arrow-closed' | 'none';
  /** Beliebige Nutzdaten, JSON-serialisierbar. */
  data?: T;
  /**
   * `false` verbietet das Umhaengen der Enden per Bedienung (Reconnect-Griffe und Tastatur, FL-62). Default: `true`.
   * `edge.update` per API ist davon nicht betroffen.
   */
  reconnectable?: boolean;
  /** Ansicht (FL-106): nicht gezeichnet, nicht klickbar. Edges an verborgenen Nodes sind ohnehin verborgen. */
  hidden?: boolean;
}

/** Serialisiertes Dokument inklusive Viewport (`toJSON`/`fromJSON`). */
export interface FlowJSON {
  /** Schema-Version. Aktuell immer `1`; `fromJSON` lehnt andere Werte ab. */
  version: 1;
  nodes: FlowNode[];
  edges: FlowEdge[];
  viewport: Viewport;
}

/** Eine (moegliche) Verbindung zwischen zwei Handles, noch ohne Edge-ID. */
export interface Connection {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

/** Optionen fuer `fitView` und `fitViewport`. */
export interface FitViewOptions {
  /** Rand um die Nodes als Anteil der Viewport-Groesse (React-Flow-artig). Default: 10 %, mindestens 64 px (hoechstens 25 %), damit Controls in den Ecken frei bleiben. */
  padding?: number;
  /** Untergrenze des berechneten Zooms. Default: `FlowOptions.minZoom`. */
  minZoom?: number;
  /** Obergrenze des berechneten Zooms. Default: `FlowOptions.maxZoom`. */
  maxZoom?: number;
  /** Animationsdauer in ms; `0`/fehlend = sofort. */
  duration?: number;
  /** Nur diese Nodes beruecksichtigen; fehlend = alle. */
  nodes?: string[];
}

// ---------------------------------------------------------------------------
// 2. Changes (plan 1.5)
// ---------------------------------------------------------------------------

/** Urheber einer Aenderung: Nutzer-Interaktion, API-Aufruf, Remote (Yjs) oder History (Undo). */
export type ChangeOrigin = 'user' | 'api' | 'remote' | 'history';

/** Aenderbare Felder eines Nodes (`node.update`). `data` ersetzt vollstaendig (kein Deep-Merge). */
export type NodePatch = Partial<
  Pick<
    FlowNode,
    | 'type'
    | 'position'
    | 'data'
    | 'width'
    | 'height'
    | 'zIndex'
    | 'draggable'
    | 'deletable'
    | 'connectable'
    | 'layout'
    | 'parentId'
    | 'hidden'
    | 'extent'
  >
>;

/**
 * Aenderbare Felder einer Edge (`edge.update`). Seit Etappe 3 (FL-61) auch die Endpunkte: Reconnect ist ein
 * `edge.update`, ID, `data`, Label und Laufzeitzustand (Auswahl, Status) bleiben erhalten, Undo ist ein Schritt.
 * Der Store prueft neue Endpunkte wie beim Verbinden (Node und Handle vorhanden, Richtung, keine Dublette,
 * Validatoren, `isValidConnection`, Blueprint-Pin-Typen); ein ungueltiges Update wird nicht angewendet.
 * Endpunkte lassen sich nicht zuruecksetzen: `source: undefined` usw. werden ignoriert.
 */
export type EdgePatch = Partial<
  Pick<
    FlowEdge,
    | 'type'
    | 'label'
    | 'animated'
    | 'markerEnd'
    | 'data'
    | 'reconnectable'
    | 'hidden'
    | 'source'
    | 'sourceHandle'
    | 'target'
    | 'targetHandle'
  >
>;

/**
 * Eine Aenderung am Dokument. JSON-serialisierbar; traegt den alten Wert (`prev`), damit
 * Undo (Stufe 3) und Yjs (Stufe 4) ohne Umbau aufsetzen koennen.
 * `node.remove` wird im selben `ChangeSet` von `edge.remove` fuer angrenzende Edges begleitet.
 */
export type FlowChange =
  | { type: 'node.add'; node: FlowNode }
  | { type: 'node.remove'; id: string; prev: FlowNode }
  | { type: 'node.update'; id: string; patch: NodePatch; prev: NodePatch }
  | { type: 'edge.add'; edge: FlowEdge }
  | { type: 'edge.remove'; id: string; prev: FlowEdge }
  | { type: 'edge.update'; id: string; patch: EdgePatch; prev: EdgePatch };

/**
 * Menge zusammengehoeriger Changes, die atomar angewendet wird.
 * `transient: true` waehrend eines Drags (jedes Frame); am Ende folgt ein Set mit `transient: false`
 * und dem Gesamt-Delta. Persistenz und History hoeren nur auf nicht-transiente Sets.
 */
export interface ChangeSet {
  changes: FlowChange[];
  origin: ChangeOrigin;
  transient: boolean;
}

// ---------------------------------------------------------------------------
// 3. Events (plan 1.6, FL-17)
// ---------------------------------------------------------------------------

/** Verweis auf ein Handle, z. B. beim Start einer Verbindung. */
export interface HandleRef {
  nodeId: string;
  handleId: string;
  kind: 'source' | 'target';
}

/**
 * Event-Map von `flow.on(name, cb)`. Namen klein und ohne Praefix;
 * die Web Component spiegelt sie als `CustomEvent('flowit:<name>', { detail, bubbles: true })`.
 */
export interface BeforeDeleteEvent {
  nodes: FlowNode[];
  edges: FlowEdge[];
  preventDefault(): void;
  /** Haengt eine asynchrone Bestaetigung an; `false` lehnt ab. */
  waitUntil(p: Promise<unknown>): void;
}

export interface FlowEventMap {
  /** Nach dem Anwenden jeder Dokumentaenderung. */
  changes: ChangeSet;
  /** Handle-Drag beginnt. */
  connectstart: HandleRef;
  /**
   * Handle-Drag endet; `connection` ist `null`, wenn nichts verbunden wurde.
   * Etappe 2 (FL-39, additiv): `from` ist der Start-Handle, `position` der Loslass-Punkt in Flow-Koordinaten,
   * `event` das Pointer-Event (`null` bei Abbruch). Eine Palette reagiert auf `connection === null` mit `from`.
   */
  connectend: {
    connection: Connection | null;
    from?: HandleRef;
    position?: XY;
    event?: PointerEvent | null;
  };
  /** Gueltige Verbindung, vor `edge.add`. */
  connect: Connection;
  nodeclick: { node: FlowNode; event: MouseEvent | PointerEvent };
  nodedblclick: { node: FlowNode; event: MouseEvent | PointerEvent };
  nodedragstart: { nodes: FlowNode[]; event: PointerEvent | KeyboardEvent };
  nodedrag: { nodes: FlowNode[]; event: PointerEvent | KeyboardEvent };
  nodedragstop: { nodes: FlowNode[]; event: PointerEvent | KeyboardEvent };
  edgeclick: { edge: FlowEdge; event: MouseEvent | PointerEvent };
  /** Klick ins Leere; `position` in Flow-Koordinaten. */
  paneclick: { position: XY; event: MouseEvent | PointerEvent };
  contextmenu: {
    target: 'node' | 'edge' | 'pane';
    /** ID des Nodes bzw. der Edge; bei `pane` nicht gesetzt. */
    id?: string;
    /** Position in Flow-Koordinaten. */
    position: XY;
    event: MouseEvent;
  };
  selectionchange: { nodes: string[]; edges: string[] };
  /** Doppelklick auf eine Edge (Etappe 2, FL-39); `position` in Flow-Koordinaten. */
  edgedblclick: { edge: FlowEdge; position: XY; event: MouseEvent };
  /** Zeiger betritt/verlaesst einen Node bzw. eine Edge (P35; Delegation am Root, nicht fuer Touch). */
  nodemouseenter: { id: string; event: PointerEvent };
  nodemouseleave: { id: string; event: PointerEvent };
  edgemouseenter: { id: string; event: PointerEvent };
  edgemouseleave: { id: string; event: PointerEvent };
  /**
   * Knopf „Schritt einfuegen“ an einer Edge (Plugin `edge-actions`, P69); `position` = Labelpunkt in Flow-Koordinaten.
   * Der Host legt den Node an (`flow.insertOnEdge`); im Blueprint-Modus oeffnet die Palette ihr Suchmenue selbst.
   */
  edgeinsert: { edge: FlowEdge; position: XY; event: MouseEvent | KeyboardEvent };
  /** Einzel-Events aus nicht-transienten `changes` (P35), je Change eines, nach `changes`. */
  nodeadd: { node: FlowNode; origin: ChangeOrigin };
  noderemove: { node: FlowNode; origin: ChangeOrigin };
  /** `fields` = geaenderte Schluessel von `patch`; `node` = Stand nach der Aenderung (falls noch vorhanden). */
  nodeupdate: {
    id: string;
    node?: FlowNode;
    patch: NodePatch;
    prev: NodePatch;
    fields: string[];
    origin: ChangeOrigin;
  };
  edgeadd: { edge: FlowEdge; origin: ChangeOrigin };
  edgeremove: { edge: FlowEdge; origin: ChangeOrigin };
  edgeupdate: {
    id: string;
    edge?: FlowEdge;
    patch: EdgePatch;
    prev: EdgePatch;
    fields: string[];
    origin: ChangeOrigin;
  };
  /**
   * Eine Verbindung wurde beim Loslassen abgelehnt (P35). `reason` ist lokalisiert, `code` stabil:
   * `node-missing`, `direction`, `self`, `not-connectable`, `exists`, `validator`, `validator-error`, `custom`, `max`.
   */
  connectreject: { connection: Connection; reason: string; code: string };
  /**
   * Vor dem Loeschen per Taste, Kontextmenue oder `flow.deleteSelection()` (P35). Nichts wird geloescht, bis alle
   * Antworten da sind. Ablehnen: `preventDefault()`, Rueckgabe `false`/`Promise<false>` oder `waitUntil(p)` mit `false`.
   */
  beforedelete: BeforeDeleteEvent;
  /** HTML5-Drop auf die Flaeche (P35); `position` in Flow-Koordinaten. */
  drop: { position: XY; dataTransfer: DataTransfer | null; event: DragEvent };
  panedblclick: { position: XY; event: MouseEvent };
  /**
   * Plugin `status` (P36): der Status eines Nodes oder einer Edge hat sich geaendert (`'idle'` = kein Status).
   * Kein Change, kein Undo-Eintrag. Nur bei geaendertem Status, nicht bei Fortschritt oder Meldung.
   */
  statuschange: { id: string; kind: 'node' | 'edge'; status: string; prev: string };
  /** Plugin `status` (P36): Klick auf die Meldung eines Nodes. */
  statusclick: { id: string; kind: 'node'; status: string; message?: string; event: MouseEvent };
  /**
   * Reconnect (FL-62): ein Ende einer bestehenden Edge wird gegriffen (Griff oder `R`/`Shift+R`). `end` ist das gezogene Ende.
   */
  reconnectstart: { edge: FlowEdge; end: 'source' | 'target' };
  /** Reconnect (FL-62): gueltiges neues Ende, vor dem `edge.update`. `prev`/`next` sind die Endpunkte. */
  reconnect: { edge: FlowEdge; prev: Connection; next: Connection };
  /**
   * Reconnect (FL-62): Ende der Geste. `result`: `'reconnected'` (umgehaengt), `'cancelled'` (Escape, ungueltig oder
   * `reconnectToEmpty: 'cancel'`), `'deleted'` (`reconnectToEmpty: 'delete'`), `'palette'` (Blueprint-Menue geoeffnet).
   */
  reconnectend: {
    edge: FlowEdge;
    end: 'source' | 'target';
    result: 'reconnected' | 'cancelled' | 'deleted' | 'palette';
  };
  /** Plugin `subflows` (FL-70, ab P42): ein Unter-Flow wurde geoeffnet; `path` = Flow-IDs von der Wurzel bis hier. */
  subflowenter: { flowId: string; path: string[] };
  /** Plugin `subflows` (FL-70, ab P42): ein Unter-Flow wurde verlassen; `path` = Pfad nach dem Verlassen. */
  subflowleave: { flowId: string; path: string[] };
  /**
   * Plugin `subflows` (P45a): ein Wechsel scheiterte (`save`/`resolve` warfen) oder ein Zyklus (`cycle`: die Flow-ID
   * steht schon im Pfad, beim Oeffnen abgelehnt, beim Anlegen eines Subflow-Nodes gewarnt). Zusaetzlich zu `onError`.
   */
  subflowerror: { code: 'save' | 'resolve' | 'cycle'; flowId: string; error?: unknown };
  /** Plugin `runner` (P43, in `FlowEventMap` ab P45a): jede gueltige Nachricht des Laufprotokolls (FL-71). */
  runmessage: RunMessage;
  /** Plugin `runner`: Laufzustand gewechselt; `runId` = aktueller bzw. letzter Lauf (vom Runner vor dem Start vergeben, P49). */
  runstatechange: {
    state: 'idle' | 'running' | 'paused';
    prev: 'idle' | 'running' | 'paused';
    runId: string | undefined;
  };
  /** Einmal, nach dem ersten `rendered` (P35). */
  ready: { mounted: number; total: number };
  /**
   * Die Mount-Warteschlange ist leer (Etappe 2, FL-39): ohne Culling einmal nach dem synchronen Aufbau
   * (per Microtask, Listener direkt nach `createFlow` sehen es), mit Culling (P23) nach dem gestueckelten
   * Erstaufbau. `mounted` = Nodes mit DOM, `total` = alle Nodes.
   */
  rendered: { mounted: number; total: number };
  /** Jedes Frame einer Viewport-Aenderung. */
  viewportchange: Viewport;
  /** Ende der Geste/Animation. */
  viewportchangeend: Viewport;
  /** Flow ist aufgebaut. */
  init: Flow;
  /** Flow wird abgebaut (vor dem Aufraeumen). */
  destroy: Flow;
}

// ---------------------------------------------------------------------------
// 4. Node-/Edge-Typen (plan 1.3, FL-18)
// ---------------------------------------------------------------------------

/** Kontext, den Node-Render-Funktionen erhalten. */
export interface NodeRenderContext<T = unknown> {
  /** Die Flow-Instanz. */
  flow: Flow;
  /** Handle-Element holen und selbst platzieren; sonst platziert der Core es automatisch an `side`. */
  handle(id: string): HTMLElement;
  /** Flacher Merge in `node.data`; erzeugt einen `node.update`-Change (Origin `user`). */
  setData(patch: Partial<T>): void;
}

/**
 * Definition eines Node-Typs. Daten gelangen nur per DOM-API (`textContent`, `append`) ins Element,
 * nie per `innerHTML` (FL-05).
 */
export interface NodeType<T = unknown> {
  /** Einmal beim Anlegen des Elements. */
  render(node: Readonly<FlowNode<T>>, el: HTMLElement, ctx: NodeRenderContext<T>): void;
  /** Bei `data`-Aenderung. Fehlt sie: Element leeren und `render` erneut aufrufen. */
  update?(node: Readonly<FlowNode<T>>, el: HTMLElement, ctx: NodeRenderContext<T>): void;
  /** Vor dem Entfernen des Elements (Listener/Observer aufraeumen). */
  destroy?(el: HTMLElement): void;
  /** Handles des Typs, statisch oder aus dem Node berechnet. */
  handles?: HandleDef[] | ((node: FlowNode<T>) => HandleDef[]);
  /** Zusaetzliche CSS-Klasse(n) am Node-Element. */
  className?: string;
  /**
   * CSS-Selektor (FL-108): Ziehen per Zeiger startet nur an passenden Elementen im Node (z. B. `'.my-head'`); der Rest
   * des Nodes waehlt aus, verschiebt aber nicht. Tastatur-Verschieben bleibt. Default: ganzer Node.
   */
  dragHandle?: string;
  /**
   * Vektor-Export (FL-64, Plugin `export` ab P40): eigenen Inhalt des Nodes als SVG zeichnen. Koordinaten relativ
   * zur linken oberen Ecke des Nodes (`api.rect`); der Export verschiebt das Ergebnis an die Node-Position.
   * Fehlt der Hook, zeichnet der Export ein Rechteck mit Titel. Kein `foreignObject`, kein `innerHTML`.
   */
  exportSVG?(node: Readonly<FlowNode<T>>, api: SvgExportApi): SVGElement;
}

/** Werte, die ein Attribut von `SvgExportApi.el` annimmt; `null`/`undefined`/`false` = Attribut weglassen. */
export type SvgAttrs = Record<string, string | number | boolean | null | undefined>;

/**
 * Hilfen fuer `NodeType.exportSVG` (FL-64). Elemente entstehen ueber `render/dom.ts` (SVG-Namespace, kein
 * `innerHTML`); Farben kommen als berechnete Token-Werte, damit das SVG ohne Stylesheet gleich aussieht.
 */
export interface SvgExportApi {
  /** SVG-Element im SVG-Namespace mit Attributen und Kindern (Text wird zu Textknoten). */
  el<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs?: SvgAttrs,
    ...children: (SVGElement | string | null | undefined | false)[]
  ): SVGElementTagNameMap[K];
  /** `<text>` an `x`/`y` (Grundlinie) mit Schrift und Farbe des Themes, sofern `attrs` nichts anderes setzt. */
  text(x: number, y: number, content: string, attrs?: SvgAttrs): SVGTextElement;
  /**
   * Berechneter Wert eines Tokens im exportierten Theme, z. B. `token('--flowit-node-bg')` -> `'#ffffff'`.
   * Unbekannte Tokens liefern `''`.
   */
  token(name: string): string;
  /** Rechteck des Nodes in Flow-Koordinaten (gemessen, sonst `width/height`, sonst Schaetzung). */
  readonly rect: Rect;
}

/** Eingabe der Pfadberechnung (Geometrie und Edge-Types). Koordinaten in Flow-Koordinaten. */
export interface EdgePathInput {
  sourceX: number;
  sourceY: number;
  /** Seite des Quell-Handles; bestimmt die Austrittsrichtung. */
  sourcePosition: Side;
  targetX: number;
  targetY: number;
  /** Seite des Ziel-Handles; bestimmt die Eintrittsrichtung. */
  targetPosition: Side;
  /** Bezier: Kruemmung, Default `0.25`. */
  curvature?: number;
  /** Step/Smoothstep: Abstand vom Handle bis zum ersten Knick in px, Default `20`. */
  offset?: number;
  /** Smoothstep: Eckenradius in px, Default `5`. */
  borderRadius?: number;
  /** Quell-Node der Edge (sichtbarer Endpunkt, bei eingeklapptem Rahmen der Rahmen); fehlt z. B. bei der Connection-Line. */
  source?: string;
  /** Ziel-Node der Edge (wie `source`). */
  target?: string;
  /**
   * Nur fuer Edge-Types mit `floating: true` (FL-109): Rechteck des Quell-Nodes in Flow-Koordinaten (Messung, sonst
   * `width/height`, sonst Schaetzung). `sourceX/Y` ist dann die Mitte des Rechtecks, nicht ein Handle.
   */
  sourceRect?: Rect;
  /** Wie `sourceRect`, fuer den Ziel-Node. */
  targetRect?: Rect;
  /** Nur fuer `floating`-Typen: Lage unter den parallelen Edges desselben Node-Paars (FL-109). */
  parallel?: ParallelInfo;
}

/**
 * Parallele Edges zwischen demselben Node-Paar (beide Richtungen, FL-109). `index` zaehlt in einer festen Ordnung
 * (Edge-ID); `lane` ist der vorzeichenbehaftete Versatz in Spuren, bezogen auf die eigene Richtung Quelle -> Ziel
 * (positiv = links). Eine einzelne Edge hat `count: 1`, `lane: 0`; zwei Edges `-0.5` und `0.5`, auch wenn sie in
 * entgegengesetzte Richtungen laufen.
 */
export interface ParallelInfo {
  index: number;
  count: number;
  lane: number;
  /** Index unter den Edges desselben Paars in derselben Richtung (gleiche Ordnung), ab 0. */
  same: number;
  /** Anzahl der Edges desselben Paars in derselben Richtung. */
  sameCount: number;
}

/** Ergebnis der Pfadberechnung: SVG-Pfaddaten und Labelpunkt (Mitte des Pfads). */
export interface PathResult {
  d: string;
  labelX: number;
  labelY: number;
}

/**
 * Routing-Kontext fuer Edge-Types (FL-65), aus dem Spatial Index. Nicht reaktiv: Ein Pfad wird neu berechnet,
 * wenn sich Endpunkte, Handles oder Edge-Props aendern, nicht wenn ein Hindernis wandert (Neuberechnung bei
 * Hindernissen regelt das Plugin `routing`, FL-67).
 */
export interface RoutingContext {
  /** Nodes, deren Rechteck `area` schneidet (Flow-Koordinaten). */
  obstacles(area: Rect): { id: string; rect: Rect }[];
  /** Rechteck eines Nodes (Messung, sonst `width/height`, sonst Schaetzung); `undefined` bei unbekannter ID. */
  nodeRect(id: string): Rect | undefined;
}

/** Kontext fuer `EdgeLabelType` (FL-104). */
export interface EdgeLabelContext {
  /** Der Editor. */
  flow: Flow;
  /** Nur-Lese-Modus des Editors zum Zeitpunkt des Aufrufs; ein Wechsel ruft `update` erneut auf. */
  readonly: boolean;
  /** Selektionszustand der Edge; ein Wechsel ruft `update` erneut auf. */
  selected: boolean;
}

/**
 * Eigener Inhalt am Labelpunkt einer Edge (FL-104), aufgebaut wie `NodeType`. `el` ist das `.flowit-edge-label`
 * (Klasse `is-custom`, ohne Rahmen und Polster); es ist sichtbar, solange die Edge einen Pfad hat, auch ohne
 * `edge.label`. Zeigerereignisse bekommen nur Elemente mit der Klasse `flowit-edge-label-interactive` (sie starten
 * weder Pan noch Auswahl); alles andere laesst Klicks zur Edge darunter durch. Status-Klassen (`is-status-*`) und
 * Decorators landen wie bisher am Label-Element.
 */
export interface EdgeLabelType<T = unknown> {
  /** Einmal beim Anlegen des Labels. */
  render(edge: Readonly<FlowEdge<T>>, el: HTMLElement, ctx: EdgeLabelContext): void;
  /** Bei Aenderung von `label`, `data`, `animated`, `markerEnd`, Selektion oder Nur-Lese-Modus. Fehlt sie: Element leeren und `render` erneut aufrufen. */
  update?(edge: Readonly<FlowEdge<T>>, el: HTMLElement, ctx: EdgeLabelContext): void;
  /** Vor dem Entfernen des Labels (Listener aufraeumen). */
  destroy?(el: HTMLElement): void;
  /**
   * Vektor-Export (Plugin `export`): Inhalt als SVG, Koordinaten relativ zum Labelpunkt (`api.rect` ist der
   * Labelpunkt mit Groesse 0). Fehlt der Hook, exportiert `export` den Text aus `edge.label` wie bisher.
   */
  exportSVG?(edge: Readonly<FlowEdge<T>>, api: SvgExportApi): SVGElement;
}

/**
 * Eigener Edge-Type (`FlowOptions.edgeTypes`). `ctx` (Etappe 3, FL-65) fehlt ausserhalb eines Editors (z. B. im
 * Export ohne Flow); Edge-Types ohne Routing ignorieren ihn. Einen eingebauten Pfad mit eigenem Label liefert
 * `{ ...edgePath('smoothstep'), label }` (FL-104).
 */
export interface EdgeType {
  path(p: EdgePathInput, ctx?: RoutingContext): PathResult;
  /**
   * Floating Edge (FL-109): Die Endpunkte sind die Nodes, nicht die Handles. `path` bekommt `sourceRect`,
   * `targetRect` und `parallel`; `sourceX/Y` bzw. `targetX/Y` sind die Mitten der Nodes. Die Edge wird auch ohne
   * gemessene (oder vorhandene) Handles gezeichnet. Typen dazu: Plugin `floating-edges` (`floating`, `floating-curved`,
   * `floatingEdge(opts)`).
   */
  floating?: boolean;
  /** Eigener Inhalt am Labelpunkt (FL-104); ohne ihn zeigt das Label den Text aus `edge.label`. */
  label?: EdgeLabelType<any>;
}

// ---------------------------------------------------------------------------
// 5. Optionen und Flow-Instanz (plan 1.3)
// ---------------------------------------------------------------------------

/** Optionen von `createFlow`. Alle optional. */
export interface FlowOptions {
  nodes?: FlowNode[];
  edges?: FlowEdge[];
  /** Start-Viewport. Default: `{ x: 0, y: 0, zoom: 1 }`. */
  viewport?: Viewport;
  /** Node-Typen nach Name. `'default'` ist immer vorhanden (Titel aus `data.label`). */
  nodeTypes?: Record<string, NodeType<any>>;
  /** Eigene Edge-Typen nach Name (neben bezier/straight/step/smoothstep). */
  edgeTypes?: Record<string, EdgeType>;
  /** Typ fuer Edges ohne `type`. Default: `'bezier'`. */
  defaultEdgeType?: string;
  /** Kleinster Zoom. Default `0.1`. */
  minZoom?: number;
  /** Groesster Zoom. Default `4`. */
  maxZoom?: number;
  /**
   * Viewport-Grenze (FL-108): Der sichtbare Ausschnitt bleibt in `[[x0, y0], [x1, y1]]` (Flow-Koordinaten); ist er
   * groesser, steht der Bereich mittig. `'content'` = Rahmen aller sichtbaren Nodes plus halbe Flaeche als Rand (folgt
   * Aenderungen beim naechsten Pan/Zoom). Pan, Zoom, Pinch, `fitView` und `setViewport` halten sie ein. Default: keine.
   */
  translateExtent?: [[number, number], [number, number]] | 'content';
  /** Raster `[x, y]` in Flow-Pixeln fuer Drag-Snap; `false` = aus. */
  snapToGrid?: [number, number] | false;
  /** Hintergrundmuster; `false` = keins. Default: `'dots'`. */
  background?: 'dots' | 'lines' | 'cross' | false;
  /** Beim Start den Ausschnitt auf alle Nodes anpassen. */
  fitView?: boolean | FitViewOptions;
  /** Letzte Validierungsstufe fuer Verbindungen, nach allen `ctx.connectionValidators`. */
  isValidConnection?: (c: Connection, flow: Flow) => boolean;
  /** Veto/Umbau vor dem Anwenden. Rueckgabe `[]` verwirft alles (FL-15, uncontrolled). */
  filterChanges?: (changes: FlowChange[]) => FlowChange[];
  /** Alternative zu `flow.on('beforedelete')`: `false` oder `Promise<false>` verhindert das Loeschen (P35). */
  onBeforeDelete?: (e: BeforeDeleteEvent) => unknown;
  /** `dragover` annehmen (und `drop` ermoeglichen), auch ohne `drop`-Listener (P35). */
  acceptDrop?: boolean;
  /** Tasten, die die Selektion loeschen. Default: `['Backspace', 'Delete']`. */
  deleteKeys?: string[];
  /** Nur-Lesen: keine Drag-/Connect-/Loesch-Interaktion. */
  readonly?: boolean;
  /** ID-Generator. Default: `crypto.randomUUID()` (FL-27). */
  generateId?: () => string;
  /** Plugins, die bei `createFlow` installiert werden. */
  plugins?: FlowPlugin[];
  /** `aria-label` des Containers. */
  ariaLabel?: string;
  /** Sprache der UI-Texte (`'en'`, `'de'`). Default: `lang` des naechsten Vorfahrens, sonst Englisch (FL-30). */
  locale?: string;
  /** Eigene Texte je Schluessel (z. B. `'controls.zoomIn'`); ueberschreiben die Sprachtabellen (FL-30). */
  messages?: Record<string, string>;
  /** `aria-label` je Node (P9). Default: Titel bzw. `data.label`, sonst ID. */
  nodeAriaLabel?: (node: FlowNode) => string;
  /** Mausrad pannt statt zu zoomen (Ctrl/Cmd+Rad zoomt weiterhin; P5). Default: `false`. */
  panOnScroll?: boolean;
  /** Fangradius in px beim Verbinden (P7). Default `20`. */
  connectionRadius?: number;
  /** Beim Ziehen auf ein belegtes Handle mit `maxConnections` 1 die alte Edge ersetzen (P7). */
  replaceOnMax?: boolean;
  /** Griffe zum Umhaengen an der ausgewaehlten Edge (FL-62). `false` schaltet die Bedienung ab. Default: `true`. */
  edgesReconnectable?: boolean;
  /**
   * Reconnect ins Leere (FL-62): `'cancel'` (Edge bleibt, Default), `'delete'` (Edge loeschen, mit `beforedelete`) oder
   * `'palette'` (Blueprint: Such-/Erstellmenue, der neue Node bekommt das gezogene Ende; ohne Palette wie `'cancel'`).
   */
  reconnectToEmpty?: 'cancel' | 'delete' | 'palette';
  /**
   * Viewport-Culling (Etappe 2, FL-31). Default `'auto'`: aktiv ab `threshold` (1.000) Nodes; `false` = aus,
   * `true` = immer an, oder `CullingOptions`. Wirkt erst ab P23; bis dahin sind immer alle Nodes gemountet.
   */
  culling?: boolean | 'auto' | CullingOptions;
  /**
   * Geschaetzte Node-Groesse, solange ein Node weder gemessen ist noch `width/height` hat (FL-35).
   * Default `{ width: 150, height: 40 }`.
   */
  estimatedNodeSize?: Size | ((node: FlowNode) => Size);
}

/** Feineinstellungen des Viewport-Cullings (FL-31, FL-34). */
export interface CullingOptions {
  /** Ab so vielen Nodes aktiv, wenn `culling: 'auto'`. Default `1000`. */
  threshold?: number;
  /** Ueberhang je Seite als Anteil des Viewports. Default `0.1` (FL-38: gemountet <= ca. 2x sichtbar). */
  overscan?: number;
  /** Versteckte (nicht sichtbare, aber gemountete) Nodes, bevor ein LRU abbaut. Default `3000`. */
  maxHidden?: number;
  /** Neue Nodes je Frame (gestueckelter Erstaufbau). Default `150`. */
  mountsPerFrame?: number;
}

/** Optionen von `flow.ensureVisible`. */
export interface EnsureVisibleOptions {
  /** Node danach fokussieren. Default `false`. */
  focus?: boolean;
  /** Mindestabstand zum Rand in Screen-Pixeln. Default `24`. */
  padding?: number;
  /** Animationsdauer in ms; `0`/fehlend = sofort. */
  duration?: number;
}

/** Auswahl nach IDs. */
export interface Selection {
  nodes: string[];
  edges: string[];
}

/** Die Flow-Instanz: oeffentliche API (plan 1.3). Alle Schreibzugriffe laufen intern ueber Changes. */
export interface Flow {
  /** Das Container-Element, in dem der Editor aufgebaut ist. */
  readonly container: HTMLElement;

  // Lesen
  getNodes(): FlowNode[];
  getNode(id: string): FlowNode | undefined;
  getEdges(): FlowEdge[];
  getEdge(id: string): FlowEdge | undefined;
  getViewport(): Viewport;
  getSelection(): Selection;

  // Schreiben
  addNodes(n: FlowNode | FlowNode[]): void;
  updateNode(id: string, patch: NodePatch): void;
  /** Flacher Merge in `data`. */
  updateNodeData(id: string, patch: object): void;
  /** Entfernt Nodes samt angrenzender Edges. */
  removeNodes(ids: string[]): void;
  addEdges(e: FlowEdge | FlowEdge[]): void;
  updateEdge(id: string, patch: EdgePatch): void;
  removeEdges(ids: string[]): void;
  /** Wendet Changes an (nach `filterChanges`). Default-Origin: `'api'`. */
  applyChanges(changes: FlowChange[], origin?: ChangeOrigin): void;
  setSelection(sel: { nodes?: string[]; edges?: string[] }): void;

  // Viewport
  setViewport(v: Viewport, opts?: { duration?: number }): void;
  zoomIn(): void;
  zoomOut(): void;
  zoomTo(z: number): void;
  fitView(opts?: FitViewOptions): void;
  /**
   * Pannt minimal, bis der Node sichtbar ist (Etappe 2, FL-39); mountet ihn bei aktivem Culling und fokussiert
   * ihn optional. `padding` in Screen-Pixeln Abstand zum Rand (Default 24), `duration` wie bei `setViewport`.
   * Unbekannte ID: keine Wirkung.
   */
  ensureVisible(id: string, opts?: EnsureVisibleOptions): void;
  /** Screen-Koordinaten (relativ zum Container) nach Flow-Koordinaten. */
  screenToFlow(p: XY): XY;
  /** Flow-Koordinaten nach Screen-Koordinaten (relativ zum Container). */
  flowToScreen(p: XY): XY;

  // Serialisierung
  toJSON(): FlowJSON;
  fromJSON(json: FlowJSON): void;
  /** Loescht die Selektion (mit `beforedelete`); `true`, wenn geloescht wurde (P35). */
  deleteSelection(): Promise<boolean>;

  // Events, Erweiterung, Lebenszyklus
  /** Registriert einen Listener; Rueckgabe entfernt ihn wieder. */
  on<K extends keyof FlowEventMap>(name: K, cb: (e: FlowEventMap[K]) => void): () => void;
  off<K extends keyof FlowEventMap>(name: K, cb: (e: FlowEventMap[K]) => void): void;
  /** Installiert ein Plugin; Rueckgabe deinstalliert es. */
  use(plugin: FlowPlugin): () => void;
  registerNodeType(name: string, t: NodeType<any>): void;
  /**
   * Registriert einen Edge-Type (ersetzt einen vorhandenen; Etappe 3, P41), z. B. `orthogonal` aus dem Plugin
   * `routing`. Gilt fuer Edges mit `type: name` und fuer `defaultEdgeType`; vorhandene Edges zeichnen neu.
   */
  registerEdgeType(name: string, t: EdgeType): void;
  setReadonly(on: boolean): void;
  /**
   * Auto-Layout (P33): nur vorhanden, wenn das Plugin `layout` installiert ist. Ein ChangeSet (ein Undo-Schritt).
   * Positionen sind bei `animate: false` beim Rueckkehren schon gesetzt.
   */
  layout?: (opts?: FlowLayoutOptions) => Promise<FlowLayoutResult>;
  /** Raeumt Effects, Listener, Observer und DOM vollstaendig ab. */
  destroy(): void;
}

// ---------------------------------------------------------------------------
// 6. Store-Zustand (plan 1.4)
// ---------------------------------------------------------------------------

/** Flags eines Nodes (fein-granular, aus `FlowNode` abgeleitet). */
export interface NodeFlags {
  draggable: boolean;
  deletable: boolean;
  connectable: boolean;
}

/** Gemessenes Handle: Rechteck relativ zum Node in Flow-Koordinaten (FL-19). */
export interface HandleBounds {
  id: string;
  kind: 'source' | 'target';
  side: Side;
  dataType?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Fein-granularer Zustand eines Nodes. */
export interface NodeState {
  id: string;
  type: string;
  position: Signal<XY>;
  data: Signal<unknown>;
  /** Gemessene Groesse; `null` bis zur ersten Messung. */
  size: Signal<Size | null>;
  selected: Signal<boolean>;
  zIndex: Signal<number>;
  flags: Signal<NodeFlags>;
  /** Layout-Hinweise (P33); kein Signal, nichts rendert daraus. */
  layout?: NodeLayoutHints;
  /** Rahmen-Zugehoerigkeit (FL-95); kein Signal, nichts rendert daraus. */
  parentId?: string;
  /** `FlowNode.hidden` (FL-106); verborgen ist der Node auch, wenn ein Plugin ihn ueber `ctx.visibility` verbirgt. */
  hidden: Signal<boolean>;
  /** `FlowNode.extent` (FL-105); kein Signal. */
  extent?: 'parent';
  /** Gemessene Handles (relativ zum Node). */
  handles: Signal<HandleBounds[]>;
}

/** Veraenderliche Edge-Eigenschaften (ohne Endpunkte, die stehen in `EdgeState.ends`). */
export type EdgeProps = Pick<
  FlowEdge,
  'type' | 'label' | 'animated' | 'markerEnd' | 'data' | 'reconnectable' | 'hidden'
>;

/**
 * Fein-granularer Zustand einer Edge. Die Endpunkte stehen im Signal `ends` (Etappe 3, FL-61: `edge.update` haengt
 * um, ohne den State zu ersetzen); `source` ... `targetHandle` sind dieselben Werte als Felder (ohne Subscription).
 * Wer auf Umhaengen reagieren muss, liest `ends.value`; strukturelle Effects (auf `edgeIds`) laufen bei einem
 * Endpunkt-Update ebenfalls (der Store setzt `edgeIds` neu).
 */
export interface EdgeState {
  id: string;
  readonly source: string;
  readonly sourceHandle: string;
  readonly target: string;
  readonly targetHandle: string;
  /** Endpunkte (Etappe 3). Nur der Store schreibt. */
  ends: ReadonlySignal<Connection>;
  props: Signal<EdgeProps>;
  selected: Signal<boolean>;
  /** Computed aus Positionen und Handle-Bounds beider Nodes; `null`, solange nicht messbar. */
  path: ReadonlySignal<PathResult | null>;
}

/** Zustand einer laufenden Verbindung (Handle-Drag). */
export interface ConnectionDraft {
  from: HandleRef;
  /** Zeigerposition in Flow-Koordinaten. */
  pointer: XY;
  /** Getroffenes Ziel-Handle, falls vorhanden. */
  target: HandleRef | null;
  /** `null` = kein Ziel; sonst Ergebnis der Validierung. */
  valid: boolean | null;
  /** Begruendung bei `valid === false` (Tooltip/Ansage). */
  reason?: string;
}

/** Aktuelle Geste. */
export type InteractionMode = 'idle' | 'pan' | 'drag' | 'connect' | 'select';

/** Signal-Struktur des Stores (DOM-frei, implementiert in P2). */
export interface Store {
  /** Nur strukturelle Aenderungen (add/remove). */
  nodeIds: Signal<readonly string[]>;
  nodes: Map<string, NodeState>;
  /** Strukturelle Aenderungen (add/remove) und, seit Etappe 3, Endpunkt-Updates (gleicher Inhalt, neues Array). */
  edgeIds: Signal<readonly string[]>;
  edges: Map<string, EdgeState>;
  /** Index Node-ID nach Edge-IDs (Loeschen, Validierung). */
  edgesByNode: Map<string, Set<string>>;
  viewport: Signal<Viewport>;
  selectedNodeIds: ReadonlySignal<readonly string[]>;
  selectedEdgeIds: ReadonlySignal<readonly string[]>;
  connection: Signal<ConnectionDraft | null>;
  interaction: Signal<InteractionMode>;
  /** Alle Interaktionen pruefen dieses Signal. */
  readonly: Signal<boolean>;
  /**
   * Von Plugins voruebergehend verborgene Node- und Edge-IDs (FL-106, `ctx.visibility`); nicht im Dokument. Neue Menge
   * bei jeder Aenderung.
   */
  veiled: Signal<ReadonlySet<string>>;
  /**
   * Ersatz-Endpunkte (FL-107): verborgener Node -> sichtbarer Node, an dessen Rand seine Edges enden (eingeklappter
   * Rahmen). Ketten werden aufgeloest (verschachtelte Rahmen). Neue Map bei jeder Aenderung.
   */
  redirects: Signal<ReadonlyMap<string, string>>;
}

/**
 * Voruebergehend verbergen (FL-106), ohne das Dokument zu aendern (kein Change, kein Undo): je Grund eine Menge von
 * Node- oder Edge-IDs; `hide` ersetzt die Menge des Grundes, `show` gibt sie frei.
 */
export interface Visibility {
  /**
   * `proxy` (FL-107): Edges zwischen einem dieser Nodes und einem sichtbaren Node bleiben sichtbar und enden am Rand
   * von `proxy` (Quelle rechts, Ziel links, auf Hoehe der Kopfzeile); Edges innerhalb bleiben verborgen.
   */
  hide(reason: string, ids: Iterable<string>, opts?: { proxy?: string }): void;
  show(reason: string): void;
  /** Verborgen per `hidden` im Dokument oder per Grund; Edges auch, wenn ein Endpunkt verborgen ist. */
  isHidden(id: string, kind?: 'node' | 'edge'): boolean;
}

// ---------------------------------------------------------------------------
// 7. Plugin-API und FlowContext mit Erweiterungspunkten (plan 1.8, FL-16)
// ---------------------------------------------------------------------------

/** Die Layer des Editors (DOM-Struktur siehe plan 1.7). */
export interface FlowLayers {
  /** `.flowit` */
  root: HTMLElement;
  /** `.flowit-bg` */
  bg: HTMLElement;
  /** `.flowit-viewport` (transformiert) */
  viewport: HTMLElement;
  /** `svg.flowit-edges` */
  edges: SVGSVGElement;
  /** `.flowit-nodes` */
  nodes: HTMLElement;
  /** `.flowit-edge-labels` */
  edgeLabels: HTMLElement;
  /** `svg.flowit-overlay` (Screen-Koordinaten: Connection-Line, Selektionsbox) */
  overlay: SVGSVGElement;
  /** `.flowit-ui` (nicht transformiert: Controls, MiniMap) */
  ui: HTMLElement;
  /** `.flowit-live` (ARIA-Live-Region) */
  live: HTMLElement;
}

/** Laufende Pane-Geste, die ein `PaneGesture` bei `start` zurueckgibt. */
export interface PaneGestureSession {
  move(e: PointerEvent): void;
  /** Normales Ende (Pointer losgelassen). */
  end(e: PointerEvent): void;
  /** Abbruch (zweiter Pointer/Pinch, Escape, destroy). */
  cancel(): void;
}

/**
 * Geste im Leeren (Pane). Der Pointer-Arbiter fragt die Gesten absteigend nach `priority`;
 * die erste, deren `start` eine Session liefert, gewinnt. Pan hat die niedrigste Prioritaet (0),
 * Box-Select (Shift+Drag) hoehere.
 */
export interface PaneGesture {
  id: string;
  priority: number;
  /** Liefert `null`, wenn die Geste fuer dieses Event nicht zustaendig ist. */
  start(e: PointerEvent): PaneGestureSession | null;
}

/** Drag-Modifier: veraendert die Zielposition eines Nodes waehrend des Drags (Snap, Helper Lines). */
export type DragModifier = (pos: XY, node: FlowNode, ctx: FlowContext) => XY;

/** Ergebnis einer Verbindungspruefung mit optionaler Begruendung. */
/** `code` (optional, stabil, z. B. `bp-cycle`) landet in `connectreject.code`; Default `validator`. */
export type ConnectionCheck = { ok: boolean; reason?: string; code?: string };

/**
 * Validator fuer Verbindungen. `ctx.connectionValidators` bilden eine Kette, alle muessen
 * `true`/`ok` liefern; danach folgt `options.isValidConnection`.
 */
export type ConnectionValidator = (c: Connection, ctx: FlowContext) => boolean | ConnectionCheck;

/** Zusaetzliche Darstellung einer Edge. `style` sind CSS-Eigenschaften/Custom Properties (CSSOM). */
export interface EdgeDecoration {
  className?: string;
  style?: Record<string, string>;
}

/** Edge-Decorator, z. B. Pin-Farbe (Blueprint). Rueckgabe `undefined` = keine Aenderung. */
export type EdgeDecorator = (edge: FlowEdge) => EdgeDecoration | undefined;

/** Beschreibung eines Handles fuer `HandleDecorator`. */
export interface HandleInfo extends HandleDef {
  nodeId: string;
}

/** Handle-Decorator (Pin-Form/Farbe): setzt Klassen/Attribute/Style am Handle-Element. */
export type HandleDecorator = (handle: HandleInfo, el: HTMLElement) => void;

/**
 * Tastaturhandler. Rueckgabe `true` = behandelt (Standardaktion unterdrueckt).
 * Wird nur aufgerufen, wenn der Fokus im Container und nicht in einem Eingabeelement liegt.
 */
export type KeyHandler = (e: KeyboardEvent, ctx: FlowContext) => boolean | undefined;

/**
 * Tastaturbefehle. `key` wie `KeyboardEvent.key` mit optionalen Praefixen `Mod+` (Ctrl oder Cmd),
 * `Shift+`, `Alt+`, z. B. `'Mod+c'`, `'Shift+ArrowLeft'`, `'Escape'`.
 */
export interface Keymap {
  /** Rueckgabe entfernt den Handler wieder. */
  register(key: string, handler: KeyHandler): () => void;
}

/** Art des Ziels, auf dem ein Pointer gedrueckt wurde (FL-20, Reihenfolge Handle, Node, Edge, Pane). */
export type PointerTargetKind = 'handle' | 'node' | 'edge' | 'pane';

/** Vom Pointer-Arbiter klassifiziertes Ziel eines `pointerdown`. */
export interface PointerTarget {
  kind: PointerTargetKind;
  /** Getroffenes Element: Handle, Node, Edge-Gruppe bzw. der Root bei `pane`. */
  el: Element;
  /** Bei `handle` und `node`. */
  nodeId?: string;
  /** Nur bei `handle`. */
  handleId?: string;
  handleKind?: 'source' | 'target';
  /** Nur bei `edge`. */
  edgeId?: string;
  /** Innerhalb eines Formularelements oder `.nodrag`: Node-Gesten werden nicht gestartet. */
  noDrag: boolean;
  /** Innerhalb von `.nopan`: Pane-Gesten werden nicht gestartet. */
  noPan: boolean;
}

/**
 * Geste auf einem oder mehreren Zieltypen. Der Arbiter fragt passende Gesten absteigend nach
 * `priority` (bei Gleichstand: Registrierungsreihenfolge); die erste mit Session gewinnt.
 * Node-Gesten laufen nicht bei `noDrag`, Pane-Gesten nicht bei `noPan`.
 */
export interface TargetGesture {
  id: string;
  priority: number;
  targets: PointerTargetKind[];
  /** Liefert `null`, wenn die Geste fuer dieses Event nicht zustaendig ist. */
  start(e: PointerEvent, target: PointerTarget): PaneGestureSession | null;
}

/** Klick, Doppelklick oder Kontextmenue auf einem klassifizierten Ziel. */
export interface TapEvent {
  type: 'click' | 'dblclick' | 'contextmenu';
  event: MouseEvent | PointerEvent;
  target: PointerTarget;
}

/** Laufende Zwei-Finger-Geste (Pinch). */
export interface PinchSession {
  move(a: PointerEvent, b: PointerEvent): void;
  end(): void;
}

/** Zwei-Finger-Geste. Beim zweiten Pointer werden laufende Gesten abgebrochen und Pinch gestartet. */
export interface PinchGesture {
  /** Liefert `null`, wenn nicht zustaendig. */
  start(a: PointerEvent, b: PointerEvent): PinchSession | null;
}

/** Pointer-Arbiter (ein `pointerdown`-Listener am Container, FL-20). */
export interface PointerApi {
  /** Gesten registrieren; Rueckgabe entfernt sie. */
  register(g: TargetGesture): () => void;
  /** Klicks (Pointer < 3 px bewegt), Doppelklicks, Kontextmenue; unabhaengig davon, welche Geste gewann. */
  onTap(cb: (t: TapEvent) => void): () => void;
  registerPinch(g: PinchGesture): () => void;
  /** Klassifiziert ein Event-Ziel; `null` ausserhalb der Canvas-Layer (z. B. in `.flowit-ui`). */
  classify(target: EventTarget | null): PointerTarget | null;
}

/** Viewport-Operationen der Flow-Instanz. P4 liefert synchrone Defaults, P5 ersetzt Member (Animation). */
export interface ViewportApi {
  setViewport(v: Viewport, opts?: { duration?: number }): void;
  zoomIn(): void;
  zoomOut(): void;
  zoomTo(z: number): void;
  fitView(opts?: FitViewOptions): void;
  /** Siehe `Flow.ensureVisible`. Default: minimaler Pan per `setViewport` (mit `duration` animiert). */
  ensureVisible(id: string, opts?: EnsureVisibleOptions): void;
}

/** Interaktionsmodul (panzoom, drag, select, keyboard, connect): installiert sich und liefert den Cleanup. */
export type Interaction = (ctx: FlowContext) => () => void;

/**
 * Intern, aber fuer Plugins exportiert: gemeinsamer Kontext aller Module.
 * Neue Features haengen sich ueber die Erweiterungspunkte ein, statt `flow.ts` zu aendern.
 */
export interface FlowContext {
  readonly store: Store;
  readonly flow: Flow;
  readonly options: Readonly<FlowOptions>;
  readonly layers: FlowLayers;
  /** Voruebergehend verbergen (FL-106). */
  readonly visibility: Visibility;
  /** Loest ein Event aus (typisiert wie `flow.on`). */
  emit<K extends keyof FlowEventMap>(name: K, payload: FlowEventMap[K]): void;
  /** Wie `emit`, liefert aber die Rueckgaben der Listener (fuer `beforedelete`). */
  collect<K extends keyof FlowEventMap>(name: K, payload: FlowEventMap[K]): unknown[];
  /** Ob fuer das Event mindestens ein Listener haengt. */
  hasListeners(name: keyof FlowEventMap): boolean;
  gestures: { register(g: PaneGesture): () => void };
  /** Wird in Reihenfolge angewendet (Snap zuerst). */
  dragModifiers: DragModifier[];
  connectionValidators: ConnectionValidator[];
  edgeDecorators: EdgeDecorator[];
  handleDecorators: HandleDecorator[];
  keymap: Keymap;
  /** Pointer-Arbiter: Gesten und Taps registrieren (FL-20). */
  readonly pointer: PointerApi;
  /** Viewport-Operationen; `flow.setViewport/zoomIn/...` delegieren hierher. */
  readonly viewportApi: ViewportApi;
  /** Misst Groesse und Handle-Positionen eines Nodes neu (nach Layoutaenderungen ohne Resize). */
  measureNode(id: string): void;
  /** Text fuer die ARIA-Live-Region. */
  announce(text: string): void;
  /** Aufgeloeste Sprache der UI-Texte (FL-30). */
  readonly locale: 'en' | 'de';
  /** Spatial Index, Geometrie und Mount-Zustand (Etappe 2, FL-32..FL-35). Bis P23 ein Stub: alles gemountet. */
  readonly culling: CullingApi;
  /**
   * Routing-Kontext (Etappe 3, FL-65) ueber `culling`; der Store reicht ihn an `EdgeType.path` weiter.
   * Plugins (z. B. `routing`, `export`) duerfen ihn selbst nutzen.
   */
  readonly routing: RoutingContext;
  /**
   * Erweitert die Menge der gezogenen Nodes (Etappe 2, FL-42): laeuft nach der Selektion, Ergebnis wird
   * dedupliziert und auf `draggable` gefiltert. Beispiel: Kommentar-Rahmen nimmt enthaltene Nodes mit.
   */
  dragExpanders: DragExpander[];
  /** Text des Cores nach Schluessel (nur `CORE` aus `i18n.ts`); Plugins bauen sich `translator()` mit eigenen Tabellen. */
  t(key: string, params?: Record<string, string | number>): string;
  /**
   * Registrierter Node-Typ nach Name (aus `options.nodeTypes` oder `flow.registerNodeType`, auch spaeter registrierte),
   * sonst `undefined` (kein Fallback auf `default`, keine Warnung). Etappe 3 (P40): Plugin `export` liest daraus
   * `exportSVG`, `handles` und `className`.
   */
  nodeType(name: string): NodeType<any> | undefined;
  /**
   * Registrierter Edge-Typ nach Name (eingebaute, `options.edgeTypes`, `flow.registerEdgeType`, auch spaeter
   * registrierte), sonst `undefined` (kein Fallback, nicht reaktiv). Plugin `export` rechnet damit Pfade von Edges,
   * deren Endpunkte nie gemessen wurden (Culling).
   */
  edgeType(name: string): EdgeType | undefined;
}

/** Erweitert die Drag-Menge: bekommt die IDs (Selektion bzw. gegriffener Node), liefert die zu ziehenden IDs. */
export type DragExpander = (ids: readonly string[], ctx: FlowContext) => readonly string[];

/**
 * Raeumlicher Index (Etappe 2, FL-32): festes Raster (Zelle 256 Flow-px), O(1)-Update, Abfrage O(Zellen + Treffer).
 * Rechtecke in Flow-Koordinaten; `query` liefert alle Rechtecke, die das Abfragerechteck schneiden
 * (Beruehren der Kanten zaehlt nicht).
 */
export interface SpatialIndex {
  /** Fuegt ein Rechteck ein oder ersetzt das vorhandene. */
  set(id: string, r: Rect): void;
  remove(id: string): void;
  get(id: string): Rect | undefined;
  /** IDs, deren Rechteck `r` schneidet. `out` wird geleert und wiederverwendet, falls angegeben. */
  query(r: Rect, out?: string[]): string[];
  readonly size: number;
}

/**
 * `ctx.culling` (Etappe 2, FL-31..FL-35). Die Indizes werden immer gepflegt, auch ohne Culling.
 * P22 liefert einen Stub (`active` false, `mounted` = alle Nodes); P23 ersetzt die Member.
 */
export interface CullingApi {
  /** Rechtecke aller Nodes. */
  readonly nodes: SpatialIndex;
  /** Rechtecke aller Edges: Vereinigung beider Node-Rechtecke plus Rand fuer den Kurvenbauch. */
  readonly edges: SpatialIndex;
  /** Rechteck eines Nodes aus dem Store: Messung, sonst `width/height`, sonst `estimatedNodeSize` (FL-35). */
  nodeRect(id: string): Rect | null;
  /** Culling wirksam (Option und Schwelle). */
  readonly active: ReadonlySignal<boolean>;
  /** Nodes mit sichtbarem DOM. */
  readonly mounted: ReadonlySignal<ReadonlySet<string>>;
  /** LOD `far`: nur gepinnte Nodes mounten. */
  readonly suppress: Signal<boolean>;
  /** Haelt einen Node gemountet, bis die Rueckgabefunktion aufgerufen wird. */
  pin(id: string): () => void;
  /** Aufruf, wenn das Element eines Nodes erzeugt wird; Rueckgabe entfernt den Listener. */
  onMount(cb: (id: string, el: HTMLElement) => void): () => void;
  /** Aufruf, bevor das Element eines Nodes entfernt wird. */
  onUnmount(cb: (id: string, el: HTMLElement) => void): () => void;
  /** Intern: der Node-Layer meldet ein erzeugtes Element an die `onMount`-Listener. */
  emitMount(id: string, el: HTMLElement): void;
  /** Intern: der Node-Layer meldet ein zu entfernendes Element an die `onUnmount`-Listener. */
  emitUnmount(id: string, el: HTMLElement): void;
}

/**
 * Plugin (FL-16). `install` darf einen Cleanup zurueckgeben, der bei `destroy()` bzw. Deinstallation laeuft.
 * Plugins unter `src/plugins/<name>/index.ts` werden vom Build automatisch erkannt.
 */
export interface FlowPlugin {
  /** Eindeutiger Name. */
  name: string;
  // biome-ignore lint/suspicious/noConfusingVoidType: Plugins duerfen ohne Rueckgabe enden.
  install(flow: Flow, ctx: FlowContext): void | (() => void);
}

// ---------------------------------------------------------------------------
// 8. Blueprint (plan 1.9, FL-21)
// ---------------------------------------------------------------------------

/** Pin-Typ eines Blueprint-Editors. */
export interface PinType {
  /** ID; `'exec'` ist reserviert und immer registriert. */
  id: string;
  label?: string;
  /** CSS-Farbe. Default: `var(--flowit-pin-<id>)`. */
  color?: string;
  /** Form des Pins; `exec` = Chevron. */
  shape?: 'circle' | 'square' | 'diamond' | 'exec';
  /** Implizite Konvertierung: dieser (Ziel-)Typ akzeptiert diese Quell-Typen. */
  accepts?: string[];
}

/** Optionen des Plugins `blueprint(options)`. */
export interface BlueprintOptions {
  pinTypes: PinType[];
  /** Zyklen erlauben. Default: Daten `false`, Exec `true` (Schleifen). */
  allowCycles?: { data?: boolean; exec?: boolean };
  /** Vorlagen fuer das Such-/Erstellmenue (Etappe 2, FL-40). Ohne Eintraege kein Menue. */
  palette?: BlueprintTemplate[];
  /** Taste, die das Menue an der Zeigerposition oeffnet (nur bei Fokus auf der Flaeche). Default `' '`; `false` = aus. */
  quickAddKey?: string | false;
  /** Reroute-Knoten (`bp-reroute`, Doppelklick auf Edge). Default `true` (FL-41). */
  reroute?: boolean;
  /**
   * Inline-Felder im Nur-Lese-Modus bedienbar lassen (FL-94). Default `false`: `readonly` sperrt auch die Felder.
   * Mit `true` bleiben genau die Felder ohne `field.readonly` bedienbar; Drag, Connect, Loeschen, Palette und Reroute
   * bleiben gesperrt. Fuer eine Ansicht, in der nur Werte geaendert werden duerfen.
   */
  valuesInReadonly?: boolean;
}

/** Node-Vorlage der Blueprint-Palette (FL-40). */
export interface BlueprintTemplate {
  /** Eindeutige ID der Vorlage. */
  id: string;
  /** Titel im Menue (ueber `messages` bzw. vom Host je Sprache lokalisiert). */
  title: string;
  /** Kategorie als Gruppenueberschrift. */
  category?: string;
  /** Zusaetzliche Suchbegriffe. */
  keywords?: string[];
  /** Node-Typ. Default `'blueprint'`. */
  type?: string;
  /** `data` des neuen Nodes; Pins bestimmen, ob die Vorlage zu einem Quell-Pin passt. */
  data: BlueprintNodeData;
}

/** Farbname eines Blueprint-Node-Headers (Tabler-Farben, `--tblr-<farbe>-lt`). */
export type BlueprintColor =
  | 'blue'
  | 'azure'
  | 'indigo'
  | 'purple'
  | 'pink'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'lime'
  | 'green'
  | 'teal'
  | 'cyan'
  | 'secondary';

/** Ein Pin eines Blueprint-Nodes: Handle mit Pin-Typ. Eingaenge links (target), Ausgaenge rechts (source). */
export type BlueprintPin = HandleDef & { dataType: string; label?: string };

/** Inline-Feld fuer einen unverbundenen Daten-Eingang. */
export interface BlueprintField {
  /** ID des zugehoerigen Pins. */
  pin: string;
  kind: 'text' | 'number' | 'checkbox' | 'select';
  /** Auswahlwerte bei `kind: 'select'`. */
  options?: string[];
  /**
   * Immer gesperrt (FL-92): das Steuerelement ist `disabled`, unabhaengig vom Nur-Lese-Modus des Editors. Fuer Werte,
   * die der Host zeigt, aber nicht aendern laesst; den Grund nennt `hint`.
   */
  readonly?: boolean;
  /** Erklaerung (FL-92): `title` am Feld-Wrapper `.flowit-bp-field` und `aria-description` am Steuerelement. */
  hint?: string;
  /**
   * Ausgangswert (FL-92). Fehlt `values[pin]`, zeigt das Feld diesen Wert. Weicht `values[pin]` davon ab (strikt nach
   * dem Typ des Feldes), traegt der Wrapper `is-changed` und der Node `data-flowit-changed="<Anzahl>"`.
   */
  initial?: string | number | boolean | null;
}

/** `data` eines Nodes vom Typ `blueprint`. */
export interface BlueprintNodeData {
  title: string;
  subtitle?: string;
  color?: BlueprintColor;
  /** CSS-Klasse(n) eines Icons, z. B. `'ti ti-bolt'` (Tabler Icons, optional). */
  icon?: string;
  pins: BlueprintPin[];
  /** Inline-Werte fuer unverbundene Daten-Eingaenge. */
  fields?: BlueprintField[];
  /** Werte der Inline-Felder, Schluessel = Pin-ID. */
  values?: Record<string, string | number | boolean | null>;
  /**
   * Kompakter reiner Node (FL-96): kein Kopf, `title` gross und mittig zwischen Eingangs- und Ausgangsspalte
   * (Klasse `is-compact`); `subtitle` und `icon` entfallen, `color` faerbt den Rand. Pins und Felder wie sonst.
   */
  compact?: boolean;
}

/** Ergebnis der Blueprint-Kompatibilitaetspruefung (`compat.ts`, pure). */
export interface CompatResult {
  ok: boolean;
  /** Wird als Tooltip an der Connection-Line und per `announce` ausgegeben. */
  reason?: string;
}
