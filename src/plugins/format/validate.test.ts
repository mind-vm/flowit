import { describe, expect, it } from 'vitest';
import type { PinType } from '../../types.ts';
import { type ValidateOptions, type ValidationCode, validate } from './validate.ts';

const node = (id: string, extra: object = {}) => ({
  id,
  type: 'default',
  position: { x: 0, y: 0 },
  data: { label: id },
  ...extra,
});
const edge = (id: string, s: string, t: string, extra: object = {}) => ({
  id,
  source: s,
  sourceHandle: 'out',
  target: t,
  targetHandle: 'in',
  ...extra,
});
const doc = (nodes: unknown[], edges: unknown[] = [], extra: object = {}) => ({
  version: 1,
  nodes,
  edges,
  ...extra,
});

const pinTypes: PinType[] = [
  { id: 'string', accepts: ['number'] },
  { id: 'number' },
  { id: 'object' },
];
const bp = (id: string, pins: object[]) => ({
  id,
  type: 'blueprint',
  position: { x: 0, y: 0 },
  data: { title: id, pins },
});
const pin = (id: string, kind: string, dataType: string) => ({ id, kind, dataType });
const be = (id: string, s: string, sh: string, t: string, th: string) => ({
  id,
  source: s,
  sourceHandle: sh,
  target: t,
  targetHandle: th,
});

describe('validate', () => {
  it('akzeptiert ein gueltiges Dokument', () => {
    const r = validate(
      doc([node('a'), node('b')], [edge('e', 'a', 'b')], { viewport: { x: 0, y: 0, zoom: 1 } }),
    );
    expect(r).toEqual({ ok: true, errors: [] });
  });

  const cases: [ValidationCode, unknown, ValidateOptions?][] = [
    ['not-object', []],
    ['bad-version', { version: 2, nodes: [], edges: [] }],
    ['nodes-not-array', { version: 1, nodes: {}, edges: [] }],
    ['edges-not-array', { version: 1, nodes: [], edges: null }],
    ['bad-viewport', doc([], [], { viewport: { x: 0, y: 0, zoom: 0 } })],
    ['bad-field', doc([node('a', { width: 'x' })])],
    ['layout-hint', doc([node('a', { layout: { rank: 'middle' } })])],
    ['layout-hint', doc([node('a', { layout: { place: 'left' } })])],
    ['layout-hint', doc([node('a', { layout: { nope: 1 } })])],
    ['layout-ref', doc([node('a', { layout: { sameRank: 'zzz' } })])],
    ['parent-ref', doc([node('a', { parentId: 'zzz' })])],
    ['parent-ref', doc([node('a', { parentId: 'a' })])],
    ['parent-ref', doc([node('a', { parentId: 'b' }), node('b', { parentId: 'a' })])],
    ['bad-field', doc([node('a', { parentId: 3 })])],
    ['bad-field', doc([node('a', { extent: 'window' })])],
    ['node-id', doc([node('')])],
    ['node-type', doc([node('a', { type: '' })])],
    ['node-position', doc([node('a', { position: { x: 1 } })])],
    ['duplicate-node-id', doc([node('a'), node('a')])],
    ['edge-id', doc([node('a')], [edge('', 'a', 'a')])],
    ['edge-handle', doc([node('a'), node('b')], [edge('e', 'a', 'b', { targetHandle: '' })])],
    ['duplicate-edge-id', doc([node('a'), node('b')], [edge('e', 'a', 'b'), edge('e', 'a', 'b')])],
    ['edge-source-missing', doc([node('b')], [edge('e', 'x', 'b')])],
    ['edge-target-missing', doc([node('a')], [edge('e', 'a', 'x')])],
    ['unknown-node-type', doc([node('a', { type: 'foo' })]), { nodeTypes: {} }],
    ['pin-duplicate', doc([bp('a', [pin('p', 'source', 'string'), pin('p', 'target', 'string')])])],
    ['pin-invalid', doc([bp('a', [{ id: 'p' }])])],
    [
      'unknown-handle',
      doc([node('a'), node('b')], [edge('e', 'a', 'b', { targetHandle: 'nope' })]),
    ],
    ['handle-kind', doc([node('a'), node('b')], [edge('e', 'a', 'b', { sourceHandle: 'in' })])],
    ['pin-unknown-type', doc([bp('a', [pin('p', 'source', 'wat')])]), { pinTypes }],
    [
      'pin-incompatible',
      doc(
        [bp('a', [pin('o', 'source', 'object')]), bp('b', [pin('i', 'target', 'number')])],
        [be('e', 'a', 'o', 'b', 'i')],
      ),
      { pinTypes },
    ],
    [
      'pin-cycle',
      doc(
        [
          bp('a', [pin('i', 'target', 'number'), pin('o', 'source', 'number')]),
          bp('b', [pin('i', 'target', 'number'), pin('o', 'source', 'number')]),
        ],
        [be('e1', 'a', 'o', 'b', 'i'), be('e2', 'b', 'o', 'a', 'i')],
      ),
      { pinTypes },
    ],
  ];

  it('parentId (FL-95): Rahmen und Nicht-Rahmen erlaubt, Kreis je Mitglied gemeldet', () => {
    const ok = validate(
      doc([
        node('f', { type: 'comment', data: {} }),
        node('a', { parentId: 'f' }),
        node('b', { parentId: 'a' }), // kein Rahmen: reserviert fuer Gruppen, kein Fehler
      ]),
    );
    expect(ok).toEqual({ ok: true, errors: [] });
    const r = validate(
      doc([
        node('a', { parentId: 'c' }),
        node('b', { parentId: 'a' }),
        node('c', { parentId: 'a' }),
      ]),
    );
    expect(r.errors.map((e) => [e.code, e.path])).toEqual([
      ['parent-ref', '/nodes/0/parentId'],
      ['parent-ref', '/nodes/2/parentId'],
    ]);
  });

  it('akzeptiert gueltige Layout-Hinweise', () => {
    const r = validate(
      doc([
        node('a', { layout: { rank: 'first', fixed: true, order: 0 } }),
        node('b', { layout: { sameRank: 'a', place: 'below' } }),
        node('c', { layout: { rank: 2 } }),
      ]),
    );
    expect(r).toEqual({ ok: true, errors: [] });
  });

  it('Port-Nodes des Plugins subflows: Pins ohne kind, Richtung aus dem Typ', () => {
    const port = (id: string, type: string, pins: object[]) => ({
      id,
      type,
      position: { x: 0, y: 0 },
      data: { pins },
    });
    const flow = doc(
      [
        port('in', 'subflow-input', [{ id: 'exec', dataType: 'exec' }, { id: 'v' }]),
        port('out', 'subflow-output', [{ id: 'then', dataType: 'exec' }]),
      ],
      [be('e', 'in', 'exec', 'out', 'then')],
    );
    expect(validate(flow)).toEqual({ ok: true, errors: [] });
    // Richtung zaehlt: ein Ausgang des subflow-output ist kein Quell-Handle
    const wrong = doc(flow.nodes, [be('e', 'out', 'then', 'in', 'exec')]);
    expect(validate(wrong).errors.map((e) => e.code)).toContain('handle-kind');
  });

  for (const [code, json, opts] of cases) {
    it(`meldet ${code}`, () => {
      const r = validate(json, opts);
      expect(r.ok).toBe(false);
      expect(r.errors.map((e) => e.code)).toContain(code);
      for (const e of r.errors) {
        expect(typeof e.path).toBe('string');
        expect(e.message.length).toBeGreaterThan(5);
      }
    });
  }

  it('nennt die Fundstelle als JSON-Pointer', () => {
    const r = validate(
      doc([node('a'), node('b')], [edge('e', 'a', 'b', { targetHandle: 'nope' })]),
    );
    expect(r.errors[0]?.path).toBe('/edges/0/targetHandle');
    expect(r.errors[0]?.message).toContain('available: in');
  });

  it('prueft Handles ueber nodeTypes', () => {
    const nodeTypes = {
      box: { handles: [{ id: 'x', kind: 'source' as const, side: 'right' as const }] },
    };
    const j = doc(
      [node('a', { type: 'box' }), node('b')],
      [{ id: 'e', source: 'a', sourceHandle: 'x', target: 'b', targetHandle: 'in' }],
    );
    expect(validate(j, { nodeTypes }).ok).toBe(true);
  });

  it('erlaubt Exec-Zyklen per Default, mit allowCycles.exec=false nicht', () => {
    const ex = { id: 'x', kind: 'source', dataType: 'exec' };
    const ix = { id: 'y', kind: 'target', dataType: 'exec' };
    const j = doc(
      [bp('a', [ex, ix]), bp('b', [ex, ix])],
      [be('e1', 'a', 'x', 'b', 'y'), be('e2', 'b', 'x', 'a', 'y')],
    );
    expect(validate(j, { pinTypes }).ok).toBe(true);
    const r = validate(j, { pinTypes, allowCycles: { exec: false } });
    expect(r.errors.map((e) => e.code)).toContain('pin-cycle');
  });

  it('wirft nie bei beliebiger Eingabe', () => {
    for (const v of [null, 1, 'x', undefined, doc([null, 3, []], [null, 'x'])]) {
      expect(() => validate(v)).not.toThrow();
    }
  });
});
