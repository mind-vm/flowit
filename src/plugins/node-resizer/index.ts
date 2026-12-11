/**
 * Plugin node-resizer (P13): Ecken- und Kantengriffe an selektierten Nodes.
 *
 * - Griffe liegen im `ui`-Layer (Screen-Koordinaten, konstante Groesse, ueberleben Node-Re-Renders).
 * - Waehrend des Ziehens transiente ChangeSets; am Ende genau ein nicht-transientes `node.update`
 *   (`position`, `width`, `height`, `prev` = Startwerte), `filterChanges` greift darauf.
 * - Nodes mit expliziter Groesse bekommen eine feste Groesse am Element (`width`/`height`, `min-*: 0`).
 *   Das Plugin reagiert auf Groessen-Changes (auch Undo/Remote) und auf `options.nodes` mit `width`+`height`.
 */

import { effect, untracked } from '@preact/signals-core';
import { h } from '../../render/dom.ts';
import { applyChanges } from '../../store/changes.ts';
import type { ChangeSet, FlowChange, FlowContext, FlowNode, FlowPlugin } from '../../types.ts';
import { type ResizeDir, type ResizeLimits, resizeRect } from './resize.ts';

export interface NodeResizerOptions {
  /** Default 60 / 30 (Flow-Pixel). */
  minWidth?: number;
  minHeight?: number;
  /** Default unbegrenzt. */
  maxWidth?: number;
  maxHeight?: number;
  /** `selected` (Default): nur an selektierten Nodes; `always`: an allen. */
  visible?: 'selected' | 'always';
  /** Pro Node abschaltbar (Default: alle). */
  resizable?: (node: FlowNode) => boolean;
  /** Pro Node eigene Grenzen (ueberschreiben die Optionen). */
  limits?: (node: FlowNode) => Partial<ResizeLimits> | undefined;
  /**
   * `true` (Default): nie kleiner als der Inhalt. Mindestbreite ist die `min-content`-Breite, Mindesthoehe die
   * Inhaltshoehe bei der jeweiligen Breite. `false`: nur `minWidth`/`minHeight`, Inhalt darf ueberlaufen.
   */
  fitContent?: boolean;
}

/** Inhaltsgroesse des Node-Elements in Flow-Pixeln: bei `width` gegeben die Hoehe dort, sonst `min-content`. */
function contentSize(el: HTMLElement, width?: number): { width: number; height: number } {
  const s = el.style;
  const prev = [s.width, s.height, s.minWidth, s.minHeight];
  s.minWidth = '0';
  s.minHeight = '0';
  s.height = 'auto';
  s.width = width === undefined ? 'min-content' : `${width}px`;
  const size = { width: el.offsetWidth, height: el.offsetHeight };
  [s.width, s.height, s.minWidth, s.minHeight] = prev as [string, string, string, string];
  return size;
}

const DIRS: ResizeDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function nodeResizer(options: NodeResizerOptions = {}): FlowPlugin {
  return {
    name: 'node-resizer',
    install(_flow, ctx) {
      return mount(ctx, options);
    },
  };
}

function mount(ctx: FlowContext, options: NodeResizerOptions): () => void {
  const { store, layers } = ctx;
  const boxes = new Map<string, { el: HTMLElement; stop: () => void }>();
  const fixed = new Set<string>();
  let activeCancel: (() => void) | null = null;

  const nodeEl = (id: string) =>
    layers.nodes.querySelector<HTMLElement>(`.flowit-node[data-id="${CSS.escape(id)}"]`);

  /** Gleicht die feste Groesse am Node-Element mit dem Store ab. */
  const syncSize = (id: string) => {
    const el = nodeEl(id);
    const size = store.nodes.get(id)?.size.peek();
    if (!el || !size) return;
    fixed.add(id);
    el.style.width = `${size.width}px`;
    el.style.height = `${size.height}px`;
    el.style.minWidth = '0';
    el.style.minHeight = '0';
  };

  for (const n of ctx.options.nodes ?? []) {
    if (typeof n.width === 'number' && typeof n.height === 'number') syncSize(n.id);
  }

  const offChanges = ctx.flow.on('changes', (set: ChangeSet) => {
    for (const c of set.changes) {
      if (c.type === 'node.update' && ('width' in c.patch || 'height' in c.patch)) syncSize(c.id);
      else if (c.type === 'node.add' && c.node.width !== undefined && c.node.height !== undefined)
        syncSize(c.node.id);
      else if (c.type === 'node.remove') fixed.delete(c.id);
    }
  });

  const limitsOf = (node: FlowNode): ResizeLimits => ({
    minWidth: options.minWidth ?? 60,
    minHeight: options.minHeight ?? 30,
    maxWidth: options.maxWidth ?? Number.POSITIVE_INFINITY,
    maxHeight: options.maxHeight ?? Number.POSITIVE_INFINITY,
    ...options.limits?.(node),
  });

  const startResize = (id: string, dir: ResizeDir, handle: HTMLElement, e: PointerEvent) => {
    const state = store.nodes.get(id);
    const el = nodeEl(id);
    const node = ctx.flow.getNode(id);
    if (!state || !el || !node || store.readonly.peek() || store.interaction.peek() !== 'idle')
      return;
    e.preventDefault();
    e.stopPropagation();
    const size = state.size.peek() ?? { width: el.offsetWidth, height: el.offsetHeight };
    const pos = state.position.peek();
    const start = { x: pos.x, y: pos.y, width: size.width, height: size.height };
    const limits = limitsOf(node);
    const fit = options.fitContent ?? true;
    if (fit) limits.minWidth = Math.max(limits.minWidth, contentSize(el).width);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const emit = (set: ChangeSet) => ctx.emit('changes', set);

    const change = (r: typeof start): FlowChange => ({
      type: 'node.update',
      id,
      patch: { position: { x: r.x, y: r.y }, width: r.width, height: r.height },
      prev: {},
    });
    const current = (ev: PointerEvent) => {
      const z = store.viewport.peek().zoom;
      const dx = (ev.clientX - x0) / z;
      const dy = (ev.clientY - y0) / z;
      const r = resizeRect(start, dir, dx, dy, limits);
      if (!fit) return r;
      // Schmaler heisst oft hoeher (Umbruch): Mindesthoehe bei der neuen Breite messen.
      const minHeight = contentSize(el, r.width).height;
      if (r.height >= minHeight) return r;
      if (dir.includes('n') || dir.includes('s'))
        return resizeRect(start, dir, dx, dy, { ...limits, minHeight });
      return { ...r, height: minHeight }; // nur Breite gezogen: nach unten wachsen
    };
    const restore = (doEmit: boolean) =>
      applyChanges(store, [change(start)], {
        origin: 'user',
        transient: true,
        emit: doEmit ? emit : undefined,
      });

    handle.setPointerCapture(e.pointerId);
    store.interaction.value = 'drag';
    handle.classList.add('is-active');
    let moved = false;

    const finish = () => {
      activeCancel = null;
      store.interaction.value = 'idle';
      handle.classList.remove('is-active');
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
      // Start still wiederherstellen, dann ein Set mit prev = Startwerte.
      restore(false);
      applyChanges(store, [change(final)], {
        origin: 'user',
        transient: false,
        filterChanges: ctx.options.filterChanges,
        emit,
      });
      syncSize(id); // bei Veto: Element zurueck auf den Store-Stand
    };
    const onCancel = () => {
      finish();
      if (moved) {
        restore(true);
        syncSize(id);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      onCancel();
    };
    activeCancel = onCancel;
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  };

  const create = (id: string) => {
    const state = store.nodes.get(id);
    if (!state) return;
    const el = h('div', { class: 'flowit-resizer', 'data-node-id': id });
    for (const dir of DIRS) {
      const handle = h('div', {
        class: `flowit-resize-handle is-${dir}`,
        'data-dir': dir,
        'aria-hidden': 'true',
      });
      handle.addEventListener('pointerdown', (e) => {
        if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
        startResize(id, dir, handle, e);
      });
      el.append(handle);
    }
    const stop = effect(() => {
      const vp = store.viewport.value;
      const p = state.position.value;
      const s = state.size.value;
      if (!s) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      el.style.transform = `translate(${p.x * vp.zoom + vp.x}px, ${p.y * vp.zoom + vp.y}px)`;
      el.style.width = `${s.width * vp.zoom}px`;
      el.style.height = `${s.height * vp.zoom}px`;
    });
    layers.ui.append(el);
    boxes.set(id, { el, stop });
  };

  const drop = (id: string) => {
    const b = boxes.get(id);
    if (!b) return;
    b.stop();
    b.el.remove();
    boxes.delete(id);
  };

  const stopSync = effect(() => {
    const ids = store.nodeIds.value;
    const selected = store.selectedNodeIds.value;
    const ro = store.readonly.value;
    untracked(() => {
      const want = new Set<string>();
      if (!ro) {
        for (const id of options.visible === 'always' ? ids : selected) {
          const node = ctx.flow.getNode(id);
          if (node && (options.resizable?.(node) ?? true)) want.add(id);
        }
      }
      for (const id of [...boxes.keys()]) if (!want.has(id)) drop(id);
      for (const id of want) if (!boxes.has(id)) create(id);
    });
  });

  return () => {
    activeCancel?.();
    stopSync();
    offChanges();
    for (const id of [...boxes.keys()]) drop(id);
    for (const id of fixed) {
      const el = nodeEl(id);
      if (el) {
        el.style.width = '';
        el.style.height = '';
        el.style.minWidth = '';
        el.style.minHeight = '';
      }
    }
  };
}
