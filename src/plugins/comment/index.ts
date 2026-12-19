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

import { effect } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { createId } from '../../ids.ts';
import { h } from '../../render/dom.ts';
import { applyChanges } from '../../store/changes.ts';
import type {
  ChangeSet,
  FlowChange,
  FlowContext,
  FlowNode,
  FlowPlugin,
  NodeType,
  Rect,
} from '../../types.ts';
import { type ResizeDir, resizeRect } from '../node-resizer/resize.ts';
import { expandFrames, frameAround } from './frame.ts';

export { containedIds, contains, expandFrames, frameAround } from './frame.ts';

const TEXTS = {
  en: {
    'comment.title': 'Comment',
    'comment.created': 'Comment frame created',
    'comment.color': 'Color {color}',
    'comment.colors': 'Frame color',
    'comment.resize': 'Resize frame',
    'comment.edit': 'Frame title',
  },
  de: {
    'comment.title': 'Kommentar',
    'comment.created': 'Kommentar-Rahmen angelegt',
    'comment.color': 'Farbe {color}',
    'comment.colors': 'Rahmenfarbe',
    'comment.resize': 'Rahmengröße ändern',
    'comment.edit': 'Rahmentitel',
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
}

export interface CommentData {
  title?: string;
  color?: string;
}

export interface CommentPlugin extends FlowPlugin {
  /** Legt einen Rahmen um `ids` (ein Undo-Schritt) und liefert dessen ID; `null` ohne gueltige Nodes. */
  createAround(ids: readonly string[], data?: CommentData): string | null;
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
  let ctx: FlowContext | null = null;
  let t = translator(TEXTS);
  const cleanups = new WeakMap<HTMLElement, () => void>();

  const isFrame = (id: string) => ctx?.store.nodes.get(id)?.type === 'comment';

  const dataOf = (id: string): CommentData =>
    (ctx?.store.nodes.get(id)?.data.peek() as CommentData | undefined) ?? {};

  const patchData = (id: string, patch: CommentData) => {
    if (!ctx) return;
    ctx.flow.applyChanges(
      [{ type: 'node.update', id, patch: { data: { ...dataOf(id), ...patch } }, prev: {} }],
      'user',
    );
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
      el.append(
        h('div', { class: 'flowit-comment-head' }, titleEl, dots),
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
      const stop = effect(() => {
        const s = state?.size.value;
        el.style.width = `${s?.width ?? node.width ?? DEFAULT_W}px`;
        el.style.height = `${s?.height ?? node.height ?? DEFAULT_H}px`;
      });
      cleanups.set(el, stop);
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
        return expandFrames(
          ids,
          isFrame,
          (id) => cc.culling.nodeRect(id),
          (r) => cc.culling.nodes.query(r),
          members,
        );
      };
      c.dragExpanders.push(expander);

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
        const i = c.dragExpanders.indexOf(expander);
        if (i >= 0) c.dragExpanders.splice(i, 1);
        ctx = null;
      };
    },
  };
}
