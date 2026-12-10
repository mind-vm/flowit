/**
 * Plugin lod (P26, FL-36): Detailstufen nach Zoom, opt-in.
 *
 * - `simple` (Zoom < 0,6): Klasse `is-lod-simple` an den Layern `.flowit-nodes`, `.flowit-edges` und
 *   `.flowit-edge-labels` (nie an `.flowit`/`.flowit-viewport`): Node-Inhalt ausser Titel unsichtbar, keine
 *   Handles, Labels, Marker, Schatten, Edge-Hit ohne Pointer-Events.
 * - `far` (Zoom < 0,3): reine Uebersicht. `ctx.culling.suppress` (keine HTML-Nodes/-Edges ausser Pins), dafuer ein
 *   SVG im Viewport mit Sammelpfaden (je Farbe ein Pfad, ein Pfad fuer alle Edges als Geraden, einer fuer die
 *   Auswahl). Pan, Zoom, Klick-Auswahl und Box-Select laufen weiter, Doppelklick zoomt auf 1 am Punkt; Drag und
 *   Verbinden gibt es dort nicht (keine Nodes im DOM).
 * - Die Stufe wechselt nur bei `viewportchangeend`, Hineinzoomen mit Hysterese. Wegen der Layer-Klassen erben
 *   spaeter gemountete Nodes (Culling) die Stufe ohne eigenen Hook.
 */

import { effect, untracked } from '@preact/signals-core';
import { zoomAt } from '../../geometry/coords.ts';
import { setClass, svg } from '../../render/dom.ts';
import type { FlowNode, FlowPlugin, Rect, XY } from '../../types.ts';
import {
  buildOverview,
  contains,
  grow,
  hitNode,
  type LodLevel,
  nextLevel,
  type OverviewEdge,
  type OverviewNode,
} from './overview.ts';

export { buildOverview, hitNode, type LodLevel, nextLevel } from './overview.ts';

export interface LodOptions {
  /** Zoom, unter dem `simple` beginnt. Default 0,6. */
  simple?: number;
  /** Zoom, unter dem `far` beginnt. Default 0,3. */
  far?: number;
  /** Anteil ueber der Schwelle, ab dem die Stufe zurueckwechselt. Default 0,1. */
  hysteresis?: number;
  /**
   * Farbe eines Nodes in der Uebersicht (CSS-Farbe). Default: Blueprint-Farbe aus `data.color`
   * (Tabler-Name, `var(--tblr-<name>)`), sonst der neutrale Default (`--flowit-lod-node`).
   */
  color?: (node: FlowNode) => string | undefined;
}

const defaultColor = (node: FlowNode): string | undefined => {
  const c = (node.data as { color?: unknown } | undefined)?.color;
  return typeof c === 'string' && /^[a-z]+$/.test(c) ? `var(--tblr-${c}, currentColor)` : undefined;
};

/** Legt das Plugin an. Verwendung: `createFlow(el, { plugins: [lod()] })`. */
export function lod(options: LodOptions = {}): FlowPlugin {
  return {
    name: 'lod',
    install(flow, ctx) {
      const { store, layers, culling } = ctx;
      const thresholds = {
        simple: options.simple ?? 0.6,
        far: options.far ?? 0.3,
        hysteresis: options.hysteresis ?? 0.1,
      };
      const colorOf = options.color ?? defaultColor;
      const stylable = [layers.nodes, layers.edges, layers.edgeLabels];

      let level: LodLevel = 'full';
      let overview: SVGSVGElement | null = null;
      let region: Rect | null = null; // Flow-Bereich, fuer den der Pfad gebaut ist
      let items: OverviewNode[] = [];
      let raf = 0;
      let leaveTimer = 0;
      let stopSel: (() => void) | null = null;

      const g = svg('g');
      const edgesPath = svg('path', { class: 'flowit-lod-edges' });
      const selPath = svg('path', { class: 'flowit-lod-selected' });
      const nodePaths = new Map<string, SVGPathElement>();

      const viewRect = (): Rect => {
        const vp = store.viewport.peek();
        const w = layers.root.clientWidth;
        const h = layers.root.clientHeight;
        return { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, width: w / vp.zoom, height: h / vp.zoom };
      };

      /** Baut die Pfade fuer den Sichtbereich plus eine Bildschirmgroesse Rand je Seite. */
      const rebuild = (): void => {
        if (!overview) return;
        const view = viewRect();
        region = grow(view, 1);
        items = [];
        for (const id of culling.nodes.query(region)) {
          const rect = culling.nodeRect(id);
          const st = store.nodes.get(id);
          const node = flow.getNode(id);
          if (!rect || !st || !node) continue;
          items.push({ id, rect, color: colorOf(node), zIndex: st.zIndex.peek() });
        }
        const lines: OverviewEdge[] = [];
        for (const id of culling.edges.query(region)) {
          const e = store.edges.get(id);
          const from = e && culling.nodeRect(e.source);
          const to = e && culling.nodeRect(e.target);
          if (from && to) lines.push({ from, to });
        }
        const paths = buildOverview(items, lines, new Set(store.selectedNodeIds.peek()));
        for (const [key, el] of nodePaths) {
          if (!paths.nodes.has(key)) {
            el.remove();
            nodePaths.delete(key);
          }
        }
        for (const [key, d] of paths.nodes) {
          let el = nodePaths.get(key);
          if (!el) {
            el = svg('path', { class: 'flowit-lod-node' });
            if (key) el.setAttribute('fill', key);
            nodePaths.set(key, el);
            g.insertBefore(el, selPath);
          }
          el.setAttribute('d', d);
        }
        edgesPath.setAttribute('d', paths.edges);
        selPath.setAttribute('d', paths.selected);
      };

      const updateSelection = (): void => {
        const sel = new Set(store.selectedNodeIds.value);
        const d: string[] = [];
        for (const it of items) {
          if (!sel.has(it.id)) continue;
          const r = it.rect;
          d.push(`M${r.x} ${r.y}h${r.width}v${r.height}h${-r.width}z`);
        }
        selPath.setAttribute('d', d.join(''));
      };

      const schedule = (): void => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          if (level === 'far') rebuild();
        });
      };

      /** Bei Pan: neu bauen, sobald der Sichtbereich den gebauten Bereich verlaesst. */
      const onMove = (): void => {
        // Hineinzoomen in `far` auch mitten in der Geste: sonst mountet das Culling beim Herauszoomen
        // (Wheel hat erst nach 150 ms Ruhe ein Ende) tausende Nodes, die gleich wieder verschwinden.
        // Zurueck (und `simple`) wechselt nur am Gestenende.
        if (level !== 'far' && store.viewport.peek().zoom < thresholds.far) apply('far');
        if (level === 'far' && (!region || !contains(region, viewRect()))) schedule();
      };

      const mountOverview = (): void => {
        window.clearTimeout(leaveTimer);
        if (overview) return;
        overview = svg('svg', { class: 'flowit-lod-overview', 'aria-hidden': 'true' }, g);
        g.replaceChildren(edgesPath, selPath);
        layers.viewport.append(overview);
        rebuild();
        stopSel = effect(() => {
          store.selectedNodeIds.value;
          untracked(updateSelection);
        });
      };

      const unmountOverview = (): void => {
        stopSel?.();
        stopSel = null;
        overview?.remove();
        overview = null;
        region = null;
        items = [];
        nodePaths.clear();
      };

      const apply = (next: LodLevel): void => {
        if (next === level) return;
        const prev = level;
        level = next;
        const simple = next !== 'full';
        for (const el of stylable) setClass(el, 'is-lod-simple', simple);
        setClass(layers.nodes, 'is-lod-far', next === 'far');
        setClass(layers.edges, 'is-lod-far', next === 'far');
        if (next === 'far') {
          mountOverview();
          culling.suppress.value = true;
        } else if (prev === 'far') {
          culling.suppress.value = false;
          // Nodes mounten gestueckelt: die Uebersicht bleibt kurz stehen, damit kein leeres Bild entsteht.
          window.clearTimeout(leaveTimer);
          leaveTimer = window.setTimeout(() => {
            if (level !== 'far') unmountOverview();
          }, 300);
        }
      };

      const evaluate = (): void => {
        apply(nextLevel(level, store.viewport.peek().zoom, thresholds));
      };

      const offEnd = flow.on('viewportchangeend', evaluate);
      const offMove = flow.on('viewportchange', onMove);
      const offChanges = flow.on('changes', () => {
        if (level === 'far') schedule();
      });

      // Klick und Doppelklick auf die Uebersicht (die Nodes sind nicht im DOM).
      const toFlow = (e: MouseEvent): XY => {
        const b = layers.root.getBoundingClientRect();
        const vp = store.viewport.peek();
        return {
          x: (e.clientX - b.left - vp.x) / vp.zoom,
          y: (e.clientY - b.top - vp.y) / vp.zoom,
        };
      };
      const offPane = flow.on('paneclick', ({ event }) => {
        if (level !== 'far') return;
        const id = hitNode(items, toFlow(event));
        if (!id) return;
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        const cur = store.selectedNodeIds.peek();
        flow.setSelection({
          nodes: additive ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id],
          edges: additive ? [...store.selectedEdgeIds.peek()] : [],
        });
      });
      const offTap = ctx.pointer.onTap((tap) => {
        if (level !== 'far' || tap.type !== 'dblclick') return;
        const b = layers.root.getBoundingClientRect();
        const at = { x: tap.event.clientX - b.left, y: tap.event.clientY - b.top };
        const o = ctx.options;
        const vp = store.viewport.peek();
        flow.setViewport(zoomAt(vp, 1, at, o.minZoom ?? 0.1, o.maxZoom ?? 4), { duration: 200 });
      });

      evaluate();

      return () => {
        offEnd();
        offMove();
        offChanges();
        offPane();
        offTap();
        window.clearTimeout(leaveTimer);
        cancelAnimationFrame(raf);
        culling.suppress.value = false;
        for (const el of stylable) setClass(el, 'is-lod-simple', false);
        setClass(layers.nodes, 'is-lod-far', false);
        setClass(layers.edges, 'is-lod-far', false);
        unmountOverview();
      };
    },
  };
}
