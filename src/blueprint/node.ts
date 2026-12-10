/**
 * Blueprint-Node-Renderer (plan 1.9): Card mit farbigem Header, Pin-Zeilen links (Eingaenge) und rechts
 * (Ausgaenge), Inline-Felder an Daten-Eingaengen. Handles werden per `ctx.handle(id)` in die Zeilen gesetzt.
 * Ob ein Inline-Feld sichtbar ist, entscheidet CSS (`.is-connected` am Handle), nicht JS.
 */

import { h } from '../render/dom.ts';
import type {
  BlueprintField,
  BlueprintNodeData,
  BlueprintPin,
  FlowNode,
  HandleDef,
  NodeRenderContext,
  NodeType,
} from '../types.ts';
import { EXEC } from './pinTypes.ts';

/** Handle-Definitionen eines Blueprint-Nodes: Eingaenge links, Ausgaenge rechts, Kardinalitaets-Defaults. */
export function blueprintHandles(node: FlowNode<BlueprintNodeData>): HandleDef[] {
  const pins = Array.isArray(node.data?.pins) ? node.data.pins : [];
  return pins.map((p) => {
    const def: HandleDef = {
      id: p.id,
      kind: p.kind,
      side: p.kind === 'target' ? 'left' : 'right',
      dataType: p.dataType,
    };
    if (p.label !== undefined) def.label = p.label;
    // Exec-Ausgang und Daten-Eingang: genau eine Verbindung (Ersetzen ueber `replaceOnMax`).
    const max =
      p.maxConnections ?? ((p.kind === 'source') === (p.dataType === EXEC) ? 1 : undefined);
    if (max !== undefined) def.maxConnections = max;
    return def;
  });
}

const signature = (d: BlueprintNodeData): string =>
  JSON.stringify([d.title, d.subtitle, d.color, d.icon, d.pins, d.fields]);

const sigs = new WeakMap<HTMLElement, string>();
const controls = new WeakMap<HTMLElement, Map<string, HTMLInputElement | HTMLSelectElement>>();

function makeControl(
  f: BlueprintField,
  pin: BlueprintPin,
  node: Readonly<FlowNode<BlueprintNodeData>>,
  ctx: NodeRenderContext<BlueprintNodeData>,
): HTMLInputElement | HTMLSelectElement {
  const label = pin.label ?? pin.id;
  let c: HTMLInputElement | HTMLSelectElement;
  if (f.kind === 'select') {
    c = h('select', { class: 'form-select form-select-sm', 'aria-label': label });
    for (const o of f.options ?? []) c.append(h('option', { value: o }, o));
  } else if (f.kind === 'checkbox') {
    c = h('input', { class: 'form-check-input m-0', type: 'checkbox', 'aria-label': label });
  } else {
    c = h('input', {
      class: 'form-control form-control-sm',
      type: f.kind === 'number' ? 'number' : 'text',
      'aria-label': label,
    });
  }
  const commit = () => {
    const cur = ctx.flow.getNode(node.id)?.data as BlueprintNodeData | undefined;
    let v: string | number | boolean | null = c.value;
    if (c instanceof HTMLInputElement && f.kind === 'checkbox') v = c.checked;
    else if (f.kind === 'number') v = c.value === '' ? null : Number(c.value);
    ctx.setData({ values: { ...(cur?.values ?? {}), [pin.id]: v } });
  };
  c.addEventListener(f.kind === 'checkbox' || f.kind === 'select' ? 'change' : 'input', commit);
  return c;
}

function syncValues(el: HTMLElement, data: BlueprintNodeData): void {
  const map = controls.get(el);
  if (!map) return;
  for (const [pin, c] of map) {
    if (document.activeElement === c) continue;
    const v = data.values?.[pin];
    if (c instanceof HTMLInputElement && c.type === 'checkbox') c.checked = v === true;
    else c.value = v === undefined || v === null ? '' : String(v);
  }
}

function build(
  node: Readonly<FlowNode<BlueprintNodeData>>,
  el: HTMLElement,
  ctx: NodeRenderContext<BlueprintNodeData>,
): void {
  const d = node.data;
  const pins = d.pins ?? [];
  const map = new Map<string, HTMLInputElement | HTMLSelectElement>();
  controls.set(el, map);
  el.dataset.color = d.color ?? 'secondary';

  const header = h(
    'div',
    { class: 'flowit-bp-header' },
    d.icon ? h('i', { class: `flowit-bp-icon ${d.icon}`, 'aria-hidden': 'true' }) : null,
    h(
      'div',
      { class: 'flowit-bp-titles' },
      h('div', { class: 'flowit-bp-title' }, d.title),
      d.subtitle ? h('div', { class: 'flowit-bp-subtitle' }, d.subtitle) : null,
    ),
  );

  const row = (p: BlueprintPin): HTMLElement => {
    const handle = ctx.handle(p.id);
    const r = h('div', { class: 'flowit-bp-pin', 'data-pin': p.id, 'data-kind': p.kind });
    const label = p.label ? h('span', { class: 'flowit-bp-label' }, p.label) : null;
    r.append(handle);
    if (label) r.append(label);
    const f = (d.fields ?? []).find((x) => x.pin === p.id);
    if (f && p.kind === 'target' && p.dataType !== EXEC) {
      const c = makeControl(f, p, node, ctx);
      map.set(p.id, c);
      r.append(h('span', { class: 'flowit-bp-field nodrag nowheel' }, c));
    }
    return r;
  };

  const col = (kind: 'target' | 'source') =>
    h(
      'div',
      { class: `flowit-bp-col is-${kind === 'target' ? 'in' : 'out'}` },
      ...pins.filter((p) => p.kind === kind).map(row),
    );

  el.replaceChildren(header, h('div', { class: 'flowit-bp-body' }, col('target'), col('source')));
  sigs.set(el, signature(d));
  syncValues(el, d);
}

export const blueprintNodeType: NodeType<BlueprintNodeData> = {
  className: 'flowit-bp',
  handles: blueprintHandles,
  render: build,
  update(node, el, ctx) {
    // Nur Werte geaendert (Tippen in einem Inline-Feld): nichts neu aufbauen, Fokus bleibt erhalten.
    if (sigs.get(el) === signature(node.data)) syncValues(el, node.data);
    else build(node, el, ctx);
  },
  destroy(el) {
    controls.delete(el);
    sigs.delete(el);
  },
};
