/**
 * Plugin status (P36): Ausfuehrungszustand im Editor.
 *
 * - Node-Status `idle|queued|running|done|warning|error|skipped` mit Meldung, Fortschritt (0..1) und Badge;
 *   Edge-Status `active|done|error`. Reiner Laufzeitzustand: keine Changes, kein Undo, nicht in FlowJSON.
 * - Darstellung: Attribut `data-flowit-status` am Node (Rand, Statusleiste) und ein Kind `.flowit-status` mit
 *   Statuspunkt/Badge, Fortschrittsbalken und Meldungszeile. Edges ueber `ctx.edgeDecorators` (Klasse
 *   `is-status-<status>`), je Edge ein Signal, sodass nur betroffene Edges neu rechnen.
 * - Gecullte Nodes: `ctx.culling.onMount` malt den Status beim Mounten; `fromJSON` mit gleichen IDs behaelt ihn.
 * - API am Plugin und (nach `install`) additiv am Flow: `flow.setNodeStatus(...)` usw.
 */

import { batch, type Signal, signal } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { h } from '../../render/dom.ts';
import { endOf } from '../../store/store.ts';
import type { EdgeDecorator, Flow, FlowContext, FlowJSON, FlowPlugin } from '../../types.ts';
import type { ValidationError, ValidationResult } from '../format/validate.ts';
import {
  type EdgeStatus,
  edgeAuto,
  isEdgeStatus,
  isNodeStatus,
  type NodeStatus,
  normalize,
  type StatusEntry,
  type StatusOptions,
  sameEntry,
  type ValidationTargets,
  validationTargets,
} from './model.ts';

export {
  EDGE_STATUSES,
  type EdgeStatus,
  edgeAuto,
  NODE_STATUSES,
  type NodeStatus,
  normalize,
  type StatusEntry,
  type StatusOptions,
  type ValidationTargets,
  validationTargets,
} from './model.ts';

const TEXTS = {
  en: {
    'status.idle': 'Idle',
    'status.queued': 'Queued',
    'status.running': 'Running',
    'status.done': 'Done',
    'status.warning': 'Warning',
    'status.error': 'Error',
    'status.skipped': 'Skipped',
    'status.label': 'Status: {status}',
    'status.progress': 'Progress',
    'status.many': '{n} node|{n} nodes',
  },
  de: {
    'status.idle': 'Bereit',
    'status.queued': 'Wartet',
    'status.running': 'Läuft',
    'status.done': 'Fertig',
    'status.warning': 'Warnung',
    'status.error': 'Fehler',
    'status.skipped': 'Übersprungen',
    'status.label': 'Status: {status}',
    'status.progress': 'Fortschritt',
    'status.many': '{n} Node|{n} Nodes',
  },
};

export interface StatusPluginOptions {
  /** Edges zwischen laufenden Nodes bzw. von fertig nach laufend automatisch auf `active` (siehe `edgeAuto`). */
  edgesFollowNodes?: boolean;
  /** Statusaenderungen ueber die Live-Region ansagen (gedrosselt). Default `true`. */
  announce?: boolean;
  /** Drosselung der Ansagen in ms. Default 600. */
  announceMs?: number;
  /**
   * Lauf verfolgen (FL-108): Der Viewport fuehrt sanft zum zuletzt gestarteten Node (`running`), wenn er nicht schon mit
   * `padding` Abstand sichtbar ist; mit `zoom` immer mittig bei diesem Zoom. Schiebt oder zoomt der Benutzer selbst, ist
   * das Folgen aus bis zum naechsten Lauf (`clearStatus()` ohne Argument, so startet `runner` jeden Lauf). Default aus.
   */
  follow?: boolean | StatusFollowOptions;
}

export interface StatusFollowOptions {
  /** Mindestabstand des Nodes zum Rand in Screen-Pixeln. Default 48. */
  padding?: number;
  /** Fester Zoom beim Folgen; ohne bleibt der aktuelle Zoom. */
  zoom?: number;
  /** Dauer der Bewegung in ms. Default 300. */
  duration?: number;
}

export type StatusInput = NodeStatus | (StatusOptions & { status: NodeStatus });

export interface ShowValidationOptions {
  /** Schwere je Fehler; Default: `pin-cycle` und `unknown-node-type` als `warning`, sonst `error`. */
  severity?: (e: ValidationError) => 'warning' | 'error';
}

export interface ShowValidationResult {
  nodes: string[];
  edges: string[];
  unmatched: ValidationError[];
}

export interface StatusApi {
  /** Setzt den Status eines Nodes (`idle` entfernt ihn). Unbekannte IDs und Status werden ignoriert. */
  setNodeStatus(id: string, status: NodeStatus, opts?: StatusOptions): void;
  /** Mehrere Nodes (und optional Edges) in einem Schritt. */
  setStatuses(
    nodes: Record<string, StatusInput> | Map<string, StatusInput>,
    edges?: Record<string, EdgeStatus | null> | Map<string, EdgeStatus | null>,
  ): void;
  /** Setzt den Status einer Edge; `null` entfernt ihn. */
  setEdgeStatus(id: string, status: EdgeStatus | null): void;
  /** Entfernt Status der genannten Nodes/Edges, ohne Argument alle. */
  clearStatus(ids?: string | readonly string[]): void;
  /** Status eines Nodes oder einer Edge (`{ status: 'idle' }`, wenn keiner gesetzt ist). */
  getStatus(id: string): {
    status: NodeStatus | EdgeStatus;
    message?: string;
    progress?: number;
    badge?: string;
  };
  /** Zeigt ein `validate`-Ergebnis; ersetzt frueher so gesetzte Status. `json` ist das gepruefte Dokument (Default: aktuelles). */
  showValidation(
    result: Pick<ValidationResult, 'errors'>,
    json?: Pick<FlowJSON, 'nodes' | 'edges'>,
    opts?: ShowValidationOptions,
  ): ShowValidationResult;
}

export type FlowWithStatus = Flow & StatusApi;

export interface StatusPlugin extends FlowPlugin, StatusApi {}

const KEYS = [
  'setNodeStatus',
  'setStatuses',
  'setEdgeStatus',
  'clearStatus',
  'getStatus',
  'showValidation',
] as const;

interface Parts {
  wrap: HTMLElement;
  pill: HTMLElement;
  sr: HTMLElement;
  badge?: HTMLElement;
  bar?: HTMLElement;
  msg?: HTMLElement;
  open: boolean;
}

const entries = <V>(m: Record<string, V> | Map<string, V> | undefined): [string, V][] =>
  m instanceof Map ? [...m] : Object.entries(m ?? {});

/** Legt das Plugin an. Verwendung: `createFlow(el, { plugins: [status()] })`. */
export function status(options: StatusPluginOptions = {}): StatusPlugin {
  let impl: StatusApi | null = null;
  const fwd =
    <K extends (typeof KEYS)[number]>(k: K) =>
    (...a: Parameters<StatusApi[K]>): ReturnType<StatusApi[K]> =>
      (impl?.[k] as (...x: unknown[]) => unknown)?.(...a) as ReturnType<StatusApi[K]>;

  const plugin = {
    name: 'status',
    install(flow: Flow, ctx: FlowContext) {
      const t = translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages });
      const { store, layers } = ctx;
      const nodes = new Map<string, StatusEntry>();
      const edges = new Map<string, EdgeStatus>();
      const auto = new Set<string>();
      const sigs = new Map<string, Signal<EdgeStatus | null>>();
      const els = new Map<string, HTMLElement>();
      const parts = new WeakMap<HTMLElement, Parts>();
      const shown = { nodes: new Set<string>(), edges: new Set<string>() };
      let seq = 0;

      const sigOf = (id: string) => {
        let s = sigs.get(id);
        if (!s) {
          s = signal(edges.get(id) ?? null);
          sigs.set(id, s);
        }
        return s;
      };
      const decorator: EdgeDecorator = (e) => {
        const s = sigOf(e.id).value;
        return s ? { className: `is-status-${s}` } : undefined;
      };
      ctx.edgeDecorators.push(decorator);

      // --- Node-Darstellung -------------------------------------------------------------------
      const text = (e: StatusEntry) =>
        [t('status.label', { status: t(`status.${e.status}`) }), e.message]
          .filter(Boolean)
          .join('. ');

      const paint = (id: string, el: HTMLElement): void => {
        const e = nodes.get(id);
        let p = parts.get(el);
        if (!e) {
          p?.wrap.remove();
          parts.delete(el);
          el.removeAttribute('data-flowit-status');
          el.removeAttribute('aria-describedby');
          return;
        }
        el.setAttribute('data-flowit-status', e.status);
        if (!p) {
          const uid = `flowit-status-${++seq}-${Math.random().toString(36).slice(2, 7)}`;
          const pill = h(
            'span',
            { class: 'flowit-status-pill' },
            h('span', { class: 'flowit-status-dot', 'aria-hidden': 'true' }),
          );
          const sr = h('span', { class: 'flowit-status-sr' });
          const wrap = h('span', { class: 'flowit-status', id: uid }, pill, sr);
          p = { wrap, pill, sr, open: false };
          parts.set(el, p);
          el.setAttribute('aria-describedby', uid);
        }
        if (p.wrap.parentNode !== el) el.append(p.wrap);
        const { wrap, pill } = p;
        const label = t(`status.${e.status}`);
        pill.title = e.message ?? label;
        if (p.sr.textContent !== text(e)) p.sr.textContent = text(e);
        // Badge
        if (e.badge) {
          if (!p.badge) {
            p.badge = h('span', { class: 'flowit-status-badge' });
            pill.append(p.badge);
          }
          if (p.badge.textContent !== e.badge) p.badge.textContent = e.badge;
        } else if (p.badge) {
          p.badge.remove();
          p.badge = undefined;
        }
        // Fortschritt
        if (e.progress !== undefined) {
          if (!p.bar) {
            p.bar = h(
              'span',
              {
                class: 'flowit-status-bar',
                role: 'progressbar',
                'aria-label': t('status.progress'),
                'aria-valuemin': 0,
                'aria-valuemax': 100,
              },
              h('span'),
            );
            wrap.append(p.bar);
          }
          const pct = Math.round(e.progress * 100);
          p.bar.setAttribute('aria-valuenow', String(pct));
          (p.bar.firstChild as HTMLElement).style.width = `${pct}%`;
        } else if (p.bar) {
          p.bar.remove();
          p.bar = undefined;
        }
        // Meldungszeile nur bei error/warning
        if (e.message && (e.status === 'error' || e.status === 'warning')) {
          if (!p.msg) {
            const msg = h('button', {
              class: 'flowit-status-msg nodrag nopan',
              type: 'button',
              'aria-expanded': 'false',
            });
            msg.addEventListener('click', (ev) => {
              ev.stopPropagation();
              p.open = !p.open;
              msg.classList.toggle('is-open', p.open);
              msg.setAttribute('aria-expanded', String(p.open));
              const cur = nodes.get(id);
              if (cur)
                ctx.emit('statusclick', {
                  id,
                  kind: 'node',
                  status: cur.status,
                  message: cur.message,
                  event: ev,
                });
            });
            // Zeiger-Gesten (Auswahl, Drag) beginnen nicht auf der Meldung.
            msg.addEventListener('pointerdown', (ev) => ev.stopPropagation());
            p.msg = msg;
            wrap.append(msg);
          }
          if (p.msg.textContent !== e.message) p.msg.textContent = e.message;
        } else if (p.msg) {
          p.msg.remove();
          p.msg = undefined;
        }
      };

      const offMount = ctx.culling.onMount((id, el) => {
        els.set(id, el);
        if (nodes.has(id)) paint(id, el);
      });
      const offUnmount = ctx.culling.onUnmount((id) => void els.delete(id));
      for (const el of layers.nodes.querySelectorAll<HTMLElement>('.flowit-node')) {
        if (el.dataset.id) els.set(el.dataset.id, el);
      }

      // --- Ansagen (gedrosselt) ------------------------------------------------------------------
      const pending = new Map<NodeStatus, string[]>();
      let timer = 0;
      const nameOf = (id: string) => {
        const n = flow.getNode(id);
        if (!n) return id;
        if (ctx.options.nodeAriaLabel) return ctx.options.nodeAriaLabel(n);
        const l = (n.data as { label?: unknown } | undefined)?.label;
        return typeof l === 'string' || typeof l === 'number' ? String(l) : id;
      };
      const flush = () => {
        timer = 0;
        const out: string[] = [];
        for (const [s, ids] of pending) {
          const who =
            ids.length <= 2 ? ids.map(nameOf).join(', ') : t('status.many', { n: ids.length });
          out.push(`${who}: ${t(`status.${s}`)}`);
        }
        pending.clear();
        if (out.length) ctx.announce(out.join('. '));
      };
      const queue = (id: string, s: NodeStatus) => {
        if (options.announce === false || (s !== 'done' && s !== 'warning' && s !== 'error'))
          return;
        const l = pending.get(s) ?? [];
        l.push(id);
        pending.set(s, l);
        if (!timer) timer = window.setTimeout(flush, options.announceMs ?? 600);
      };

      // --- Lauf verfolgen (FL-108) -------------------------------------------------------------------
      const fo = options.follow ? (options.follow === true ? {} : options.follow) : null;
      let paused = false;
      let ours = 0;
      let followId: string | null = null;
      let raf = 0;
      const goTo = () => {
        raf = 0;
        // Verborgen (eingeklappter Rahmen, FL-107): zum sichtbaren Ersatz.
        const id = followId && endOf(store, followId);
        followId = null;
        const r = id && !paused && fo ? ctx.culling.nodeRect(id) : null;
        const { clientWidth: w, clientHeight: hh } = layers.root;
        if (!r || !fo || !w || !hh) return;
        const vp = store.viewport.peek();
        const pad = fo.padding ?? 48;
        const sx = vp.x + r.x * vp.zoom;
        const sy = vp.y + r.y * vp.zoom;
        const inside =
          sx >= pad &&
          sy >= pad &&
          sx + r.width * vp.zoom <= w - pad &&
          sy + r.height * vp.zoom <= hh - pad;
        if (fo.zoom === undefined && inside) return;
        const z = fo.zoom ?? vp.zoom;
        const duration = fo.duration ?? 300;
        ours = performance.now() + duration + 100;
        ctx.viewportApi.setViewport(
          { x: w / 2 - (r.x + r.width / 2) * z, y: hh / 2 - (r.y + r.height / 2) * z, zoom: z },
          { duration },
        );
      };
      const stopFollow = () => {
        paused = true;
        followId = null;
      };
      // Eigene Bewegung laeuft bis `ours`; jede andere Viewport-Aenderung, Pan oder Rad schaltet ab.
      const offVp = fo
        ? flow.on('viewportchange', () => {
            if (store.interaction.peek() === 'pan' || performance.now() > ours) stopFollow();
          })
        : () => {};
      if (fo) layers.root.addEventListener('wheel', stopFollow, { passive: true });

      // --- Setzen ----------------------------------------------------------------------------------
      const statusOf = (id: string): NodeStatus => nodes.get(id)?.status ?? 'idle';

      const setEdge = (id: string, next: EdgeStatus | null, isAuto = false): void => {
        if (!store.edges.has(id)) return;
        if (isAuto && next) auto.add(id);
        else auto.delete(id);
        const prev = edges.get(id) ?? null;
        if (prev === next) return;
        if (next) edges.set(id, next);
        else edges.delete(id);
        const s = sigs.get(id);
        if (s) s.value = next;
        ctx.emit('statuschange', {
          id,
          kind: 'edge',
          status: next ?? 'idle',
          prev: prev ?? 'idle',
        });
      };

      const follow = (id: string): void => {
        for (const eid of store.edgesByNode.get(id) ?? []) {
          const e = store.edges.get(eid);
          if (!e) continue;
          if (edges.has(eid) && !auto.has(eid)) continue; // manuell gesetzt: nicht ueberschreiben
          const next = edgeAuto(statusOf(e.source), statusOf(e.target));
          if (next || auto.has(eid)) setEdge(eid, next, true);
        }
      };

      const setNode = (id: string, s: NodeStatus, opts?: StatusOptions): void => {
        if (!isNodeStatus(s) || !store.nodes.has(id)) return;
        const next = normalize(s, opts);
        const prev = nodes.get(id) ?? null;
        if (sameEntry(prev, next)) return;
        if (next) nodes.set(id, next);
        else nodes.delete(id);
        const el = els.get(id);
        if (el) paint(id, el);
        const ps = prev?.status ?? 'idle';
        if (ps === s) return;
        ctx.emit('statuschange', { id, kind: 'node', status: s, prev: ps });
        queue(id, s);
        if (fo && s === 'running' && !paused) {
          followId = id;
          raf ||= requestAnimationFrame(goTo);
        }
        if (options.edgesFollowNodes) follow(id);
      };

      const api: StatusApi = {
        setNodeStatus: (id, s, opts) => setNode(id, s, opts),
        setStatuses(map, edgeMap) {
          batch(() => {
            for (const [id, v] of entries(map)) {
              if (typeof v === 'string') setNode(id, v);
              else if (v) setNode(id, v.status, v);
            }
            for (const [id, v] of entries(edgeMap)) {
              if (v === null || isEdgeStatus(v)) setEdge(id, v);
            }
          });
        },
        setEdgeStatus: (id, s) => {
          if (s === null || isEdgeStatus(s)) setEdge(id, s);
        },
        clearStatus(ids) {
          if (ids === undefined) paused = false;
          const list = ids === undefined ? [...nodes.keys(), ...edges.keys()] : [ids].flat();
          batch(() => {
            for (const id of list) {
              if (nodes.has(id)) setNode(id, 'idle');
              if (edges.has(id)) setEdge(id, null);
            }
          });
        },
        getStatus(id) {
          const n = nodes.get(id);
          if (n) return { ...n };
          return { status: edges.get(id) ?? 'idle' };
        },
        showValidation(result, json, opts) {
          const doc = json ?? flow.toJSON();
          const found: ValidationTargets = validationTargets(result, doc, opts?.severity);
          batch(() => {
            for (const id of shown.nodes) if (!found.nodes.has(id)) setNode(id, 'idle');
            for (const id of shown.edges) if (!found.edges.has(id)) setEdge(id, null);
            for (const [id, f] of found.nodes) setNode(id, f.status, { message: f.message });
            for (const id of found.edges.keys()) setEdge(id, 'error');
          });
          shown.nodes = new Set(found.nodes.keys());
          shown.edges = new Set(found.edges.keys());
          return { nodes: [...shown.nodes], edges: [...shown.edges], unmatched: found.unmatched };
        },
      };

      // Aufraeumen entfernter Nodes/Edges (gleiche ID im selben ChangeSet, z. B. fromJSON, behaelt den Status) und
      // Meldungszeile wiederherstellen, wenn ein Node ohne `update` neu rendert.
      const offChanges = flow.on('changes', (set) => {
        const gone = new Set<string>();
        const back = new Set<string>();
        const redraw: string[] = [];
        for (const c of set.changes) {
          if (c.type === 'node.remove' || c.type === 'edge.remove') gone.add(c.id);
          else if (c.type === 'node.add') back.add(c.node.id);
          else if (c.type === 'edge.add') back.add(c.edge.id);
          else if (c.type === 'node.update' && nodes.has(c.id) && 'data' in c.patch)
            redraw.push(c.id);
        }
        for (const id of gone) {
          if (back.has(id)) continue;
          nodes.delete(id);
          edges.delete(id);
          auto.delete(id);
          sigs.delete(id);
        }
        if (redraw.length)
          queueMicrotask(() => {
            for (const id of redraw) {
              const el = els.get(id);
              if (el && nodes.has(id)) paint(id, el);
            }
          });
      });

      impl = api;
      const target = flow as unknown as Record<string, unknown>;
      for (const k of KEYS) target[k] = api[k];

      return () => {
        impl = null;
        offChanges();
        offVp();
        cancelAnimationFrame(raf);
        layers.root.removeEventListener('wheel', stopFollow);
        offMount();
        offUnmount();
        clearTimeout(timer);
        for (const k of KEYS) delete target[k];
        const i = ctx.edgeDecorators.indexOf(decorator);
        if (i >= 0) ctx.edgeDecorators.splice(i, 1);
        for (const [id, el] of els) {
          nodes.delete(id);
          paint(id, el);
        }
      };
    },
    setNodeStatus: fwd('setNodeStatus'),
    setStatuses: fwd('setStatuses'),
    setEdgeStatus: fwd('setEdgeStatus'),
    clearStatus: fwd('clearStatus'),
    getStatus: (id: string) => impl?.getStatus(id) ?? { status: 'idle' as NodeStatus },
    showValidation: (...a: Parameters<StatusApi['showValidation']>) =>
      impl?.showValidation(...a) ?? { nodes: [], edges: [], unmatched: [] },
  };
  return plugin as StatusPlugin;
}
