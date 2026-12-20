/**
 * Pan, Zoom, Pinch, Fit View (P5).
 *
 * - Pan: Pane-Geste mit niedrigster Prioritaet (0) ueber `ctx.gestures`.
 * - Wheel: Zoom um den Cursor; `ctrlKey` (Trackpad-Pinch) zoomt staerker; mit `panOnScroll` pannt das Rad.
 * - Touch-Pinch: zwei Pointer, Mittelpunkt pannt, Abstand zoomt (`ctx.pointer.registerPinch`).
 * - `ctx.viewportApi.setViewport` wird durch eine Variante mit rAF-Animation (`duration`) ersetzt;
 *   zoomTo/zoomIn/zoomOut/fitView der Defaults laufen darueber.
 * `.nopan` sperrt Pan (Arbiter), `.nowheel` laesst das Rad dem Element.
 */

import { clampZoom, panBy, zoomAt } from '../geometry/coords.ts';
import { constrainViewport } from '../geometry/extent.ts';
import type { Interaction, Viewport, XY } from '../types.ts';

/** Wheel-Delta in Pixel (Zeilen-/Seitenmodus umgerechnet). */
export function wheelPixels(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>): XY {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  return { x: e.deltaX * k, y: e.deltaY * k };
}

/** Zoom-Faktor fuer ein Wheel-Event: Trackpad-Pinch (`ctrlKey`) ist feiner aufgeloest als das Mausrad. */
export function wheelZoomFactor(deltaY: number, ctrl: boolean): number {
  const clamped = Math.max(-100, Math.min(100, deltaY));
  return 2 ** (-clamped * (ctrl ? 0.01 : 0.0025));
}

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/** Interpoliert x/y linear und den Zoom geometrisch (gleichmaessiger Zoom-Verlauf). */
export const lerpViewport = (a: Viewport, b: Viewport, t: number): Viewport => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  zoom: a.zoom * (b.zoom / a.zoom) ** t,
});

export const panzoom: Interaction = (ctx) => {
  const { store, layers } = ctx;
  const root = layers.root;
  const api = ctx.viewportApi;
  const origSetViewport = api.setViewport;
  const limits = () => ({ min: ctx.options.minZoom ?? 0.1, max: ctx.options.maxZoom ?? 4 });

  let raf = 0;
  const stopAnimation = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };

  /** Setzt den Viewport ohne Animation, nur `viewportchange`. */
  const apply = (v: Viewport) => {
    store.viewport.value = constrainViewport(ctx, v);
    ctx.emit('viewportchange', store.viewport.peek());
  };
  const finish = () => ctx.emit('viewportchangeend', store.viewport.peek());

  api.setViewport = (v, opts) => {
    stopAnimation();
    const { min, max } = limits();
    const target = constrainViewport(ctx, { x: v.x, y: v.y, zoom: clampZoom(v.zoom, min, max) });
    const duration = opts?.duration ?? 0;
    if (!(duration > 0)) {
      origSetViewport(target, opts);
      return;
    }
    const from = { ...store.viewport.peek() };
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      if (t >= 1) {
        raf = 0;
        apply(target);
        finish();
        return;
      }
      apply(lerpViewport(from, target, easeInOutCubic(t)));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };

  const rel = (e: { clientX: number; clientY: number }): XY => {
    const r = root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const beginPan = () => {
    const prevMode = store.interaction.peek();
    // Am Overlay statt am Root: class-Aenderungen an .flowit invalidieren mit Tabler den ganzen Teilbaum.
    layers.overlay.classList.add('is-panning');
    store.interaction.value = 'pan';
    return () => {
      layers.overlay.classList.remove('is-panning');
      if (store.interaction.peek() === 'pan') store.interaction.value = prevMode;
    };
  };

  // --- Pan per Pane-Drag ---
  const offGesture = ctx.gestures.register({
    id: 'panzoom.pan',
    priority: 0,
    start(e) {
      stopAnimation();
      let last = { x: e.clientX, y: e.clientY };
      let moved = false;
      const endPan = beginPan();
      const done = () => {
        endPan();
        if (moved) finish();
      };
      return {
        move(ev) {
          const dx = ev.clientX - last.x;
          const dy = ev.clientY - last.y;
          last = { x: ev.clientX, y: ev.clientY };
          if (dx === 0 && dy === 0) return;
          moved = true;
          apply(panBy(store.viewport.peek(), dx, dy));
        },
        end: done,
        cancel: done,
      };
    },
  });

  // --- Pinch mit zwei Pointern ---
  const mid = (p: PointerEvent, q: PointerEvent): XY =>
    rel({ clientX: (p.clientX + q.clientX) / 2, clientY: (p.clientY + q.clientY) / 2 });
  const dist = (p: PointerEvent, q: PointerEvent) =>
    Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY);
  const offPinch = ctx.pointer.registerPinch({
    start(a, b) {
      stopAnimation();
      const start = { ...store.viewport.peek() };
      const d0 = Math.max(1, dist(a, b));
      const m0 = mid(a, b);
      // Flow-Punkt unter dem Startmittelpunkt bleibt unter dem aktuellen Mittelpunkt.
      const fx = (m0.x - start.x) / start.zoom;
      const fy = (m0.y - start.y) / start.zoom;
      const endPan = beginPan();
      let moved = false;
      return {
        move(p, q) {
          const { min, max } = limits();
          const zoom = clampZoom((start.zoom * dist(p, q)) / d0, min, max);
          const m = mid(p, q);
          moved = true;
          apply({ x: m.x - fx * zoom, y: m.y - fy * zoom, zoom });
        },
        end() {
          endPan();
          if (moved) finish();
        },
      };
    },
  });

  // --- Wheel: Zoom um den Cursor, Trackpad-Pinch, optional Pan ---
  let wheelEnd = 0;
  const onWheel = (e: WheelEvent) => {
    const t = e.target;
    if (!(t instanceof Element) || t.closest('.nowheel, .flowit-ui')) return;
    e.preventDefault();
    stopAnimation();
    const vp = store.viewport.peek();
    const d = wheelPixels(e);
    const pinch = e.ctrlKey || e.metaKey;
    if (pinch || !ctx.options.panOnScroll) {
      const { min, max } = limits();
      const next = zoomAt(vp, vp.zoom * wheelZoomFactor(d.y, pinch), rel(e), min, max);
      if (next.zoom === vp.zoom) return;
      apply(next);
    } else {
      // Shift+Rad pannt horizontal.
      const swap = e.shiftKey && d.x === 0;
      apply(panBy(vp, swap ? -d.y : -d.x, swap ? 0 : -d.y));
    }
    // Wheel hat kein Ende-Event: viewportchangeend nach kurzer Ruhe.
    clearTimeout(wheelEnd);
    wheelEnd = window.setTimeout(finish, 150);
  };
  root.addEventListener('wheel', onWheel, { passive: false });

  return () => {
    stopAnimation();
    clearTimeout(wheelEnd);
    root.removeEventListener('wheel', onWheel);
    layers.overlay.classList.remove('is-panning');
    offGesture();
    offPinch();
    api.setViewport = origSetViewport;
  };
};
