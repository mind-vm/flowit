/**
 * Plugin Box-Select (P12): Shift+Drag im Leeren zieht eine Selektionsbox.
 *
 * - Registriert eine Pane-Geste mit Prioritaet 10 (Pan hat 0); ohne Shift liefert sie `null`, Pan bleibt unveraendert.
 * - `mode: 'partial'` (Default) waehlt Nodes, die die Box beruehren; `'full'` nur vollstaendig umschlossene.
 * - Shift allein ersetzt die Auswahl, Shift+Strg/Cmd erweitert sie. Die Auswahl folgt der Box live.
 * - Die Box ist ein SVG-Rechteck im Overlay (Screen-Koordinaten).
 * - Treffer kommen aus `ctx.culling.nodes` (Spatial Index, FL-35), nicht aus `flow.getNodes()`.
 */

import { rectContains, rectsIntersect } from '../../geometry/bounds.ts';
import { svg } from '../../render/dom.ts';
import type { FlowPlugin, Rect, SpatialIndex, XY } from '../../types.ts';

export interface BoxSelectOptions {
  /** `partial`: Beruehren genuegt. `full`: Node muss ganz in der Box liegen. Default `partial`. */
  mode?: 'partial' | 'full';
}

/** Schwelle in Screen-Pixeln, ab der die Box erscheint. */
const THRESHOLD = 3;

/** Rechteck aus zwei Ecken (beliebige Richtung). */
export function rectFrom(a: XY, b: XY): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/** IDs der Nodes, die von `box` getroffen werden (Flow-Koordinaten). */
export function nodesInBox(
  nodes: readonly { id: string; position: XY; width?: number; height?: number }[],
  box: Rect,
  mode: 'partial' | 'full',
): string[] {
  const hit = mode === 'full' ? rectContains : rectsIntersect;
  return nodes
    .filter((n) =>
      hit(box, { x: n.position.x, y: n.position.y, width: n.width ?? 0, height: n.height ?? 0 }),
    )
    .map((n) => n.id);
}

/**
 * Wie `nodesInBox`, aber ueber den Spatial Index (FL-35): nur Nodes in den Zellen der Box werden geprueft.
 * Das Ergebnis folgt der Reihenfolge des Index (nicht der Dokumentreihenfolge).
 */
export function nodesInBoxIndexed(
  index: SpatialIndex,
  box: Rect,
  mode: 'partial' | 'full',
): string[] {
  const ids = index.query(box);
  if (mode === 'partial') return ids;
  return ids.filter((id) => {
    const r = index.get(id);
    return r !== undefined && rectContains(box, r);
  });
}

export function boxSelect(options: BoxSelectOptions = {}): FlowPlugin {
  const mode = options.mode ?? 'partial';
  return {
    name: 'box-select',
    install(flow, ctx) {
      const { store, layers } = ctx;
      return ctx.gestures.register({
        id: 'box-select',
        priority: 10,
        start(e) {
          if (!e.shiftKey || store.readonly.peek() || store.interaction.peek() !== 'idle')
            return null;
          const root = layers.root.getBoundingClientRect();
          const local = (ev: PointerEvent): XY => ({
            x: ev.clientX - root.left,
            y: ev.clientY - root.top,
          });
          const origin = local(e);
          const additive = e.metaKey || e.ctrlKey;
          const initial = [...store.selectedNodeIds.peek()];
          const initialEdges = [...store.selectedEdgeIds.peek()];
          let rect: SVGRectElement | null = null;
          let last = '';
          const noSelect = (ev: Event) => ev.preventDefault();

          const update = (ev: PointerEvent) => {
            const box = rectFrom(origin, local(ev));
            if (!rect) {
              if (Math.hypot(box.width, box.height) <= THRESHOLD) return;
              rect = svg('rect', { class: 'flowit-box-select' });
              layers.overlay.append(rect);
              store.interaction.value = 'select';
              window.addEventListener('selectstart', noSelect);
              window.getSelection()?.removeAllRanges();
            }
            rect.setAttribute('x', String(box.x));
            rect.setAttribute('y', String(box.y));
            rect.setAttribute('width', String(box.width));
            rect.setAttribute('height', String(box.height));
            const tl = flow.screenToFlow({ x: box.x, y: box.y });
            const br = flow.screenToFlow({ x: box.x + box.width, y: box.y + box.height });
            const hits = nodesInBoxIndexed(ctx.culling.nodes, rectFrom(tl, br), mode);
            const ids = additive ? [...new Set([...initial, ...hits])] : hits;
            const key = ids.join('\0');
            if (key === last) return;
            last = key;
            flow.setSelection({ nodes: ids, edges: additive ? initialEdges : [] });
          };

          const finish = () => {
            if (rect) {
              rect.remove();
              window.removeEventListener('selectstart', noSelect);
              store.interaction.value = 'idle';
            }
            rect = null;
          };

          return {
            move: update,
            end(ev) {
              update(ev);
              finish();
            },
            cancel() {
              if (rect) flow.setSelection({ nodes: initial, edges: initialEdges });
              finish();
            },
          };
        },
      });
    },
  };
}
