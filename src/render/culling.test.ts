import { describe, expect, it } from 'vitest';
import { createSpatialIndex } from '../geometry/spatial.ts';
import { computeVisible, endpointNodes } from './culling.ts';

const view = { x: 0, y: 0, width: 100, height: 100 };
const box = (x: number, y = 0) => ({ x, y, width: 10, height: 10 });

describe('computeVisible', () => {
  const idx = createSpatialIndex();
  idx.set('in', box(50));
  idx.set('near', box(120)); // im Ueberhang (0.5 -> bis 150)
  idx.set('mid', box(180)); // ausserhalb des Ueberhangs, innerhalb des doppelten (bis 200)
  idx.set('far', box(500));

  it('zeigt Sichtbereich plus Ueberhang, naechste zuerst', () => {
    const r = computeVisible({ index: idx, view, overscan: 0.5, prev: new Set() });
    expect(r.show).toEqual(['in', 'near']);
    expect(r.hide).toEqual([]);
  });

  it('versteckt erst ausserhalb des doppelten Ueberhangs (Hysterese)', () => {
    const prev = new Set(['in', 'near', 'mid', 'far']);
    const r = computeVisible({ index: idx, view, overscan: 0.5, prev });
    expect(r.hide).toEqual(['far']);
    expect(r.show).toEqual([]);
  });

  it('Pins werden nie versteckt und immer gezeigt', () => {
    const prev = new Set(['far']);
    const pins = new Set(['far', 'mid']);
    const r = computeVisible({ index: idx, view, overscan: 0.5, prev, pins });
    expect(r.hide).toEqual([]);
    expect(r.show).toContain('mid');
  });

  it('entfernte IDs (nicht mehr im Index) werden versteckt', () => {
    const r = computeVisible({ index: idx, view, overscan: 0.5, prev: new Set(['gone']) });
    expect(r.hide).toEqual(['gone']);
  });

  it('leerer Sichtbereich zeigt nichts', () => {
    const empty = { x: 0, y: 0, width: 0, height: 0 };
    const r = computeVisible({ index: idx, view: empty, overscan: 0.5, prev: new Set() });
    expect(r.show).toEqual([]);
  });
});

describe('endpointNodes', () => {
  it('liefert beide Endpunkte langer Edges, auch weit ausserhalb', () => {
    const ends = new Map<string, readonly [string, string]>([['e1', ['in', 'far']]]);
    const out = endpointNodes(['e1', 'unbekannt'], (id) => ends.get(id));
    expect([...out].sort()).toEqual(['far', 'in']);
  });
});
