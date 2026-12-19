// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../flow.ts';
import type { BlueprintField, BlueprintNodeData, FlowNode } from '../types.ts';
import { blueprint } from './index.ts';
import { definePinType } from './pinTypes.ts';

const pinTypes = [
  definePinType({ id: 'exec', label: 'Ausführung' }),
  definePinType({ id: 'number', label: 'Zahl' }),
  definePinType({ id: 'string', label: 'Text' }),
  definePinType({ id: 'boolean', label: 'Boolean' }),
];

const node = (
  fields: BlueprintField[],
  values?: BlueprintNodeData['values'],
): FlowNode<BlueprintNodeData> => ({
  id: 'n',
  type: 'blueprint',
  position: { x: 0, y: 0 },
  data: {
    title: 'Vergleich',
    pins: [
      { id: 'limit', kind: 'target', side: 'left', dataType: 'number', label: 'Limit' },
      {
        id: 'frist',
        kind: 'target',
        side: 'left',
        dataType: 'string',
        label: 'Frist',
        description: 'Zeile 18: ttl der Freigabe',
      },
      { id: 'ok', kind: 'target', side: 'left', dataType: 'boolean', label: 'Aktiv' },
      { id: 'out', kind: 'source', side: 'right', dataType: 'boolean', label: 'Ergebnis' },
    ],
    fields,
    ...(values ? { values } : {}),
  },
});

const mount = (n: FlowNode<BlueprintNodeData>) => {
  const el = document.createElement('div');
  document.body.append(el);
  const flow = createFlow(el, { plugins: [blueprint({ pinTypes })], nodes: [n] });
  const nodeEl = el.querySelector('.flowit-node[data-id="n"]') as HTMLElement;
  const field = (pin: string) =>
    nodeEl.querySelector(`.flowit-bp-pin[data-pin="${pin}"] .flowit-bp-field`) as HTMLElement;
  const control = (pin: string) => field(pin).firstElementChild as HTMLInputElement;
  return { flow, nodeEl, field, control };
};

const data = (flow: { getNode(id: string): unknown }) =>
  (flow.getNode('n') as FlowNode<BlueprintNodeData> | undefined)?.data;

const type = (c: HTMLInputElement, v: string) => {
  c.value = v;
  c.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('Blueprint-Felder: readonly, hint, initial (FL-92)', () => {
  it('readonly sperrt das Steuerelement, auch bei editierbarem Editor', () => {
    const { flow, control } = mount(node([{ pin: 'limit', kind: 'number', readonly: true }]));
    expect(control('limit').disabled).toBe(true);
    flow.destroy();
  });

  it('ein programmatisch ausgeloestes input an einem gesperrten Feld schreibt nicht', () => {
    const { flow, control } = mount(
      node([{ pin: 'limit', kind: 'number', readonly: true, initial: 10000 }]),
    );
    type(control('limit'), '1');
    expect(data(flow)).not.toHaveProperty('values');
    flow.destroy();
  });

  it('hint wird title am Wrapper und aria-description am Steuerelement', () => {
    const hint = 'Die Konstante wird an zwei Stellen verwendet (Zeilen 9, 21).';
    const { flow, field, control } = mount(node([{ pin: 'limit', kind: 'number', hint }]));
    expect(field('limit').title).toBe(hint);
    expect(control('limit').getAttribute('aria-description')).toBe(hint);
    flow.destroy();
  });

  it('ohne Wert zeigt das Feld initial und gilt als unveraendert', () => {
    const { flow, nodeEl, field, control } = mount(
      node([{ pin: 'limit', kind: 'number', initial: 10000 }]),
    );
    expect(control('limit').value).toBe('10000');
    expect(field('limit').classList.contains('is-changed')).toBe(false);
    expect(nodeEl.hasAttribute('data-flowit-changed')).toBe(false);
    flow.destroy();
  });

  it('is-changed an bei Abweichung, aus beim Zuruecksetzen; Zaehler am Node', () => {
    const { flow, nodeEl, field, control } = mount(
      node(
        [
          { pin: 'limit', kind: 'number', initial: 10000 },
          { pin: 'frist', kind: 'text', initial: '2d' },
        ],
        { limit: 10000, frist: '2d' },
      ),
    );
    type(control('limit'), '15000');
    expect(data(flow)?.values).toEqual({ limit: 15000, frist: '2d' });
    expect(field('limit').classList.contains('is-changed')).toBe(true);
    expect(nodeEl.dataset.flowitChanged).toBe('1');
    type(control('frist'), '3d');
    expect(nodeEl.dataset.flowitChanged).toBe('2');
    type(control('limit'), '10000');
    expect(field('limit').classList.contains('is-changed')).toBe(false);
    expect(nodeEl.dataset.flowitChanged).toBe('1');
    type(control('frist'), '2d');
    expect(nodeEl.hasAttribute('data-flowit-changed')).toBe(false);
    flow.destroy();
  });

  it('die Marke folgt auch dem fokussierten Feld (waehrend des Tippens)', () => {
    const { flow, field, control } = mount(
      node([{ pin: 'limit', kind: 'number', initial: 10000 }]),
    );
    const c = control('limit');
    c.focus();
    expect(document.activeElement).toBe(c);
    type(c, '12');
    expect(field('limit').classList.contains('is-changed')).toBe(true);
    expect(c.value).toBe('12');
    flow.destroy();
  });

  it('vergleicht nach dem Typ des Feldes: Zahl als Zahl, Checkbox als Boolean', () => {
    const { flow, nodeEl } = mount(
      node(
        [
          { pin: 'limit', kind: 'number', initial: 10000 },
          { pin: 'ok', kind: 'checkbox', initial: false },
          { pin: 'frist', kind: 'text', initial: '2d' },
        ],
        { limit: '10000', ok: false, frist: '2 d' },
      ),
    );
    // "10000" ist dieselbe Zahl, "2 d" ein anderer Text als "2d".
    expect(nodeEl.dataset.flowitChanged).toBe('1');
    flow.destroy();
  });

  it('Anzeige und Marke folgen derselben Regel: Checkbox "true" ist true, Text null ist leer', () => {
    const { flow, nodeEl, field, control } = mount(
      node(
        [
          { pin: 'ok', kind: 'checkbox', initial: true },
          { pin: 'frist', kind: 'text', initial: null },
        ],
        { ok: 'true', frist: '' },
      ),
    );
    expect(control('ok').checked).toBe(true);
    expect(field('ok').classList.contains('is-changed')).toBe(false);
    expect(control('frist').value).toBe('');
    expect(nodeEl.hasAttribute('data-flowit-changed')).toBe(false);
    flow.destroy();
  });

  it('Werte von aussen (updateNodeData) ziehen Wert und Marke nach', () => {
    const { flow, nodeEl, control } = mount(
      node([{ pin: 'limit', kind: 'number', initial: 10000 }]),
    );
    flow.updateNodeData('n', { values: { limit: 20000 } });
    expect(control('limit').value).toBe('20000');
    expect(nodeEl.dataset.flowitChanged).toBe('1');
    flow.updateNodeData('n', { values: {} });
    expect(control('limit').value).toBe('10000');
    expect(nodeEl.hasAttribute('data-flowit-changed')).toBe(false);
    flow.destroy();
  });

  it('unbekannte Schluessel am Feld bleiben in data.fields', () => {
    const f = { pin: 'limit', kind: 'number', initial: 1, bind: { op: 'set_threshold' } };
    const { flow } = mount(node([f as BlueprintField]));
    expect(data(flow)?.fields?.[0]).toEqual(f);
    flow.destroy();
  });
});

describe('Pin-Beschreibung (FL-93)', () => {
  it('title = description ?? label, aria-description nur mit description', () => {
    const { flow, nodeEl } = mount(node([]));
    const h = (id: string) =>
      nodeEl.querySelector(`.flowit-handle[data-handle="${id}"]`) as HTMLElement;
    expect(h('frist').title).toBe('Zeile 18: ttl der Freigabe');
    expect(h('frist').getAttribute('aria-description')).toBe('Zeile 18: ttl der Freigabe');
    expect(h('limit').title).toBe('Limit');
    expect(h('limit').hasAttribute('aria-description')).toBe(false);
    const row = nodeEl.querySelector('.flowit-bp-pin[data-pin="frist"]') as HTMLElement;
    expect(row.title).toBe('Zeile 18: ttl der Freigabe');
    flow.destroy();
  });
});

describe('Nur-Lese-Modus und Felder (FL-94)', () => {
  const fields: BlueprintField[] = [
    { pin: 'limit', kind: 'number', initial: 10000 },
    { pin: 'frist', kind: 'text', initial: '2d', readonly: true },
  ];
  const mountRo = (opts: { valuesInReadonly?: boolean } = {}) => {
    const el = document.createElement('div');
    document.body.append(el);
    const flow = createFlow(el, {
      readonly: true,
      plugins: [blueprint({ pinTypes, ...opts })],
      nodes: [node(fields)],
    });
    const nodeEl = () => el.querySelector('.flowit-node[data-id="n"]') as HTMLElement;
    const control = (pin: string) =>
      nodeEl().querySelector(
        `.flowit-bp-pin[data-pin="${pin}"] .flowit-bp-field > *`,
      ) as HTMLInputElement;
    return { flow, nodeEl, control };
  };

  it('ohne Option sperrt readonly alle Felder; eine Eingabe schreibt nichts', () => {
    const { flow, control } = mountRo();
    expect(control('limit').disabled).toBe(true);
    expect(control('frist').disabled).toBe(true);
    let changes = 0;
    flow.on('changes', () => changes++);
    type(control('limit'), '1');
    expect(changes).toBe(0);
    expect(data(flow)).not.toHaveProperty('values');
    flow.destroy();
  });

  it('mit valuesInReadonly bleiben genau die Felder ohne field.readonly bedienbar', () => {
    const { flow, control } = mountRo({ valuesInReadonly: true });
    expect(control('limit').disabled).toBe(false);
    expect(control('frist').disabled).toBe(true);
    type(control('limit'), '15000');
    expect(data(flow)?.values).toEqual({ limit: 15000 });
    flow.destroy();
  });

  it('setReadonly schaltet disabled um, ohne den Node neu aufzubauen (Fokus bleibt)', () => {
    const { flow, control } = mountRo();
    const c = control('limit');
    flow.setReadonly(false);
    expect(control('limit')).toBe(c);
    expect(c.disabled).toBe(false);
    expect(control('frist').disabled).toBe(true);
    c.focus();
    type(c, '12');
    flow.setReadonly(true);
    expect(c.disabled).toBe(true);
    expect(control('limit')).toBe(c);
    // Gesperrt, nachdem getippt wurde: ein weiteres input schreibt nicht mehr.
    type(c, '13');
    expect(data(flow)?.values).toEqual({ limit: 12 });
    flow.destroy();
  });

  it('zwei Editoren sperren sich nicht gegenseitig', () => {
    const a = mountRo();
    const b = mount(node(fields));
    expect(a.control('limit').disabled).toBe(true);
    expect(b.control('limit').disabled).toBe(false);
    a.flow.destroy();
    b.flow.destroy();
  });
});

describe('kompakte Nodes (FL-96)', () => {
  const pins = node([]).data.pins;
  const mk = (data: Partial<BlueprintNodeData>) => {
    const el = document.createElement('div');
    document.body.append(el);
    const flow = createFlow(el, {
      plugins: [blueprint({ pinTypes })],
      nodes: [
        {
          id: 'n',
          type: 'blueprint',
          position: { x: 0, y: 0 },
          data: {
            title: '>',
            subtitle: 'Vergleich',
            icon: 'ti ti-x',
            color: 'blue',
            pins,
            ...data,
          },
        },
      ],
    });
    return { flow, nodeEl: el.querySelector('.flowit-node[data-id="n"]') as HTMLElement };
  };
  const pinsOf = (el: HTMLElement) =>
    [...el.querySelectorAll('.flowit-bp-pin')].map((p) => [
      p.getAttribute('data-pin'),
      p.closest('.flowit-bp-col')?.classList.contains('is-in'),
      !!p.querySelector('.flowit-handle'),
    ]);

  it('kein Kopf, Titel im Koerper zwischen den Spalten, Pins wie ohne compact', () => {
    const voll = mk({});
    const k = mk({ compact: true });
    expect(voll.nodeEl.classList.contains('is-compact')).toBe(false);
    expect(k.nodeEl.classList.contains('is-compact')).toBe(true);
    expect(k.nodeEl.querySelector('.flowit-bp-header')).toBeNull();
    expect(k.nodeEl.querySelector('.flowit-bp-subtitle')).toBeNull();
    expect(k.nodeEl.querySelector('.flowit-bp-icon')).toBeNull();
    const body = k.nodeEl.querySelector('.flowit-bp-body') as HTMLElement;
    expect([...body.children].map((c) => c.className)).toEqual([
      'flowit-bp-col is-in',
      'flowit-bp-title',
      'flowit-bp-col is-out',
    ]);
    expect(body.querySelector('.flowit-bp-title')?.textContent).toBe('>');
    expect(k.nodeEl.dataset.color).toBe('blue');
    expect(pinsOf(k.nodeEl)).toEqual(pinsOf(voll.nodeEl));
    voll.flow.destroy();
    k.flow.destroy();
  });

  it('Umschalten baut den Node neu auf (compact in der signature)', () => {
    const { flow, nodeEl } = mk({});
    flow.updateNode('n', {
      data: { ...(flow.getNode('n')?.data as BlueprintNodeData), compact: true },
    });
    expect(nodeEl.classList.contains('is-compact')).toBe(true);
    expect(nodeEl.querySelector('.flowit-bp-header')).toBeNull();
    flow.updateNode('n', {
      data: { ...(flow.getNode('n')?.data as BlueprintNodeData), compact: false },
    });
    expect(nodeEl.classList.contains('is-compact')).toBe(false);
    expect(nodeEl.querySelector('.flowit-bp-header .flowit-bp-title')?.textContent).toBe('>');
    flow.destroy();
  });
});
