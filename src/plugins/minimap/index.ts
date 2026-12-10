/**
 * Plugin `minimap` (P11): eigenes SVG in `ctx.layers.ui` mit einem Rechteck je Node und dem Viewport-Rechteck.
 * Klick/Drag auf die Karte zentriert den Viewport auf den Punkt. Folgt Drag und Zoom ueber Signale.
 */

import { effect, signal } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { h, setClass, svg } from '../../render/dom.ts';
import type { FlowNode, FlowPlugin, Rect, Size } from '../../types.ts';
import { centerViewport, maskPath, minimapToFlow, minimapViewBox, viewRect } from './layout.ts';

export type MinimapPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

const TEXTS = { en: { 'minimap.label': 'Minimap' }, de: { 'minimap.label': 'Übersichtskarte' } };

export interface MinimapOptions {
  /** Ecke im Editor. Default `'bottom-right'`. */
  position?: MinimapPosition;
  /** Breite der Karte in px. Default 200. */
  width?: number;
  /** Hoehe der Karte in px. Default 140. */
  height?: number;
  /** Farbe je Node (CSS-Farbe, auch `var(--...)`); `undefined` nimmt den Default (`--flowit-minimap-node`). */
  nodeColor?: (node: FlowNode) => string | undefined;
  /** Ersatzgroesse fuer noch nicht gemessene Nodes. Default 150x40. */
  fallbackSize?: Size;
  /** Rand um Inhalt und Viewport als Anteil. Default 0.1. */
  padding?: number;
  /** Klick/Drag verschiebt den Viewport. Default `true`. */
  pannable?: boolean;
  /** `aria-label`. Default `'Minimap'` (de: `'Übersichtskarte'`). */
  label?: string;
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** Legt die MiniMap an. Verwendung: `flow.use(minimap({ nodeColor: (n) => ... }))`. */
export function minimap(options: MinimapOptions = {}): FlowPlugin {
  return {
    name: 'minimap',
    install(flow, ctx) {
      const o = options;
      const box: Size = { width: o.width ?? 200, height: o.height ?? 140 };
      const fallback = o.fallbackSize ?? { width: 150, height: 40 };
      const { store, layers } = ctx;

      const mask = svg('path', { class: 'flowit-minimap-mask', 'fill-rule': 'evenodd' });
      const view = svg('rect', { class: 'flowit-minimap-view' });
      const nodesG = svg('g', { class: 'flowit-minimap-nodes' });
      const root = svg('svg', {
        class: 'flowit-minimap-svg',
        width: box.width,
        height: box.height,
        role: 'img',
        'aria-label':
          o.label ??
          translator(TEXTS, { locale: ctx.locale, messages: ctx.options.messages })(
            'minimap.label',
          ),
      });
      root.append(nodesG, mask, view);
      const wrap = h(
        'div',
        { class: `flowit-minimap is-${o.position ?? 'bottom-right'} nodrag nopan nowheel` },
        root,
      );
      wrap.style.width = `${box.width}px`;
      wrap.style.height = `${box.height}px`;
      layers.ui.append(wrap);

      // Containergroesse als Signal, damit das Viewport-Rechteck bei Resize nachzieht.
      const readSize = (): Size => ({
        width: layers.root.clientWidth,
        height: layers.root.clientHeight,
      });
      const size = signal<Size>(readSize());
      const ro = new ResizeObserver(() => {
        size.value = readSize();
      });
      ro.observe(layers.root);

      let frozen: Rect | null = null;
      let currentVb: Rect = { x: 0, y: 0, width: box.width, height: box.height };
      const rects = new Map<string, SVGRectElement>();

      const stop = effect(() => {
        const vp = store.viewport.value;
        const sz = size.value;
        const ids = store.nodeIds.value;
        const items: { id: string; rect: Rect; sel: boolean; node: FlowNode }[] = [];
        for (const id of ids) {
          const st = store.nodes.get(id);
          if (!st) continue;
          const p = st.position.value;
          const s = st.size.value ?? fallback;
          const sel = st.selected.value;
          const node = flow.getNode(id);
          if (node) items.push({ id, rect: { x: p.x, y: p.y, ...s }, sel, node });
        }
        let bounds: Rect | null = null;
        for (const i of items) bounds = bounds ? union(bounds, i.rect) : i.rect;
        const vr = viewRect(vp, sz);
        const vb = frozen ?? minimapViewBox(bounds, vr, box, o.padding ?? 0.1);
        currentVb = vb;
        root.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);

        const live = new Set<string>();
        for (const i of items) {
          live.add(i.id);
          let r = rects.get(i.id);
          if (!r) {
            r = svg('rect', { class: 'flowit-minimap-node', rx: 2 });
            rects.set(i.id, r);
            nodesG.append(r);
          }
          r.setAttribute('x', String(i.rect.x));
          r.setAttribute('y', String(i.rect.y));
          r.setAttribute('width', String(i.rect.width));
          r.setAttribute('height', String(i.rect.height));
          setClass(r, 'is-selected', i.sel);
          r.style.fill = o.nodeColor?.(i.node) ?? '';
        }
        for (const [id, r] of rects) {
          if (!live.has(id)) {
            r.remove();
            rects.delete(id);
          }
        }

        mask.setAttribute('d', maskPath(vb, vr));
        view.setAttribute('x', String(vr.x));
        view.setAttribute('y', String(vr.y));
        view.setAttribute('width', String(vr.width));
        view.setAttribute('height', String(vr.height));
      });

      // Klick/Drag: Viewport auf den Punkt zentrieren; die viewBox bleibt waehrend der Geste eingefroren.
      const centerAt = (e: PointerEvent) => {
        const r = root.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        const p = minimapToFlow(
          {
            x: ((e.clientX - r.left) / r.width) * box.width,
            y: ((e.clientY - r.top) / r.height) * box.height,
          },
          currentVb,
          box,
        );
        flow.setViewport(centerViewport(p, store.viewport.peek().zoom, size.peek()));
      };
      const onDown = (e: PointerEvent) => {
        if (o.pannable === false || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        frozen = currentVb;
        root.setPointerCapture(e.pointerId);
        centerAt(e);
      };
      const onMove = (e: PointerEvent) => {
        if (frozen && root.hasPointerCapture(e.pointerId)) centerAt(e);
      };
      const onUp = (e: PointerEvent) => {
        if (!frozen) return;
        frozen = null;
        if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId);
        size.value = { ...size.peek() }; // viewBox neu berechnen lassen
      };
      root.addEventListener('pointerdown', onDown);
      root.addEventListener('pointermove', onMove);
      root.addEventListener('pointerup', onUp);
      root.addEventListener('pointercancel', onUp);
      setClass(wrap, 'is-pannable', o.pannable !== false);

      return () => {
        stop();
        ro.disconnect();
        root.removeEventListener('pointerdown', onDown);
        root.removeEventListener('pointermove', onMove);
        root.removeEventListener('pointerup', onUp);
        root.removeEventListener('pointercancel', onUp);
        wrap.remove();
      };
    },
  };
}
