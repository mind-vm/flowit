/**
 * Blueprint-Node-Renderer (plan 1.9): Card mit farbigem Header, Pin-Zeilen links (Eingaenge) und rechts
 * (Ausgaenge), Inline-Felder an Daten-Eingaengen. `compact` (FL-96): ohne Header, Titel mittig zwischen den Spalten. Handles werden per `ctx.handle(id)` in die Zeilen gesetzt.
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
    if (p.description !== undefined) def.description = p.description;
    // Exec-Ausgang und Daten-Eingang: genau eine Verbindung (Ersetzen ueber `replaceOnMax`).
    const max =
      p.maxConnections ?? ((p.kind === 'source') === (p.dataType === EXEC) ? 1 : undefined);
    if (max !== undefined) def.maxConnections = max;
    return def;
  });
}

const signature = (d: BlueprintNodeData): string =>
  JSON.stringify([d.title, d.subtitle, d.color, d.icon, d.pins, d.fields, d.compact === true]);

type Control = HTMLInputElement | HTMLSelectElement;
interface Slot {
  c: Control;
  f: BlueprintField;
  wrap: HTMLElement;
}

/** Gesperrt durch den Editor (FL-94), unabhaengig von `field.readonly`. */
type Locked = () => boolean;

const sigs = new WeakMap<HTMLElement, string>();
const controls = new WeakMap<HTMLElement, Map<string, Slot>>();

type Value = string | number | boolean | null;

/**
 * Wert so, wie das Feld ihn zeigt (FL-92): Zahl als Zahl (leer = `null`), Checkbox als Boolean, sonst Text (`null` =
 * leer). `10000` gegen `"10000"` ist also keine Aenderung, `"2d"` gegen `"2 d"` schon. Anzeige und Marke gehen durch
 * dieselbe Funktion, damit ein Feld nie anders aussieht, als seine Marke behauptet.
 */
export function fieldValue(kind: BlueprintField['kind'], v: Value): Value {
  if (kind === 'number')
    return v === null || v === '' ? null : typeof v === 'number' ? v : Number(v);
  if (kind === 'checkbox') return v === true || v === 'true';
  return v === null ? '' : String(v);
}

function isChanged(f: BlueprintField, v: Value | undefined): boolean {
  // Ohne Ausgangswert gibt es keinen Vergleich; ohne Wert zeigt das Feld den Ausgangswert.
  if (f.initial === undefined || v === undefined) return false;
  const a = fieldValue(f.kind, v);
  const b = fieldValue(f.kind, f.initial);
  // Zwei NaN (unlesbare Zahl auf beiden Seiten) gelten als gleich, sonst waere ein Feld nie unveraendert.
  return !(
    a === b ||
    (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b))
  );
}

function makeControl(
  f: BlueprintField,
  pin: BlueprintPin,
  node: Readonly<FlowNode<BlueprintNodeData>>,
  ctx: NodeRenderContext<BlueprintNodeData>,
  locked: Locked,
): Control {
  const label = pin.label ?? pin.id;
  let c: Control;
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
  c.disabled = f.readonly === true || locked();
  if (f.hint !== undefined) c.setAttribute('aria-description', f.hint);
  const commit = () => {
    // Zweite Sperre: ein programmatisch ausgeloestes `input` an einem gesperrten Feld schreibt nicht, auch wenn der
    // Editor gesperrt wurde, nachdem `disabled` zuletzt gesetzt war.
    if (c.disabled || f.readonly || locked()) return;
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
  let changed = 0;
  for (const [pin, { c, f, wrap }] of map) {
    const v = data.values?.[pin];
    // Fokussiertes Feld: Wert nicht ueberschreiben (Cursor, halbe Eingabe), die Marke aber nachziehen.
    if (document.activeElement !== c) {
      const shown = fieldValue(f.kind, (v === undefined ? f.initial : v) ?? null);
      if (c instanceof HTMLInputElement && c.type === 'checkbox') c.checked = shown === true;
      else c.value = shown === null ? '' : String(shown);
    }
    const ch = isChanged(f, v);
    wrap.classList.toggle('is-changed', ch);
    // Alle Felder zaehlen, auch die eines verbundenen Eingangs: ob sie sichtbar sind, entscheidet CSS.
    if (ch) changed++;
  }
  if (changed > 0) el.dataset.flowitChanged = String(changed);
  else delete el.dataset.flowitChanged;
}

function build(
  node: Readonly<FlowNode<BlueprintNodeData>>,
  el: HTMLElement,
  ctx: NodeRenderContext<BlueprintNodeData>,
  locked: Locked,
): void {
  const d = node.data;
  const pins = d.pins ?? [];
  const map = new Map<string, Slot>();
  controls.set(el, map);
  el.dataset.color = d.color ?? 'secondary';
  // Kompakt (FL-96): kein Kopf, Titel gross zwischen den Pin-Spalten; `subtitle` und `icon` entfallen.
  const compact = d.compact === true;
  el.classList.toggle('is-compact', compact);

  const header = compact
    ? null
    : h(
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
    // Tooltip auch ueber der Beschriftung, nicht nur ueber dem 12-px-Handle (FL-93).
    const tip = p.description ?? p.label;
    if (tip) r.title = tip;
    const label = p.label ? h('span', { class: 'flowit-bp-label' }, p.label) : null;
    r.append(handle);
    if (label) r.append(label);
    const f = (d.fields ?? []).find((x) => x.pin === p.id);
    if (f && p.kind === 'target' && p.dataType !== EXEC) {
      const c = makeControl(f, p, node, ctx, locked);
      // `title` am Wrapper: an `disabled`-Elementen liefern Browser Zeigerereignisse nicht einheitlich (FL-92).
      const wrap = h('span', { class: 'flowit-bp-field nodrag nowheel' }, c);
      if (f.hint !== undefined) wrap.title = f.hint;
      map.set(p.id, { c, f, wrap });
      r.append(wrap);
    }
    return r;
  };

  const col = (kind: 'target' | 'source') =>
    h(
      'div',
      { class: `flowit-bp-col is-${kind === 'target' ? 'in' : 'out'}` },
      ...pins.filter((p) => p.kind === kind).map(row),
    );

  const body = h(
    'div',
    { class: 'flowit-bp-body' },
    col('target'),
    compact ? h('div', { class: 'flowit-bp-title' }, d.title) : null,
    col('source'),
  );
  if (header) el.replaceChildren(header, body);
  else el.replaceChildren(body);
  sigs.set(el, signature(d));
  syncValues(el, d);
}

/** Node-Typ `blueprint` mit Sperre durch den Editor; `sync()` zieht `disabled` an allen gemounteten Nodes nach. */
export interface BlueprintNodeType extends NodeType<BlueprintNodeData> {
  sync(): void;
}

/**
 * Fabrik statt Modul-Konstante (FL-94): Die Sperre haengt am Editor (`store.readonly` und `valuesInReadonly`), und
 * zwei Editoren auf einer Seite duerfen sich nicht gegenseitig sperren.
 */
export function createBlueprintNodeType(locked: Locked = () => false): BlueprintNodeType {
  // Nur gemountete Elemente: per Culling abgehaengte Nodes lesen die Sperre beim naechsten `render`.
  const mounted = new Set<HTMLElement>();
  return {
    className: 'flowit-bp',
    handles: blueprintHandles,
    render(node, el, ctx) {
      mounted.add(el);
      build(node, el, ctx, locked);
    },
    update(node, el, ctx) {
      // Nur Werte geaendert (Tippen in einem Inline-Feld): nichts neu aufbauen, Fokus bleibt erhalten.
      if (sigs.get(el) === signature(node.data)) syncValues(el, node.data);
      else build(node, el, ctx, locked);
    },
    destroy(el) {
      mounted.delete(el);
      controls.delete(el);
      sigs.delete(el);
    },
    sync() {
      const l = locked();
      for (const el of mounted) {
        for (const { c, f } of controls.get(el)?.values() ?? [])
          c.disabled = f.readonly === true || l;
      }
    },
  };
}
