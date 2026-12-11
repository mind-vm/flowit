/**
 * Overlay-Layer (`ctx.layers.overlay`, Screen-Koordinaten): zeichnet die Connection-Line aus
 * `store.connection` (Draft der laufenden Verbindung). P12 nutzt den Layer spaeter fuer die Selektionsbox.
 *
 * Der Pfad folgt dem Edge-Typ (`defaultEdgeType`) und der Seite des Start-Handles; bei Rueckwaerts-Drag
 * (Start am Ziel-Handle) wird er wie die spaetere Edge von Zeiger (Quelle) zum Handle (Ziel) gerechnet.
 *
 * Reconnect (P39, FL-62): Griffe an beiden Enden der einzigen ausgewaehlten Edge (`.flowit-reconnect`, `data-id`),
 * unabhaengig von der Edge-Schicht und damit vom Culling. Die Geste dazu steht in `interaction/reconnect.ts`.
 */

import { effect } from '@preact/signals-core';
import { flowToScreen } from '../geometry/coords.ts';
import { canReconnect, fixedEnd, handleAt } from '../interaction/reconnect.ts';
import { builtinEdgeTypes } from '../registry.ts';
import type { FlowContext, HandleRef, Side } from '../types.ts';
import { setClass, svg } from './dom.ts';

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

export function mountOverlay(ctx: FlowContext): () => void {
  const { store, layers, options } = ctx;
  const title = svg('title');
  const path = svg('path', { class: 'flowit-connection-path' });
  const line = svg('g', { class: 'flowit-connection-line' }, title, path);
  line.style.display = 'none';
  layers.overlay.append(line);

  const bounds = (ref: HandleRef) => handleAt(store, ref);

  const edgeType = () => {
    const name = options.defaultEdgeType ?? 'bezier';
    return options.edgeTypes?.[name] ?? builtinEdgeTypes[name] ?? builtinEdgeTypes.bezier;
  };

  const stop = effect(() => {
    const d = store.connection.value;
    const vp = store.viewport.value;
    const from = d ? bounds(d.from) : null;
    if (!d || !from) {
      line.style.display = 'none';
      setClass(line, 'is-valid', false);
      setClass(line, 'is-invalid', false);
      return;
    }
    const to = (d.target ? bounds(d.target) : null) ?? { ...d.pointer, side: OPPOSITE[from.side] };
    const a = flowToScreen(from, vp);
    const b = flowToScreen(to, vp);
    const forward = d.from.kind === 'source';
    const [s, t] = forward ? [a, b] : [b, a];
    const [sp, tp] = forward ? [from.side, to.side] : [to.side, from.side];
    const res = edgeType()?.path({
      sourceX: s.x,
      sourceY: s.y,
      sourcePosition: sp,
      targetX: t.x,
      targetY: t.y,
      targetPosition: tp,
    });
    if (!res) return;
    path.setAttribute('d', res.d);
    setClass(line, 'is-valid', d.valid === true);
    setClass(line, 'is-invalid', d.valid === false);
    title.textContent = d.valid === false ? (d.reason ?? '') : '';
    line.style.display = '';
  });

  // Reconnect-Griffe: Trefferkreis (Touch) und sichtbarer Punkt; versteckt waehrend jeder Verbindungsgeste.
  const [gs, gt] = (['source', 'target'] as const).map((end) =>
    svg(
      'g',
      { class: 'flowit-reconnect-grip', 'data-end': end },
      svg('circle', { class: 'flowit-reconnect-hit', r: 14 }),
      svg('circle', { class: 'flowit-reconnect-dot', r: 5 }),
    ),
  ) as [SVGGElement, SVGGElement];
  const grips = svg('g', { class: 'flowit-reconnect' }, gs, gt);
  layers.overlay.append(grips);
  const stopGrips = effect(() => {
    const ids = store.selectedEdgeIds.value;
    const e = ids.length === 1 ? store.edges.get(ids[0] as string) : undefined;
    const c = e && !store.connection.value && canReconnect(ctx, e.id) ? e.ends.value : null;
    const qs: { x: number; y: number }[] = [];
    for (const g of [gs, gt]) {
      // `fixedEnd(c, 'target')` ist das Quell-Ende und umgekehrt.
      const p = c && bounds(fixedEnd(c, g === gs ? 'target' : 'source'));
      if (!p) continue;
      const q = flowToScreen(p, store.viewport.value);
      qs.push(q);
      g.setAttribute('transform', `translate(${q.x} ${q.y})`);
    }
    const [a, b] = qs;
    // Kurze Edge: Trefferkreise hoechstens bis zur Mitte zwischen den Griffen (je Griff die eigene Haelfte), nie
    // kleiner als der Punkt; noch kuerzer entscheidet `interaction/reconnect.ts` nach dem naeheren Griff.
    const r = a && b ? Math.max(5, Math.min(14, Math.hypot(a.x - b.x, a.y - b.y) / 2)) : 14;
    for (const g of [gs, gt]) g.firstElementChild?.setAttribute('r', String(r));
    grips.style.display = b ? '' : 'none';
    if (e) grips.dataset.id = e.id;
  });

  return () => {
    stop();
    stopGrips();
    line.remove();
    grips.remove();
  };
}
