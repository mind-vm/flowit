/**
 * Plugin `minimap` (P11): eigenes SVG in `ctx.layers.ui` mit einem Rechteck je Node und dem Viewport-Rechteck.
 * Klick/Drag auf die Karte zentriert den Viewport auf den Punkt. Folgt Drag und Zoom ueber Signale.
 */

import { effect, signal, untracked } from '@preact/signals-core';
import { translator } from '../../i18n.ts';
import { h, setClass, svg } from '../../render/dom.ts';
import type { FlowNode, FlowPlugin, Rect, Size } from '../../types.ts';
import {
  buildPaths,
  centerViewport,
  maskPath,
  minimapToFlow,
  minimapViewBox,
  type PathItem,
  viewRect,
} from './layout.ts';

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

      // Nodes: je Node ein leichter Effect, der nur die ID als schmutzig merkt. Hoechstens einmal je Frame
      // werden die geaenderten Eintraege neu gelesen und die Sammelpfade neu gebaut (FL-35). Der Viewport
      // beruehrt diesen Pfad nicht.
      const bounds = signal<Rect | null>(null);
      const items = new Map<string, PathItem>();
      const stops = new Map<string, () => void>();
      const dirty = new Set<string>();
      const paths = new Map<string, SVGPathElement>();
      let raf = 0;

      const sameRect = (a: Rect | null, b: Rect | null): boolean =>
        a === b ||
        (a !== null &&
          b !== null &&
          a.x === b.x &&
          a.y === b.y &&
          a.width === b.width &&
          a.height === b.height);

      const flush = () => {
        raf = 0;
        for (const id of dirty) {
          const st = store.nodes.get(id);
          if (!st) continue;
          if (ctx.visibility.isHidden(id, 'node')) {
            items.delete(id);
            continue;
          }
          const p = st.position.peek();
          const s = st.size.peek() ?? fallback;
          let color = '';
          if (o.nodeColor) {
            const node = flow.getNode(id);
            if (node) color = o.nodeColor(node) ?? '';
          }
          items.set(id, {
            rect: { x: p.x, y: p.y, width: s.width, height: s.height },
            color,
            selected: st.selected.peek(),
          });
        }
        dirty.clear();
        const { groups, bounds: b } = buildPaths(items.values());
        const live = new Set<string>();
        let created = false;
        for (const g of groups) {
          const key = `${g.selected ? 1 : 0}|${g.color}`;
          live.add(key);
          let el = paths.get(key);
          if (!el) {
            el = svg('path', { class: 'flowit-minimap-node' });
            el.style.fill = g.color;
            setClass(el, 'is-selected', g.selected);
            paths.set(key, el);
            created = true;
          }
          el.setAttribute('d', g.d);
        }
        for (const [key, el] of paths) {
          if (live.has(key)) continue;
          el.remove();
          paths.delete(key);
        }
        if (created) {
          // Reihenfolge: normale Gruppen zuerst, selektierte oben.
          for (const g of groups) {
            const el = paths.get(`${g.selected ? 1 : 0}|${g.color}`);
            if (el) nodesG.append(el);
          }
        }
        if (!sameRect(bounds.peek(), b)) bounds.value = b;
      };
      const schedule = () => {
        if (!raf) raf = requestAnimationFrame(flush);
      };

      const addNode = (id: string) => {
        const st = store.nodes.get(id);
        if (!st) return;
        stops.set(
          id,
          effect(() => {
            st.position.value;
            st.size.value;
            st.hidden.value;
            store.veiled.value.has(id);
            st.selected.value;
            dirty.add(id);
            schedule();
          }),
        );
      };
      const stopIds = effect(() => {
        const ids = store.nodeIds.value;
        untracked(() => {
          const keep = new Set(ids);
          for (const [id, stopNode] of [...stops]) {
            if (keep.has(id)) continue;
            stopNode();
            stops.delete(id);
            items.delete(id);
            dirty.delete(id);
            schedule();
          }
          for (const id of ids) if (!stops.has(id)) addNode(id);
        });
      });
      flush(); // erster Stand ohne Frame Verzug

      // Viewport-Rechteck, Maske und viewBox: nur Attribute, keine Node-Arbeit.
      const stop = effect(() => {
        const vp = store.viewport.value;
        const sz = size.value;
        const vr = viewRect(vp, sz);
        const vb = frozen ?? minimapViewBox(bounds.value, vr, box, o.padding ?? 0.1);
        currentVb = vb;
        root.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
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
        stopIds();
        for (const stopNode of stops.values()) stopNode();
        if (raf) cancelAnimationFrame(raf);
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
