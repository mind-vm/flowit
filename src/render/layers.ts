/** Baut die Layer-Struktur nach plan 1.7 in den Container. */

import type { FlowLayers, FlowOptions } from '../types.ts';
import { h, svg } from './dom.ts';

export function buildLayers(container: HTMLElement, options: FlowOptions): FlowLayers {
  const bg = h('div', { class: 'flowit-bg' });
  const edges = svg('svg', { class: 'flowit-edges' }, svg('defs'));
  const nodes = h('div', { class: 'flowit-nodes' });
  const edgeLabels = h('div', { class: 'flowit-edge-labels' });
  const viewport = h('div', { class: 'flowit-viewport' }, edges, nodes, edgeLabels);
  const overlay = svg('svg', { class: 'flowit-overlay' });
  const ui = h('div', { class: 'flowit-ui' });
  const live = h('div', {
    class: 'flowit-live visually-hidden',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  });
  const root = h(
    'div',
    {
      class: 'flowit',
      tabindex: 0,
      role: 'application',
      'aria-label': options.ariaLabel ?? 'Flow-Editor',
    },
    bg,
    viewport,
    overlay,
    ui,
    live,
  );
  container.append(root);
  return { root, bg, viewport, edges, nodes, edgeLabels, overlay, ui, live };
}
