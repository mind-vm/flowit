/**
 * Tastatur (P6): Loeschen der Selektion (`options.deleteKeys`, Default Backspace/Delete) und Escape = Selektion leeren.
 * Die Auslieferung (Fokus im Container, nicht in Eingabefeldern, Tastenformat) macht `ctx.keymap`.
 */

import { announcePosition, mountA11y } from '../a11y/live.ts';
import type {
  BeforeDeleteEvent,
  FlowChange,
  FlowContext,
  FlowEdge,
  FlowNode,
  Interaction,
} from '../types.ts';

/** Laufende Rueckfragen (`beforedelete`); verhindert doppelte Ausloesung, solange eine Antwort aussteht. */
const pending = new WeakSet<FlowContext>();

/** Fragt `beforedelete` und `options.onBeforeDelete`: `true` = loeschen, sonst Promise der Antwort. */
function confirmDelete(
  ctx: FlowContext,
  nodes: FlowNode[],
  edges: FlowEdge[],
): boolean | Promise<boolean> {
  const waits: unknown[] = [];
  let prevented = false;
  const ev: BeforeDeleteEvent = {
    nodes,
    edges,
    preventDefault: () => {
      prevented = true;
    },
    waitUntil: (p) => void waits.push(p),
  };
  waits.push(...ctx.collect('beforedelete', ev));
  if (ctx.options.onBeforeDelete) waits.push(ctx.options.onBeforeDelete(ev));
  if (prevented) return false;
  const ok = (v: unknown) => v !== false;
  if (!waits.some((w) => w instanceof Promise)) return waits.every(ok);
  return Promise.all(waits).then(
    (r) => !prevented && r.every(ok),
    () => false,
  );
}

/**
 * Loescht die selektierten Elemente (ausser `deletable: false`); Edges angrenzender Nodes laufen in der Kaskade mit.
 * Vorher `beforedelete`/`onBeforeDelete` (P35): `true` = sofort geloescht, `Promise` = wartet auf die Antwort,
 * `false` = nichts zu loeschen.
 */
export function deleteSelection(ctx: FlowContext): boolean | Promise<boolean> {
  const { store, flow } = ctx;
  if (store.readonly.peek()) return false;
  const collect = () => {
    const nodes = flow
      .getNodes()
      .filter((n) => store.nodes.get(n.id)?.selected.peek() && n.deletable !== false);
    const gone = new Set(nodes.map((n) => n.id));
    const edges = flow
      .getEdges()
      .filter(
        (e) => store.edges.get(e.id)?.selected.peek() && !gone.has(e.source) && !gone.has(e.target),
      );
    return { nodes, edges };
  };
  const { nodes, edges } = collect();
  if (nodes.length + edges.length === 0) return false;
  if (pending.has(ctx)) return true;
  const run = (): boolean => {
    // Nach der Rueckfrage kann sich der Stand geaendert haben: gegen den Store abgleichen.
    const changes: FlowChange[] = [
      ...edges.flatMap((e): FlowChange[] => {
        const prev = flow.getEdge(e.id);
        return prev ? [{ type: 'edge.remove', id: e.id, prev }] : [];
      }),
      ...nodes.flatMap((n): FlowChange[] => {
        const prev = flow.getNode(n.id);
        return prev ? [{ type: 'node.remove', id: n.id, prev }] : [];
      }),
    ];
    flow.applyChanges(changes, 'user');
    // Der fokussierte Node ist weg: Fokus zurueck in den Container, damit die Tastatur weiter geht.
    const a = document.activeElement;
    if (!ctx.layers.root.contains(a) || a === document.body || (a && !a.isConnected))
      ctx.layers.root.focus({ preventScroll: true });
    return true;
  };
  const gate = confirmDelete(ctx, nodes, edges);
  if (gate === true) return run();
  if (gate === false) return false;
  pending.add(ctx);
  return gate.then((ok) => {
    pending.delete(ctx);
    return ok && run();
  });
}

const nodeOf = (t: EventTarget | null): HTMLElement | null =>
  t instanceof Element ? t.closest<HTMLElement>('.flowit-node') : null;

/**
 * Pfeiltasten (P9): verschiebt die Selektion (bzw. den fokussierten Node) um 1 px oder einen Rasterschritt,
 * Shift = 10x; genau ein ChangeSet je Taste.
 */
export function moveSelection(ctx: FlowContext, dx: number, dy: number, e: KeyboardEvent): boolean {
  const { store, flow } = ctx;
  if (store.readonly.peek()) return false;
  const focused = nodeOf(e.target)?.dataset.id;
  if (focused && !store.nodes.get(focused)?.selected.peek())
    flow.setSelection({ nodes: [focused] });
  const grid = ctx.options.snapToGrid || [1, 1];
  const k = e.shiftKey ? 10 : 1;
  const changes: FlowChange[] = [];
  for (const id of store.selectedNodeIds.peek()) {
    const s = store.nodes.get(id);
    if (!s) continue;
    if (!s.flags.peek().draggable) continue;
    const prev = s.position.peek();
    changes.push({
      type: 'node.update',
      id,
      patch: { position: { x: prev.x + dx * grid[0] * k, y: prev.y + dy * grid[1] * k } },
      prev: { position: { ...prev } },
    });
  }
  if (changes.length === 0) return false;
  flow.applyChanges(changes, 'user');
  // Mit Culling: der verschobene Node bleibt im Sichtbereich (Pan am Rand).
  if (focused && ctx.culling.active.peek()) flow.ensureVisible(focused);
  return true;
}

/**
 * Tab/Shift+Tab auf einem Node bei aktivem Culling (P24): naechster/voriger Node in Dokumentreihenfolge (`nodeIds`),
 * auch wenn er nicht im DOM ist. Am Anfang/Ende laeuft die Tab-Reihenfolge des Browsers aus dem Editor heraus.
 */
export function tabNode(ctx: FlowContext, e: KeyboardEvent): boolean {
  if (!ctx.culling.active.peek()) return false;
  const el = nodeOf(e.target);
  if (!el || e.target !== el) return false;
  const ids = ctx.store.nodeIds.peek();
  const at = ids.indexOf(el.dataset.id ?? '');
  if (at < 0) return false;
  // Verborgene Nodes (FL-106) ueberspringen.
  const step = e.shiftKey ? -1 : 1;
  let i = at + step;
  while (ids[i] !== undefined && ctx.visibility.isHidden(ids[i] as string, 'node')) i += step;
  const next = ids[i];
  if (next === undefined) {
    // Rand: die uebrigen gemounteten Nodes (DOM-Reihenfolge != nodeIds) kurz aus der Tab-Reihenfolge nehmen.
    const skipped = [
      ...ctx.layers.nodes.querySelectorAll<HTMLElement>('.flowit-node[tabindex="0"]'),
    ];
    for (const n of skipped) n.tabIndex = -1;
    setTimeout(() => {
      for (const n of skipped) n.tabIndex = 0;
    }, 0);
    return false;
  }
  ctx.flow.ensureVisible(next, { focus: true });
  announcePosition(ctx, next);
  return true;
}

export const keyboard: Interaction = (ctx) => {
  const offs = (ctx.options.deleteKeys ?? ['Backspace', 'Delete']).map((k) =>
    ctx.keymap.register(k, () => !!deleteSelection(ctx)),
  );
  const arrows: [string, number, number][] = [
    ['ArrowLeft', -1, 0],
    ['ArrowRight', 1, 0],
    ['ArrowUp', 0, -1],
    ['ArrowDown', 0, 1],
  ];
  for (const [key, dx, dy] of arrows) {
    offs.push(
      ctx.keymap.register(key, (e) => moveSelection(ctx, dx, dy, e)),
      ctx.keymap.register(`Shift+${key}`, (e) => moveSelection(ctx, dx, dy, e)),
    );
  }
  // Enter/Space auf einem fokussierten Node waehlt ihn (Shift schaltet um).
  const choose = (e: KeyboardEvent): boolean => {
    const el = nodeOf(e.target);
    const id = el?.dataset.id;
    if (!el || e.target !== el || !id) return false;
    const cur = ctx.store.selectedNodeIds.peek();
    ctx.flow.setSelection(
      e.shiftKey
        ? {
            nodes: cur.includes(id) ? cur.filter((i) => i !== id) : [...cur, id],
            edges: [...ctx.store.selectedEdgeIds.peek()],
          }
        : { nodes: [id] },
    );
    return true;
  };
  for (const k of ['Enter', ' ', 'Shift+Enter', 'Shift+ '])
    offs.push(ctx.keymap.register(k, choose));
  offs.push(ctx.keymap.register('Tab', (e) => tabNode(ctx, e)));
  offs.push(ctx.keymap.register('Shift+Tab', (e) => tabNode(ctx, e)));
  offs.push(mountA11y(ctx));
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
