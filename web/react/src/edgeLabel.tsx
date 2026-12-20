import type { EdgeLabelContext, EdgeLabelType, FlowEdge } from '@mind-vm/flowit';
import type { ComponentType } from 'react';
import { EdgeSlot } from './nodeContext.ts';
import { type PortalStore, portalStoreOf } from './portals.ts';

export interface ReactEdgeLabelProps<T = unknown> {
  edge: Readonly<FlowEdge<T>>;
  ctx: EdgeLabelContext;
}

export interface ReactEdgeLabelOptions<T> {
  exportSVG?: EdgeLabelType<T>['exportSVG'];
}

/**
 * Inhalt am Labelpunkt einer Edge (FL-104) als React-Komponente, fuer `EdgeType.label`. Rendert als Portal im Baum von
 * `<Flowit>` wie `reactNodeType`. Bedienbare Elemente brauchen die Klasse `flowit-edge-label-interactive`.
 */
export function reactEdgeLabel<T>(
  Component: ComponentType<ReactEdgeLabelProps<T>>,
  options: ReactEdgeLabelOptions<T> = {},
): EdgeLabelType<T> {
  const mounted = new WeakMap<HTMLElement, { host: HTMLElement; store: PortalStore }>();
  const show = (edge: Readonly<FlowEdge<T>>, el: HTMLElement, ctx: EdgeLabelContext) => {
    let m = mounted.get(el);
    if (!m) {
      const store = portalStoreOf(ctx.flow);
      if (!store) throw new Error('[flowit-react] reactEdgeLabel: Flow nicht mit <Flowit> gebaut');
      const host = el.ownerDocument.createElement('div');
      host.className = 'flowit-react-label';
      el.append(host);
      m = { host, store };
      mounted.set(el, m);
    }
    m.store.set(
      el,
      m.host,
      <EdgeSlot.Provider value={{ id: edge.id, flow: ctx.flow }}>
        <Component edge={edge} ctx={ctx} />
      </EdgeSlot.Provider>,
    );
  };
  return {
    render: show,
    update: show,
    destroy(el) {
      mounted.get(el)?.store.delete(el);
      mounted.delete(el);
    },
    ...(options.exportSVG && { exportSVG: options.exportSVG }),
  };
}
