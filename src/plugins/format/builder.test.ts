import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { layoutLayered } from '../../layout/layered.ts';
import type { PinType } from '../../types.ts';
import { graph } from './builder.ts';
import { validate } from './validate.ts';

const schema = JSON.parse(
  readFileSync(new URL('../../../schema/flowit.schema.json', import.meta.url), 'utf8'),
);
const check = new Ajv2020({ allErrors: true, allowUnionTypes: true }).compile(schema);
const expectSchema = (doc: unknown) => {
  const ok = check(doc);
  expect(ok ? [] : check.errors).toEqual([]);
};

const pinTypes: PinType[] = [
  { id: 'string', accepts: ['number'] },
  { id: 'number' },
  { id: 'boolean' },
];

type R = { x: number; y: number; width: number; height: number };
const overlap = (a: R, b: R) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('Schema', () => {
  it('hat die vereinbarte $id und ein gueltiges Beispiel', () => {
    expect(schema.$id).toBe(
      'https://raw.githubusercontent.com/mind-vm/flowit/main/schema/flowit.schema.json',
    );
    for (const ex of schema.examples) expectSchema(ex);
  });

  it('lehnt Fehler ab', () => {
    expect(check({ version: 2, nodes: [], edges: [] })).toBe(false);
    expect(
      check({
        version: 1,
        nodes: [{ id: 'a', type: 'blueprint', position: { x: 0, y: 0 }, data: { title: 'x' } }],
        edges: [],
      }),
    ).toBe(false);
  });

  it('akzeptiert Kommentar-Rahmen, Reroute und alle Felder', () => {
    expectSchema({
      version: 1,
      nodes: [
        {
          id: 'c',
          type: 'comment',
          position: { x: 0, y: 0 },
          width: 300,
          height: 200,
          zIndex: -1,
          data: { title: 'Group', color: 'yellow' },
        },
        {
          id: 'r',
          type: 'bp-reroute',
          position: { x: 10, y: 10 },
          data: {
            title: '',
            pins: [
              { id: 'in', kind: 'target', side: 'left', dataType: 'string' },
              { id: 'out', kind: 'source', side: 'right', dataType: 'string' },
            ],
          },
          draggable: false,
          deletable: false,
          connectable: false,
        },
      ],
      edges: [
        {
          id: 'e',
          source: 'r',
          sourceHandle: 'out',
          target: 'r',
          targetHandle: 'in',
          type: 'step',
          label: 'x',
          animated: true,
          markerEnd: 'arrow',
          data: { a: 1 },
        },
      ],
      viewport: { x: 5, y: 5, zoom: 2 },
    });
  });
});

describe('graph()', () => {
  it('baut Standard-Nodes mit Kurzform und vergibt IDs', () => {
    const b = graph().node({ label: 'A' });
    expect(b.last).toBe('n1');
    const j = b.node('b', { label: 'B' }).edge('n1', 'b').toJSON();
    expect(j.nodes.map((n) => n.id)).toEqual(['n1', 'b']);
    expect(j.nodes[0]?.data).toEqual({ label: 'A' });
    expect(j.edges[0]).toMatchObject({
      id: 'e1',
      source: 'n1',
      sourceHandle: 'out',
      target: 'b',
      targetHandle: 'in',
    });
    expect(validate(j).ok).toBe(true);
    expectSchema(j);
  });

  it('baut Blueprint-Nodes mit Pin-Kurzformen, gueltig gegen Schema und validate', () => {
    const b = graph()
      .blueprint('ev', {
        title: 'On request',
        color: 'blue',
        outputs: ['then:exec', 'body:string'],
      })
      .blueprint('len', {
        title: 'Length',
        inputs: [
          { id: 'text', type: 'string' },
          { id: 'limit', type: 'number', field: 'number', value: 20 },
        ],
        outputs: ['ok:boolean'],
      })
      .blueprint('br', {
        title: 'Branch',
        inputs: ['exec:exec', 'cond:boolean'],
        outputs: ['yes:exec'],
      })
      .edge('ev:body', 'len:text')
      .edge('len:ok', 'br:cond')
      .edge('ev:then', 'br:exec');
    const j = b.toJSON();
    expect(b.validate({ pinTypes })).toEqual({ ok: true, errors: [] });
    expectSchema(j);
    const len = j.nodes.find((n) => n.id === 'len')?.data as { fields: unknown[]; values: unknown };
    expect(len.fields).toEqual([{ pin: 'limit', kind: 'number' }]);
    expect(len.values).toEqual({ limit: 20 });
  });

  it('wirft bei doppelter Node-ID', () => {
    expect(() => graph().node('a').node('a')).toThrow(/duplicate/);
  });

  it('layout: false setzt fehlende Positionen auf 0/0', () => {
    const j = graph({ layout: false }).node('a', { label: 'A' }).node('b', { label: 'B' }).toJSON();
    expect(j.nodes.map((n) => n.position)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
  });

  it('behaelt vorgegebene Positionen', () => {
    const j = graph()
      .node('a', { label: 'A', position: { x: 7, y: 9 } })
      .node('b', { label: 'B' })
      .toJSON();
    expect(j.nodes[0]?.position).toEqual({ x: 7, y: 9 });
  });
});

describe('Layout', () => {
  const build = () => {
    const b = graph();
    for (const id of 'abcdef') b.node(id, { label: `Node ${id}` });
    return b
      .edge('a', 'b')
      .edge('a', 'c')
      .edge('b', 'd')
      .edge('c', 'd')
      .edge('d', 'e')
      .edge('a', 'e')
      .edge('e', 'f')
      .edge('f', 'd') // Zyklus d -> e -> f -> d
      .node('g', { label: 'lonely' });
  };

  it('ordnet Ebenen links nach rechts (ohne Rueckkanten)', () => {
    const j = build().toJSON();
    const x = (id: string) => j.nodes.find((n) => n.id === id)?.position.x as number;
    const pairs = [
      ['a', 'b'],
      ['a', 'c'],
      ['b', 'd'],
      ['c', 'd'],
      ['d', 'e'],
      ['a', 'e'],
      ['e', 'f'],
    ] as const;
    for (const [s, t] of pairs) expect(x(s)).toBeLessThan(x(t));
    expect(x('b')).toBe(x('c'));
  });

  it('laesst Nodes nicht ueberlappen', () => {
    const j = build().toJSON();
    const rects = j.nodes.map((n) => ({ ...n.position, width: 140, height: 48 }));
    for (let i = 0; i < rects.length; i++) {
      for (let k = i + 1; k < rects.length; k++) {
        expect(overlap(rects[i] as R, rects[k] as R)).toBe(false);
      }
    }
  });

  it('ist deterministisch', () => {
    expect(JSON.stringify(build().toJSON())).toBe(JSON.stringify(build().toJSON()));
  });

  it('beruecksichtigt Node-Groessen und toleriert unbekannte Kanten', () => {
    const m = layoutLayered(
      [
        { id: 'a', width: 300, height: 100 },
        { id: 'b', width: 50, height: 50 },
        { id: 'c', width: 50, height: 80 },
      ],
      [
        { source: 'a', target: 'b' },
        { source: 'a', target: 'c' },
        { source: 'a', target: 'zzz' },
      ],
      { gapX: 10, gapY: 5 },
    );
    expect(m.get('b')?.x).toBe(310);
    const b = m.get('b') as { y: number };
    const c = m.get('c') as { y: number };
    expect(Math.abs(b.y - c.y)).toBeGreaterThanOrEqual(55);
  });

  it('Blueprint-Nodes einer Ebene stehen untereinander', () => {
    const b = graph();
    b.blueprint('a', { title: 'A', outputs: ['o1:string', 'o2:string'] });
    b.blueprint('b', { title: 'B', inputs: ['i:string'] });
    b.blueprint('c', { title: 'C', inputs: ['i:string'] });
    b.edge('a:o1', 'b:i').edge('a:o2', 'c:i');
    const [, n2, n3] = b.toJSON().nodes;
    expect(n2?.position.x).toBe(n3?.position.x);
    expect(n2?.position.y).not.toBe(n3?.position.y);
  });
});

describe('Richtung und Hinweise (P33)', () => {
  it('graph({ direction: "TB" }): Ebenen laufen von oben nach unten', () => {
    const doc = graph({ direction: 'TB' })
      .node('a', { label: 'A' })
      .node('b', { label: 'B' })
      .node('c', { label: 'C' })
      .edge('a', 'b')
      .edge('a', 'c')
      .toJSON();
    const p = (id: string) =>
      doc.nodes.find((n) => n.id === id)?.position as { x: number; y: number };
    expect(p('b').y).toBeGreaterThan(p('a').y);
    expect(p('b').y).toBe(p('c').y);
    expect(p('b').x).not.toBe(p('c').x);
    expect(validate(doc).ok).toBe(true);
  });

  it('node(id, { layout }) bleibt im JSON, validiert und wirkt', () => {
    const b = graph()
      .node('a', { label: 'A' })
      .node('b', { label: 'B' })
      .node('z', { label: 'Z', layout: { rank: 'last' } })
      .edge('a', 'b');
    const doc = b.toJSON();
    const x = (id: string) => doc.nodes.find((n) => n.id === id)?.position.x as number;
    expect(doc.nodes.find((n) => n.id === 'z')?.layout).toEqual({ rank: 'last' });
    expect(x('z')).toBe(x('b'));
    expect(check(doc)).toBe(true);
    expect(validate(doc).ok).toBe(true);
  });

  it('fixed mit Position bleibt stehen, die anderen weichen aus', () => {
    const doc = graph()
      .node('a', { label: 'A' })
      .node('b', { label: 'B' })
      .node('f', { label: 'F', position: { x: 220, y: 0 }, layout: { fixed: true } })
      .edge('a', 'b')
      .toJSON();
    expect(doc.nodes.find((n) => n.id === 'f')?.position).toEqual({ x: 220, y: 0 });
    const b = doc.nodes.find((n) => n.id === 'b')?.position as { x: number; y: number };
    expect(b.x < 220 + 140 && 220 < b.x + 140 && b.y < 48 && 0 < b.y + 48).toBe(false);
  });
});
