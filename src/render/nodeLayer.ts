/**
 * Node-Layer: Elemente je Node anlegen/entfernen, Transform per Effect, Render-Lebenszyklus (FL-18).
 */

import { effect, untracked } from '@preact/signals-core';
import type { Registry } from '../registry.ts';
import { readNode } from '../store/store.ts';
import type { FlowContext, NodeRenderContext, NodeState, NodeType } from '../types.ts';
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
}

export interface NodeLayer {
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
    const en: Entry = { el, state, host, type, rctx, stops: [] };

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
  };

  /** `is-connected` an Handles, an denen mindestens eine Edge haengt. */
  const syncConnected = (): void => {
    const used = new Set<string>();
    for (const e of store.edges.values()) {
      used.add(`${e.source}\0${e.sourceHandle}`);
      used.add(`${e.target}\0${e.targetHandle}`);
    }
    for (const [nid, en] of entries) {
      for (const [hid, hel] of en.host.els)
        setClass(hel, 'is-connected', used.has(`${nid}\0${hid}`));
    }
  };

  const stopStructure = effect(() => {
    const ids = store.nodeIds.value;
    untracked(() => {
      const keep = new Set(ids);
      for (const [id, en] of [...entries]) if (!keep.has(id)) remove(id, en);
      const fresh: string[] = [];
      for (const id of ids) {
        if (entries.has(id)) continue;
        const en = create(id);
        if (en) {
          entries.set(id, en);
          fresh.push(id);
        }
      }
      if (fresh.length > 0) {
        // Alle Elemente stehen im DOM: einmal messen (erst lesen, dann schreiben), dann Edges nachziehen.
        measurer.measure(fresh);
        syncConnected();
      }
    });
  });
  const stopConnected = effect(() => {
    store.edgeIds.value;
    untracked(syncConnected);
  });
  const offType = registry.onNodeTypeChange((name) => {
    for (const en of entries.values()) {
      if (en.state.type !== name) continue;
      en.type.destroy?.(en.el);
      renderFull(en);
      measurer.measure([en.state.id]);
    }
    syncConnected();
  });

  return {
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
