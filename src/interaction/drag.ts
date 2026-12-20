/**
 * Node-Drag (P6): Gesten-Modul am Pointer-Arbiter (FL-20).
 *
 * - Schwelle 3 px (Screen), Delta durch Zoom geteilt.
 * - Multi-Drag: ist der gegriffene Node selektiert, ziehen alle selektierten (draggable) Nodes mit.
 * - Positionen laufen durch `ctx.dragModifiers` (als erster: Snap auf `options.snapToGrid`).
 * - Waehrend des Drags transiente ChangeSets; am Ende genau ein nicht-transientes mit Gesamt-Delta
 *   (`prev` = Startposition). Dafuer werden die Startpositionen vor dem finalen Set still wiederhergestellt;
 *   `filterChanges` greift nur auf dieses finale Set (Veto = Node springt zurueck).
 */

import { batch } from '@preact/signals-core';
import { snapPoint } from '../geometry/snap.ts';
import { applyChanges } from '../store/changes.ts';
import { getNode } from '../store/store.ts';
import type {
  ChangeSet,
  DragModifier,
  FlowChange,
  FlowContext,
  FlowNode,
  Interaction,
  XY,
} from '../types.ts';

/** Schwelle in Screen-Pixeln, ab der aus einem Klick ein Drag wird. */
export const DRAG_THRESHOLD = 3;

/** Wendet die Modifier-Kette der Reihe nach an. */
export function runModifiers(
  mods: readonly DragModifier[],
  pos: XY,
  node: FlowNode,
  ctx: FlowContext,
): XY {
  let p = pos;
  for (const m of mods) p = m(p, node, ctx);
  return p;
}

/** Erster Modifier: Raster aus `options.snapToGrid`. */
export const snapModifier: DragModifier = (pos, _node, ctx) =>
  snapPoint(pos, ctx.options.snapToGrid ?? false);

/**
 * Laesst die Drag-Menge durch `ctx.dragExpanders` laufen (FL-42). Ergebnis dedupliziert, nur vorhandene
 * `draggable` Nodes; Reihenfolge: erst die Basis, dann Zugaben.
 */
export function expandDragIds(base: readonly string[], ctx: FlowContext): string[] {
  let ids: readonly string[] = base;
  for (const ex of ctx.dragExpanders) {
    try {
      ids = [...ids, ...ex(ids, ctx)];
    } catch (err) {
      console.error('[flowit] Fehler in dragExpander', err);
    }
  }
  return [...new Set(ids)].filter((i) => ctx.store.nodes.get(i)?.flags.peek().draggable);
}

const hasMod = (e: MouseEvent) => e.shiftKey || e.metaKey || e.ctrlKey;

export const drag: Interaction = (ctx) => {
  const { store, layers } = ctx;
  ctx.dragModifiers.unshift(snapModifier);

  const nodeEl = (id: string) =>
    layers.nodes.querySelector<HTMLElement>(`.flowit-node[data-id="${CSS.escape(id)}"]`);

  const posChange = (id: string, pos: XY, prev: XY): FlowChange => ({
    type: 'node.update',
    id,
    patch: { position: pos },
    prev: { position: prev },
  });

  const unregister = ctx.pointer.register({
    id: 'flowit:drag',
    priority: 0,
    targets: ['node'],
    start(e, target) {
      const id = target.nodeId;
      const state = id ? store.nodes.get(id) : undefined;
      if (!id || !state || store.readonly.peek() || store.interaction.peek() !== 'idle')
        return null;
      if (!state.flags.peek().draggable) return null;
      // `NodeType.dragHandle` (FL-108): nur an passenden Elementen dieses Nodes.
      const handleSel = ctx.nodeType(state.type)?.dragHandle;
      if (handleSel) {
        const t = e.target instanceof Element ? e.target : null;
        let grip: Element | null | undefined = null;
        try {
          grip = t?.closest(handleSel);
        } catch {
          // Ungueltiger Selektor: kein Ziehen.
        }
        if (!grip || grip.closest('.flowit-node') !== t?.closest('.flowit-node')) return null;
      }

      // Ungewaehlter Node ohne Modifier: wird exklusiv selektiert (der Klick in select.ts ist idempotent).
      if (!state.selected.peek() && !hasMod(e)) ctx.flow.setSelection({ nodes: [id] });

      const base = state.selected.peek()
        ? store.selectedNodeIds.peek().filter((i) => store.nodes.get(i)?.flags.peek().draggable)
        : [id];
      const ids = expandDragIds(base, ctx);
      const starts = new Map<string, XY>();
      for (const i of ids) {
        const s = store.nodes.get(i);
        if (s) starts.set(i, { ...s.position.peek() });
      }

      let active = false;
      const x0 = e.clientX;
      const y0 = e.clientY;
      const noSelect = (ev: Event) => ev.preventDefault();

      const nodesOf = (): FlowNode[] =>
        [...starts.keys()].flatMap((i) => {
          const n = getNode(store, i);
          return n ? [n] : [];
        });

      const emit = (set: ChangeSet) => ctx.emit('changes', set);

      const setPositions = (target: Map<string, XY>, doEmit: boolean) => {
        const changes: FlowChange[] = [];
        for (const [i, p] of target) {
          const cur = store.nodes.get(i)?.position.peek();
          if (cur) changes.push(posChange(i, p, cur));
        }
        return applyChanges(store, changes, {
          origin: 'user',
          transient: true,
          emit: doEmit ? emit : undefined,
        });
      };

      const finish = () => {
        active = false;
        window.removeEventListener('selectstart', noSelect);
        for (const i of starts.keys()) nodeEl(i)?.classList.remove('is-dragging');
        store.interaction.value = 'idle';
      };

      const activate = (ev: PointerEvent) => {
        active = true;
        store.interaction.value = 'drag';
        window.addEventListener('selectstart', noSelect);
        window.getSelection()?.removeAllRanges();
        for (const i of starts.keys()) nodeEl(i)?.classList.add('is-dragging');
        ctx.emit('nodedragstart', { nodes: nodesOf(), event: ev });
      };

      const current = (ev: PointerEvent): Map<string, XY> => {
        const z = store.viewport.peek().zoom;
        const dx = (ev.clientX - x0) / z;
        const dy = (ev.clientY - y0) / z;
        const out = new Map<string, XY>();
        for (const [i, s] of starts) {
          const n = getNode(store, i);
          if (!n) continue;
          out.set(i, runModifiers(ctx.dragModifiers, { x: s.x + dx, y: s.y + dy }, n, ctx));
        }
        return out;
      };

      return {
        move(ev) {
          if (!active) {
            if (Math.hypot(ev.clientX - x0, ev.clientY - y0) <= DRAG_THRESHOLD) return;
            activate(ev);
          }
          setPositions(current(ev), true);
          ctx.emit('nodedrag', { nodes: nodesOf(), event: ev });
        },
        end(ev) {
          if (!active) return;
          const final = current(ev);
          // Start still wiederherstellen, dann ein nicht-transientes Set mit prev = Startposition.
          batch(() => {
            setPositions(starts, false);
            applyChanges(
              store,
              [...final].map(([i, p]) => posChange(i, p, starts.get(i) ?? p)),
              {
                origin: 'user',
                transient: false,
                filterChanges: ctx.options.filterChanges,
                emit,
              },
            );
          });
          finish();
          ctx.emit('nodedragstop', { nodes: nodesOf(), event: ev });
        },
        cancel() {
          if (!active) return;
          setPositions(starts, true);
          finish();
        },
      };
    },
  });

  return () => {
    unregister();
    const i = ctx.dragModifiers.indexOf(snapModifier);
    if (i >= 0) ctx.dragModifiers.splice(i, 1);
  };
};
