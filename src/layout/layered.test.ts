import { describe, expect, it } from 'vitest';
import { layoutInput } from './document.ts';
import {
  type LayoutDirection,
  type LayoutEdge,
  type LayoutNode,
  layoutGraph,
  layoutLayered,
} from './layered.ts';

const node = (id: string, extra: Partial<LayoutNode> = {}): LayoutNode => ({
  id,
  width: 100,
  height: 40,
  ...extra,
});
const edge = (source: string, target: string, extra: Partial<LayoutEdge> = {}): LayoutEdge => ({
  source,
  target,
  ...extra,
});

const ids = (s: string) => s.split('').map((c) => node(c));
const chain = (s: string) =>
  s
    .split('')
    .slice(1)
    .map((c, i) => edge(s[i] as string, c));

function overlaps(nodes: LayoutNode[], pos: Map<string, { x: number; y: number }>): boolean {
  for (const a of nodes)
    for (const b of nodes) {
      if (a.id >= b.id) continue;
      const p = pos.get(a.id);
      const q = pos.get(b.id);
      if (!p || !q) continue;
      if (
        p.x < q.x + b.width &&
        q.x < p.x + a.width &&
        p.y < q.y + b.height &&
        q.y < p.y + a.height
      )
        return true;
    }
  return false;
}

const diamond = () => ({
  nodes: ids('abcd'),
  edges: [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')],
});

describe('Richtungen', () => {
  const dirs: LayoutDirection[] = ['LR', 'RL', 'TB', 'BT'];
  for (const direction of dirs) {
    it(`${direction}: Ebenenachse stimmt, keine Ueberlappung, deterministisch`, () => {
      const { nodes, edges } = diamond();
      const r = layoutLayered(nodes, edges, { direction });
      const again = layoutLayered(nodes, edges, { direction });
      expect([...r]).toEqual([...again]);
      expect(overlaps(nodes, r)).toBe(false);
      const at = (id: string) => r.get(id) as { x: number; y: number };
      const axis = (id: string) => {
        const p = at(id);
        return direction === 'LR'
          ? p.x
          : direction === 'RL'
            ? -p.x
            : direction === 'TB'
              ? p.y
              : -p.y;
      };
      expect(axis('a')).toBeLessThan(axis('b'));
      expect(axis('b')).toBe(axis('c'));
      expect(axis('b')).toBeLessThan(axis('d'));
      // Querachse: b und c nebeneinander
      const cross = (id: string) =>
        direction === 'LR' || direction === 'RL' ? at(id).y : at(id).x;
      expect(cross('b')).not.toBe(cross('c'));
    });
  }

  it('RL ist die Spiegelung von LR', () => {
    const { nodes, edges } = diamond();
    const lr = layoutLayered(nodes, edges, { direction: 'LR' });
    const rl = layoutLayered(nodes, edges, { direction: 'RL' });
    expect((rl.get('a') as { x: number }).x).toBeGreaterThan((rl.get('d') as { x: number }).x);
    expect((rl.get('b') as { y: number }).y).toBe((lr.get('b') as { y: number }).y);
  });
});

describe('Zyklen', () => {
  it('a->b->c->a: terminiert, keine Ueberlappung', () => {
    const nodes = ids('abc');
    const r = layoutGraph(nodes, [...chain('abc'), edge('c', 'a')]);
    expect(r.positions.size).toBe(3);
    expect(overlaps(nodes, r.positions)).toBe(false);
  });
});

describe('Hinweise', () => {
  it('rank: number, first, last', () => {
    const nodes = [
      node('a'),
      node('b'),
      node('c', { layout: { rank: 'last' } }),
      node('d', { layout: { rank: 'first' } }),
    ];
    const r = layoutLayered(nodes, chain('abc'));
    const x = (id: string) => (r.get(id) as { x: number }).x;
    expect(x('d')).toBe(x('a'));
    expect(x('c')).toBeGreaterThan(x('b'));
    const r2 = layoutLayered(
      [node('a'), node('b'), node('c', { layout: { rank: 3 } })],
      [edge('a', 'b')],
    );
    // dichte Ebenen: Ebene 3 wird zur dritten
    expect((r2.get('c') as { x: number }).x).toBeGreaterThan((r2.get('b') as { x: number }).x);
  });

  it('place: after, before, below relativ zum Parent', () => {
    const nodes = [
      node('p'),
      node('x'),
      node('after', { layout: { place: 'after' } }),
      node('before', { layout: { place: 'before' } }),
      node('below', { layout: { place: 'below' } }),
    ];
    const edges = [edge('p', 'x'), edge('p', 'after'), edge('p', 'before'), edge('p', 'below')];
    const r = layoutLayered(nodes, edges);
    const at = (id: string) => r.get(id) as { x: number; y: number };
    expect(at('after').x).toBeGreaterThan(at('p').x);
    expect(at('before').x).toBeLessThan(at('p').x);
    expect(at('below').x).toBe(at('p').x);
    expect(at('below').y).toBeGreaterThan(at('p').y);
    // direkt unter dem Parent: kein anderer Node dazwischen
    expect(at('below').y).toBe(at('p').y + 40 + 40);
  });

  it('place ohne Parent: Warnung no-parent', () => {
    const r = layoutGraph([node('a', { layout: { place: 'after' } })], []);
    expect(r.warnings.map((w) => w.code)).toEqual(['no-parent']);
  });

  it('place bevorzugt den Exec-Parent', () => {
    const nodes = [node('d'), node('e'), node('c', { layout: { place: 'after' } })];
    const edges = [edge('d', 'c'), edge('e', 'c', { exec: true })];
    const r = layoutLayered(nodes, edges);
    expect((r.get('c') as { x: number }).x).toBeGreaterThan((r.get('e') as { x: number }).x);
  });

  it('sameRank', () => {
    const nodes = [node('a'), node('b'), node('c'), node('z', { layout: { sameRank: 'c' } })];
    const r = layoutLayered(nodes, chain('abc'));
    expect((r.get('z') as { x: number }).x).toBe((r.get('c') as { x: number }).x);
  });

  it('sameRank-Zyklus und unbekannte ID werden gemeldet', () => {
    const nodes = [
      node('a', { layout: { sameRank: 'b' } }),
      node('b', { layout: { sameRank: 'a' } }),
      node('c', { layout: { sameRank: 'nope' } }),
    ];
    const codes = layoutGraph(nodes, []).warnings.map((w) => w.code);
    expect(codes).toContain('cycle');
    expect(codes).toContain('unknown-ref');
  });

  it('Widerspruch rank + place: rank gewinnt, Warnung conflict', () => {
    const nodes = [node('a'), node('b', { layout: { rank: 'last', place: 'before' } }), node('c')];
    const r = layoutGraph(nodes, [edge('a', 'b'), edge('a', 'c')]);
    expect(r.warnings.some((w) => w.code === 'conflict' && w.id === 'b')).toBe(true);
    const again = layoutGraph(nodes, [edge('a', 'b'), edge('a', 'c')]);
    expect([...again.positions]).toEqual([...r.positions]);
  });

  it('order: Reihenfolge innerhalb der Ebene, Duplikat meldet order-duplicate', () => {
    const nodes = [node('r'), node('a'), node('b'), node('c', { layout: { order: 0 } })];
    const edges = [edge('r', 'a'), edge('r', 'b'), edge('r', 'c')];
    const r = layoutGraph(nodes, edges);
    const y = (id: string) => (r.positions.get(id) as { y: number }).y;
    expect(y('c')).toBeLessThan(y('a'));
    expect(y('a')).toBeLessThan(y('b'));
    const dup = layoutGraph(
      [node('r'), node('a', { layout: { order: 1 } }), node('b', { layout: { order: 1 } })],
      [edge('r', 'a'), edge('r', 'b')],
    );
    expect(dup.warnings.map((w) => w.code)).toContain('order-duplicate');
  });

  it('fixed: Position bleibt (fehlt im Ergebnis), andere weichen aus', () => {
    const nodes = [
      node('a', { position: { x: 0, y: 0 } }),
      node('b', { position: { x: 0, y: 0 } }),
      node('f', { position: { x: 180, y: 0 }, layout: { fixed: true } }),
    ];
    const r = layoutGraph(nodes, [edge('a', 'b')]);
    expect(r.positions.has('f')).toBe(false);
    const rects = ['a', 'b'].map((id) => ({
      ...(r.positions.get(id) as { x: number; y: number }),
      width: 100,
      height: 40,
    }));
    const f = { x: 180, y: 0, width: 100, height: 40 };
    for (const p of rects) {
      const hit =
        p.x < f.x + f.width && f.x < p.x + p.width && p.y < f.y + f.height && f.y < p.y + p.height;
      expect(hit).toBe(false);
    }
  });

  it('fixed: zwei fixierte Nodes, die sich ueberlappen, melden fixed-overlap', () => {
    const nodes = [
      node('a', { position: { x: 0, y: 0 }, layout: { fixed: true } }),
      node('b', { position: { x: 10, y: 10 }, layout: { fixed: true } }),
    ];
    expect(layoutGraph(nodes, []).warnings.map((w) => w.code)).toEqual(['fixed-overlap']);
  });

  it('Anker: das Ergebnis beginnt an der linken oberen Ecke der bisherigen Positionen', () => {
    const nodes = [
      node('a', { position: { x: 300, y: 200 } }),
      node('b', { position: { x: 500, y: 400 } }),
    ];
    const r = layoutGraph(nodes, [edge('a', 'b')]);
    expect(r.positions.get('a')).toEqual({ x: 300, y: 200 });
  });
});

describe('Blueprint: Exec-Vorrang und Pin-Reihenfolge', () => {
  const bp = (id: string, pins: { id: string; kind: 'source' | 'target'; dataType: string }[]) => ({
    id,
    type: 'blueprint',
    position: { x: 0, y: 0 },
    data: { title: id, pins },
  });
  const doc = () => {
    const nodes = [
      bp('start', [{ id: 'then', kind: 'source', dataType: 'exec' }]),
      bp('branch', [
        { id: 'in', kind: 'target', dataType: 'exec' },
        { id: 'cond', kind: 'target', dataType: 'boolean' },
        { id: 'true', kind: 'source', dataType: 'exec' },
        { id: 'false', kind: 'source', dataType: 'exec' },
      ]),
      bp('yes', [{ id: 'in', kind: 'target', dataType: 'exec' }]),
      bp('no', [{ id: 'in', kind: 'target', dataType: 'exec' }]),
      bp('flag', [{ id: 'out', kind: 'source', dataType: 'boolean' }]),
    ];
    const e = (id: string, s: string, sh: string, t: string, th: string) => ({
      id,
      source: s,
      sourceHandle: sh,
      target: t,
      targetHandle: th,
    });
    const edges = [
      e('1', 'start', 'then', 'branch', 'in'),
      e('2', 'flag', 'out', 'branch', 'cond'),
      // bewusst in umgekehrter Dokumentreihenfolge der Pins
      e('3', 'branch', 'false', 'no', 'in'),
      e('4', 'branch', 'true', 'yes', 'in'),
    ];
    return { nodes, edges };
  };

  it('Exec-Pfad: start und branch auf einer Linie, True-Zweig gerade weiter, Pin-Reihenfolge ohne Kreuzung', () => {
    const { nodes, edges } = doc();
    const inp = layoutInput(nodes as never, edges);
    expect(inp.edges.find((x) => x.source === 'start')?.exec).toBe(true);
    expect(inp.edges.find((x) => x.source === 'flag')?.exec).toBeUndefined();
    const r = layoutGraph(inp.nodes, inp.edges);
    const p = (id: string) => r.positions.get(id) as { x: number; y: number };
    // gleiche Querposition (Anker = Exec-Zeile; alle Header gleich hoch)
    expect(p('start').y).toBe(p('branch').y);
    expect(p('yes').y).toBe(p('branch').y);
    // "true" kommt vor "false" (Pin-Reihenfolge), obwohl die Edge spaeter im Dokument steht
    expect(p('yes').y).toBeLessThan(p('no').y);
    const n = inp.nodes;
    expect(overlaps(n, r.positions)).toBe(false);
  });

  it('TB: gleiche Pin-Reihenfolge gilt auf der Querachse x', () => {
    const { nodes, edges } = doc();
    const inp = layoutInput(nodes as never, edges);
    const r = layoutGraph(inp.nodes, inp.edges, { direction: 'TB' });
    const p = (id: string) => r.positions.get(id) as { x: number; y: number };
    expect(p('yes').x).toBeLessThan(p('no').x);
    expect(p('yes').y).toBe(p('no').y);
  });
});

describe('Kommentar-Rahmen und Reroute', () => {
  const frame = (id: string, x: number, y: number, w: number, h: number): LayoutNode => ({
    id,
    width: w,
    height: h,
    frame: true,
    position: { x, y },
  });

  it('Mitglieder bleiben zusammen, Rahmen = Bounding-Box + Rand, Rahmen ueberlappen nicht', () => {
    const nodes = [
      node('a'),
      node('b', { group: 'f' }),
      node('c', { group: 'f' }),
      node('d', { group: 'g' }),
      node('e', { group: 'g' }),
      frame('f', 0, 0, 500, 500),
      frame('g', 0, 0, 500, 500),
    ];
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('a', 'd'), edge('d', 'e'), edge('c', 'e')];
    const r = layoutGraph(nodes, edges, { framePadding: 20, frameHeader: 30 });
    const rect = (id: string) => {
      const p = r.positions.get(id) as { x: number; y: number };
      const s = r.sizes.get(id) ?? { width: 100, height: 40 };
      return { ...p, ...s };
    };
    for (const [f, members] of [
      ['f', ['b', 'c']],
      ['g', ['d', 'e']],
    ] as const) {
      const fr = rect(f);
      const rs = members.map(rect);
      const x0 = Math.min(...rs.map((m) => m.x));
      const y0 = Math.min(...rs.map((m) => m.y));
      expect(fr.x).toBe(x0 - 20);
      expect(fr.y).toBe(y0 - 20 - 30);
      expect(fr.x + fr.width).toBe(Math.max(...rs.map((m) => m.x + m.width)) + 20);
      expect(fr.y + fr.height).toBe(Math.max(...rs.map((m) => m.y + m.height)) + 20);
    }
    const fa = rect('f');
    const fb = rect('g');
    const hit =
      fa.x < fb.x + fb.width &&
      fb.x < fa.x + fa.width &&
      fa.y < fb.y + fb.height &&
      fb.y < fa.y + fa.height;
    expect(hit).toBe(false);
  });

  it('layoutInput: kompakter Blueprint-Node ohne Kopf (Anker und Groesse, FL-96)', () => {
    const pins = [
      { id: 'exec', kind: 'target', dataType: 'exec' },
      { id: 'a', kind: 'target', dataType: 'number' },
      { id: 'then', kind: 'source', dataType: 'exec' },
      { id: 'out', kind: 'source', dataType: 'boolean' },
    ];
    const bp = (id: string, data: Record<string, unknown>) => ({
      id,
      type: 'blueprint',
      position: { x: 0, y: 0 },
      data: { title: '>', pins, ...data },
    });
    const r = layoutInput([bp('voll', { subtitle: 'x' }), bp('k', { compact: true })], []);
    const [voll, k] = r.nodes;
    // Exec-Pin in Zeile 0: mit Kopf 44 + Untertitel 14 + 15, kompakt nur der Koerper-Abstand 8 + 15.
    expect(voll?.anchor).toBe(73);
    expect(k?.anchor).toBe(23);
    expect(voll?.height).toBe(44 + 14 + 2 * 30 + 12);
    expect(k?.height).toBe(16 + 2 * 30);
    expect(k?.width).toBeLessThan(voll?.width ?? 0);
    // Nur der Typ `blueprint` kennt compact (Subflow-Nodes und Ports zeichnen ihren Kopf immer).
    const s = layoutInput([{ ...bp('s', { compact: true }), type: 'subflow' }], []).nodes[0];
    expect(s?.anchor).toBe(44 + 15);
    expect(s?.height).toBe(44 + 2 * 30 + 12);
  });

  it('layoutInput: Zugehoerigkeit per Geometrie', () => {
    const mk = (id: string, x: number, y: number, extra = {}) => ({
      id,
      type: 'default',
      position: { x, y },
      data: { label: id },
      width: 100,
      height: 40,
      ...extra,
    });
    const nodes = [
      mk('in', 50, 80),
      mk('out', 900, 900),
      { ...mk('fr', 0, 0, { width: 400, height: 300 }), type: 'comment', data: {} },
    ];
    const r = layoutInput(nodes, []);
    expect(r.nodes.find((n) => n.id === 'in')?.group).toBe('fr');
    expect(r.nodes.find((n) => n.id === 'out')?.group).toBeUndefined();
    expect(r.nodes.find((n) => n.id === 'fr')?.frame).toBe(true);
  });

  it('frame mit fixiertem Mitglied bleibt fixiert (frame-fixed)', () => {
    const nodes = [
      node('a', { group: 'f', position: { x: 10, y: 10 }, layout: { fixed: true } }),
      frame('f', 0, 0, 300, 200),
    ];
    const r = layoutGraph(nodes, []);
    expect(r.warnings.map((w) => w.code)).toContain('frame-fixed');
    expect(r.positions.size).toBe(0);
  });

  it('frameFlow: Wurzelebene in eigener Richtung, nur Exec-Kanten zaehlen dort, Inhalt in direction (FL-95)', () => {
    const nodes = [
      node('x'),
      node('a', { group: 'f' }),
      node('b', { group: 'f' }),
      node('c', { group: 'g' }),
      node('d', { group: 'g' }),
      frame('g', 0, 0, 10, 10),
      frame('f', 0, 0, 10, 10),
    ];
    const edges = [
      edge('a', 'b', { exec: true }),
      edge('b', 'c', { exec: true }),
      edge('c', 'd', { exec: true }),
      // Datendraht von g zurueck nach f: darf die Reihenfolge der Rahmen nicht drehen.
      edge('d', 'a'),
      edge('x', 'd'),
    ];
    const r = layoutGraph(nodes, edges, { direction: 'LR', frameFlow: 'TB' });
    const p = (id: string) => r.positions.get(id) as { x: number; y: number };
    const s = (id: string) => r.sizes.get(id) as { width: number; height: number };
    expect(p('g').y).toBeGreaterThanOrEqual(p('f').y + s('f').height);
    expect(p('a').x).toBeLessThan(p('b').x);
    expect(p('a').y).toBe(p('b').y);
    expect(p('c').x).toBeLessThan(p('d').x);
    // `x` hat keine Exec-Kante: erste Ebene, neben dem ersten Rahmen (Querachse bei TB ist x).
    expect(p('x').y).toBe(p('f').y);
    expect(p('x').x + 100 <= p('f').x || p('f').x + s('f').width <= p('x').x).toBe(true);
    // Ohne frameFlow zaehlen alle Kanten: der Datendraht dreht die Rahmen (g vor f), alles nebeneinander.
    const lr = layoutGraph(nodes, edges, { direction: 'LR' });
    const q = (id: string) => lr.positions.get(id) as { x: number; y: number };
    expect(q('g').x).toBeLessThan(q('f').x);
  });

  it('frameFlow ohne Exec-Kanten auf der Wurzelebene: alle Kanten zaehlen, Rahmen trotzdem untereinander', () => {
    const nodes = [
      node('a', { group: 'f' }),
      node('b', { group: 'g' }),
      frame('f', 0, 0, 10, 10),
      frame('g', 0, 0, 10, 10),
    ];
    const r = layoutGraph(nodes, [edge('a', 'b')], { direction: 'LR', frameFlow: 'TB' });
    const p = (id: string) => r.positions.get(id) as { x: number; y: number };
    const s = (id: string) => r.sizes.get(id) as { width: number; height: number };
    expect(p('g').y).toBeGreaterThanOrEqual(p('f').y + s('f').height);
  });

  it('Reroute (klein) wird wie ein Node behandelt', () => {
    const nodes = [node('a'), node('r', { width: 22, height: 22 }), node('b')];
    const r = layoutLayered(nodes, chain('arb'));
    expect(overlaps(nodes, r)).toBe(false);
    const x = (id: string) => (r.get(id) as { x: number }).x;
    expect(x('a')).toBeLessThan(x('r'));
    expect(x('r')).toBeLessThan(x('b'));
  });
});
