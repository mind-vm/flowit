/**
 * Node-Typen des Plugins `subflows` (P42): `subflow` im Eltern-Flow, `subflow-input`/`subflow-output` im Unter-Flow.
 * Optik ueber die vorhandenen Blueprint-Klassen (`flowit-bp-*`, Card mit Kopf und Pin-Spalten); Handles sitzen per
 * `ctx.handle(id)` in den Zeilen, Pin-Typen (`dataType`) gelten auch fuer das Blueprint-Plugin.
 */

import type { Translate } from '../../i18n.ts';
import { h } from '../../render/dom.ts';
import type { FlowNode, NodeRenderContext, NodeType } from '../../types.ts';
import {
  INPUT,
  pinHandle,
  portsOf,
  type SubflowNodeData,
  type SubflowPin,
  type SubflowPortData,
} from './model.ts';

type Row = SubflowPin & { side: 'left' | 'right' };

function card(
  el: HTMLElement,
  ctx: NodeRenderContext,
  head: { title: string; sub?: string; color: string; icon?: string; extra?: HTMLElement },
  rows: Row[],
): void {
  el.dataset.color = head.color;
  const col = (side: 'left' | 'right') =>
    h(
      'div',
      { class: `flowit-bp-col is-${side === 'left' ? 'in' : 'out'}` },
      ...rows
        .filter((r) => r.side === side)
        .map((r) =>
          h(
            'div',
            { class: 'flowit-bp-pin', 'data-pin': r.id, 'data-kind': r.kind },
            ctx.handle(r.id),
            r.label ? h('span', { class: 'flowit-bp-label' }, r.label) : null,
          ),
        ),
    );
  el.append(
    h(
      'div',
      { class: 'flowit-bp-header' },
      head.icon ? h('i', { class: `flowit-bp-icon ${head.icon}`, 'aria-hidden': 'true' }) : null,
      h(
        'div',
        { class: 'flowit-bp-titles' },
        h('div', { class: 'flowit-bp-title' }, head.title),
        head.sub ? h('div', { class: 'flowit-bp-subtitle' }, head.sub) : null,
      ),
      head.extra,
    ),
    h('div', { class: 'flowit-bp-body' }, col('left'), col('right')),
  );
}

const pinsOf = (n: FlowNode<SubflowNodeData>): SubflowPin[] =>
  Array.isArray(n.data?.pins) ? n.data.pins : [];

/** Node-Typ `subflow`: Titel, Pins aus `data.pins`, Knopf „Oeffnen“ (Touch, Tastatur alternativ Enter). */
export function subflowNodeType(
  t: Translate,
  open: (id: string) => void,
): NodeType<SubflowNodeData> {
  return {
    className: 'flowit-bp flowit-subflow',
    handles: (n) => pinsOf(n).map((p) => pinHandle(p, p.kind === 'target' ? 'left' : 'right')),
    render(node, el, ctx) {
      const title = node.data?.label ?? node.data?.flowId ?? node.id;
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'flowit-subflow-open nodrag',
          'aria-label': t('subflows.open', { title }),
          title: t('subflows.open', { title }),
        },
        '↗',
      );
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        open(node.id);
      });
      card(
        el,
        ctx as NodeRenderContext,
        {
          title,
          sub: t('subflows.subflow'),
          color: node.data?.color ?? 'azure',
          icon: node.data?.icon,
          extra: btn,
        },
        pinsOf(node).map((p) => ({ ...p, side: p.kind === 'target' ? 'left' : 'right' })),
      );
    },
  };
}

/** Node-Typen `subflow-input` (Pins rechts, Quelle) und `subflow-output` (Pins links, Ziel). */
export function portNodeType(
  type: string,
  t: Translate,
): NodeType<SubflowPortData> & { exportTitle(n: Readonly<FlowNode>): string } {
  const input = type === INPUT;
  const rows = (n: FlowNode<SubflowPortData>): Row[] => {
    const many = Array.isArray(n.data?.pins);
    return portsOf(n).map((p) => ({
      id: p.inner,
      kind: input ? 'source' : 'target',
      side: input ? 'right' : 'left',
      // Die Zeile traegt den Pin-Namen wie am Subflow-Node; ein Pin ohne Namen zeigt seinen Typ.
      ...((p.label ?? (many ? undefined : p.dataType)) !== undefined
        ? { label: (p.label ?? p.dataType) as string }
        : {}),
      ...(p.dataType !== undefined ? { dataType: p.dataType } : {}),
    }));
  };
  // Ein Pin: sein Name steht in der Zeile, der Kopf nennt die Art; mehrere: `label` benennt die Gruppe.
  const title = (n: Readonly<FlowNode<SubflowPortData>>): string =>
    (Array.isArray(n.data?.pins) ? n.data?.label : undefined) ??
    t(input ? 'subflows.input' : 'subflows.output');
  return {
    className: 'flowit-bp flowit-subflow-port',
    handles: (n) => rows(n).map((r) => pinHandle(r, r.side)),
    // Gelesen vom Plugin `export` (SVG-Kopf wie im DOM); kein Vertrag in `types.ts`.
    exportTitle: title,
    render(node, el, ctx) {
      card(
        el,
        ctx as NodeRenderContext,
        {
          title: title(node),
          color: node.data?.color ?? (input ? 'green' : 'orange'),
        },
        rows(node),
      );
    },
  };
}
