/**
 * Plugin Helper Lines (P12): DragModifier, der Nodes an Kanten und Mitten anderer Nodes einrasten laesst
 * und die Ausrichtung als Linien im Overlay zeigt.
 *
 * - Toleranz in Screen-Pixeln (Default 6), intern durch den Zoom geteilt.
 * - Laeuft nach dem Grid-Snap und ueberstimmt ihn bei einem Treffer.
 * - Beim Multi-Drag (mehrere selektierte Nodes) ist das Plugin aus, damit die Gruppe ihre Abstaende behaelt.
 * - Die Linien verschwinden, sobald der Drag endet oder abgebrochen wird.
 */

import { effect } from '@preact/signals-core';
import { svg } from '../../render/dom.ts';
import type { DragModifier, FlowPlugin } from '../../types.ts';
import { type AlignLine, computeAlignment } from './align.ts';

export { type AlignLine, type Alignment, computeAlignment } from './align.ts';

export interface HelperLinesOptions {
  /** Einrast-Abstand in Screen-Pixeln. Default 6. */
  tolerance?: number;
}

export function helperLines(options: HelperLinesOptions = {}): FlowPlugin {
  const tolerance = options.tolerance ?? 6;
  return {
    name: 'helper-lines',
    install(_flow, ctx) {
      const { store, layers } = ctx;
      const group = svg('g', { class: 'flowit-helper-lines' });
      layers.overlay.append(group);

      const clear = () => group.replaceChildren();

      const draw = (v: AlignLine[], hz: AlignLine[]) => {
        clear();
        const { x, y, zoom } = store.viewport.peek();
        for (const l of v)
          group.append(
            svg('line', {
              class: 'flowit-helper-line',
              x1: l.pos * zoom + x,
              x2: l.pos * zoom + x,
              y1: l.from * zoom + y,
              y2: l.to * zoom + y,
            }),
          );
        for (const l of hz)
          group.append(
            svg('line', {
              class: 'flowit-helper-line',
              x1: l.from * zoom + x,
              x2: l.to * zoom + x,
              y1: l.pos * zoom + y,
              y2: l.pos * zoom + y,
            }),
          );
      };

      const modifier: DragModifier = (pos, node) => {
        const selected = store.selectedNodeIds.peek();
        if (selected.length > 1 && selected.includes(node.id)) return pos;
        const rect = { x: pos.x, y: pos.y, width: node.width ?? 0, height: node.height ?? 0 };
        const others = ctx.flow
          .getNodes()
          .filter((n) => n.id !== node.id && n.width !== undefined && n.height !== undefined)
          .map((n) => ({
            x: n.position.x,
            y: n.position.y,
            width: n.width ?? 0,
            height: n.height ?? 0,
          }));
        const a = computeAlignment(rect, others, tolerance / store.viewport.peek().zoom);
        draw(a.vLines, a.hLines);
        return { x: pos.x + a.dx, y: pos.y + a.dy };
      };
      ctx.dragModifiers.push(modifier);

      const stop = effect(() => {
        if (store.interaction.value !== 'drag') clear();
      });

      return () => {
        stop();
        const i = ctx.dragModifiers.indexOf(modifier);
        if (i >= 0) ctx.dragModifiers.splice(i, 1);
        group.remove();
      };
    },
  };
}
