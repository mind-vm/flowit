/**
 * Viewport-Transform und Hintergrund: ein Effect aus dem Viewport-Signal setzt das `transform` von
 * `.flowit-viewport` und die Background-Variablen (`--flowit-bg-size/-x/-y`, Varianten per Klasse).
 */

import { effect } from '@preact/signals-core';
import type { FlowContext } from '../types.ts';
import { setClass } from './dom.ts';

export function mountBackground(ctx: FlowContext): () => void {
  const { layers, store, options } = ctx;
  const variant = options.background === undefined ? 'dots' : options.background;
  setClass(layers.bg, 'is-lines', variant === 'lines');
  setClass(layers.bg, 'is-cross', variant === 'cross');
  setClass(layers.bg, 'is-none', variant === false);
  const parsed = Number.parseFloat(
    getComputedStyle(layers.root).getPropertyValue('--flowit-grid-gap'),
  );
  const gap = Number.isFinite(parsed) && parsed > 0 ? parsed : 20;

  return effect(() => {
    const v = store.viewport.value;
    layers.viewport.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
    layers.bg.style.setProperty('--flowit-bg-size', `${gap * v.zoom}px`);
    layers.bg.style.setProperty('--flowit-bg-x', `${v.x}px`);
    layers.bg.style.setProperty('--flowit-bg-y', `${v.y}px`);
  });
}
