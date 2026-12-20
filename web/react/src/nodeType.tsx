import type { FlowNode, HandleDef, NodeRenderContext, NodeType } from '@mind-vm/flowit';
import type { ComponentType } from 'react';
import { NodeSlot } from './nodeContext.ts';
import { type PortalStore, portalStoreOf } from './portals.ts';

export interface ReactNodeProps<T = unknown> {
  node: Readonly<FlowNode<T>>;
  ctx: NodeRenderContext<T>;
}

export interface ReactNodeTypeOptions<T> {
  handles?: HandleDef[] | ((node: FlowNode<T>) => HandleDef[]);
  className?: string;
  exportSVG?: NodeType<T>['exportSVG'];
  /** CSS-Selektor: Ziehen nur an passenden Elementen (FL-108). */
  dragHandle?: string;
}

/**
 * Node-Typ, dessen Inhalt eine React-Komponente ist. Sie rendert als Portal im Baum von `<Flowit>` (der Kontext der
 * App bleibt sichtbar); Handles platziert weiter der Core. Fuer sehr grosse Flows (10.000 Nodes) bleiben DOM-Renderer
 * schneller: React-Nodes fuer reiche Inhalte, DOM-Nodes fuer Masse (FL-97).
 */
export function reactNodeType<T>(
  Component: ComponentType<ReactNodeProps<T>>,
  options: ReactNodeTypeOptions<T> = {},
): NodeType<T> {
  const mounted = new WeakMap<HTMLElement, { host: HTMLElement; store: PortalStore }>();
  const show = (node: Readonly<FlowNode<T>>, el: HTMLElement, ctx: NodeRenderContext<T>) => {
    let m = mounted.get(el);
    if (!m) {
      const store = portalStoreOf(ctx.flow);
      if (!store) throw new Error('[flowit-react] reactNodeType: Flow nicht mit <Flowit> gebaut');
      const host = el.ownerDocument.createElement('div');
      host.className = 'flowit-react-node';
      el.append(host);
      m = { host, store };
      mounted.set(el, m);
    }
    m.store.set(
      el,
      m.host,
      <NodeSlot.Provider value={{ id: node.id, flow: ctx.flow }}>
        <Component node={node} ctx={ctx} />
      </NodeSlot.Provider>,
    );
  };
  return {
    render: show,
    update: show,
    destroy(el) {
      mounted.get(el)?.store.delete(el);
      mounted.delete(el);
    },
    ...(options.handles && { handles: options.handles }),
    ...(options.className && { className: options.className }),
    ...(options.exportSVG && { exportSVG: options.exportSVG }),
    ...(options.dragHandle && { dragHandle: options.dragHandle }),
  };
}
