/**
 * Plugin comment (P29, FL-42, FL-95): Kommentar-Rahmen, geometrisch; mit `parentId` im Dokument nur per `parentId`.
 *
 * - Node-Typ `comment`, `zIndex` -1 (hinter Nodes und Edges), Groesse ueber `width`/`height`.
 * - Greifbar sind nur Kopfzeile und Rand, das Innere ist `pointer-events: none` (Pan, Box-Select, Klick auf Nodes).
 * - Drag-Expander: ein Rahmen nimmt alle Nodes mit, deren Rechteck ganz im Rahmen liegt (Index-Abfrage, auch
 *   gecullte Nodes, auch innere Rahmen); ein ChangeSet fuer alles, damit ein Undo-Schritt genuegt. Traegt das Dokument
 *   `parentId` auf Rahmen (FL-95, Rahmen-Modus des Hosts), gehen nur diese Mitglieder mit, keine Geometrie.
 *   `createAround` und `c` setzen kein `parentId`.
 * - Titel per Doppelklick (Enter uebernimmt, Escape verwirft), Farbe ueber Farbpunkte bei Selektion, Groesse per
 *   Eckgriff; je Aktion genau ein nicht-transientes `node.update` bzw. `node.add`.
 * - Taste `c` legt einen Rahmen um die Auswahl, API `createAround(ids, data?)`.
 */

import { effect, type Signal, signal, untracked } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { createId } from '../../ids.ts';
import { h } from '../../render/dom.ts';
import { applyChanges } from '../../store/changes.ts';
import type {
  ChangeSet,
  DragModifier,
  FlowChange,
  FlowContext,
  FlowNode,
  FlowPlugin,
  NodeType,
  Rect,
} from '../../types.ts';
import { type ResizeDir, resizeRect } from '../node-resizer/resize.ts';
import type { StatusApi } from '../status/index.ts';
import { contains, expandFrames, frameAround, summarize } from './frame.ts';

export { containedIds, contains, expandFrames, frameAround, summarize } from './frame.ts';

const TEXTS = {
  en: {
    'comment.title': 'Comment',
    'comment.created': 'Comment frame created',
    'comment.color': 'Color {color}',
    'comment.colors': 'Frame color',
    'comment.resize': 'Resize frame',
    'comment.edit': 'Frame title',
    'comment.collapse': 'Collapse frame',
    'comment.expand': 'Expand frame ({n} hidden)',
  },
  de: {
    'comment.title': 'Kommentar',
    'comment.created': 'Kommentar-Rahmen angelegt',
    'comment.color': 'Farbe {color}',
    'comment.colors': 'Rahmenfarbe',
    'comment.resize': 'Rahmengröße ändern',
    'comment.edit': 'Rahmentitel',
    'comment.collapse': 'Rahmen einklappen',
    'comment.expand': 'Rahmen aufklappen ({n} verborgen)',
  },
};

/** Tabler-Palette (Namen entsprechen `--tblr-<name>` und `--tblr-<name>-lt`). */
export const COMMENT_COLORS = [
  'blue',
  'azure',
  'indigo',
  'purple',
  'pink',
  'red',
  'orange',
  'yellow',
  'lime',
  'green',
  'teal',
  'cyan',
] as const;

export interface CommentOptions {
  /** Farben in der Kopfzeile (Tabler-Namen). Default: die ganze Palette. */
  colors?: readonly string[];
  /** Farbe neuer Rahmen. Default `yellow`. */
  defaultColor?: string;
  /** Taste, die einen Rahmen um die Auswahl legt. Default `c`, `''` schaltet sie ab. */
  key?: string;
  /**
   * Knopf zum Einklappen im Kopf (FL-107). Default `true`. `data.collapsed` wirkt auch ohne Knopf (Dokument, API).
   */
  collapsible?: boolean;
}

export interface CommentData {
  title?: string;
  color?: string;
  /** Eingeklappt (FL-107): Mitglieder verborgen, Rahmen nur als Kopfzeile, ihre Kanten enden am Rahmen. */
  collapsed?: boolean;
}

/** Kopfzeilen-Hoehe in Flow-Pixeln (`--flowit-comment-head`); `extent: 'parent'` haelt Mitglieder darunter. */
export const COMMENT_HEAD = 32;

export interface CommentPlugin extends FlowPlugin {
  /** Legt einen Rahmen um `ids` (ein Undo-Schritt) und liefert dessen ID; `null` ohne gueltige Nodes. */
  createAround(ids: readonly string[], data?: CommentData): string | null;
  /** Rahmen ein- oder ausklappen (ein Undo-Schritt, auch im Readonly-Modus); ohne `value` umschalten. */
  setCollapsed(id: string, value?: boolean): void;
  /** Mitglieder eines eingeklappten Rahmens (verborgen); leer, wenn er offen ist. */
  collapsedMembers(id: string): string[];
}

const MIN_W = 120;
const MIN_H = 80;
const DEFAULT_W = 320;
const DEFAULT_H = 200;
const DIRS: ResizeDir[] = ['nw', 'ne', 'sw', 'se'];

export function comment(options: CommentOptions = {}): CommentPlugin {
  const colors = options.colors ?? COMMENT_COLORS;
  const defaultColor = options.defaultColor ?? 'yellow';
  const key = options.key ?? 'c';
  const collapsible = options.collapsible !== false;
  let ctx: FlowContext | null = null;
  let t = translator(TEXTS);
  const cleanups = new WeakMap<HTMLElement, () => void>();
  /** Eingeklappte Rahmen -> verborgene Mitglieder (FL-107); geometrisch beim Einklappen eingefroren. */
  let collapsedSets = new Map<string, string[]>();
  /** Geometrische Mitglieder werden eingefroren, `parentId`-Mitglieder bei jedem Abgleich neu bestimmt. */
  let frozen = new Map<string, string[]>();
  /** Mitglied -> eingeklappte Rahmen, die es verbergen (fuer die Status-Zusammenfassung). */
  let owners = new Map<string, string[]>();
  /** Je Rahmen: Anzahl verborgener Mitglieder und Status-Zusammenfassung (Signale fuer den gemounteten Kopf). */
  const meta = new Map<string, { count: Signal<number>; summary: Signal<string> }>();
  /** Nodes des laufenden Drags (fuer `extent: 'parent'`). */
  let dragging: ReadonlySet<string> = new Set();

  const isFrame = (id: string) => ctx?.store.nodes.get(id)?.type === 'comment';

  const metaOf = (id: string) => {
    let m = meta.get(id);
    if (!m) {
      m = { count: signal(0), summary: signal('') };
      meta.set(id, m);
    }
    return m;
  };

  const dataOf = (id: string): CommentData =>
    (ctx?.store.nodes.get(id)?.data.peek() as CommentData | undefined) ?? {};

  const patchData = (id: string, patch: CommentData) => {
    if (!ctx) return;
    ctx.flow.applyChanges(
      [{ type: 'node.update', id, patch: { data: { ...dataOf(id), ...patch } }, prev: {} }],
      'user',
    );
  };

  const setCollapsed = (id: string, value?: boolean) => {
    if (!isFrame(id)) return;
    const next = value ?? dataOf(id).collapsed !== true;
    if ((dataOf(id).collapsed === true) === next) return;
    const { collapsed: _drop, ...rest } = dataOf(id);
    ctx?.flow.applyChanges(
      [
        {
          type: 'node.update',
          id,
          patch: { data: next ? { ...rest, collapsed: true } : rest },
          prev: {},
        },
      ],
      'user',
    );
  };

  /** Status-Zusammenfassung eines eingeklappten Rahmens aus `flow.getStatus` (Plugin `status`, falls da). */
  const refreshSummary = (frameId: string) => {
    const c = ctx;
    if (!c) return;
    const get = (c.flow as Partial<StatusApi>).getStatus;
    const ids = collapsedSets.get(frameId);
    const value =
      get && ids ? summarize(ids.filter((i) => !isFrame(i)).map((i) => get(i).status)) : '';
    metaOf(frameId).summary.value = value;
  };

  /**
   * Abgleich (FL-107): eingeklappte Rahmen verbergen ihre Mitglieder per `ctx.visibility` (Grund `frame:<id>`,
   * Ersatz-Endpunkt der Rahmen). Mitglieder per `parentId` (FL-95, rekursiv) oder geometrisch (ganz im Rahmen,
   * eingefroren beim Einklappen). Laeuft nach jedem nicht-transienten Change-Set; ohne eingeklappte Rahmen O(n).
   */
  const sync = () => {
    const c = ctx;
    if (!c) return;
    const nodes = c.store.nodes;
    let byParent: Map<string, string[]> | null = null;
    const frames: string[] = [];
    for (const [id, s] of nodes) {
      if (s.type === 'comment' && (s.data.peek() as CommentData | undefined)?.collapsed === true)
        frames.push(id);
      const p = s.parentId;
      if (p && p !== id && nodes.get(p)?.type === 'comment') {
        byParent ??= new Map();
        const list = byParent.get(p);
        if (list) list.push(id);
        else byParent.set(p, [id]);
      }
    }
    if (frames.length === 0 && collapsedSets.size === 0) return;
    const nextFrozen = new Map<string, string[]>();
    const next = new Map<string, string[]>();
    for (const id of frames) {
      let members: string[];
      if (byParent) {
        const tree = byParent;
        members = expandFrames(
          [id],
          isFrame,
          () => null,
          () => [],
          tree,
        );
      } else {
        const old = frozen.get(id);
        if (old) members = old.filter((m) => nodes.has(m));
        else {
          const rect = c.culling.nodeRect(id);
          members = [];
          if (rect)
            for (const m of c.store.nodeIds.peek()) {
              if (m === id) continue;
              const r = c.culling.nodeRect(m);
              if (r && contains(rect, r)) members.push(m);
            }
        }
        nextFrozen.set(id, members);
      }
      next.set(id, members);
    }
    for (const id of collapsedSets.keys()) if (!next.has(id)) c.visibility.show(`frame:${id}`);
    for (const [id, members] of next) {
      const prev = collapsedSets.get(id);
      if (!prev || prev.length !== members.length || prev.some((m, i) => m !== members[i]))
        c.visibility.hide(`frame:${id}`, members, { proxy: id });
    }
    for (const [id, m] of meta) {
      if (!nodes.has(id)) meta.delete(id);
      else if (!next.has(id)) {
        m.count.value = 0;
        m.summary.value = '';
      }
    }
    collapsedSets = next;
    frozen = nextFrozen;
    owners = new Map();
    for (const [id, members] of next) {
      metaOf(id).count.value = members.length;
      for (const m of members) {
        const list = owners.get(m);
        if (list) list.push(id);
        else owners.set(m, [id]);
      }
      refreshSummary(id);
    }
  };

  /** `extent: 'parent'` (FL-105): Mitglied bleibt beim Ziehen im Rahmen, unter der Kopfzeile. */
  const extentModifier: DragModifier = (pos, node, cc) => {
    const p = node.parentId;
    if (node.extent !== 'parent' || !p || p === node.id || dragging.has(p)) return pos;
    const pr = cc.culling.nodeRect(p);
    const r = cc.culling.nodeRect(node.id);
    if (!pr || !r) return pos;
    const top = pr.y + (cc.store.nodes.get(p)?.type === 'comment' ? COMMENT_HEAD : 0);
    const maxX = Math.max(pr.x, pr.x + pr.width - r.width);
    const maxY = Math.max(top, pr.y + pr.height - r.height);
    return { x: Math.min(Math.max(pos.x, pr.x), maxX), y: Math.min(Math.max(pos.y, top), maxY) };
  };

  const startResize = (id: string, dir: ResizeDir, handle: HTMLElement, e: PointerEvent) => {
    const c = ctx;
    const state = c?.store.nodes.get(id);
    if (!c || !state || c.store.readonly.peek() || c.store.interaction.peek() !== 'idle') return;
    const rect = c.culling.nodeRect(id);
    if (!rect) return;
    e.preventDefault();
    e.stopPropagation();
    const { store } = c;
    const start = { ...rect };
    const limits = {
      minWidth: MIN_W,
      minHeight: MIN_H,
      maxWidth: Number.POSITIVE_INFINITY,
      maxHeight: Number.POSITIVE_INFINITY,
    };
    const x0 = e.clientX;
    const y0 = e.clientY;
    const emit = (set: ChangeSet) => c.emit('changes', set);
    const change = (r: Rect): FlowChange => ({
      type: 'node.update',
      id,
      patch: { position: { x: r.x, y: r.y }, width: r.width, height: r.height },
      prev: {},
    });
    const current = (ev: PointerEvent) => {
      const z = store.viewport.peek().zoom;
      return resizeRect(start, dir, (ev.clientX - x0) / z, (ev.clientY - y0) / z, limits);
    };
    const restore = (doEmit: boolean) =>
      applyChanges(store, [change(start)], {
        origin: 'user',
        transient: true,
        emit: doEmit ? emit : undefined,
      });

    handle.setPointerCapture(e.pointerId);
    store.interaction.value = 'drag';
    let moved = false;
    const finish = () => {
      store.interaction.value = 'idle';
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      moved = true;
      applyChanges(store, [change(current(ev))], { origin: 'user', transient: true, emit });
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const final = current(ev);
      finish();
      if (!moved) return;
      restore(false);
      applyChanges(store, [change(final)], {
        origin: 'user',
        transient: false,
        filterChanges: c.options.filterChanges,
        emit,
      });
    };
    const onCancel = () => {
      finish();
      if (moved) restore(true);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      onCancel();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  };

  const editTitle = (id: string, titleEl: HTMLElement) => {
    if (!ctx || ctx.store.readonly.peek() || titleEl.querySelector('input')) return;
    const before = dataOf(id).title ?? '';
    const input = h('input', {
      class: 'flowit-comment-input nodrag nopan',
      type: 'text',
      value: before,
      'aria-label': t('comment.edit'),
    });
    let done = false;
    const close = (commit: boolean, refocus = false) => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      input.remove();
      titleEl.hidden = false;
      if (commit && next !== before) patchData(id, { title: next });
      if (refocus) {
        const nodeEl = titleEl.closest<HTMLElement>('.flowit-node');
        setTimeout(() => {
          nodeEl?.focus();
        }, 0);
      }
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') close(true, true);
      else if (ev.key === 'Escape') close(false, true);
    });
    input.addEventListener('blur', () => close(true));
    titleEl.hidden = true;
    titleEl.after(input);
    input.focus();
    input.select();
  };

  const nodeType: NodeType<CommentData> = {
    className: 'flowit-comment',
    render(node, el) {
      const c = ctx;
      if (!c) return;
      const id = node.id;
      const titleEl = h('span', { class: 'flowit-comment-title' });
      const dots = h('div', {
        class: 'flowit-comment-colors nodrag',
        role: 'group',
        'aria-label': t('comment.colors'),
      });
      for (const color of colors) {
        const dot = h('button', {
          type: 'button',
          class: 'flowit-comment-dot',
          'data-color': color,
          'aria-label': t('comment.color', { color }),
        });
        dot.style.setProperty(
          '--_dot',
          `var(--tblr-${color}, var(--flowit-comment-${color}, ${color}))`,
        );
        dot.addEventListener('pointerdown', (e) => e.stopPropagation());
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!c.store.readonly.peek()) patchData(id, { color });
        });
        dots.append(dot);
      }
      const summaryEl = h('span', { class: 'flowit-comment-summary', 'aria-hidden': 'true' });
      const head = h('div', { class: 'flowit-comment-head' }, titleEl, summaryEl, dots);
      let toggle: HTMLElement | null = null;
      if (collapsible) {
        const btn = h('button', {
          type: 'button',
          class: 'flowit-comment-toggle nodrag',
          'aria-expanded': 'true',
          'aria-label': t('comment.collapse'),
        });
        btn.addEventListener('pointerdown', (e) => e.stopPropagation());
        btn.addEventListener('dblclick', (e) => e.stopPropagation());
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          setCollapsed(id);
        });
        head.prepend(btn);
        toggle = btn;
      }
      el.append(
        head,
        h('div', { class: 'flowit-comment-edge is-w' }),
        h('div', { class: 'flowit-comment-edge is-e' }),
        h('div', { class: 'flowit-comment-edge is-s' }),
      );
      for (const dir of DIRS) {
        const handle = h('div', {
          class: `flowit-comment-grip is-${dir} nodrag`,
          'data-dir': dir,
          'aria-hidden': 'true',
          title: t('comment.resize'),
        });
        handle.addEventListener('pointerdown', (e) => {
          if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
          startResize(id, dir, handle, e);
        });
        el.append(handle);
      }
      const state = c.store.nodes.get(id);
      const m = metaOf(id);
      const stopSize = effect(() => {
        const s = state?.size.value;
        el.style.width = `${s?.width ?? node.width ?? DEFAULT_W}px`;
        el.style.height = `${s?.height ?? node.height ?? DEFAULT_H}px`;
      });
      const stopMeta = effect(() => {
        const collapsed = (state?.data.value as CommentData | undefined)?.collapsed === true;
        const n = m.count.value;
        const sum = m.summary.value;
        el.classList.toggle('is-collapsed', collapsed);
        if (collapsed) el.dataset.flowitCount = String(n);
        else delete el.dataset.flowitCount;
        if (sum && collapsed) summaryEl.dataset.status = sum;
        else delete summaryEl.dataset.status;
        summaryEl.textContent = collapsed ? String(n) : '';
        if (toggle) {
          toggle.setAttribute('aria-expanded', String(!collapsed));
          const label = collapsed ? t('comment.expand', { n }) : t('comment.collapse');
          toggle.setAttribute('aria-label', label);
          toggle.title = label;
        }
      });
      cleanups.set(el, () => {
        stopSize();
        stopMeta();
      });
      applyData(node, el);
    },
    update: (node, el) => applyData(node, el),
    destroy(el) {
      cleanups.get(el)?.();
      cleanups.delete(el);
    },
  };
  function applyData(node: Readonly<FlowNode<CommentData>>, el: HTMLElement) {
    {
      const d = node.data ?? {};
      const title = el.querySelector<HTMLElement>('.flowit-comment-title');
      const text = d.title ?? t('comment.title');
      if (title && title.textContent !== text) title.textContent = text;
      const color = d.color ?? defaultColor;
      if (el.dataset.color !== color) {
        el.dataset.color = color;
        el.style.setProperty(
          '--flowit-comment-c',
          `var(--tblr-${color}, var(--flowit-comment-${color}, ${color}))`,
        );
        el.style.setProperty(
          '--flowit-comment-bg',
          `var(--tblr-${color}-lt, color-mix(in srgb, var(--flowit-comment-c) 14%, transparent))`,
        );
      }
      for (const dot of el.querySelectorAll<HTMLElement>('.flowit-comment-dot')) {
        dot.classList.toggle('is-active', dot.dataset.color === color);
      }
    }
  }

  const createAround = (ids: readonly string[], data: CommentData = {}): string | null => {
    const c = ctx;
    if (!c || c.store.readonly.peek()) return null;
    const rects: Rect[] = [];
    for (const id of ids) {
      const r = c.culling.nodeRect(id);
      if (r) rects.push(r);
    }
    const rect = frameAround(rects);
    if (!rect) return null;
    const id = (c.options.generateId ?? createId)();
    const node: FlowNode<CommentData> = {
      id,
      type: 'comment',
      position: { x: rect.x, y: rect.y },
      width: rect.width,
      height: rect.height,
      zIndex: -1,
      data: { title: data.title ?? t('comment.title'), color: data.color ?? defaultColor },
    };
    c.flow.applyChanges([{ type: 'node.add', node }], 'user');
    if (c.store.nodes.has(id)) {
      c.flow.setSelection({ nodes: [id] });
      c.announce(t('comment.created'));
      return id;
    }
    return null;
  };

  return {
    name: 'comment',
    createAround,
    setCollapsed,
    collapsedMembers: (id) => [...(collapsedSets.get(id) ?? [])],
    install(flow, c) {
      ctx = c;
      t = translator(TEXTS, { locale: c.locale, messages: c.options.messages });
      c.flow.registerNodeType('comment', nodeType);

      const expander = (ids: readonly string[], cc: FlowContext) => {
        // Mitglieder per `parentId` auf einen vorhandenen Rahmen (FL-95): nur lesen, einmal je Drag-Start und nur,
        // wenn ein Rahmen dabei ist. Gibt es welche, gilt nur noch `parentId` (Rahmen-Modus, wie im Layout).
        let members: Map<string, string[]> | undefined;
        if (ids.some(isFrame)) {
          members = new Map();
          for (const [id, s] of cc.store.nodes) {
            const p = s.parentId;
            if (!p || p === id || cc.store.nodes.get(p)?.type !== 'comment') continue;
            const list = members.get(p);
            if (list) list.push(id);
            else members.set(p, [id]);
          }
        }
        // Geometrisch: eingeklappte Rahmen nehmen ihre eingefrorenen (verborgenen) Mitglieder mit, keine Abfrage.
        const geometric = !members || members.size === 0;
        const open = geometric ? (id: string) => isFrame(id) && !frozen.has(id) : isFrame;
        const added = expandFrames(
          ids,
          open,
          (id) => cc.culling.nodeRect(id),
          (r) => cc.culling.nodes.query(r),
          members,
        );
        if (geometric && frozen.size > 0)
          for (const f of [...ids, ...added]) {
            const list = frozen.get(f);
            if (list) added.push(...list);
          }
        return added;
      };
      c.dragExpanders.push(expander);
      c.dragModifiers.push(extentModifier);

      const offStart = flow.on('nodedragstart', ({ nodes }) => {
        dragging = new Set(nodes.map((n) => n.id));
      });
      const offStop = flow.on('nodedragstop', () => {
        dragging = new Set();
      });
      const offChanges = flow.on('changes', (set) => {
        if (!set.transient) sync();
      });
      const stopIds = effect(() => {
        c.store.nodeIds.value;
        untracked(sync);
      });
      const offStatus = flow.on('statuschange', ({ id, kind }) => {
        if (kind !== 'node') return;
        for (const f of owners.get(id) ?? []) refreshSummary(f);
      });

      const offDbl = flow.on('nodedblclick', ({ node, event }) => {
        if (node.type !== 'comment') return;
        const target = event.target as Element | null;
        const head = target?.closest('.flowit-comment-head');
        if (!head || target?.closest('.flowit-comment-colors')) return;
        const title = head.querySelector<HTMLElement>('.flowit-comment-title');
        if (title) editTitle(node.id, title);
      });

      const offKey = key
        ? c.keymap.register(key, () => {
            const ids = c.store.selectedNodeIds.peek().filter((i) => !isFrame(i));
            if (ids.length === 0) return false;
            return createAround(ids) !== null;
          })
        : () => {};

      return () => {
        offDbl();
        offKey();
        offStart();
        offStop();
        offChanges();
        offStatus();
        stopIds();
        for (const id of collapsedSets.keys()) c.visibility.show(`frame:${id}`);
        collapsedSets = new Map();
        frozen = new Map();
        owners = new Map();
        const i = c.dragExpanders.indexOf(expander);
        if (i >= 0) c.dragExpanders.splice(i, 1);
        const j = c.dragModifiers.indexOf(extentModifier);
        if (j >= 0) c.dragModifiers.splice(j, 1);
        ctx = null;
      };
    },
  };
}
