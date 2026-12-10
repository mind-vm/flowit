/**
 * Edge-Layer: je Edge eine SVG-Gruppe (Hit-Pfad + sichtbarer Pfad); `d` kommt aus `EdgeState.path` (computed).
 * Edge-Types (bezier/straight/step/smoothstep und eigene) loest der Store ueber die Registry auf.
 * P10 ergaenzt Marker und Labels in dieser Datei.
 */

import { effect, untracked } from '@preact/signals-core';
import { readEdge } from '../store/store.ts';
import type { EdgeState, FlowContext } from '../types.ts';
import { setClass, svg } from './dom.ts';

interface Entry {
  g: SVGGElement;
  stops: (() => void)[];
}

export function mountEdgeLayer(ctx: FlowContext): () => void {
  const { store, layers } = ctx;
  const entries = new Map<string, Entry>();

  const create = (state: EdgeState): Entry => {
    const hit = svg('path', { class: 'flowit-edge-hit' });
    const path = svg('path', { class: 'flowit-edge-path' });
    const g = svg('g', { class: 'flowit-edge', 'data-id': state.id }, hit, path);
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

    let applied: { classes: string[]; styles: string[] } = { classes: [], styles: [] };
    stops.push(
      effect(() => {
        const props = state.props.value;
        setClass(g, 'is-animated', props.animated === true);
        setClass(g, 'is-selected', state.selected.value);
        if (props.type) g.dataset.type = props.type;
        else delete g.dataset.type;

        // Decorators duerfen Signale lesen; der Effect folgt ihnen.
        for (const c of applied.classes) g.classList.remove(c);
        for (const s of applied.styles) g.style.removeProperty(s);
        const next = { classes: [] as string[], styles: [] as string[] };
        if (ctx.edgeDecorators.length > 0) {
          const edge = untracked(() => readEdge(state));
          for (const dec of ctx.edgeDecorators) {
            const d = dec(edge);
            if (!d) continue;
            if (d.className) {
              for (const c of d.className.split(/\s+/).filter(Boolean)) {
                g.classList.add(c);
                next.classes.push(c);
              }
            }
            if (d.style) {
              for (const [k, v] of Object.entries(d.style)) {
                g.style.setProperty(k, v);
                next.styles.push(k);
              }
            }
          }
        }
        applied = next;
      }),
    );
    layers.edges.append(g);
    return { g, stops };
  };

  const stop = effect(() => {
    const ids = store.edgeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      for (const [id, en] of [...entries]) {
        if (keep.has(id)) continue;
        for (const s of en.stops) s();
        en.g.remove();
        entries.delete(id);
      }
      for (const id of ids) {
        const state = store.edges.get(id);
        if (state && !entries.has(id)) entries.set(id, create(state));
      }
    });
  });

  return () => {
    stop();
    for (const en of entries.values()) {
      for (const s of en.stops) s();
      en.g.remove();
    }
    entries.clear();
  };
}
