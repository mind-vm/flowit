/**
 * Overlay-Layer (`ctx.layers.overlay`, Screen-Koordinaten): zeichnet die Connection-Line aus
 * `store.connection` (Draft der laufenden Verbindung). P12 nutzt den Layer spaeter fuer die Selektionsbox.
 *
 * Der Pfad folgt dem Edge-Typ (`defaultEdgeType`) und der Seite des Start-Handles; bei Rueckwaerts-Drag
 * (Start am Ziel-Handle) wird er wie die spaetere Edge von Zeiger (Quelle) zum Handle (Ziel) gerechnet.
 */

import { effect } from '@preact/signals-core';
import { flowToScreen } from '../geometry/coords.ts';
import { builtinEdgeTypes } from '../registry.ts';
import type { FlowContext, HandleBounds, HandleRef, Side, XY } from '../types.ts';
import { setClass, svg } from './dom.ts';

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

export function mountOverlay(ctx: FlowContext): () => void {
  const { store, layers, options } = ctx;
  const title = svg('title');
  const path = svg('path', { class: 'flowit-connection-path' });
  const line = svg('g', { class: 'flowit-connection-line' }, title, path);
  line.style.display = 'none';
  layers.overlay.append(line);

  const bounds = (ref: HandleRef): { p: XY; side: Side } | null => {
    const n = store.nodes.get(ref.nodeId);
    const hb: HandleBounds | undefined = n?.handles.value.find(
      (b) => b.id === ref.handleId && b.kind === ref.kind,
    );
    if (!n || !hb) return null;
    const pos = n.position.value;
    return {
      p: { x: pos.x + hb.x + hb.width / 2, y: pos.y + hb.y + hb.height / 2 },
      side: hb.side,
    };
  };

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
    const to = (d.target ? bounds(d.target) : null) ?? { p: d.pointer, side: OPPOSITE[from.side] };
    const a = flowToScreen(from.p, vp);
    const b = flowToScreen(to.p, vp);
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

  return () => {
    stop();
    line.remove();
  };
}
