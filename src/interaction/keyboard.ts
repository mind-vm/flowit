/**
 * Tastatur (P6): Loeschen der Selektion (`options.deleteKeys`, Default Backspace/Delete) und Escape = Selektion leeren.
 * Die Auslieferung (Fokus im Container, nicht in Eingabefeldern, Tastenformat) macht `ctx.keymap`.
 */

import type { FlowChange, FlowContext, Interaction } from '../types.ts';

/** Loescht die selektierten Elemente (ausser `deletable: false`); Edges angrenzender Nodes laufen in der Kaskade mit. */
export function deleteSelection(ctx: FlowContext): boolean {
  const { store, flow } = ctx;
  if (store.readonly.peek()) return false;
  const nodes = flow
    .getNodes()
    .filter((n) => store.nodes.get(n.id)?.selected.peek() && n.deletable !== false);
  const gone = new Set(nodes.map((n) => n.id));
  const edges = flow
    .getEdges()
    .filter(
      (e) => store.edges.get(e.id)?.selected.peek() && !gone.has(e.source) && !gone.has(e.target),
    );
  if (nodes.length + edges.length === 0) return false;
  const changes: FlowChange[] = [
    ...edges.map((prev): FlowChange => ({ type: 'edge.remove', id: prev.id, prev })),
    ...nodes.map((prev): FlowChange => ({ type: 'node.remove', id: prev.id, prev })),
  ];
  flow.applyChanges(changes, 'user');
  return true;
}

export const keyboard: Interaction = (ctx) => {
  const offs = (ctx.options.deleteKeys ?? ['Backspace', 'Delete']).map((k) =>
    ctx.keymap.register(k, () => deleteSelection(ctx)),
  );
  offs.push(
    ctx.keymap.register('Escape', () => {
      const { selectedNodeIds, selectedEdgeIds } = ctx.store;
      const had = selectedNodeIds.peek().length + selectedEdgeIds.peek().length > 0;
      if (had) ctx.flow.setSelection({});
      return had;
    }),
  );
  return () => {
    for (const off of offs) off();
  };
};
