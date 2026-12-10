import { describe, expect, it } from 'vitest';
import type { BlueprintPin, BlueprintTemplate } from '../types.ts';
import { estimateLayout, filterTemplates, normalize, placeNode } from './palette.ts';
import { createPinRegistry } from './pinTypes.ts';

const reg = createPinRegistry([
  { id: 'any' },
  { id: 'boolean' },
  { id: 'number', accepts: ['boolean'] },
  { id: 'string', accepts: ['number'] },
]);

const pin = (
  id: string,
  kind: 'source' | 'target',
  dataType: string,
  label = '',
): BlueprintPin => ({
  id,
  kind,
  side: kind === 'target' ? 'left' : 'right',
  dataType,
  label,
});
const tpl = (
  id: string,
  title: string,
  pins: BlueprintPin[],
  category?: string,
  keywords?: string[],
): BlueprintTemplate => ({
  id,
  title,
  ...(category ? { category } : {}),
  ...(keywords ? { keywords } : {}),
  data: { title, pins },
});

const T = [
  tpl(
    'branch',
    'Verzweigung',
    [pin('exec', 'target', 'exec'), pin('t', 'source', 'exec')],
    'Ablauf',
    ['wenn'],
  ),
  tpl('add', 'Addieren', [pin('a', 'target', 'number'), pin('r', 'source', 'number')], 'Mathe'),
  tpl('not', 'Nicht', [pin('in', 'target', 'boolean'), pin('out', 'source', 'boolean')], 'Mathe'),
  tpl('print', 'Ausgeben', [pin('e', 'target', 'exec'), pin('v', 'target', 'any')], 'IO'),
  tpl('len', 'Länge', [pin('text', 'target', 'string'), pin('r', 'source', 'number')], 'Text', [
    'größer',
  ]),
  tpl('const', 'Konstante', [pin('v', 'source', 'string')], 'Text'),
];
const ids = (r: { template: { id: string } }[]) => r.map((h) => h.template.id);

describe('normalize', () => {
  it('Umlaute, ß, Groß/Klein', () => {
    expect(normalize('  Größe ÄÖÜ ')).toBe('grosse aou');
  });
});

describe('filterTemplates', () => {
  it('ohne Quell-Pin: alle, in Kategorie-Reihenfolge', () => {
    expect(ids(filterTemplates(T, '', undefined, reg))).toEqual([
      'branch',
      'add',
      'not',
      'print',
      'len',
      'const',
    ]);
  });

  it('Exec-Ausgang: nur Vorlagen mit Exec-Eingang', () => {
    const r = filterTemplates(T, '', { kind: 'source', dataType: 'exec' }, reg);
    expect(ids(r)).toEqual(['branch', 'print']);
    expect(r.map((h) => h.pinId)).toEqual(['exec', 'e']);
  });

  it('Daten-Ausgang number: direkt vor Konvertierung, any, kein Exec', () => {
    const r = filterTemplates(T, '', { kind: 'source', dataType: 'number' }, reg);
    expect(ids(r)).toEqual(['add', 'print', 'len']);
    expect(r.map((h) => h.direct)).toEqual([true, true, false]);
  });

  it('Daten-Ausgang boolean: Konvertierung nach number (accepts), nicht nach string', () => {
    const r = filterTemplates(T, '', { kind: 'source', dataType: 'boolean' }, reg);
    expect(ids(r)).toEqual(['not', 'add', 'print']);
    expect(r[0]?.direct).toBe(true);
    expect(r[1]?.direct).toBe(false);
  });

  it('Richtung target: Quellen, die in den Eingang passen', () => {
    // gezogen von einem string-Eingang: Quellen number (accepts) und string
    const r = filterTemplates(T, '', { kind: 'target', dataType: 'string' }, reg);
    expect(ids(r).sort()).toEqual(['add', 'const', 'len']);
    expect(r.find((h) => h.template.id === 'const')?.direct).toBe(true);
    // Exec-Eingang: nur Exec-Quellen
    expect(ids(filterTemplates(T, '', { kind: 'target', dataType: 'exec' }, reg))).toEqual([
      'branch',
    ]);
  });

  it('any als Quell-Pin passt zu allen Daten-Pins, nicht zu Exec', () => {
    const r = filterTemplates(T, '', { kind: 'source', dataType: 'any' }, reg);
    expect(ids(r)).toEqual(['add', 'not', 'print', 'len']);
  });

  it('Suche: Titel, Kategorie, Stichwort, Umlaute de/en', () => {
    expect(ids(filterTemplates(T, 'laenge', undefined, reg))).toEqual([]); // ae != ä
    expect(ids(filterTemplates(T, 'lange', undefined, reg))).toEqual(['len']);
    expect(ids(filterTemplates(T, 'LÄNGE', undefined, reg))).toEqual(['len']);
    expect(ids(filterTemplates(T, 'gross', undefined, reg))).toEqual(['len']); // Stichwort „größer“
    expect(ids(filterTemplates(T, 'mathe', undefined, reg))).toEqual(['add', 'not']);
    expect(ids(filterTemplates(T, 'wenn', undefined, reg))).toEqual(['branch']);
    expect(ids(filterTemplates(T, 'text kon', undefined, reg))).toEqual(['const']);
  });

  it('Titelanfang vor sonstigen Treffern innerhalb einer Kategorie', () => {
    const t = [tpl('a', 'Zeichen zählen', [], 'X', ['nicht']), tpl('b', 'Nicht', [], 'X')];
    expect(ids(filterTemplates(t, 'nicht', undefined, reg))).toEqual(['b', 'a']);
  });
});

describe('placeNode', () => {
  const fixed = { rem: 16, fontSize: 14, measure: (s: string) => s.length * 7 };
  const add = T[1] as BlueprintTemplate;

  it('Eingangs-Pin liegt links am Drop-Punkt', () => {
    const l = estimateLayout(add, 'a', fixed);
    const p = placeNode(add, 'a', { x: 100, y: 200 }, fixed);
    expect(p.x).toBe(100);
    expect(p.y + l.pin.y).toBeCloseTo(200);
  });

  it('zweiter Eingang liegt eine Zeile (28 + 4 px) tiefer', () => {
    const t = tpl('x', 'X', [pin('a', 'target', 'number'), pin('b', 'target', 'number')]);
    const a = estimateLayout(t, 'a', fixed).pin.y;
    const b = estimateLayout(t, 'b', fixed).pin.y;
    expect(b - a).toBe(32);
  });

  it('Ausgangs-Pin liegt rechts am Drop-Punkt', () => {
    const l = estimateLayout(add, 'r', fixed);
    const p = placeNode(add, 'r', { x: 500, y: 10 }, fixed);
    expect(p.x + l.width).toBeCloseTo(500);
    expect(l.width).toBeGreaterThanOrEqual(190);
  });

  it('ohne Pin liegt die Ecke am Punkt', () => {
    expect(placeNode(add, '', { x: 7, y: 9 }, fixed)).toEqual({ x: 7, y: 9 });
  });
});
