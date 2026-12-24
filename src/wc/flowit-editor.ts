/**
 * Custom Element `<flowit-editor>` (FL-07, FL-17). Light DOM: Tabler-Styles greifen, kein Shadow-DOM.
 *
 * Fuer Hosts ohne Build (Go/templ, htmx):
 *   <link rel="stylesheet" href="flowit.css"><script src="flowit.iife.js"></script>
 *   <form><flowit-editor name="flow"><script type="application/json">{...}</script></flowit-editor></form>
 * Der aktuelle Stand steht als FlowJSON in einem versteckten `<input name>`; jedes Flow-Event kommt
 * als `CustomEvent('flowit:<name>', { detail, bubbles: true })`. Dazu feuert ein natives `change`
 * (bubbles) nach jeder nicht-transienten Aenderung, z. B. fuer `hx-trigger="change"`.
 */

import type { EngineInputs, EngineNodeType } from '../engine/engine.ts';
import { createFlow } from '../flow.ts';
import type { ExportApi } from '../plugins/export/index.ts';
import type {
  LocalEngine,
  RunnerPlugin,
  RunnerState,
  RunOutputs,
  RunResult,
} from '../plugins/runner/index.ts';
import type { StatusApi } from '../plugins/status/index.ts';
import type { SubflowsOptions, SubflowsPlugin } from '../plugins/subflows/index.ts';
import type {
  BlueprintOptions,
  Flow,
  FlowEventMap,
  FlowJSON,
  FlowOptions,
  FlowPlugin,
  NodeType,
  PinType,
} from '../types.ts';

type BlueprintFactory = (options: BlueprintOptions) => FlowPlugin;
/** Property `subflowResolver` des Elements (Token `subflows`): wie die gleichnamigen Optionen des Plugins. */
export type SubflowResolver = Pick<SubflowsOptions, 'resolve' | 'save' | 'title'>;
type PluginFactory = (options?: any) => FlowPlugin;

/** Tokens des Attributs `plugins` (kebab-case); der Export heisst camelCase (`box-select` -> `boxSelect`). */
const PLUGIN_TOKENS = [
  'controls',
  'minimap',
  'lod',
  'box-select',
  'helper-lines',
  'history',
  'clipboard',
  'context-menu',
  'edge-actions',
  'node-resizer',
  'status',
  'layout',
  'network-layout',
  'floating-edges',
  'routing',
  'export',
  'subflows',
  'runner',
  'engine',
] as const;
/**
 * Fabriken, die nicht wie ihr Token heissen (`export` ist ein reserviertes Wort; `engine` und `network-layout` sind
 * keine FlowPlugins).
 */
const FACTORY_NAMES: Record<string, string> = {
  export: 'exporter',
  engine: 'createEngine',
  'floating-edges': 'floatingEdges',
};
/** Tokens ohne eigenes FlowPlugin: nur die Datei wird geladen, ein anderes Plugin nutzt sie. */
const NOT_PLUGINS = new Set(['engine', 'network-layout']);
/** Fabrik fuer ein Plugin-Token: `pluginFactories`, sonst `Flowit.plugins.<camel>.<camel>` (IIFE). */
const factoryOf = (token: string): PluginFactory | undefined => {
  const key = camel(token);
  const global = (globalThis as { Flowit?: { plugins?: Record<string, Record<string, unknown>> } })
    .Flowit?.plugins;
  return (FlowitEditorElement.pluginFactories?.[token] ??
    FlowitEditorElement.pluginFactories?.[key] ??
    global?.[key]?.[FACTORY_NAMES[token] ?? key]) as PluginFactory | undefined;
};
const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
/** CSS-Laengen fuer `height`, wenn `CSS.supports` fehlt. */
const LENGTH = /^\d*\.?\d+(px|r?em|%|[sld]?v[hw]|vmin|vmax|ch|cm|mm|in|pt)$|^0$|^calc\(.+\)$/;

/** Alle Events aus plan 1.6; als Record, damit neue Events in `FlowEventMap` hier auffallen. */
const EVENTS: Record<keyof FlowEventMap, true> = {
  changes: true,
  connectstart: true,
  connectend: true,
  connect: true,
  nodeclick: true,
  nodedblclick: true,
  nodedragstart: true,
  nodedrag: true,
  nodedragstop: true,
  edgeclick: true,
  paneclick: true,
  contextmenu: true,
  selectionchange: true,
  edgedblclick: true,
  rendered: true,
  nodemouseenter: true,
  nodemouseleave: true,
  edgemouseenter: true,
  edgemouseleave: true,
  edgeinsert: true,
  reconnectstart: true,
  reconnect: true,
  reconnectend: true,
  subflowenter: true,
  subflowleave: true,
  subflowerror: true,
  runmessage: true,
  runstatechange: true,
  nodeadd: true,
  noderemove: true,
  nodeupdate: true,
  edgeadd: true,
  edgeremove: true,
  edgeupdate: true,
  connectreject: true,
  beforedelete: true,
  drop: true,
  panedblclick: true,
  statuschange: true,
  statusclick: true,
  ready: true,
  viewportchange: true,
  viewportchangeend: true,
  init: true,
  destroy: true,
};

const OBSERVED = [
  'min-zoom',
  'max-zoom',
  'translate-extent',
  'snap-grid',
  'background',
  'readonly',
  'fit-view',
  'blueprint',
  'name',
  'aria-label',
  'plugins',
  'height',
  'replace-on-max',
  'reconnect-to-empty',
  'culling',
  'layout-direction',
  'layout-algorithm',
  'default-edge-type',
];

const EMPTY: FlowJSON = { version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
const BACKGROUNDS = ['dots', 'lines', 'cross'] as const;

const num = (v: string | null): number | undefined => {
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** `snap-grid="20"`, `"20 10"`/`"20,10"`, `"off"`/`"false"` oder fehlend. */
function parseSnap(v: string | null): [number, number] | false {
  if (v === null) return false;
  const parts = v.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return [20, 20];
  const x = num(parts[0] ?? null);
  if (x === undefined || x <= 0) return false;
  const y = num(parts[1] ?? null);
  return [x, y !== undefined && y > 0 ? y : x];
}

/** Boolesches Attribut: vorhanden und nicht `"false"`. */
const flag = (el: Element, name: string): boolean => {
  const v = el.getAttribute(name);
  return v !== null && v !== 'false';
};

export class FlowitEditorElement extends HTMLElement {
  /** Factory fuer `blueprint(options)`; Default: `Flowit.plugins.blueprint.blueprint` (IIFE). */
  static blueprintFactory?: BlueprintFactory;
  /**
   * Fabriken fuer das Attribut `plugins`, nach Token (`controls`, `box-select`, ...). Default:
   * `Flowit.plugins.<token>.<token>` (IIFE); im ESM per `defineFlowitEditor({ plugins })` setzen.
   */
  static pluginFactories?: Record<string, PluginFactory>;

  static get observedAttributes(): string[] {
    return OBSERVED;
  }

  #flow: Flow | null = null;
  #input: HTMLInputElement | null = null;
  #nodeTypes: Record<string, NodeType<any>> = {};
  /** Dokument zwischen Abbau und Neuaufbau (Attributwechsel, Umhaengen im DOM). */
  #doc: FlowJSON | null = null;
  #offs: (() => void)[] = [];
  #rebuild = false;
  #mounted = false;
  #onParsed: (() => void) | null = null;
  #messages: Record<string, string> | null = null;
  /** Laeuft gerade `Flowit.loadPlugins` fuer fehlende Plugins (P37)? */
  #loading = false;
  /** Nachladen ist fehlgeschlagen: danach ohne die fehlenden Plugins aufbauen, nicht erneut versuchen. */
  #loadFailed = false;
  /** Instanzen der Plugins `subflows` und `runner` (Methoden am Element), solange aufgebaut. */
  #subflows: SubflowsPlugin | null = null;
  #runner: RunnerPlugin | null = null;
  #resolver: SubflowResolver | null = null;
  #engineTypes: Record<string, EngineNodeType> = {};

  /** Die Flow-Instanz; `null`, solange das Element nicht im DOM haengt. */
  get flow(): Flow | null {
    return this.#flow;
  }

  /** Plugin `status` (Token `status`): Methoden des Flows, `undefined`/no-op ohne Plugin oder Flow. */
  setNodeStatus(...a: Parameters<StatusApi['setNodeStatus']>): void {
    (this.#flow as Partial<StatusApi> | null)?.setNodeStatus?.(...a);
  }
  setStatuses(...a: Parameters<StatusApi['setStatuses']>): void {
    (this.#flow as Partial<StatusApi> | null)?.setStatuses?.(...a);
  }
  setEdgeStatus(...a: Parameters<StatusApi['setEdgeStatus']>): void {
    (this.#flow as Partial<StatusApi> | null)?.setEdgeStatus?.(...a);
  }
  clearStatus(...a: Parameters<StatusApi['clearStatus']>): void {
    (this.#flow as Partial<StatusApi> | null)?.clearStatus?.(...a);
  }
  getStatus(
    ...a: Parameters<StatusApi['getStatus']>
  ): ReturnType<StatusApi['getStatus']> | undefined {
    return (this.#flow as Partial<StatusApi> | null)?.getStatus?.(...a);
  }
  showValidation(
    ...a: Parameters<StatusApi['showValidation']>
  ): ReturnType<StatusApi['showValidation']> | undefined {
    return (this.#flow as Partial<StatusApi> | null)?.showValidation?.(...a);
  }

  /** Plugin `export` (Token `export`): Methoden des Flows; ohne Plugin oder Flow `undefined` bzw. Fehler. */
  toSVG(...a: Parameters<ExportApi['toSVG']>): SVGSVGElement | undefined {
    return (this.#flow as Partial<ExportApi> | null)?.toSVG?.(...a);
  }
  toSVGString(...a: Parameters<ExportApi['toSVGString']>): string | undefined {
    return (this.#flow as Partial<ExportApi> | null)?.toSVGString?.(...a);
  }
  toPNG(...a: Parameters<ExportApi['toPNG']>): Promise<Blob> {
    const f = (this.#flow as Partial<ExportApi> | null)?.toPNG;
    return f
      ? f(...a)
      : Promise.reject(new Error('[flowit] <flowit-editor>: Plugin "export" fehlt'));
  }
  download(...a: Parameters<ExportApi['download']>): Promise<void> {
    const f = (this.#flow as Partial<ExportApi> | null)?.download;
    return f
      ? f(...a)
      : Promise.reject(new Error('[flowit] <flowit-editor>: Plugin "export" fehlt'));
  }

  /**
   * Token `subflows`: liefert und speichert Unter-Flows (Funktionen, daher nur per JS). Wird erst beim Oeffnen gelesen,
   * kann also jederzeit gesetzt werden. Ohne Resolver scheitert das Oeffnen (`flowit:subflowerror`, `code: 'resolve'`).
   */
  get subflowResolver(): SubflowResolver | null {
    return this.#resolver;
  }
  set subflowResolver(r: SubflowResolver | null) {
    this.#resolver = r ?? null;
  }
  /** Oeffnet einen Unter-Flow (Token `subflows`); `false` ohne Plugin, bei Fehler oder Zyklus. */
  enterSubflow(flowId: string, title?: string): Promise<boolean> {
    return this.#subflows?.enter(flowId, title) ?? Promise.resolve(false);
  }
  /** Geht `levels` Ebenen zurueck (Default 1). */
  leaveSubflow(levels?: number): Promise<boolean> {
    return this.#subflows?.leave(levels) ?? Promise.resolve(false);
  }
  /** Flow-IDs von der Wurzel bis zur aktuellen Ebene; leer ohne Plugin. */
  subflowPath(): string[] {
    return this.#subflows?.path() ?? [];
  }

  /**
   * Node-Typen der Engine fuer den Transport `local` (Token `runner`/`engine`), z. B. `{ add: ({ a, b }) => a + b }`.
   * Wird bei jedem Lauf gelesen.
   */
  get engineNodeTypes(): Record<string, EngineNodeType> {
    return this.#engineTypes;
  }
  set engineNodeTypes(t: Record<string, EngineNodeType> | null) {
    this.#engineTypes = { ...t };
  }
  /** Startet einen Lauf (Token `runner`); im Einzelschritt laeuft er frei weiter. */
  run(inputs?: EngineInputs): Promise<RunResult> {
    return this.#runner ? this.#runner.run(inputs) : this.#noRunner();
  }
  /** Einzelschritt: startet im Einzelschritt oder laesst den naechsten Node laufen. */
  step(inputs?: EngineInputs): Promise<RunResult> {
    return this.#runner ? this.#runner.step(inputs) : this.#noRunner();
  }
  /** Bricht den laufenden Lauf ab. */
  stop(): void {
    this.#runner?.stop();
  }
  /** `idle`, `running` oder `paused`; `idle` ohne Plugin. */
  get runState(): RunnerState {
    return this.#runner?.state ?? 'idle';
  }
  /** Ausgaben des letzten Laufs auf der Start-Ebene (Node-ID -> Pin -> Wert); `{}` ohne Plugin. */
  get runOutputs(): RunOutputs {
    return this.#runner?.outputs ?? {};
  }
  /** Ausgaben einer Ebene, `path` = IDs der Subflow-Nodes wie im Laufprotokoll (`[]` = Start-Ebene); `{}` ohne Plugin. */
  outputsAt(path?: readonly string[]): RunOutputs {
    return this.#runner?.outputsAt(path) ?? {};
  }
  #noRunner(): Promise<RunResult> {
    return Promise.reject(new Error('[flowit] <flowit-editor>: Plugin "runner" fehlt'));
  }

  /** Start-Dokument: in einem Unter-Flow der Stand der Wurzelebene (siehe `SubflowsPlugin.rootJSON`). */
  #rootJSON(flow: Flow): FlowJSON {
    const sf = this.#subflows;
    return sf && sf.path().length > 1 ? sf.rootJSON() : flow.toJSON();
  }

  /**
   * Aktuelles Dokument (FlowJSON; mit `subflows` immer das Start-Dokument). Setzen laedt es (JSON-String oder Objekt),
   * in einem Unter-Flow nach `save` der Ebene auf der Wurzelebene.
   */
  get value(): FlowJSON {
    return this.#flow ? this.#rootJSON(this.#flow) : (this.#doc ?? structuredClone(EMPTY));
  }
  set value(v: FlowJSON | string | null) {
    const doc = typeof v === 'string' ? this.#parse(v, 'value') : v;
    if (!doc) return;
    if (this.#flow) {
      // Symmetrisch zum Lesen: gilt immer dem Start-Dokument; in einem Unter-Flow vorher sichern und zur Wurzel.
      if (this.subflowPath().length > 1) this.#subflows?.reset(doc);
      else this.#flow.fromJSON(doc);
      this.#syncInput();
    } else this.#doc = doc;
  }

  get nodeTypes(): Record<string, NodeType<any>> {
    return this.#nodeTypes;
  }
  set nodeTypes(t: Record<string, NodeType<any>>) {
    this.#nodeTypes = { ...t };
    if (this.#flow) for (const [k, v] of Object.entries(t)) this.#flow.registerNodeType(k, v);
  }

  /** Eigene Texte je Schluessel (siehe `FlowOptions.messages`); wirkt beim naechsten Aufbau. */
  get messages(): Record<string, string> | null {
    return this.#messages;
  }
  set messages(m: Record<string, string> | null) {
    this.#messages = m ? { ...m } : null;
    if (this.#flow) this.#scheduleRebuild();
  }

  get readonly(): boolean {
    return flag(this, 'readonly');
  }
  set readonly(on: boolean) {
    this.toggleAttribute('readonly', !!on);
  }

  connectedCallback(): void {
    // Properties, die vor dem Upgrade des Elements gesetzt wurden.
    for (const k of [
      'value',
      'nodeTypes',
      'messages',
      'subflowResolver',
      'engineNodeTypes',
    ] as const) {
      if (Object.hasOwn(this, k)) {
        const v = (this as never)[k];
        delete (this as never)[k];
        (this as never)[k] = v;
      }
    }
    this.#applyHeight();
    // Waehrend des Parsens (Script im Head ohne `defer`) fehlen die JSON-Kinder noch: erst danach aufbauen.
    if (document.readyState === 'loading') {
      if (this.#onParsed) return;
      const run = () => {
        this.#onParsed = null;
        if (this.isConnected) this.#mount();
      };
      this.#onParsed = () => document.removeEventListener('DOMContentLoaded', run);
      document.addEventListener('DOMContentLoaded', run, { once: true });
      return;
    }
    this.#mount();
  }

  disconnectedCallback(): void {
    this.#onParsed?.();
    this.#onParsed = null;
    this.#unmount();
  }

  attributeChangedCallback(name: string, old: string | null, val: string | null): void {
    if (name === 'height') {
      this.#applyHeight();
      return;
    }
    if (name === 'plugins' || name === 'blueprint') this.#loadFailed = false;
    if (old === val || !this.#flow) return;
    if (name === 'readonly') this.#flow.setReadonly(flag(this, 'readonly'));
    else if (name === 'name') this.#syncInput();
    else if (name !== 'fit-view') this.#scheduleRebuild();
  }

  #parse(text: string, source: string): FlowJSON | null {
    try {
      const j = JSON.parse(text) as Partial<FlowJSON>;
      return {
        version: 1,
        nodes: j.nodes ?? [],
        edges: j.edges ?? [],
        viewport: j.viewport ?? { x: 0, y: 0, zoom: 1 },
      };
    } catch (error) {
      this.#fail(`JSON in ${source} ist ungueltig`, error);
      return null;
    }
  }

  #fail(message: string, error?: unknown): void {
    console.warn(`[flowit] <flowit-editor>: ${message}`, error ?? '');
    this.dispatchEvent(
      new CustomEvent('flowit:error', { detail: { message, error }, bubbles: true }),
    );
  }

  /** Kind-Script: Dokument (ohne Kennzeichnung), `data-pin-types` oder `data-plugin-options`. */
  #script(kind: 'doc' | 'pin-types' | 'plugin-options'): HTMLScriptElement | null {
    for (const s of this.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')) {
      const k = s.hasAttribute('data-pin-types')
        ? 'pin-types'
        : s.hasAttribute('data-plugin-options')
          ? 'plugin-options'
          : 'doc';
      if (k === kind) return s;
    }
    return null;
  }

  /** `height` -> `--flowit-wc-height` per CSSOM (kein `style=`-Attribut, daher CSP-sicher). */
  #applyHeight(): void {
    const v = this.getAttribute('height')?.trim();
    if (!v) {
      this.style.removeProperty('--flowit-wc-height');
      return;
    }
    const ok =
      typeof CSS !== 'undefined' && CSS.supports ? CSS.supports('height', v) : LENGTH.test(v);
    if (ok) this.style.setProperty('--flowit-wc-height', v);
    else {
      this.style.removeProperty('--flowit-wc-height');
      this.#fail(`Attribut "height" ist keine gueltige CSS-Laenge: "${v}"`);
    }
  }

  /** Optionen je Token aus `script[data-plugin-options]`; Parse-Fehler nur mit `report` melden. */
  #pluginOptions(report = false): Record<string, unknown> {
    try {
      const s = this.#script('plugin-options');
      if (s) return JSON.parse(s.textContent || '{}') as Record<string, unknown>;
    } catch (error) {
      if (report) this.#fail('JSON in script[data-plugin-options] ist ungueltig', error);
    }
    return {};
  }

  /**
   * Tokens des Attributs `plugins` (ohne Doppelte). `runner` bringt `status` mit und, beim Transport `local` ohne
   * eigene Engine, auch `engine`.
   */
  #tokens(options: Record<string, unknown>): string[] {
    const tokens = new Set((this.getAttribute('plugins') ?? '').split(/[\s,]+/).filter(Boolean));
    if (tokens.has('runner')) {
      tokens.add('status');
      const t = (options.runner as { transport?: string } | undefined)?.transport;
      if (!t || t === 'local') tokens.add('engine');
    }
    return [...tokens];
  }

  /** Plugins aus dem Attribut `plugins`; unbekannte Tokens und fehlende Fabriken melden `flowit:error`. */
  #plugins(): FlowPlugin[] {
    const options = this.#pluginOptions(true);
    const tokens = this.#tokens(options);
    if (tokens.length === 0) return [];
    const out = new Map<string, FlowPlugin>();
    const opt = (token: string) =>
      ({ ...((options[token] ?? options[camel(token)]) as object | undefined) }) as Record<
        string,
        unknown
      >;
    const make = (token: string): FlowPlugin | undefined => {
      const factory = factoryOf(token);
      if (!factory) {
        this.#fail(`Plugin "${token}" ist nicht geladen`);
        return undefined;
      }
      const o = opt(token);
      // Das Kontextmenue ohne eigene Eintraege nutzt das Clipboard-Plugin fuer Kopieren/Einfuegen.
      if (token === 'context-menu' && out.has('clipboard'))
        Object.assign(o, { clipboard: out.get('clipboard') });
      // `layout-direction="TB"` setzt die Standardrichtung des Plugins `layout`.
      const dir = this.getAttribute('layout-direction');
      if (token === 'layout' && dir && ['LR', 'RL', 'TB', 'BT'].includes(dir.toUpperCase()))
        Object.assign(o, { direction: dir.toUpperCase() });
      // Token `network-layout` (FL-113): Verfahren `force`/`circular` fuer `layout`.
      if (token === 'layout' && tokens.includes('network-layout')) {
        const net = factoryOf('network-layout') as unknown as (() => object) | undefined;
        if (net) Object.assign(o, { algorithms: { ...net(), ...(o.algorithms as object) } });
        else this.#fail('Plugin "network-layout" ist nicht geladen');
      }
      // `layout-algorithm="force"` (FL-110): Netzwerk-Layout, auch `circular` und `layered`.
      const alg = this.getAttribute('layout-algorithm');
      if (token === 'layout' && alg && ['layered', 'force', 'circular'].includes(alg))
        Object.assign(o, { algorithm: alg });
      if (token === 'subflows') Object.assign(o, this.#subflowOptions(o, out.get('history')));
      // `local` ohne eigene Engine: Referenz-Engine mit `engineNodeTypes`, bei jedem Lauf neu gelesen.
      if (token === 'runner' && (!o.transport || o.transport === 'local'))
        o.engine = {
          start: (flow, opts) => {
            const create = factoryOf('engine') as
              | ((o: { nodeTypes: Record<string, EngineNodeType> }) => LocalEngine)
              | undefined;
            if (!create) throw new Error('[flowit] <flowit-editor>: Plugin "engine" fehlt');
            return create({ nodeTypes: this.#engineTypes }).start(flow, opts);
          },
        } satisfies LocalEngine;
      try {
        return factory(o);
      } catch (error) {
        this.#fail(`Plugin "${token}" liess sich nicht anlegen`, error);
        return undefined;
      }
    };
    const known = (t: string) => (PLUGIN_TOKENS as readonly string[]).includes(t);
    for (const t of tokens)
      if (!known(t)) this.#fail(`Unbekanntes Plugin "${t}" im Attribut "plugins"`);
    // Clipboard und History zuerst (Kontextmenue bzw. Subflows nutzen sie); sonst bleibt die Reihenfolge erhalten.
    const first = (t: string) => +(t === 'clipboard' || t === 'history');
    // `engine` ist kein FlowPlugin: nur die Datei wird geladen, `runner` nutzt sie.
    for (const t of tokens
      .filter((t) => known(t) && !NOT_PLUGINS.has(t))
      .sort((a, b) => first(b) - first(a))) {
      const p = make(t);
      if (p) out.set(t, p);
    }
    this.#subflows = (out.get('subflows') as SubflowsPlugin | undefined) ?? null;
    this.#runner = (out.get('runner') as RunnerPlugin | undefined) ?? null;
    return tokens.flatMap((t) => out.get(t) ?? []);
  }

  /**
   * Optionen des Plugins `subflows`: `resolve`/`save`/`title` ueber `subflowResolver`, `breadcrumb` als
   * `"top-left"`, `"none"`/`false` oder CSS-Selektor eines Containers, Undo je Ebene mit dem Token `history`.
   */
  #subflowOptions(o: Record<string, unknown>, history?: FlowPlugin): Partial<SubflowsOptions> {
    const r = () => this.#resolver;
    const out: Partial<SubflowsOptions> = {
      resolve: (id) =>
        r()?.resolve(id) ?? Promise.reject(new Error('<flowit-editor>: subflowResolver fehlt')),
      save: (id, json) => r()?.save?.(id, json),
      title: (id, json) => r()?.title?.(id, json),
    };
    if (history) out.history = history as unknown as SubflowsOptions['history'];
    const b = o.breadcrumb;
    if (b === 'none' || b === false) out.breadcrumb = false;
    else if (typeof b === 'string' && b !== 'top-left') {
      const el = document.querySelector<HTMLElement>(b);
      if (el) out.breadcrumb = el;
      else {
        out.breadcrumb = 'top-left';
        this.#fail(`subflows: Breadcrumb-Container "${b}" nicht gefunden`);
      }
    }
    return out;
  }

  #options(): FlowOptions {
    const opts: FlowOptions = { nodeTypes: this.#nodeTypes };
    const min = num(this.getAttribute('min-zoom'));
    const max = num(this.getAttribute('max-zoom'));
    if (min !== undefined) opts.minZoom = min;
    if (max !== undefined) opts.maxZoom = max;
    // `translate-extent="content"` oder `"x0 y0 x1 y1"` (FL-108); anderes = keine Grenze.
    const te = this.getAttribute('translate-extent')?.trim();
    if (te === 'content') opts.translateExtent = 'content';
    else if (te) {
      const v = te.split(/[\s,]+/).map(Number);
      if (v.length === 4 && v.every(Number.isFinite))
        opts.translateExtent = [
          [v[0] as number, v[1] as number],
          [v[2] as number, v[3] as number],
        ];
    }
    opts.snapToGrid = parseSnap(this.getAttribute('snap-grid'));
    const bg = this.getAttribute('background');
    if (bg !== null) {
      opts.background = (BACKGROUNDS as readonly string[]).includes(bg)
        ? (bg as (typeof BACKGROUNDS)[number])
        : false;
    }
    opts.readonly = flag(this, 'readonly');
    const label = this.getAttribute('aria-label');
    if (label) opts.ariaLabel = label;
    // `culling="on|off|auto"`: Default `auto` (ab 1.000 Nodes); `off` stellt das Verhalten vor 0.2.0 her.
    const culling = this.getAttribute('culling');
    if (culling === 'on') opts.culling = true;
    else if (culling === 'off') opts.culling = false;
    if (this.hasAttribute('replace-on-max')) opts.replaceOnMax = flag(this, 'replace-on-max');
    // `reconnect-to-empty="cancel|delete|palette"` (P39); andere Werte = Default `cancel`.
    const rte = this.getAttribute('reconnect-to-empty');
    if (rte === 'delete' || rte === 'palette') opts.reconnectToEmpty = rte;
    // `default-edge-type="orthogonal"` (mit Token `routing`), `smoothstep`, ...; Edges ohne `type` zeichnen so.
    const det = this.getAttribute('default-edge-type')?.trim();
    if (det) opts.defaultEdgeType = det;
    if (this.#messages) opts.messages = this.#messages;
    const plugins = this.#plugins();

    if (flag(this, 'blueprint')) {
      const factory =
        FlowitEditorElement.blueprintFactory ??
        (globalThis as { Flowit?: { plugins?: { blueprint?: { blueprint?: BlueprintFactory } } } })
          .Flowit?.plugins?.blueprint?.blueprint;
      let pinTypes: PinType[] = [];
      const pt = this.#script('pin-types');
      try {
        if (pt) pinTypes = JSON.parse(pt.textContent || '[]') as PinType[];
      } catch (error) {
        this.#fail('JSON in script[data-pin-types] ist ungueltig', error);
      }
      // Weitere Blueprint-Optionen (`palette`, `quickAddKey`, `allowCycles`, `reroute`, `valuesInReadonly`) aus
      // `data-plugin-options`.
      const bp = this.#pluginOptions().blueprint as Partial<BlueprintOptions> | undefined;
      if (factory) plugins.push(factory({ ...bp, pinTypes: pt ? pinTypes : (bp?.pinTypes ?? []) }));
      else this.#fail('Attribut "blueprint" gesetzt, aber das Blueprint-Plugin ist nicht geladen');
    }
    if (plugins.length > 0) opts.plugins = plugins;
    return opts;
  }

  /** Plugins (Attribut `plugins`, `blueprint`), deren Fabrik fehlt; bekannte Tokens, kebab-case (P37). */
  #missing(): string[] {
    const tokens = this.#tokens(this.#pluginOptions());
    if (flag(this, 'blueprint')) tokens.push('blueprint');
    return [...new Set(tokens)].filter((t) =>
      t === 'blueprint'
        ? !(FlowitEditorElement.blueprintFactory ?? factoryOf('blueprint'))
        : (PLUGIN_TOKENS as readonly string[]).includes(t) && !factoryOf(t),
    );
  }

  /** Fehlende Plugins per `Flowit.loadPlugins` (Core-Datei) nachladen und danach aufbauen; bis dahin `aria-busy`. */
  #loadThenMount(): boolean {
    const load = (globalThis as { Flowit?: { loadPlugins?: (n: string[]) => Promise<void> } })
      .Flowit?.loadPlugins;
    const missing = this.#missing();
    if (missing.length === 0 || !load || this.#loadFailed) return false;
    this.#loading = true;
    this.setAttribute('aria-busy', 'true');
    const done = () => {
      this.#loading = false;
      this.removeAttribute('aria-busy');
      if (this.isConnected && !this.#flow) this.#mount();
    };
    load(missing).then(done, (error) => {
      this.#loadFailed = true;
      this.#fail(error.message, error);
      done();
    });
    return true;
  }

  #mount(): void {
    if (this.#flow) return;
    if (this.#loading || this.#loadThenMount()) return;
    if (!this.#doc) {
      const s = this.#script('doc');
      this.#doc = s ? this.#parse(s.textContent || '', 'script[type="application/json"]') : null;
    }
    const doc = this.#doc ?? EMPTY;
    const opts = this.#options();
    opts.nodes = structuredClone(doc.nodes);
    opts.edges = structuredClone(doc.edges);
    opts.viewport = { ...doc.viewport };
    // Ausschnitt nur beim ersten Aufbau anpassen, nicht bei Rebuilds (Nutzer hat evtl. gepannt).
    if (!this.#mounted && flag(this, 'fit-view')) opts.fitView = true;

    const flow = createFlow(this, opts);
    this.#flow = flow;
    this.#doc = null;
    this.#mounted = true;

    for (const name of Object.keys(EVENTS) as (keyof FlowEventMap)[]) {
      if (name === 'beforedelete') continue;
      this.#offs.push(
        flow.on(name, (detail) => {
          this.dispatchEvent(new CustomEvent(`flowit:${name}`, { detail, bubbles: true }));
        }),
      );
    }
    // `beforedelete`: cancelable DOM-Event; `detail.waitUntil(promise)` fuer asynchrone Bestaetigung.
    this.#offs.push(
      flow.on('beforedelete', (e) => {
        const waits: Promise<unknown>[] = [];
        const detail = { ...e, waitUntil: (p: Promise<unknown>) => void waits.push(p) };
        const ev = new CustomEvent('flowit:beforedelete', {
          detail,
          bubbles: true,
          cancelable: true,
        });
        this.dispatchEvent(ev);
        if (ev.defaultPrevented) return false;
        return waits.length ? Promise.all(waits).then((r) => r.every((v) => v !== false)) : true;
      }),
    );
    this.#offs.push(
      flow.on('changes', (set) => {
        this.#syncInput();
        // Natives `change` nur fuer endgueltige Aenderungen (nicht waehrend eines Drags): fuer `hx-trigger="change"`.
        if (!set.transient)
          this.dispatchEvent(new CustomEvent('change', { detail: set, bubbles: true }));
      }),
    );
    this.#syncInput();
    // `init` feuerte schon innerhalb von createFlow, vor den Listenern.
    this.dispatchEvent(new CustomEvent('flowit:init', { detail: flow, bubbles: true }));
  }

  #unmount(): void {
    const flow = this.#flow;
    if (!flow) return;
    // In einem Unter-Flow: dessen Stand noch speichern, neu aufgebaut wird mit dem Start-Dokument.
    const path = this.subflowPath();
    if (path.length > 1)
      void Promise.resolve()
        .then(() => this.#resolver?.save?.(path.at(-1) as string, flow.toJSON()))
        .catch((error) => this.#fail('subflows: save beim Abbau fehlgeschlagen', error));
    this.#doc = this.#rootJSON(flow);
    this.#subflows = this.#runner = null;
    for (const off of this.#offs.splice(0)) off();
    this.dispatchEvent(new CustomEvent('flowit:destroy', { detail: flow, bubbles: true }));
    flow.destroy();
    this.#flow = null;
    this.#input?.remove();
    this.#input = null;
  }

  #scheduleRebuild(): void {
    if (this.#rebuild) return;
    this.#rebuild = true;
    queueMicrotask(() => {
      this.#rebuild = false;
      if (!this.isConnected || !this.#flow) return;
      this.#unmount();
      this.#mount();
    });
  }

  /** Haelt das versteckte Formularfeld auf dem Stand des Dokuments. */
  #syncInput(): void {
    const name = this.getAttribute('name');
    if (!name || !this.#flow) {
      this.#input?.remove();
      this.#input = null;
      return;
    }
    if (!this.#input) {
      this.#input = document.createElement('input');
      this.#input.type = 'hidden';
      this.append(this.#input);
    }
    this.#input.name = name;
    this.#input.value = JSON.stringify(this.#rootJSON(this.#flow));
  }
}

/** Registriert `<flowit-editor>` (idempotent). Die IIFE ruft das beim Laden selbst auf. */
export function defineFlowitEditor(
  options: {
    tag?: string;
    blueprint?: BlueprintFactory;
    /** Fabriken fuer das Attribut `plugins`, nach Token (`controls`, `box-select`, ...). */
    plugins?: Record<string, PluginFactory>;
  } = {},
): typeof FlowitEditorElement {
  const tag = options.tag ?? 'flowit-editor';
  if (options.blueprint) FlowitEditorElement.blueprintFactory = options.blueprint;
  if (options.plugins)
    FlowitEditorElement.pluginFactories = {
      ...FlowitEditorElement.pluginFactories,
      ...options.plugins,
    };
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, FlowitEditorElement);
  }
  return FlowitEditorElement;
}
