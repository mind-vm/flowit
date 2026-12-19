import { describe, expect, it } from 'vitest';
import type { Rect } from '../../types.ts';
import { containedIds, contains, expandFrames, frameAround } from './frame.ts';

const r = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });

describe('contains', () => {
  it('ganz innen und bündig ja, halb drin nein', () => {
    const f = r(0, 0, 100, 100);
    expect(contains(f, r(10, 10, 50, 50))).toBe(true);
    expect(contains(f, r(0, 0, 100, 100))).toBe(true);
    expect(contains(f, r(60, 10, 50, 50))).toBe(false);
    expect(contains(f, r(-1, 10, 20, 20))).toBe(false);
  });
});

describe('containedIds', () => {
  const rects: Record<string, Rect> = {
    a: r(10, 10, 20, 20),
    b: r(90, 10, 20, 20),
    f: r(0, 0, 100, 100),
  };
  it('filtert halb enthaltene und den Rahmen selbst', () => {
    expect(containedIds(rects.f as Rect, ['a', 'b', 'f'], (i) => rects[i], 'f')).toEqual(['a']);
  });
  it('ignoriert unbekannte Rechtecke', () => {
    expect(containedIds(r(0, 0, 10, 10), ['x'], () => null)).toEqual([]);
  });
});

describe('expandFrames', () => {
  const rects: Record<string, Rect> = {
    outer: r(0, 0, 400, 400),
    inner: r(20, 20, 200, 200),
    deep: r(30, 60, 50, 50),
    side: r(300, 300, 50, 50),
    half: r(380, 380, 50, 50),
    far: r(1000, 1000, 10, 10),
  };
  const ids = Object.keys(rects);
  const query = (q: Rect) =>
    ids.filter((i) => {
      const b = rects[i] as Rect;
      return (
        b.x < q.x + q.width && q.x < b.x + b.width && b.y < q.y + q.height && q.y < b.y + b.height
      );
    });
  const rectOf = (i: string) => rects[i];
  const isFrame = (i: string) => i === 'outer' || i === 'inner';

  it('nimmt Inhalt samt innerem Rahmen und dessen Inhalt mit, nicht halb Enthaltenes', () => {
    const added = expandFrames(['outer'], isFrame, rectOf, query);
    expect(new Set(added)).toEqual(new Set(['inner', 'deep', 'side']));
  });
  it('liefert keine Duplikate zu bereits gezogenen Nodes', () => {
    const added = expandFrames(['outer', 'deep'], isFrame, rectOf, query);
    expect(added).not.toContain('deep');
    expect(added).not.toContain('outer');
  });
  it('Rahmen-Modus (parentId im Dokument, FL-95): nur Mitglieder, keine Geometrie, auch weit draussen', () => {
    // `side` liegt geometrisch in `outer`, gehoert aber zu keinem Rahmen; `deep` zeigt auf `inner`.
    const members = new Map([
      ['outer', ['inner', 'far']],
      ['inner', ['deep']],
    ]);
    const added = expandFrames(['outer'], isFrame, rectOf, query, members);
    expect(new Set(added)).toEqual(new Set(['inner', 'far', 'deep']));
    // Ein Rahmen ohne Mitglieder nimmt im Rahmen-Modus nichts mit, auch nicht `deep` eines anderen Rahmens.
    const other = new Map([['inner', ['deep']]]);
    expect(expandFrames(['outer'], isFrame, rectOf, query, other)).toEqual([]);
  });
  it('leere Mitglieder-Tabelle: geometrisch wie bisher', () => {
    const added = expandFrames(['outer'], isFrame, rectOf, query, new Map());
    expect(new Set(added)).toEqual(new Set(['inner', 'deep', 'side']));
  });
  it('ohne Rahmen nichts', () => {
    expect(expandFrames(['deep'], isFrame, rectOf, query)).toEqual([]);
  });
});

describe('frameAround', () => {
  it('Vereinigung plus Rand und Kopfzeile', () => {
    expect(
      frameAround([r(100, 100, 50, 40), r(200, 150, 60, 60)], { padding: 10, header: 30 }),
    ).toEqual(r(90, 60, 180, 160));
  });
  it('leer -> null', () => {
    expect(frameAround([])).toBeNull();
  });
});
