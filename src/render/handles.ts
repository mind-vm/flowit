/**
 * Handle-Elemente eines Nodes (FL-18): anlegen, per `ctx.handle(id)` selbst platzieren lassen,
 * sonst automatisch an `side` (CSS `[data-side]`) anhaengen.
 */

import type { FlowContext, HandleDef } from '../types.ts';
import { h, setClass } from './dom.ts';

export interface HandleHost {
  /** Aktuelle Definitionen (Reihenfolge wie geliefert). */
  defs: HandleDef[];
  /** Handle-Elemente nach ID. */
  els: Map<string, HTMLElement>;
  /** Gleicht Elemente mit neuen Definitionen ab: neue anlegen, fehlende entfernen, Attribute nachziehen. */
  sync(defs: HandleDef[]): void;
  /** Holt das Element zum Selbst-Platzieren; der Core haengt es dann nicht mehr automatisch an. */
  claim(id: string): HTMLElement;
  /** Haengt alle noch nicht platzierten Handles an den Node. */
  flush(): void;
  /** Entfernt alle Handle-Elemente (vor erneutem `render`). */
  reset(): void;
}

function setAttrs(el: HTMLElement, d: HandleDef): void {
  el.dataset.handle = d.id;
  el.dataset.kind = d.kind;
  el.dataset.side = d.side;
  if (d.dataType !== undefined) el.dataset.pin = d.dataType;
  else delete el.dataset.pin;
  const title = d.description ?? d.label;
  if (title !== undefined) el.title = title;
  else el.removeAttribute('title');
  // Nur gesetzt, wenn es mehr sagt als die Beschriftung; sonst lesen Screenreader das Label zweimal.
  if (d.description !== undefined) el.setAttribute('aria-description', d.description);
  else el.removeAttribute('aria-description');
}

export function createHandleHost(
  ctx: FlowContext,
  nodeId: string,
  nodeEl: HTMLElement,
): HandleHost {
  const els = new Map<string, HTMLElement>();
  const pending = new Set<string>();
  const host: HandleHost = {
    defs: [],
    els,
    sync(defs) {
      const ids = new Set(defs.map((d) => d.id));
      for (const [id, el] of els) {
        if (!ids.has(id)) {
          el.remove();
          els.delete(id);
          pending.delete(id);
        }
      }
      for (const d of defs) {
        let el = els.get(d.id);
        if (!el) {
          el = h('div', { class: 'flowit-handle' });
          els.set(d.id, el);
          pending.add(d.id);
        }
        setAttrs(el, d);
        for (const dec of ctx.handleDecorators) dec({ ...d, nodeId }, el);
      }
      host.defs = defs;
    },
    claim(id) {
      const el = els.get(id);
      if (!el) throw new Error(`Flowit: Handle "${id}" ist an Node "${nodeId}" nicht definiert`);
      pending.delete(id);
      setClass(el, 'is-placed', true);
      return el;
    },
    flush() {
      for (const id of pending) {
        const el = els.get(id);
        if (el) nodeEl.append(el);
      }
      pending.clear();
    },
    reset() {
      for (const el of els.values()) el.remove();
      els.clear();
      pending.clear();
      host.defs = [];
    },
  };
  return host;
}
