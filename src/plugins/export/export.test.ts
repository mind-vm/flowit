// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { blueprint } from '../../blueprint/index.ts';
import { createFlow } from '../../flow.ts';
import type { FlowNode, NodeType } from '../../types.ts';
import { comment } from '../comment/index.ts';
import { subflows } from '../subflows/index.ts';
import { type ExportOptions, exporter, type FlowWithExport } from './index.ts';
import {
  bpHeader,
  checkCanvas,
  estimate,
  fitText,
  grow,
  hex,
  measured,
  topRounded,
  union,
  viewRect,
} from './model.ts';

describe('model', () => {
  it('union, grow, viewRect', () => {
    const a = union(null, { x: 0, y: 0, width: 10, height: 10 });
    expect(union(a, { x: 20, y: -5, width: 5, height: 5 })).toEqual({
      x: 0,
      y: -5,
      width: 25,
      height: 15,
    });
    expect(grow(a, 5)).toEqual({ x: -5, y: -5, width: 20, height: 20 });
    expect(grow(null, 20)).toEqual({ x: -20, y: -20, width: 40, height: 40 });
    expect(viewRect({ x: -100, y: 50, zoom: 2 }, 800, 600)).toEqual({
      x: 50,
      y: -25,
      width: 400,
      height: 300,
    });
  });

  it('estimate: Seitenmitte, Blueprint-Zeilen', () => {
    const defs = [
      { id: 'in', kind: 'target' as const, side: 'left' as const },
      { id: 'out', kind: 'source' as const, side: 'right' as const },
      { id: 'b', kind: 'source' as const, side: 'bottom' as const },
    ];
    expect(estimate(defs, 100, 40).map((p) => [p.x, p.y])).toEqual([
      [0, 20],
      [100, 20],
      [50, 40],
    ]);
    const rows = estimate(defs, 200, 120, { top: 50 });
    expect(rows.map((p) => [p.x, p.y])).toEqual([
      [0, 64],
      [200, 64],
      [200, 96],
    ]);
    expect(bpHeader(14, false)).toBeCloseTo(37.8);
  });

  it('measured: Rechteck zu Mittelpunkt', () => {
    const m = measured([
      { id: 'a', kind: 'source', side: 'right', x: 95, y: 15, width: 10, height: 10 },
    ]);
    expect(m[0]).toMatchObject({ id: 'a', x: 100, y: 20 });
  });

  it('fitText kuerzt mit Auslassungszeichen', () => {
    const m = (s: string) => s.length * 10;
    expect(fitText('kurz', 100, m)).toBe('kurz');
    const t = fitText('ein sehr langer Titel', 100, m);
    expect(t.endsWith('…')).toBe(true);
    expect(m(t)).toBeLessThanOrEqual(100);
    expect(fitText('abc', 5, m)).toBe('');
  });

  it('hex, topRounded, checkCanvas', () => {
    expect(hex(255, 0, 16)).toBe('#ff0010');
    expect(topRounded(0, 0, 100, 30, 8)).toBe('M0 30V8A8 8 0 0 1 8 0H92A8 8 0 0 1 100 8V30Z');
    expect(() => checkCanvas(100, 100, 1e6)).not.toThrow();
    expect(() => checkCanvas(20000, 10, 1e9)).toThrow(RangeError);
    expect(() => checkCanvas(5000, 5000, 1e6)).toThrow(/Canvas/);
  });
});

const nodes: FlowNode[] = [
  { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'Alpha' } },
  { id: 'b', type: 'default', position: { x: 300, y: 100 }, data: { label: 'Beta <b>' } },
  { id: 'c', type: 'default', position: { x: 600, y: 0 }, data: { label: 'Gamma' } },
];
const edges = [
  {
    id: 'ab',
    source: 'a',
    sourceHandle: 'out',
    target: 'b',
    targetHandle: 'in',
    label: 'weiter',
    markerEnd: 'arrow-closed' as const,
  },
  { id: 'bc', source: 'b', sourceHandle: 'out', target: 'c', targetHandle: 'in' },
];

const make = (opts: ExportOptions = {}, nodeTypes: Record<string, NodeType<any>> = {}) => {
  const host = document.createElement('div');
  document.body.append(host);
  const plugin = exporter(opts);
  const flow = createFlow(host, { nodes, edges, nodeTypes, plugins: [plugin] }) as FlowWithExport;
  return { flow, host, plugin };
};

describe('toSVG', () => {
  // happy-dom hat kein Layout: ohne `offsetParent` misst der Core nicht. Groessen kommen dann aus `width/height`
  // bzw. `estimatedNodeSize`, Handles werden geschaetzt; das entspricht nie gemounteten Nodes (Culling).
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get: () => null,
    });
  });

  it('je Node eine Gruppe, je Edge ein Pfad, kein foreignObject, Texte als Textknoten', () => {
    const { flow } = make();
    const el = flow.toSVG();
    expect(el.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(el.querySelectorAll('[data-node]').length).toBe(3);
    expect(el.querySelectorAll('[data-edge]').length).toBe(2);
    expect(el.querySelector('foreignObject')).toBeNull();
    expect(el.querySelector('[data-edge="ab"]')?.getAttribute('d')).toMatch(/^M/);
    expect(el.querySelector('[data-edge="ab"]')?.getAttribute('marker-end')).toMatch(/^url\(#/);
    expect(el.querySelectorAll('marker').length).toBe(1);
    const texts = [...el.querySelectorAll('text')].map((t) => t.textContent);
    expect(texts).toContain('Beta <b>');
    expect(texts).toContain('weiter');
    // Benutzertext bleibt Text: kein Element <b> im Ergebnis
    expect(el.querySelector('b')).toBeNull();
    expect(flow.toSVGString()).toContain('Beta &lt;b&gt;');
  });

  it('Bereich all: Inhalt plus Rand, scale vergroessert die Ausgabe', () => {
    const { flow } = make();
    const el = flow.toSVG({ padding: 10 });
    // Nodes ohne Messung: 150x40 (estimatedNodeSize)
    expect(el.getAttribute('viewBox')).toBe('-10 -10 770 160');
    expect(el.getAttribute('width')).toBe('770');
    const big = flow.toSVG({ padding: 10, scale: 2 });
    expect(big.getAttribute('width')).toBe('1540');
    expect(big.getAttribute('viewBox')).toBe('-10 -10 770 160');
  });

  it('Bereich selection: nur ausgewaehlte Nodes und Edges zwischen ihnen; leer = alle', () => {
    const { flow } = make();
    flow.setSelection({ nodes: ['a', 'b'] });
    const el = flow.toSVG({ area: 'selection', padding: 0 });
    expect([...el.querySelectorAll('[data-node]')].map((g) => g.getAttribute('data-node'))).toEqual(
      ['a', 'b'],
    );
    expect(el.querySelectorAll('[data-edge]').length).toBe(1);
    expect(el.getAttribute('viewBox')).toBe('0 0 450 140');
    flow.setSelection({ nodes: [] });
    expect(flow.toSVG({ area: 'selection' }).querySelectorAll('[data-node]').length).toBe(3);
  });

  it('Hintergrund: Default-Rechteck, false = keins', () => {
    const { flow } = make();
    const withBg = flow.toSVG();
    const without = flow.toSVG({ background: false });
    expect(withBg.querySelectorAll(':scope > rect').length).toBe(1);
    expect(without.querySelectorAll(':scope > rect').length).toBe(0);
  });

  it('exportSVG: Node-Typ zeichnet selbst, Ergebnis an die Node-Position verschoben', () => {
    const exportSVG = vi.fn((node: Readonly<FlowNode<{ v: number }>>, api) =>
      api.el(
        'g',
        { class: 'own' },
        api.el('circle', { cx: 5, cy: 5, r: api.rect.width / 10 }),
        api.text(0, 10, `v=${node.data.v}`),
      ),
    );
    const own: NodeType<{ v: number }> = {
      render: (n, el) => el.append(String(n.data.v)),
      exportSVG,
    };
    const host = document.createElement('div');
    document.body.append(host);
    const flow = createFlow(host, {
      nodeTypes: { own },
      nodes: [{ id: 'x', type: 'own', position: { x: 40, y: 50 }, data: { v: 7 } }],
      plugins: [exporter()],
    }) as FlowWithExport;
    const el = flow.toSVG();
    expect(exportSVG).toHaveBeenCalledTimes(1);
    const g = el.querySelector('[data-node="x"]');
    expect(g?.getAttribute('transform')).toBe('translate(40 50)');
    expect(g?.querySelector('.own circle')?.getAttribute('r')).toBe('15');
    expect(g?.querySelector('.own text')?.textContent).toBe('v=7');
  });

  it('ctx.nodeType: per registerNodeType vor und nach der Installation registrierte Typen zeichnen selbst', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const flow = createFlow(host, {}) as FlowWithExport;
    const early = vi.fn((_n, api) => api.el('g', { class: 'early' }));
    const late = vi.fn((_n, api) => api.el('g', { class: 'late' }));
    flow.registerNodeType('early', { render: () => {}, exportSVG: early });
    const register = flow.registerNodeType;
    flow.use(exporter());
    expect(flow.registerNodeType).toBe(register); // nicht ueberschrieben
    flow.registerNodeType('late', { render: () => {}, exportSVG: late });
    flow.addNodes([
      { id: 'e', type: 'early', position: { x: 0, y: 0 }, data: {} },
      { id: 'l', type: 'late', position: { x: 200, y: 0 }, data: {} },
    ]);
    const el = flow.toSVG();
    expect(early).toHaveBeenCalledTimes(1);
    expect(late).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-node="e"] .early')).not.toBeNull();
    expect(el.querySelector('[data-node="l"] .late')).not.toBeNull();
    expect(flow.container.querySelector('.flowit-node[data-id="l"]')).not.toBeNull();
  });

  it('ctx.edgeType: per registerEdgeType registrierter Typ rechnet Pfade ohne fertigen Pfad im Store', () => {
    const { flow } = make();
    const path = vi.fn((p: { sourceX: number; targetX: number }) => ({
      d: `M${p.sourceX} 0 H${p.targetX}`,
      labelX: 0,
      labelY: 0,
    }));
    flow.registerEdgeType('ortho', { path });
    flow.updateEdge('bc', { type: 'ortho' });
    const el = flow.toSVG();
    // Handles ungemessen (happy-dom): Export schaetzt die Enden und fragt den registrierten Typ
    expect(path).toHaveBeenCalled();
    expect(el.querySelector('[data-edge="bc"]')?.getAttribute('d')).toBe('M450 0 H600');
    // Unbekannter Typ faellt auf bezier zurueck
    flow.updateEdge('bc', { type: 'unbekannt' });
    expect(flow.toSVG().querySelector('[data-edge="bc"]')?.getAttribute('d')).toMatch(
      /^M 450,120 C/,
    );
  });

  it('Blueprint-Pins, Kommentar-Rahmen und Reroute (Typen vor dem Export registriert)', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const pins = [
      { id: 'exec', kind: 'target', side: 'left', dataType: 'exec' },
      { id: 'x', kind: 'target', side: 'left', dataType: 'number', label: 'X' },
      { id: 'out', kind: 'source', side: 'right', dataType: 'number', label: 'Result' },
    ];
    const flow = createFlow(host, {
      nodes: [
        {
          id: 'f',
          type: 'comment',
          position: { x: -20, y: -60 },
          width: 300,
          height: 200,
          zIndex: -1,
          data: { title: 'Rahmen', color: 'blue' },
        },
        { id: 'n', type: 'blueprint', position: { x: 0, y: 0 }, data: { title: 'Add', pins } },
        {
          id: 'r',
          type: 'bp-reroute',
          position: { x: 300, y: 40 },
          width: 22,
          height: 22,
          data: {
            title: '',
            pins: [
              { id: 'in', kind: 'target', side: 'left', dataType: 'number' },
              { id: 'out', kind: 'source', side: 'right', dataType: 'number' },
            ],
          },
        },
      ],
      plugins: [blueprint({ pinTypes: [{ id: 'number' }] }), comment(), exporter()],
    }) as FlowWithExport;
    const el = flow.toSVG();
    const n = el.querySelector('[data-node="n"]');
    const texts = [...(n?.querySelectorAll('text') ?? [])].map((t) => t.textContent);
    expect(texts).toEqual(['Add', 'X', 'Result']);
    // Rahmen liegt hinter allem (erste Node-Gruppe vor den Edges)
    const groups = [...el.querySelectorAll('[data-node]')].map((g) => g.getAttribute('data-node'));
    expect(groups[0]).toBe('f');
    expect(el.querySelector('[data-node="f"] text')?.textContent).toBe('Rahmen');
    expect(el.querySelector('[data-node="r"] circle')).not.toBeNull();
  });

  it('kompakter Blueprint-Node: ohne Kopf, Titel gross und mittig (FL-96)', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const pins = [
      { id: 'a', kind: 'target', side: 'left', dataType: 'number', label: 'A' },
      { id: 'b', kind: 'target', side: 'left', dataType: 'number' },
      { id: 'out', kind: 'source', side: 'right', dataType: 'boolean' },
    ];
    const flow = createFlow(host, {
      nodes: [
        {
          id: 'k',
          type: 'blueprint',
          position: { x: 0, y: 0 },
          width: 120,
          height: 76,
          data: { title: '>', subtitle: 'weg', color: 'blue', compact: true, pins },
        },
        { id: 'v', type: 'blueprint', position: { x: 0, y: 200 }, data: { title: 'Voll', pins } },
      ],
      plugins: [blueprint({ pinTypes: [{ id: 'number' }, { id: 'boolean' }] }), exporter()],
    }) as FlowWithExport;
    const el = flow.toSVG();
    const k = el.querySelector('[data-node="k"]');
    // Kein Kopf: weder Kopf-Pfad noch Kopf-Trennlinie, nur Rahmen und Pins.
    expect(k?.querySelectorAll('path')).toHaveLength(0);
    expect(el.querySelector('[data-node="v"] path')).not.toBeNull();
    const texts = [...(k?.querySelectorAll('text') ?? [])];
    expect(texts.map((t) => t.textContent)).toEqual(['>', 'A']);
    const t = texts[0];
    expect(t?.getAttribute('text-anchor')).toBe('middle');
    // Mitte zwischen den Spalten: Eingang „A“ (24 + 8) links, leerer Ausgang (24) rechts, je 4 Abstand.
    expect(Number(t?.getAttribute('x'))).toBe((1 + 32 + 4 + (120 - 1 - 24 - 4)) / 2);
    expect(Number(t?.getAttribute('font-size'))).toBeGreaterThan(
      Number(texts[1]?.getAttribute('font-size')),
    );
    // Pins ohne Kopf, beide Spalten oben wie im DOM: Rand 1 + Innenabstand 8 + halbe Zeile 14 (geschaetzt).
    const ys = [...(k?.querySelectorAll('circle') ?? [])].map((c) => c.getAttribute('cy'));
    expect(ys).toEqual(['23', '55', '23']);
    flow.destroy();
  });

  it('kompakter Node: Titel zwischen den Spalten ueberdeckt keine Eingangsbeschriftung', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const pins = [
      { id: 'a', kind: 'target', side: 'left', dataType: 'number', label: 'k.betrag' },
      { id: 'b', kind: 'target', side: 'left', dataType: 'number', label: 'LIMIT' },
      { id: 'out', kind: 'source', side: 'right', dataType: 'boolean' },
    ];
    const flow = createFlow(host, {
      nodes: [
        {
          id: 'k',
          type: 'blueprint',
          position: { x: 0, y: 0 },
          width: 140,
          height: 76,
          data: { title: '>', compact: true, pins },
        },
      ],
      plugins: [blueprint({ pinTypes: [{ id: 'number' }, { id: 'boolean' }] }), exporter()],
    }) as FlowWithExport;
    const texts = [...flow.toSVG().querySelectorAll('[data-node="k"] text')];
    const title = texts.find((t) => t.getAttribute('text-anchor') === 'middle') as Element;
    const label = texts.find((t) => t.textContent === 'k.betrag') as Element;
    // Messung ohne Canvas (happy-dom): 8 px je Zeichen; Titel 1,5-fach, also hoechstens 12 px je Zeichen.
    const labelRight = Number(label.getAttribute('x')) + 'k.betrag'.length * 8;
    const titleLeft = Number(title.getAttribute('x')) - ('>'.length * 12) / 2;
    expect(titleLeft).toBeGreaterThan(labelRight);
    flow.destroy();
  });

  it('Subflow-Node: Titel aus data.label; Port-Nodes: Pins ohne kind und Ein-Pin-Format beschriftet', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const flow = createFlow(host, {
      nodes: [
        {
          id: 's',
          type: 'subflow',
          position: { x: 0, y: 0 },
          data: {
            flowId: 'x',
            label: 'Aufbereiten',
            pins: [
              { id: 'exec', kind: 'target', dataType: 'exec' },
              { id: 'rows', kind: 'target', label: 'Zeilen', dataType: 'array' },
              { id: 'out', kind: 'source', label: 'Ergebnis', dataType: 'array' },
            ],
          },
        },
        {
          id: 'in',
          type: 'subflow-input',
          position: { x: 0, y: 200 },
          data: {
            label: 'Eingang',
            pins: [
              { id: 'exec', dataType: 'exec' },
              { id: 'rows', label: 'Zeilen', dataType: 'array' },
            ],
          },
        },
        {
          id: 'res',
          type: 'subflow-output',
          position: { x: 300, y: 200 },
          data: { label: 'Summe', dataType: 'number' },
        },
      ],
      plugins: [
        subflows({
          resolve: () => ({ version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }),
        }),
        exporter(),
      ],
    }) as FlowWithExport;
    const el = flow.toSVG();
    const texts = (id: string) =>
      [...el.querySelectorAll(`[data-node="${id}"] text`)].map((t) => t.textContent);
    expect(texts('s')).toEqual(['Aufbereiten', 'Zeilen', 'Ergebnis']);
    expect(texts('in')).toEqual(['Eingang', 'Zeilen']);
    // Ein Pin: Kopf nennt die Art, die Zeile den Pin-Namen (wie im DOM, 0.6.2)
    expect(texts('res')).toEqual(['Output', 'Summe']);
  });

  it('Mess-Element wird entfernt, .flowit bleibt unveraendert', () => {
    const { flow, host } = make({ theme: 'dark' });
    const root = host.querySelector('.flowit') as HTMLElement;
    const before = [root.className, root.getAttribute('style'), root.getAttribute('data-bs-theme')];
    const count = document.body.querySelectorAll('*').length;
    flow.toSVG();
    expect([
      root.className,
      root.getAttribute('style'),
      root.getAttribute('data-bs-theme'),
    ]).toEqual(before);
    expect(document.body.querySelectorAll('*').length).toBe(count);
  });

  it('API am Plugin und am Flow; Deinstallation raeumt auf', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const plugin = exporter();
    const flow = createFlow(host, { nodes }) as FlowWithExport;
    expect(() => plugin.toSVG()).toThrow(/nicht installiert/);
    const off = flow.use(plugin);
    expect(typeof flow.toPNG).toBe('function');
    expect(plugin.toSVG().querySelectorAll('[data-node]').length).toBe(3);
    off();
    expect((flow as Partial<FlowWithExport>).toSVG).toBeUndefined();
  });
});
