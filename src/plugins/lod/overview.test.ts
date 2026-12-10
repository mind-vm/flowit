import { describe, expect, it } from 'vitest';
import {
  buildOverview,
  contains,
  grow,
  hitNode,
  type LodThresholds,
  nextLevel,
} from './overview.ts';

const T: LodThresholds = { simple: 0.6, far: 0.3, hysteresis: 0.1 };

describe('nextLevel', () => {
  it('schaltet unter der Schwelle sofort auf weniger Detail', () => {
    expect(nextLevel('full', 0.59, T)).toBe('simple');
    expect(nextLevel('full', 0.6, T)).toBe('full');
    expect(nextLevel('simple', 0.29, T)).toBe('far');
    expect(nextLevel('full', 0.1, T)).toBe('far');
  });
  it('wechselt zurueck erst mit Hysterese', () => {
    expect(nextLevel('simple', 0.62, T)).toBe('simple');
    expect(nextLevel('simple', 0.67, T)).toBe('full');
    expect(nextLevel('far', 0.32, T)).toBe('far');
    expect(nextLevel('far', 0.34, T)).toBe('simple');
    expect(nextLevel('far', 0.7, T)).toBe('full');
  });
});

describe('buildOverview', () => {
  const a = { id: 'a', rect: { x: 0, y: 0, width: 10, height: 4 } };
  const b = { id: 'b', rect: { x: 20, y: 0, width: 10, height: 4 }, color: 'red' };
  const c = { id: 'c', rect: { x: 40, y: 0, width: 10, height: 4 } };
  it('gruppiert nach Farbe und sammelt Edges und Auswahl', () => {
    const o = buildOverview([a, b, c], [{ from: a.rect, to: b.rect }], new Set(['c']));
    expect([...o.nodes.keys()].sort()).toEqual(['', 'red']);
    expect(o.nodes.get('')).toBe('M0 0h10v4h-10zM40 0h10v4h-10z');
    expect(o.nodes.get('red')).toBe('M20 0h10v4h-10z');
    expect(o.edges).toBe('M10 2L20 2');
    expect(o.selected).toBe('M40 0h10v4h-10z');
  });
});

describe('hitNode', () => {
  it('liefert den obersten Treffer', () => {
    const list = [
      { id: 'a', rect: { x: 0, y: 0, width: 10, height: 10 }, zIndex: 1 },
      { id: 'b', rect: { x: 5, y: 5, width: 10, height: 10 } },
    ];
    expect(hitNode(list, { x: 7, y: 7 })).toBe('a');
    expect(hitNode(list, { x: 12, y: 12 })).toBe('b');
    expect(hitNode(list, { x: 30, y: 0 })).toBeNull();
  });
});

describe('Rechteck-Helfer', () => {
  it('grow und contains', () => {
    const r = { x: 0, y: 0, width: 10, height: 10 };
    const g = grow(r, 1);
    expect(g).toEqual({ x: -10, y: -10, width: 30, height: 30 });
    expect(contains(g, r)).toBe(true);
    expect(contains(r, g)).toBe(false);
  });
});
