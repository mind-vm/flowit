/**
 * Barrierefreiheit (P9): Node-Beschriftung (`role`, `aria-label`) und Ansagen ueber die ARIA-Live-Region
 * (`ctx.announce`, Implementierung in `context.ts`).
 *
 * - Jeder Node ist fokussierbar (`tabindex` setzt der Node-Layer) und traegt `role="group"` sowie ein
 *   `aria-label` (`options.nodeAriaLabel`, sonst `data.label`, sonst ID); ausgewaehlt: Suffix.
 * - Ansagen kommen aus nicht-transienten `changes` mit Herkunft `user`: Verschieben, Verbinden, Loeschen.
 * - Die Elemente entstehen im Node-Layer; ein MutationObserver haengt die Attribute nach, ohne den Layer zu aendern.
 */

import { effect, untracked } from '@preact/signals-core';
import { getNode, readNode } from '../store/store.ts';
import type { ChangeSet, FlowContext, FlowNode } from '../types.ts';

/** Standardbeschriftung: `data.label` (Text/Zahl), sonst die ID. */
export function defaultNodeLabel(node: FlowNode): string {
  const l = (node.data as { label?: unknown } | undefined)?.label;
  return typeof l === 'string' || typeof l === 'number' ? String(l) : node.id;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Baut die Ansage zu einem ChangeSet; leer, wenn es nichts anzusagen gibt.
 * `lookup` liefert einen Node (auch fuer Edge-Enden) fuer die Beschriftung.
 */
export function describeChanges(
  set: ChangeSet,
  label: (n: FlowNode) => string,
  lookup: (id: string) => FlowNode | undefined,
): string {
  if (set.transient || set.origin !== 'user') return '';
  const name = (id: string) => {
    const n = lookup(id);
    return n ? label(n) : id;
  };
  const gone: FlowNode[] = [];
  let edgesGone = 0;
  const moved: string[] = [];
  const joined: string[] = [];
  let lastPos = '';
  for (const c of set.changes) {
    if (c.type === 'node.remove') gone.push(c.prev);
    else if (c.type === 'edge.remove') edgesGone++;
    else if (c.type === 'node.update' && c.patch.position) {
      moved.push(c.id);
      lastPos = `${Math.round(c.patch.position.x)}, ${Math.round(c.patch.position.y)}`;
    } else if (c.type === 'edge.add')
      joined.push(`${name(c.edge.source)} mit ${name(c.edge.target)}`);
  }
  const out: string[] = [];
  if (gone.length + edgesGone > 0) {
    const parts: string[] = [];
    if (gone.length === 1 && gone[0]) parts.push(label(gone[0]));
    else if (gone.length > 1) parts.push(`${gone.length} Nodes`);
    if (edgesGone > 0) parts.push(plural(edgesGone, 'Verbindung', 'Verbindungen'));
    out.push(`Gelöscht: ${parts.join(', ')}`);
  }
  if (joined.length > 0) out.push(`Verbunden: ${joined.join('; ')}`);
  if (moved.length === 1 && moved[0]) out.push(`${name(moved[0])} verschoben nach ${lastPos}`);
  else if (moved.length > 1) out.push(`${moved.length} Nodes verschoben`);
  return out.join('. ');
}

export function mountA11y(ctx: FlowContext): () => void {
  const { store, layers, flow } = ctx;
  const label = ctx.options.nodeAriaLabel ?? defaultNodeLabel;
  const stops = new Map<Element, () => void>();

  const attach = (el: Element) => {
    if (!(el instanceof HTMLElement) || !el.classList.contains('flowit-node') || stops.has(el))
      return;
    const state = store.nodes.get(el.dataset.id ?? '');
    if (!state) return;
    el.setAttribute('role', 'group');
    stops.set(
      el,
      effect(() => {
        state.data.value; // Abhaengigkeit: Beschriftung folgt den Daten
        const selected = state.selected.value;
        untracked(() => {
          const text = label(readNode(state));
          el.setAttribute('aria-label', selected ? `${text}, ausgewählt` : text);
        });
      }),
    );
  };
  const detach = (el: Element) => {
    stops.get(el)?.();
    stops.delete(el);
  };

  const mo = new MutationObserver((records) => {
    for (const r of records) {
      for (const n of r.removedNodes) detach(n as Element);
      for (const n of r.addedNodes) attach(n as Element);
    }
  });
  mo.observe(layers.nodes, { childList: true });
  for (const el of layers.nodes.children) attach(el);

  const off = flow.on('changes', (set) => {
    const text = describeChanges(set, label, (id) => getNode(store, id));
    if (text) ctx.announce(text);
  });

  return () => {
    off();
    mo.disconnect();
    for (const stop of stops.values()) stop();
    stops.clear();
  };
}
