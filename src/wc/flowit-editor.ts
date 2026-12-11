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

import { createFlow } from '../flow.ts';
import type { ExportApi } from '../plugins/export/index.ts';
import type { StatusApi } from '../plugins/status/index.ts';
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
  'node-resizer',
  'status',
  'layout',
  'routing',
  'export',
] as const;
/** Fabriken, die nicht wie ihr Token heissen (`export` ist ein reserviertes Wort). */
const FACTORY_NAMES: Record<string, string> = { export: 'exporter' };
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
  reconnectstart: true,
  reconnect: true,
  reconnectend: true,
  subflowenter: true,
  subflowleave: true,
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

  /** Aktuelles Dokument (FlowJSON). Setzen laedt es (JSON-String oder Objekt). */
  get value(): FlowJSON {
    return this.#flow ? this.#flow.toJSON() : (this.#doc ?? structuredClone(EMPTY));
  }
  set value(v: FlowJSON | string | null) {
    const doc = typeof v === 'string' ? this.#parse(v, 'value') : v;
    if (!doc) return;
    if (this.#flow) {
      this.#flow.fromJSON(doc);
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
    for (const k of ['value', 'nodeTypes', 'messages'] as const) {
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

  /** Plugins aus dem Attribut `plugins`; unbekannte Tokens und fehlende Fabriken melden `flowit:error`. */
  #plugins(): FlowPlugin[] {
    const tokens = [
      ...new Set((this.getAttribute('plugins') ?? '').split(/[\s,]+/).filter(Boolean)),
    ];
    if (tokens.length === 0) return [];
    let options: Record<string, unknown> = {};
    try {
      const s = this.#script('plugin-options');
      if (s) options = JSON.parse(s.textContent || '{}') as Record<string, unknown>;
    } catch (error) {
      this.#fail('JSON in script[data-plugin-options] ist ungueltig', error);
    }
    const out = new Map<string, FlowPlugin>();
    const make = (token: string): FlowPlugin | undefined => {
      const key = camel(token);
      const factory = factoryOf(token);
      if (!factory) {
        this.#fail(`Plugin "${token}" ist nicht geladen`);
        return undefined;
      }
      const o = { ...((options[token] ?? options[key]) as object | undefined) };
      // Das Kontextmenue ohne eigene Eintraege nutzt das Clipboard-Plugin fuer Kopieren/Einfuegen.
      if (token === 'context-menu' && out.has('clipboard'))
        Object.assign(o, { clipboard: out.get('clipboard') });
      // `layout-direction="TB"` setzt die Standardrichtung des Plugins `layout`.
      const dir = this.getAttribute('layout-direction');
      if (token === 'layout' && dir && ['LR', 'RL', 'TB', 'BT'].includes(dir.toUpperCase()))
        Object.assign(o, { direction: dir.toUpperCase() });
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
    // Clipboard zuerst, damit das Kontextmenue es kennt; die Reihenfolge der Tokens bleibt sonst erhalten.
    for (const t of tokens
      .filter((t) => known(t))
      .sort((a, b) => +(b === 'clipboard') - +(a === 'clipboard'))) {
      const p = make(t);
      if (p) out.set(t, p);
    }
    return tokens.flatMap((t) => out.get(t) ?? []);
  }

  #options(): FlowOptions {
    const opts: FlowOptions = { nodeTypes: this.#nodeTypes };
    const min = num(this.getAttribute('min-zoom'));
    const max = num(this.getAttribute('max-zoom'));
    if (min !== undefined) opts.minZoom = min;
    if (max !== undefined) opts.maxZoom = max;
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
      try {
        const pt = this.#script('pin-types');
        if (pt) pinTypes = JSON.parse(pt.textContent || '[]') as PinType[];
      } catch (error) {
        this.#fail('JSON in script[data-pin-types] ist ungueltig', error);
      }
      if (factory) plugins.push(factory({ pinTypes }));
      else this.#fail('Attribut "blueprint" gesetzt, aber das Blueprint-Plugin ist nicht geladen');
    }
    if (plugins.length > 0) opts.plugins = plugins;
    return opts;
  }

  /** Plugins (Attribut `plugins`, `blueprint`), deren Fabrik fehlt; bekannte Tokens, kebab-case (P37). */
  #missing(): string[] {
    const tokens = (this.getAttribute('plugins') ?? '').split(/[\s,]+/).filter(Boolean);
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
    this.#doc = flow.toJSON();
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
    this.#input.value = JSON.stringify(this.#flow.toJSON());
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
