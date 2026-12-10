/**
 * Messung (FL-19): Node-Groesse und Handle-Positionen in Flow-Koordinaten ueber
 * `offsetWidth/Height` und die `offsetLeft/Top`-Kette (vom Transform unbeeinflusst, kein Teilen durch zoom).
 * Ein ResizeObserver je Node zieht Aenderungen nach.
 */

import { batch } from '@preact/signals-core';
import type { HandleBounds, NodeState } from '../types.ts';
import type { HandleHost } from './handles.ts';

export interface Measurable {
  el: HTMLElement;
  state: NodeState;
  host: HandleHost;
}

export interface Measurer {
  /** Misst Nodes nacheinander; erst alle Lesezugriffe, dann alle Signal-Schreibzugriffe. */
  measure(ids: Iterable<string>): void;
  observe(id: string, el: HTMLElement): void;
  unobserve(el: HTMLElement): void;
  destroy(): void;
}

/** Position von `el` relativ zur Border-Box von `node` (Summe der offset-Kette plus Rahmen des Nodes). */
function offsetIn(node: HTMLElement, el: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: HTMLElement | null = el;
  while (cur && cur !== node) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    cur = cur.offsetParent as HTMLElement | null;
  }
  return { x: x + node.clientLeft, y: y + node.clientTop };
}

const sameBounds = (a: HandleBounds[], b: HandleBounds[]): boolean =>
  a.length === b.length &&
  a.every((p, i) => {
    const q = b[i];
    return (
      q !== undefined &&
      p.id === q.id &&
      p.kind === q.kind &&
      p.side === q.side &&
      p.dataType === q.dataType &&
      p.x === q.x &&
      p.y === q.y &&
      p.width === q.width &&
      p.height === q.height
    );
  });

export function createMeasurer(lookup: (id: string) => Measurable | undefined): Measurer {
  const ids = new WeakMap<Element, string>();
  // Der Observer-Callback misst nicht selbst: Signal-Schreibzugriffe rendern synchron und koennen Groessen
  // erneut aendern; im Callback fuehrt das zu "ResizeObserver loop completed with undelivered notifications".
  // Deshalb sammeln und im naechsten Frame messen (ein Frame Verzug, die Messwerte sind danach exakt).
  const pending = new Set<string>();
  let raf = 0;
  const flush = () => {
    raf = 0;
    const list = [...pending];
    pending.clear();
    measure(list);
  };
  const ro =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          for (const e of entries) {
            const id = ids.get(e.target);
            if (id) pending.add(id);
          }
          if (!raf && pending.size > 0) raf = requestAnimationFrame(flush);
        });

  function measure(list: Iterable<string>): void {
    const reads: { state: NodeState; width: number; height: number; handles: HandleBounds[] }[] =
      [];
    for (const id of list) {
      const m = lookup(id);
      // Ohne Layout (display:none, nicht eingehaengt) nicht messen; der ResizeObserver meldet sich spaeter.
      if (!m?.el.isConnected || m.el.offsetParent === null) continue;
      const handles: HandleBounds[] = [];
      for (const d of m.host.defs) {
        const hel = m.host.els.get(d.id);
        if (!hel) continue;
        const o = offsetIn(m.el, hel);
        const b: HandleBounds = {
          id: d.id,
          kind: d.kind,
          side: d.side,
          x: o.x,
          y: o.y,
          width: hel.offsetWidth,
          height: hel.offsetHeight,
        };
        if (d.dataType !== undefined) b.dataType = d.dataType;
        handles.push(b);
      }
      reads.push({ state: m.state, width: m.el.offsetWidth, height: m.el.offsetHeight, handles });
    }
    if (reads.length === 0) return;
    batch(() => {
      for (const r of reads) {
        const size = r.state.size.peek();
        if (!size || size.width !== r.width || size.height !== r.height) {
          r.state.size.value = { width: r.width, height: r.height };
        }
        if (!sameBounds(r.state.handles.peek(), r.handles)) r.state.handles.value = r.handles;
      }
    });
  }

  return {
    measure,
    observe(id, el) {
      ids.set(el, id);
      ro?.observe(el);
    },
    unobserve(el) {
      ro?.unobserve(el);
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      pending.clear();
      ro?.disconnect();
    },
  };
}
