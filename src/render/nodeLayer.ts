/**
 * Node-Layer: Elemente je Node anlegen/entfernen, Transform per Effect, Render-Lebenszyklus (FL-18).
 */

import { effect, untracked } from '@preact/signals-core';
import type { Registry } from '../registry.ts';
import { readNode } from '../store/store.ts';
import type { FlowContext, NodeRenderContext, NodeState, NodeType } from '../types.ts';
import type { NodePort } from './culling.ts';
import { h, setClass } from './dom.ts';
import { createHandleHost, type HandleHost } from './handles.ts';
import { createMeasurer, type Measurer } from './measure.ts';

interface Entry {
  el: HTMLElement;
  state: NodeState;
  host: HandleHost;
  type: NodeType<any>;
  rctx: NodeRenderContext<any>;
  stops: (() => void)[];
  /** Versteckt durch das Culling (FL-34): Element und Zustand bleiben, ResizeObserver ist abgemeldet. */
  hidden: boolean;
}

export interface NodeLayer {
  /** Schnittstelle fuer das Culling (`render/culling.ts`). */
  port: NodePort;
  /** Misst Nodes neu (`ctx.measureNode`). */
  measure(id: string): void;
  destroy(): void;
}

export function mountNodeLayer(ctx: FlowContext, registry: Registry): NodeLayer {
  const { store, layers } = ctx;
  const entries = new Map<string, Entry>();
  const measurer: Measurer = createMeasurer((id) => entries.get(id));

  const renderFull = (en: Entry): void => {
    const node = readNode(en.state);
    en.type = registry.nodeType(en.state.type);
    en.el.replaceChildren();
    en.host.reset();
    en.host.sync(registry.handlesOf(node));
    en.type.render(node, en.el, en.rctx);
    en.host.flush();
  };

  const update = (en: Entry): void => {
    const node = readNode(en.state);
    if (!en.type.update) {
      // Ohne `update`: Element leeren und neu rendern; `destroy` raeumt vorher Listener auf.
      en.type.destroy?.(en.el);
      renderFull(en);
    } else {
      en.host.sync(registry.handlesOf(node));
      en.type.update(node, en.el, en.rctx);
      en.host.flush();
    }
    syncNode(node.id, en);
    measurer.measure([node.id]);
  };

  const create = (id: string): Entry | null => {
    const state = store.nodes.get(id);
    if (!state) return null;
    const el = h('div', {
      class: 'flowit-node',
      'data-id': id,
      'data-type': state.type,
      tabindex: 0,
    });
    const type = registry.nodeType(state.type);
    if (type.className) el.classList.add(...type.className.split(/\s+/).filter(Boolean));
    const host = createHandleHost(ctx, id, el);
    const rctx: NodeRenderContext<any> = {
      flow: ctx.flow,
      handle: (hid) => host.claim(hid),
      setData(patch) {
        const cur = store.nodes.get(id)?.data.peek();
        ctx.flow.applyChanges(
          [
            {
              type: 'node.update',
              id,
              patch: { data: { ...(cur as object), ...(patch as object) } },
              prev: {},
            },
          ],
          'user',
        );
      },
    };
    const en: Entry = { el, state, host, type, rctx, stops: [], hidden: false };

    en.stops.push(
      effect(() => {
        const p = state.position.value;
        el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }),
      effect(() => {
        const z = state.zIndex.value;
        el.style.zIndex = z ? String(z) : '';
        setClass(el, 'is-selected', state.selected.value);
      }),
    );
    let first = true;
    en.stops.push(
      effect(() => {
        state.data.value; // Abhaengigkeit: nur `data` loest ein Update aus
        untracked(() => {
          if (first) renderFull(en);
          else update(en);
          first = false;
        });
      }),
    );
    layers.nodes.append(el);
    syncNode(id, en);
    measurer.observe(id, el);
    ctx.culling.emitMount(id, el);
    return en;
  };

  const remove = (id: string, en: Entry): void => {
    ctx.culling.emitUnmount(id, en.el);
    for (const s of en.stops) s();
    measurer.unobserve(en.el);
    try {
      en.type.destroy?.(en.el);
    } catch (err) {
      console.error('[flowit] Fehler in NodeType.destroy', err);
    }
    en.el.remove();
    entries.delete(id);
    hiddenLru.delete(id);
  };

  /** `is-connected` an den Handles eines Nodes (nur fuer gemountete Nodes, aus `edgesByNode`). */
  function syncNode(id: string, en: Entry): void {
    const used = new Set<string>();
    for (const eid of store.edgesByNode.get(id) ?? []) {
      const e = store.edges.get(eid);
      if (!e) continue;
      if (e.source === id) used.add(e.sourceHandle);
      if (e.target === id) used.add(e.targetHandle);
    }
    for (const [hid, hel] of en.host.els) setClass(hel, 'is-connected', used.has(hid));
  }

  const hiddenLru = new Set<string>();
  const port: NodePort = {
    show(ids) {
      const fresh: string[] = [];
      for (const id of ids) {
        let en = entries.get(id);
        // Gleiche ID, neuer NodeState (Remove+Add im selben Batch, z. B. `fromJSON`): altes Element ersetzen.
        if (en && en.state !== store.nodes.get(id)) {
          remove(id, en);
          en = undefined;
        }
        if (en) {
          if (en.hidden) {
            en.hidden = false;
            en.el.hidden = false;
            hiddenLru.delete(id);
            measurer.observe(id, en.el);
          }
          continue;
        }
        const n = create(id);
        if (n) {
          entries.set(id, n);
          fresh.push(id);
        }
      }
      // Alle neuen Elemente stehen im DOM: einmal messen (erst lesen, dann schreiben).
      if (fresh.length > 0) measurer.measure(fresh);
    },
    hide(ids) {
      for (const id of ids) {
        const en = entries.get(id);
        if (!en || en.hidden) continue;
        en.hidden = true;
        en.el.hidden = true;
        measurer.unobserve(en.el);
        hiddenLru.add(id);
      }
    },
    trim(max) {
      while (hiddenLru.size > max) {
        const id = hiddenLru.values().next().value as string;
        const en = entries.get(id);
        if (en) remove(id, en);
        else hiddenLru.delete(id);
      }
    },
  };

  // Entfernte Nodes abbauen; Anlegen/Zeigen entscheidet das Culling (render/culling.ts).
  const stopStructure = effect(() => {
    const ids = store.nodeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      for (const [id, en] of [...entries]) {
        // Gleiche ID, aber neuer NodeState: Element ersetzen (das Culling legt es neu an).
        if (!keep.has(id) || en.state !== store.nodes.get(id)) remove(id, en);
      }
    });
  });
  // Inkrementell: nur die Nodes der geaenderten Edges. Endpunkt-Updates (FL-61) setzen `edgeIds` neu; verglichen
  // werden daher auch die Handles (Umhaengen am selben Node).
  const edgeEnds = new Map<string, [string, string, string, string]>();
  const stopConnected = effect(() => {
    const ids = store.edgeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      const touched = new Set<string>();
      for (const [eid, ends] of [...edgeEnds]) {
        if (keep.has(eid)) continue;
        edgeEnds.delete(eid);
        touched.add(ends[0]);
        touched.add(ends[1]);
      }
      for (const eid of ids) {
        const e = store.edges.get(eid);
        if (!e) continue;
        const old = edgeEnds.get(eid);
        if (
          old &&
          old[0] === e.source &&
          old[1] === e.target &&
          old[2] === e.sourceHandle &&
          old[3] === e.targetHandle
        )
          continue;
        if (old) {
          touched.add(old[0]);
          touched.add(old[1]);
        }
        edgeEnds.set(eid, [e.source, e.target, e.sourceHandle, e.targetHandle]);
        touched.add(e.source);
        touched.add(e.target);
      }
      for (const id of touched) {
        const en = entries.get(id);
        if (en) syncNode(id, en);
      }
    });
  });
  const offType = registry.onNodeTypeChange((name) => {
    for (const en of entries.values()) {
      if (en.state.type !== name) continue;
      en.type.destroy?.(en.el);
      renderFull(en);
      syncNode(en.state.id, en);
      measurer.measure([en.state.id]);
    }
  });

  return {
    port,
    measure: (id) => measurer.measure([id]),
    destroy() {
      stopStructure();
      stopConnected();
      offType();
      for (const [id, en] of [...entries]) remove(id, en);
      measurer.destroy();
    },
  };
}
