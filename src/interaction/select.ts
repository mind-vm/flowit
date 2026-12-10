/**
 * Klick-Selektion (P6): Nodes und Edges, Toggle mit Shift/Cmd/Ctrl, Klick ins Leere leert.
 * Haengt an `ctx.pointer.onTap`; ein Klick ist ein Down/Up ohne Bewegung ueber 3 px (Arbiter),
 * ein Drag erzeugt also keine Selektionsaenderung und kein `nodeclick`.
 */

import { getEdge, getNode } from '../store/store.ts';
import type { Interaction, PointerTarget, TapEvent, XY } from '../types.ts';

const hasMod = (e: MouseEvent) => e.shiftKey || e.metaKey || e.ctrlKey;

export const select: Interaction = (ctx) => {
  const { store, flow, layers } = ctx;

  const position = (e: MouseEvent): XY => {
    const r = layers.root.getBoundingClientRect();
    return flow.screenToFlow({ x: e.clientX - r.left, y: e.clientY - r.top });
  };

  const focusRoot = () => {
    if (!layers.root.contains(document.activeElement)) layers.root.focus({ preventScroll: true });
  };

  const toggle = (list: readonly string[], id: string, additive: boolean): string[] => {
    if (!additive) return [id];
    return list.includes(id) ? list.filter((i) => i !== id) : [...list, id];
  };

  const click = (event: MouseEvent, t: PointerTarget) => {
    const additive = hasMod(event);
    if (t.kind === 'node' && t.nodeId) {
      const node = getNode(store, t.nodeId);
      if (!node) return;
      flow.setSelection({
        nodes: toggle(store.selectedNodeIds.peek(), node.id, additive),
        edges: additive ? [...store.selectedEdgeIds.peek()] : [],
      });
      ctx.emit('nodeclick', { node, event });
    } else if (t.kind === 'edge' && t.edgeId) {
      const edge = getEdge(store, t.edgeId);
      if (!edge) return;
      focusRoot();
      flow.setSelection({
        nodes: additive ? [...store.selectedNodeIds.peek()] : [],
        edges: toggle(store.selectedEdgeIds.peek(), edge.id, additive),
      });
      ctx.emit('edgeclick', { edge, event });
    } else if (t.kind === 'pane') {
      focusRoot();
      if (!additive) flow.setSelection({});
      ctx.emit('paneclick', { position: position(event), event });
    }
  };

  return ctx.pointer.onTap((tap: TapEvent) => {
    const { type, event, target: t } = tap;
    if (t.kind === 'handle') return;
    if (type === 'click') {
      click(event, t);
    } else if (type === 'dblclick') {
      const node = t.kind === 'node' && t.nodeId ? getNode(store, t.nodeId) : undefined;
      if (node) ctx.emit('nodedblclick', { node, event });
      else if (t.kind === 'pane') ctx.emit('panedblclick', { position: position(event), event });
      else if (t.kind === 'edge' && t.edgeId) {
        const edge = getEdge(store, t.edgeId);
        if (edge) ctx.emit('edgedblclick', { edge, position: position(event), event });
      }
    } else {
      ctx.emit('contextmenu', {
        target: t.kind,
        id: t.kind === 'node' ? t.nodeId : t.kind === 'edge' ? t.edgeId : undefined,
        position: position(event),
        event,
      });
    }
  });
};
