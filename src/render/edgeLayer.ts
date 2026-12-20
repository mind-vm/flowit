/**
 * Edge-Layer: je Edge eine SVG-Gruppe (Hit-Pfad + sichtbarer Pfad); `d` kommt aus `EdgeState.path` (computed).
 * Edge-Types (bezier/straight/step/smoothstep und eigene) loest der Store ueber die Registry auf.
 * Marker (`markerEnd`) liegen je Edge als `<marker>` in der Edge-Gruppe, damit Farbe und Zustand (Hover, Selektion,
 * Decorator-Variablen) per CSS-Vererbung folgen. Labels sind HTML-Elemente in `layers.edgeLabels` (per `textContent`,
 * oder mit eigenem Inhalt aus `EdgeType.label`, FL-104).
 */

import { effect, signal, untracked } from '@preact/signals-core';
import { readEdge } from '../store/store.ts';
import type { EdgeLabelContext, EdgeLabelType, EdgeState, FlowContext } from '../types.ts';
import type { EdgePort } from './culling.ts';
import { h, setClass, svg } from './dom.ts';

interface Entry {
  state: EdgeState;
  g: SVGGElement;
  label: HTMLElement;
  stops: (() => void)[];
}

export interface EdgeLayer {
  /** Schnittstelle fuer das Culling (`render/culling.ts`). */
  port: EdgePort;
  destroy(): void;
}

export function mountEdgeLayer(ctx: FlowContext): EdgeLayer {
  const { store, layers } = ctx;
  const entries = new Map<string, Entry>();
  let markerSeq = 0;
  const uid = `flowit-m${Math.random().toString(36).slice(2, 7)}`;

  const create = (state: EdgeState): Entry => {
    const hit = svg('path', { class: 'flowit-edge-hit' });
    const path = svg('path', { class: 'flowit-edge-path' });
    const g = svg('g', { class: 'flowit-edge', 'data-id': state.id }, hit, path);
    const label = h('div', { class: 'flowit-edge-label', 'data-id': state.id });
    label.hidden = true;
    const markerId = `${uid}-${++markerSeq}`;
    let marker: SVGMarkerElement | null = null;
    const stops: (() => void)[] = [];

    stops.push(
      effect(() => {
        const p = state.path.value;
        if (p) {
          hit.setAttribute('d', p.d);
          path.setAttribute('d', p.d);
        } else {
          hit.removeAttribute('d');
          path.removeAttribute('d');
        }
      }),
    );

    // Eigener Inhalt (FL-104): Typ beim Anlegen bzw. bei Typwechsel aufloesen (nicht reaktiv auf registerEdgeType).
    let custom: EdgeLabelType | undefined;
    let customType: string | undefined;
    let rendered = false;
    const own = signal(false);
    const unmount = () => {
      own.value = false;
      if (!custom) return;
      try {
        custom.destroy?.(label);
      } catch (err) {
        console.error('[flowit] Fehler in EdgeLabelType.destroy', err);
      }
      custom = undefined;
      rendered = false;
      label.replaceChildren();
      label.classList.remove('is-custom');
    };
    stops.push(unmount);
    stops.push(
      effect(() => {
        const props = state.props.value;
        const lctx: EdgeLabelContext = {
          flow: ctx.flow,
          readonly: store.readonly.value,
          selected: state.selected.value,
        };
        untracked(() => {
          const name = props.type ?? ctx.options.defaultEdgeType ?? 'bezier';
          const t = ctx.edgeType(name)?.label;
          if (t !== custom || name !== customType) {
            unmount();
            customType = name;
            if (!t) return;
            custom = t;
            label.classList.add('is-custom');
            label.textContent = '';
            own.value = true;
          } else if (!t) return;
          const edge = readEdge(state);
          try {
            if (rendered && t.update) t.update(edge, label, lctx);
            else {
              label.replaceChildren();
              rendered = true;
              t.render(edge, label, lctx);
            }
          } catch (err) {
            console.error('[flowit] Fehler in EdgeLabelType', err);
          }
        });
      }),
    );

    stops.push(
      effect(() => {
        const p = state.path.value;
        const text = state.props.value.label;
        const mine = own.value;
        if (p && (mine || (text !== undefined && text !== ''))) {
          if (!mine) label.textContent = text ?? '';
          label.style.transform = `translate(-50%, -50%) translate(${p.labelX}px, ${p.labelY}px)`;
          label.hidden = false;
        } else {
          label.hidden = true;
        }
      }),
    );

    stops.push(
      effect(() => {
        const kind = state.props.value.markerEnd;
        if (kind !== 'arrow' && kind !== 'arrow-closed') {
          if (marker) {
            marker.remove();
            marker = null;
            path.removeAttribute('marker-end');
          }
          return;
        }
        if (!marker) {
          marker = svg('marker', {
            id: markerId,
            class: 'flowit-edge-marker',
            viewBox: '0 0 10 10',
            refX: 9,
            refY: 5,
            markerWidth: 10,
            markerHeight: 10,
            markerUnits: 'userSpaceOnUse',
            orient: 'auto-start-reverse',
          });
          g.prepend(svg('defs', undefined, marker));
          path.setAttribute('marker-end', `url(#${markerId})`);
        }
        marker.replaceChildren(
          kind === 'arrow-closed'
            ? svg('path', { class: 'flowit-edge-arrow is-closed', d: 'M 1 1 L 9 5 L 1 9 Z' })
            : svg('path', { class: 'flowit-edge-arrow', d: 'M 1.5 1.5 L 8.5 5 L 1.5 8.5' }),
        );
      }),
    );

    let applied: { classes: string[]; styles: string[] } = { classes: [], styles: [] };
    stops.push(
      effect(() => {
        const props = state.props.value;
        // Decorators haengen oft an den Endpunkten (Blueprint-Pinfarbe): Umhaengen (FL-61) zeichnet neu.
        state.ends.value;
        setClass(g, 'is-animated', props.animated === true);
        setClass(g, 'is-selected', state.selected.value);
        setClass(label, 'is-selected', state.selected.value);
        if (props.type) g.dataset.type = props.type;
        else delete g.dataset.type;

        // Decorators duerfen Signale lesen; der Effect folgt ihnen.
        for (const c of applied.classes) {
          g.classList.remove(c);
          label.classList.remove(c);
        }
        for (const s of applied.styles) {
          g.style.removeProperty(s);
          label.style.removeProperty(s);
        }
        const next = { classes: [] as string[], styles: [] as string[] };
        if (ctx.edgeDecorators.length > 0) {
          const edge = untracked(() => readEdge(state));
          for (const dec of ctx.edgeDecorators) {
            const d = dec(edge);
            if (!d) continue;
            if (d.className) {
              for (const c of d.className.split(/\s+/).filter(Boolean)) {
                g.classList.add(c);
                label.classList.add(c);
                next.classes.push(c);
              }
            }
            if (d.style) {
              for (const [k, v] of Object.entries(d.style)) {
                g.style.setProperty(k, v);
                label.style.setProperty(k, v);
                next.styles.push(k);
              }
            }
          }
        }
        applied = next;
      }),
    );
    layers.edges.append(g);
    layers.edgeLabels.append(label);
    return { state, g, label, stops };
  };

  const drop = (id: string): void => {
    const en = entries.get(id);
    if (!en) return;
    for (const s of en.stops) s();
    en.g.remove();
    en.label.remove();
    entries.delete(id);
  };

  // Edges stehen nur im DOM, solange das Culling sie anfordert (FL-34); entfernte raeumen wir hier ab.
  const stop = effect(() => {
    const ids = store.edgeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      for (const [id, en] of [...entries]) {
        if (!keep.has(id) || en.state !== store.edges.get(id)) drop(id);
      }
    });
  });

  return {
    port: {
      add(ids) {
        for (const id of ids) {
          const state = store.edges.get(id);
          if (!state) continue;
          // Gleiche ID, neuer EdgeState (Remove+Add im selben Batch, z. B. `fromJSON`): ersetzen.
          if (entries.get(id)?.state !== state) drop(id);
          if (!entries.has(id)) entries.set(id, create(state));
        }
      },
      remove(ids) {
        for (const id of ids) drop(id);
      },
    },
    destroy() {
      stop();
      for (const id of [...entries.keys()]) drop(id);
    },
  };
}
