/**
 * Hover und Drop (P35): `node/edge mouseenter/leave`, `drop`.
 * Delegation am Root (`pointerover`/`pointerout` mit `relatedTarget`), keine Listener je Node/Edge und keine
 * class/style-Aenderung an `.flowit`/`.flowit-viewport` (docs/performance.md). Es zaehlt, was gerade im DOM ist,
 * daher funktioniert es auch mit Culling.
 */

import type { Interaction } from '../types.ts';

type Kind = 'node' | 'edge';

export const hover: Interaction = (ctx) => {
  const { root } = ctx.layers;

  /** Node (Handles zaehlen zum Node) oder Edge unter einem Ziel; `null` sonst. */
  const hit = (t: EventTarget | null): { kind: Kind; id: string } | null => {
    const p = ctx.pointer.classify(t);
    const k = p?.kind === 'handle' ? 'node' : p?.kind;
    return p && (k === 'node' || k === 'edge')
      ? { kind: k, id: (p.nodeId ?? p.edgeId) as string }
      : null;
  };

  const fire = (e: PointerEvent, enter: boolean) => {
    if (e.pointerType === 'touch') return;
    const a = hit(e.target);
    if (!a) return;
    const b = hit(e.relatedTarget);
    if (b?.kind === a.kind && b.id === a.id) return;
    ctx.emit(`${a.kind}mouse${enter ? 'enter' : 'leave'}` as 'nodemouseenter', {
      id: a.id,
      event: e,
    });
  };
  const over = (e: PointerEvent) => fire(e, true);
  const out = (e: PointerEvent) => fire(e, false);

  // Drop: `dragover` nur annehmen, wenn jemand zuhoert (Listener oder `acceptDrop`).
  const accepts = () => ctx.options.acceptDrop === true || ctx.hasListeners('drop');
  const dragover = (e: DragEvent) => {
    if (!accepts()) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const drop = (e: DragEvent) => {
    if (!accepts()) return;
    e.preventDefault();
    const r = root.getBoundingClientRect();
    ctx.emit('drop', {
      position: ctx.flow.screenToFlow({ x: e.clientX - r.left, y: e.clientY - r.top }),
      dataTransfer: e.dataTransfer,
      event: e,
    });
  };

  root.addEventListener('pointerover', over, { passive: true });
  root.addEventListener('pointerout', out, { passive: true });
  root.addEventListener('dragover', dragover);
  root.addEventListener('drop', drop);
  return () => {
    root.removeEventListener('pointerover', over);
    root.removeEventListener('pointerout', out);
    root.removeEventListener('dragover', dragover);
    root.removeEventListener('drop', drop);
  };
};
