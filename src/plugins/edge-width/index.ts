/**
 * Plugin `edge-width` (FL-115): Strichstaerke je Kante, laufend aenderbar. Reiner Laufzeitzustand: keine Changes, kein
 * Undo, nicht in FlowJSON, kein Layout.
 *
 *   const width = edgeWidth();
 *   createFlow(el, { plugins: [width] });
 *   width.setWidths({ e1: 6, e2: 2.5 }); // px
 *   width.setWidth('e1', null);          // zurueck zum Standard
 *
 * Je Kante ein Signal; ein EdgeDecorator liest es und setzt `--flowit-edge-width`. Ein neuer Wert zeichnet damit nur
 * diese eine Kante neu. Hervorhebung bei Auswahl und der Bild-Export lesen dieselbe Variable.
 */

import { batch, type Signal, signal } from '@preact/signals-core';
import type { EdgeDecorator, FlowPlugin } from '../../types.ts';

export type EdgeWidths =
  | Readonly<Record<string, number | null>>
  | ReadonlyMap<string, number | null>;

export interface EdgeWidthApi {
  /** Breite einer Kante in px; `null` (auch negativ oder keine Zahl) = Standard (`--flowit-edge-width`). */
  setWidth(id: string, px: number | null): void;
  /** Mehrere Breiten in einem Schritt; mit `replace` fallen alle nicht genannten Kanten auf den Standard. */
  setWidths(widths: EdgeWidths, opts?: { replace?: boolean }): void;
  /** Gesetzte Breite oder `null`. */
  getWidth(id: string): number | null;
  /** Alle Breiten zurueck auf den Standard. */
  clear(): void;
}

export interface EdgeWidthPlugin extends FlowPlugin, EdgeWidthApi {}

/** Legt das Plugin an. Ein Plugin-Objekt gehoert zu einem Flow; Breiten duerfen schon vor `createFlow` gesetzt werden. */
export function edgeWidth(): EdgeWidthPlugin {
  const signals = new Map<string, Signal<number | null>>();
  const of = (id: string): Signal<number | null> => {
    let s = signals.get(id);
    if (!s) {
      s = signal<number | null>(null);
      signals.set(id, s);
    }
    return s;
  };
  const assign = (id: string, px: number | null): void => {
    const next = px !== null && Number.isFinite(px) && px >= 0 ? px : null;
    const s = next === null ? signals.get(id) : of(id);
    if (s) s.value = next;
  };

  return {
    name: 'edge-width',
    setWidth: assign,
    setWidths(widths, opts) {
      const next = widths instanceof Map ? widths : new Map(Object.entries(widths));
      batch(() => {
        if (opts?.replace) for (const [id, s] of signals) if (!next.has(id)) s.value = null;
        for (const [id, px] of next) assign(id, px);
      });
    },
    getWidth: (id) => signals.get(id)?.peek() ?? null,
    clear() {
      batch(() => {
        for (const s of signals.values()) s.value = null;
      });
    },

    install(flow, ctx) {
      const { store, edgeDecorators } = ctx;
      // Das Signal entsteht beim ersten Lesen, auch ohne Wert: So folgt der Effekt der Kante einem spaeteren Wert.
      const decorator: EdgeDecorator = (edge) => {
        const px = of(edge.id).value;
        return px === null
          ? undefined
          : { className: 'flowit-has-width', style: { '--flowit-edge-width': `${px}px` } };
      };
      // Schon gezeichnete Kanten fragen die Decorators nur bei einer Aenderung: einmal anstossen.
      const redraw = (ids: Iterable<string>): void =>
        batch(() => {
          for (const id of ids) {
            const props = store.edges.get(id)?.props;
            if (props) props.value = { ...props.peek() };
          }
        });
      edgeDecorators.push(decorator);
      redraw(store.edges.keys());
      // Entfernte Kanten vergessen; dieselbe ID im selben ChangeSet (`fromJSON`) behaelt ihre Breite.
      const offChanges = flow.on('changes', (set) => {
        for (const c of set.changes)
          if (c.type === 'edge.remove' && !store.edges.has(c.id)) signals.delete(c.id);
      });
      return () => {
        offChanges();
        const i = edgeDecorators.indexOf(decorator);
        if (i >= 0) edgeDecorators.splice(i, 1);
        redraw([...signals].filter(([, s]) => s.peek() !== null).map(([id]) => id));
      };
    },
  };
}
