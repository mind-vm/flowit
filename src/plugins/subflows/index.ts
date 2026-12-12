/**
 * Plugin `subflows` (P42, FL-68, FL-70): Unter-Flows als eigene Dokumente, Navigation in derselben Editor-Instanz.
 *
 * - Node-Typ `subflow` verweist mit `data.flowId` auf ein FlowJSON, das der Host ueber `resolve` liefert und ueber
 *   `save` speichert. `subflow-input`/`subflow-output` im Unter-Flow bestimmen die Pins am Subflow-Node
 *   (`data.pins`, beim Verlassen und mit `refresh()` aktualisiert; Edges an entfallenen Pins werden entfernt).
 * - Oeffnen per Doppelklick, Enter oder Knopf am Node; zurueck per Breadcrumb (`nav > ol.breadcrumb`) oder Alt+Pfeil
 *   hoch. Vor jedem Wechsel `save` der aktuellen Ebene; schlaegt es fehl, bleibt die Ebene (`onError`, Ansage).
 * - Dokumenttausch ueber `flow.fromJSON`; Viewport je Ebene gemerkt, Undo je Ebene ueber `history.snapshot/restore`.
 * - Zyklen (Flow-ID schon im Pfad) werden beim Oeffnen abgelehnt und beim Anlegen eines Subflow-Nodes gemeldet.
 * - Events `subflowenter`/`subflowleave`/`subflowerror`.
 */

import { translator } from '../../i18n.ts';
import { h } from '../../render/dom.ts';
import type { FlowChange, FlowContext, FlowJSON, FlowPlugin, Viewport } from '../../types.ts';
import type { HistorySnapshot } from '../history/stack.ts';
import {
  applyPins,
  derivePins,
  INPUT,
  isCycle,
  OUTPUT,
  pinChanges,
  SUBFLOW,
  type SubflowNodeData,
} from './model.ts';
import { portNodeType, subflowNodeType } from './nodes.ts';

export {
  applyPins,
  derivePins,
  isCycle,
  pinChanges,
  portsOf,
  type SubflowNodeData,
  type SubflowPin,
  type SubflowPortData,
} from './model.ts';

const TEXTS = {
  en: {
    'subflows.nav': 'Subflow path',
    'subflows.root': 'Main flow',
    'subflows.subflow': 'Subflow',
    'subflows.input': 'Input',
    'subflows.output': 'Output',
    'subflows.open': 'Open {title}',
    'subflows.entered': 'Opened {title}',
    'subflows.left': 'Back to {title}',
    'subflows.removed':
      '{n} connection removed (pin no longer exists)|{n} connections removed (pins no longer exist)',
    'subflows.err.save': 'Could not save {title}',
    'subflows.err.resolve': 'Could not load {title}',
    'subflows.err.cycle': '{title} is already open in the path',
  },
  de: {
    'subflows.nav': 'Pfad der Unter-Flows',
    'subflows.root': 'Hauptablauf',
    'subflows.subflow': 'Unter-Flow',
    'subflows.input': 'Eingang',
    'subflows.output': 'Ausgang',
    'subflows.open': '{title} öffnen',
    'subflows.entered': '{title} geöffnet',
    'subflows.left': 'Zurück zu {title}',
    'subflows.removed':
      '{n} Verbindung entfernt (Pin entfällt)|{n} Verbindungen entfernt (Pins entfallen)',
    'subflows.err.save': '{title} konnte nicht gespeichert werden',
    'subflows.err.resolve': '{title} konnte nicht geladen werden',
    'subflows.err.cycle': '{title} ist im Pfad schon geöffnet',
  },
};

/** Fehler beim Wechsel: `save`/`resolve` warfen (bzw. lehnten ab), `cycle` = Flow schon im Pfad. */
export interface SubflowError {
  code: 'save' | 'resolve' | 'cycle';
  flowId: string;
  error?: unknown;
}

export interface SubflowsOptions {
  /** Liefert das Dokument eines Unter-Flows. */
  resolve(flowId: string): FlowJSON | Promise<FlowJSON>;
  /** Speichert eine Ebene vor jedem Wechsel. Wirft/lehnt ab = Wechsel abgebrochen. */
  save?(flowId: string, json: FlowJSON): void | Promise<void>;
  /** Titel einer Ebene im Breadcrumb. Default: `data.label` des Subflow-Nodes, sonst `flowId`. */
  title?(flowId: string, json: FlowJSON): string | undefined;
  /** Flow-ID des Start-Dokuments (fuer `save` und `path()`). Default `'root'`. */
  rootId?: string;
  /** Titel des Start-Dokuments. Default: „Hauptablauf“/„Main flow“. */
  rootTitle?: string;
  /** Breadcrumb oben links (Default), in einem eigenen Container des Hosts oder `false` (keiner). */
  breadcrumb?: 'top-left' | false | HTMLElement;
  /** Instanz des Plugins `history`: Undo-Verlauf je Ebene sichern und wiederherstellen. */
  history?: { snapshot(): HistorySnapshot; restore(s: HistorySnapshot): void };
  /** Erstes Oeffnen eines Unter-Flows: Ausschnitt einpassen statt den Viewport aus dem JSON zu nehmen. Default `true`. */
  fitView?: boolean;
  /** Fehler beim Wechsel (zusaetzlich Ansage und `console.warn`). */
  onError?(e: SubflowError): void;
}

export interface SubflowsPlugin extends FlowPlugin {
  /** Oeffnet einen Unter-Flow (speichert vorher die aktuelle Ebene); `false` bei Fehler, Zyklus oder laufendem Wechsel. */
  enter(flowId: string, title?: string): Promise<boolean>;
  /** Geht `levels` Ebenen zurueck (Default 1). */
  leave(levels?: number): Promise<boolean>;
  /** Springt zur Ebene `index` des Pfads (0 = Start-Dokument). */
  goTo(index: number): Promise<boolean>;
  /** Flow-IDs von der Wurzel bis zur aktuellen Ebene. */
  path(): string[];
  /**
   * IDs der Subflow-Nodes, ueber die die aktuelle Ebene geoeffnet wurde (Wurzel: `[]`); entspricht `path` im
   * Laufprotokoll (FL-91), der Runner zeigt damit den Status der offenen Ebene (P53).
   */
  nodePath(): string[];
  /** Laedt das Dokument eines Unter-Flows ueber die Option `resolve` (fuer den Runner, `resolve: true`). */
  load(flowId: string): Promise<FlowJSON>;
  /** Laedt die Unter-Flows aller Subflow-Nodes der Ebene und gleicht deren Pins an (ein ChangeSet); Anzahl Changes. */
  refresh(): Promise<number>;
  /**
   * Start-Dokument: auf der Wurzelebene der aktuelle Stand, sonst der Stand beim Hinabsteigen (Pins der Subflow-Nodes
   * erst nach dem Zurueckkehren aktuell). Fuer Formularfelder und `value` der Web Component.
   */
  rootJSON(): FlowJSON;
  /**
   * Sofort zurueck zur Wurzelebene (ohne Warten, auch fuer `value` der Web Component): speichert die aktuelle Ebene per
   * `save` (Fehler: `subflowerror`, der Wechsel bleibt), stellt den Undo-Stand der Wurzel her und laedt `json`
   * (Default: der gemerkte Stand der Wurzel). `subflowleave` je verlassener Ebene. Pins der Subflow-Nodes gleicht erst
   * `refresh()` an.
   */
  reset(json?: FlowJSON): void;
}

interface Level {
  flowId: string;
  title: string;
  /** Stand beim Verlassen nach unten (nur Vorfahren der aktuellen Ebene). */
  json?: FlowJSON;
  hist?: HistorySnapshot | undefined;
  /** Subflow-Node, ueber den die naechste Ebene geoeffnet wurde (Fokus beim Zurueckkehren). */
  node?: string | undefined;
}

const sig = (j: FlowJSON) => JSON.stringify([j.nodes, j.edges]);

export function subflows(options: SubflowsOptions): SubflowsPlugin {
  let ctx: FlowContext | null = null;
  let t = translator(TEXTS);
  let levels: Level[] = [];
  let busy = false;
  let list: HTMLOListElement | null = null;
  let nav: HTMLElement | null = null;
  /** Verlassene Unter-Flows: Viewport, Undo-Stand und Signatur des Dokuments beim Verlassen. */
  const memo = new Map<
    string,
    { view: Viewport; hist?: HistorySnapshot | undefined; sig: string }
  >();
  const hist = options.history;

  const say = (key: string, params: Record<string, string | number>) =>
    ctx?.announce(t(key, params));
  const titleOf = (flowId: string) => levels.find((l) => l.flowId === flowId)?.title ?? flowId;

  const fail = (code: SubflowError['code'], flowId: string, error?: unknown) => {
    console.warn(`[flowit] subflows: ${code} "${flowId}"`, error ?? '');
    say(`subflows.err.${code}`, { title: titleOf(flowId) });
    const e: SubflowError = { code, flowId, ...(error === undefined ? {} : { error }) };
    options.onError?.(e);
    ctx?.emit('subflowerror', e);
  };

  const render = () => {
    if (!list) return;
    list.replaceChildren(
      ...levels.map((l, i) => {
        const last = i === levels.length - 1;
        const li = h('li', { class: `breadcrumb-item${last ? ' active' : ''}` });
        if (last) li.append(h('span', { 'aria-current': 'page' }, l.title));
        else {
          const b = h('button', { type: 'button', class: 'flowit-subflows-link' }, l.title);
          b.addEventListener('click', () => void api.goTo(i));
          li.append(b);
        }
        return li;
      }),
    );
  };

  const setBusy = (on: boolean) => {
    busy = on;
    nav?.classList.toggle('is-busy', on);
    nav?.setAttribute('aria-busy', String(on));
  };

  /** Speichert die aktuelle Ebene; `null` bei Fehler. */
  const saveCurrent = async (): Promise<FlowJSON | null> => {
    const c = ctx as FlowContext;
    const json = c.flow.toJSON();
    const cur = levels[levels.length - 1] as Level;
    try {
      await options.save?.(cur.flowId, json);
    } catch (error) {
      fail('save', cur.flowId, error);
      return null;
    }
    return json;
  };

  const load = (json: FlowJSON, h0?: HistorySnapshot, view?: Viewport, fit = false) => {
    const c = ctx as FlowContext;
    c.flow.fromJSON(view ? { ...json, viewport: view } : json);
    if (fit) c.flow.fitView();
    if (h0 && hist) hist.restore(h0);
    render();
  };

  /** Wechsel mit Sperre; `ctx` ist gesetzt. */
  const run = async (fn: () => Promise<boolean>): Promise<boolean> => {
    if (busy || !ctx) return false;
    setBusy(true);
    try {
      return await fn();
    } finally {
      setBusy(false);
    }
  };

  const open = (nodeId: string) => {
    const d = ctx?.flow.getNode(nodeId)?.data as SubflowNodeData | undefined;
    if (d?.flowId) void enter(d.flowId, d.label, nodeId);
  };

  const enter = (flowId: string, title?: string, nodeId?: string) =>
    run(async () => {
      const c = ctx as FlowContext;
      if (isCycle(api.path(), flowId)) {
        fail('cycle', flowId);
        return false;
      }
      // Ohne Node (API): der erste Subflow-Node mit dieser flowId liefert Titel und Fokus beim Zurueckkehren.
      const via =
        c.flow.getNode(nodeId ?? '') ??
        c.flow
          .getNodes()
          .find((n) => n.type === SUBFLOW && (n.data as SubflowNodeData)?.flowId === flowId);
      const json = await saveCurrent();
      if (!json) return false;
      let child: FlowJSON;
      try {
        child = await options.resolve(flowId);
        if (!child || !Array.isArray(child.nodes)) throw new Error('kein FlowJSON');
      } catch (error) {
        fail('resolve', flowId, error);
        return false;
      }
      const cur = levels[levels.length - 1] as Level;
      cur.json = json;
      cur.hist = hist?.snapshot();
      cur.node = via?.id;
      const name =
        options.title?.(flowId, child) ?? title ?? (via?.data as SubflowNodeData)?.label ?? flowId;
      levels.push({ flowId, title: name });
      const m = memo.get(flowId);
      load(
        child,
        m && m.sig === sig(child) ? m.hist : undefined,
        m?.view,
        !m && options.fitView !== false,
      );
      c.layers.root.focus({ preventScroll: true });
      c.emit('subflowenter', { flowId, path: api.path() });
      say('subflows.entered', { title: name });
      return true;
    });

  /** Neuer bzw. geaenderter Subflow-Node, dessen `flowId` im Pfad liegt; nicht waehrend eines Ebenenwechsels. */
  const checkCycle = (n: { type?: string; data?: unknown }) => {
    const id = (n.data as SubflowNodeData | undefined)?.flowId;
    if (!busy && n.type === SUBFLOW && id && isCycle(api.path(), id)) fail('cycle', id);
  };

  const api: SubflowsPlugin = {
    name: 'subflows',
    path: () => levels.map((l) => l.flowId),
    nodePath: () => levels.slice(0, -1).map((l) => l.node ?? ''),
    load: async (flowId) => options.resolve(flowId),

    rootJSON: () =>
      (levels.length > 1 ? levels[0]?.json : undefined) ?? (ctx as FlowContext).flow.toJSON(),

    enter: (flowId, title) => enter(flowId, title),

    reset(json) {
      const c = ctx;
      if (!c) return;
      const root = levels[0] as Level;
      if (levels.length > 1) {
        const cur = levels[levels.length - 1] as Level;
        const data = c.flow.toJSON();
        void Promise.resolve()
          .then(() => options.save?.(cur.flowId, data))
          .catch((error) => fail('save', cur.flowId, error));
      }
      const doc = json ?? root.json ?? c.flow.toJSON();
      // Je verlassener Ebene der Pfad danach (wie bei `goTo`).
      const ids = api.path();
      const left = ids
        .slice(1)
        .reverse()
        .map((flowId, i) => ({ flowId, path: ids.slice(0, ids.length - 1 - i) }));
      levels = [root];
      load(doc, root.hist);
      root.json = undefined;
      root.hist = undefined;
      for (const e of left) c.emit('subflowleave', e);
    },

    leave: (n = 1) => api.goTo(levels.length - 1 - n),

    goTo: (index) =>
      run(async () => {
        const c = ctx as FlowContext;
        if (index < 0 || index >= levels.length - 1) return false;
        let json = await saveCurrent();
        if (!json) return false;
        let h0 = hist?.snapshot();
        const left: { flowId: string; path: string[] }[] = [];
        let removed = 0;
        while (levels.length - 1 > index) {
          const child = levels.pop() as Level;
          const parent = levels[levels.length - 1] as Level;
          memo.set(child.flowId, { view: json.viewport, hist: h0, sig: sig(json) });
          const r = applyPins(parent.json as FlowJSON, child.flowId, derivePins(json));
          if (r.removed.length > 0)
            console.warn(`[flowit] subflows: Edges an entfallenen Pins entfernt`, r.removed);
          removed += r.removed.length;
          json = r.json;
          h0 = parent.hist;
          left.push({ flowId: child.flowId, path: api.path() });
          // Zwischenebenen mit neuen Pins speichern; schlaegt das fehl, bleibt man dort.
          if (r.changed && levels.length - 1 > index) {
            try {
              await options.save?.(parent.flowId, json);
            } catch (error) {
              fail('save', parent.flowId, error);
              break;
            }
          }
        }
        const target = levels[levels.length - 1] as Level;
        load(json, h0);
        target.json = undefined;
        target.hist = undefined;
        for (const e of left) c.emit('subflowleave', e);
        say('subflows.left', { title: target.title });
        if (removed > 0) say('subflows.removed', { n: removed });
        // Fokus zurueck auf den Subflow-Node (ohne Pan: der gemerkte Viewport bleibt), sonst auf die Flaeche.
        const el = target.node
          ? c.layers.nodes.querySelector<HTMLElement>(`[data-id="${CSS.escape(target.node)}"]`)
          : null;
        (el ?? c.layers.root).focus({ preventScroll: true });
        return true;
      }),

    async refresh() {
      const c = ctx;
      if (!c) return 0;
      const nodes = c.flow.getNodes();
      const ids = new Set(
        nodes.flatMap((n) => (n.type === SUBFLOW ? [(n.data as SubflowNodeData)?.flowId] : [])),
      );
      const changes: FlowChange[] = [];
      for (const id of ids) {
        if (!id) continue;
        try {
          changes.push(
            ...pinChanges(nodes, c.flow.getEdges(), id, derivePins(await options.resolve(id))),
          );
        } catch (error) {
          fail('resolve', id, error);
        }
      }
      if (changes.length > 0) c.flow.applyChanges(changes, 'api');
      return changes.length;
    },

    install(flow, c) {
      ctx = c;
      t = translator(TEXTS, { locale: c.locale, messages: c.options.messages });
      levels = [
        { flowId: options.rootId ?? 'root', title: options.rootTitle ?? t('subflows.root') },
      ];
      flow.registerNodeType(SUBFLOW, subflowNodeType(t, open));
      flow.registerNodeType(INPUT, portNodeType(INPUT, t));
      flow.registerNodeType(OUTPUT, portNodeType(OUTPUT, t));

      const where = options.breadcrumb ?? 'top-left';
      if (where !== false) {
        list = h('ol', { class: 'breadcrumb flowit-subflows-list' });
        nav = h(
          'nav',
          {
            class: `flowit-subflows${where === 'top-left' ? ' is-top-left' : ''}`,
            'aria-label': t('subflows.nav'),
          },
          list,
        );
        (where === 'top-left' ? c.layers.ui : where).append(nav);
        render();
      }

      const offs = [
        flow.on('nodedblclick', ({ node }) => {
          if (node.type === SUBFLOW) open(node.id);
        }),
        c.keymap.register('Enter', (e) => {
          const el = e.target as HTMLElement;
          if (!el.classList?.contains('flowit-node') || !el.dataset.id) return false;
          if (flow.getNode(el.dataset.id)?.type !== SUBFLOW) return false;
          open(el.dataset.id);
          return true;
        }),
        // Zyklus beim Anlegen (oder Umbiegen von `data.flowId`): melden; Oeffnen lehnt `enter` ohnehin ab.
        flow.on('nodeadd', ({ node }) => checkCycle(node)),
        flow.on('nodeupdate', ({ node, fields }) => {
          if (node && fields.includes('data')) checkCycle(node);
        }),
        c.keymap.register('Alt+ArrowUp', () => {
          if (levels.length < 2) return false;
          void api.leave();
          return true;
        }),
      ];
      return () => {
        for (const o of offs) o();
        nav?.remove();
        nav = list = null;
        ctx = null;
      };
    },
  };
  return api;
}
