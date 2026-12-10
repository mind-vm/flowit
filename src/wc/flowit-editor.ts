/**
 * Custom Element `<flowit-editor>` (FL-07, FL-17). Light DOM: Tabler-Styles greifen, kein Shadow-DOM.
 *
 * Fuer Hosts ohne Build (Go/templ, htmx):
 *   <link rel="stylesheet" href="flowit.css"><script src="flowit.iife.js"></script>
 *   <form><flowit-editor name="flow"><script type="application/json">{...}</script></flowit-editor></form>
 * Der aktuelle Stand steht als FlowJSON in einem versteckten `<input name>`; jedes Flow-Event kommt
 * als `CustomEvent('flowit:<name>', { detail, bubbles: true })`.
 */

import { createFlow } from '../flow.ts';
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

  /** Die Flow-Instanz; `null`, solange das Element nicht im DOM haengt. */
  get flow(): Flow | null {
    return this.#flow;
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

  get readonly(): boolean {
    return flag(this, 'readonly');
  }
  set readonly(on: boolean) {
    this.toggleAttribute('readonly', !!on);
  }

  connectedCallback(): void {
    // Properties, die vor dem Upgrade des Elements gesetzt wurden.
    for (const k of ['value', 'nodeTypes'] as const) {
      if (Object.hasOwn(this, k)) {
        const v = (this as never)[k];
        delete (this as never)[k];
        (this as never)[k] = v;
      }
    }
    this.#mount();
  }

  disconnectedCallback(): void {
    this.#unmount();
  }

  attributeChangedCallback(name: string, old: string | null, val: string | null): void {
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

  #script(pinTypes: boolean): HTMLScriptElement | null {
    for (const s of this.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')) {
      if (s.hasAttribute('data-pin-types') === pinTypes) return s;
    }
    return null;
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

    if (flag(this, 'blueprint')) {
      const factory =
        FlowitEditorElement.blueprintFactory ??
        (globalThis as { Flowit?: { plugins?: { blueprint?: { blueprint?: BlueprintFactory } } } })
          .Flowit?.plugins?.blueprint?.blueprint;
      let pinTypes: PinType[] = [];
      try {
        const pt = this.#script(true);
        if (pt) pinTypes = JSON.parse(pt.textContent || '[]') as PinType[];
      } catch (error) {
        this.#fail('JSON in script[data-pin-types] ist ungueltig', error);
      }
      if (factory) opts.plugins = [factory({ pinTypes })];
      else this.#fail('Attribut "blueprint" gesetzt, aber das Blueprint-Plugin ist nicht geladen');
    }
    return opts;
  }

  #mount(): void {
    if (this.#flow) return;
    if (!this.#doc) {
      const s = this.#script(false);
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
      this.#offs.push(
        flow.on(name, (detail) => {
          this.dispatchEvent(new CustomEvent(`flowit:${name}`, { detail, bubbles: true }));
        }),
      );
    }
    this.#offs.push(flow.on('changes', () => this.#syncInput()));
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
  options: { tag?: string; blueprint?: BlueprintFactory } = {},
): typeof FlowitEditorElement {
  const tag = options.tag ?? 'flowit-editor';
  if (options.blueprint) FlowitEditorElement.blueprintFactory = options.blueprint;
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, FlowitEditorElement);
  }
  return FlowitEditorElement;
}
