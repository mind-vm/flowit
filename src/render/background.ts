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

  // Viewport-Transform per Web Animations API statt per style-Attribut: Tabler enthaelt Selektoren wie
  // `[style*=background]` in `:not(:is(...))`; damit invalidiert Blink bei jeder style-/class-Aenderung
  // den ganzen Teilbaum (bei 2.000 Nodes ~20.000 Elemente, ~120 ms Recalc pro Frame). Eine pausierte
  // Animation mit zwei gleichen Keyframes setzt den Transform ohne Attributaenderung (0,1 ms).
  // Zwei Keyframes sind noetig (bei einem zeigt die pausierte Animation den Ausgangswert), und nie
  // commitStyles() verwenden (schreibt wieder ins style-Attribut). Fallback ohne WAAPI (jsdom).
  // Messung und Begruendung: docs/performance.md.
  const vp = layers.viewport;
  const canAnimate = typeof vp.animate === 'function';
  let anim: Animation | null = null;
  const stop = effect(() => {
    const v = store.viewport.value;
    const tf = `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
    if (canAnimate) {
      const frames = [{ transform: tf }, { transform: tf }];
      if (anim) (anim.effect as KeyframeEffect).setKeyframes(frames);
      else {
        anim = vp.animate(frames, { duration: 1, fill: 'forwards' });
        anim.pause();
      }
    } else vp.style.transform = tf;
    layers.bg.style.setProperty('--flowit-bg-size', `${gap * v.zoom}px`);
    layers.bg.style.setProperty('--flowit-bg-x', `${v.x}px`);
    layers.bg.style.setProperty('--flowit-bg-y', `${v.y}px`);
  });
  return () => {
    stop();
    // cancel() lehnt `finished` ab; das ist hier gewollt und kein Fehler
    anim?.finished.catch(() => {});
    anim?.cancel();
    anim = null;
  };
}
