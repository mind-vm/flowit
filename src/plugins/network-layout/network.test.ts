import { describe, expect, it } from 'vitest';
import { type LayoutEdge, type LayoutNode, layoutGraph } from '../../layout/layered.ts';
import { networkLayout } from './index.ts';
import { layoutNetwork } from './network.ts';

const n = (id: string, extra: Partial<LayoutNode> = {}): LayoutNode => ({
  id,
  width: 120,
  height: 48,
  ...extra,
});
const e = (source: string, target: string): LayoutEdge => ({ source, target });

type Box = { x: number; y: number; width: number; height: number };
const boxes = (nodes: LayoutNode[], res: ReturnType<typeof layoutNetwork>) =>
  new Map<string, Box>(
    nodes.map((nd) => {
      const p = res.positions.get(nd.id) ?? nd.position ?? { x: 0, y: 0 };
      const s = res.sizes.get(nd.id) ?? nd;
      return [nd.id, { x: p.x, y: p.y, width: s.width, height: s.height }];
    }),
  );
const overlap = (a: Box, b: Box, gap = 0) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;
const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const dist = (a: Box, b: Box) => Math.hypot(center(a).x - center(b).x, center(a).y - center(b).y);

/** Zwei Dreiecke, eine Bruecke; dazu Gegenrichtungen und Mehrfachkanten. */
function network() {
  const nodes = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => n(id));
  const edges = [
    e('a', 'b'),
    e('b', 'a'),
    e('b', 'c'),
    e('c', 'a'),
    e('c', 'a'),
    e('d', 'e'),
    e('e', 'f'),
    e('f', 'd'),
    e('c', 'd'),
  ];
  return { nodes, edges };
}

describe('layoutNetwork force', () => {
  it('ist deterministisch und ueberlappungsfrei', () => {
    const { nodes, edges } = network();
    const r1 = layoutNetwork(nodes, edges, { algorithm: 'force' });
    const r2 = layoutNetwork(nodes, edges, { algorithm: 'force' });
    expect([...r1.positions]).toEqual([...r2.positions]);
    const b = boxes(nodes, r1);
    const list = [...b.values()];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++)
        expect(overlap(list[i] as Box, list[j] as Box)).toBe(false);
  });

  it('legt Verbundenes naeher zusammen als Unverbundenes', () => {
    const { nodes, edges } = network();
    const b = boxes(nodes, layoutNetwork(nodes, edges, { algorithm: 'force' }));
    const get = (id: string) => b.get(id) as Box;
    expect(dist(get('a'), get('b'))).toBeLessThan(dist(get('a'), get('f')));
    expect(dist(get('d'), get('e'))).toBeLessThan(dist(get('b'), get('e')));
  });

  it('beginnt am Anker (bisherige Ecke) und ueber layoutGraph({ algorithm })', () => {
    const { nodes, edges } = network();
    const res = layoutGraph(nodes, edges, {
      algorithm: 'force',
      algorithms: networkLayout(),
      anchor: { x: 100, y: 50 },
    });
    const xs = [...res.positions.values()].map((p) => p.x);
    const ys = [...res.positions.values()].map((p) => p.y);
    expect(Math.min(...xs)).toBe(100);
    expect(Math.min(...ys)).toBe(50);
  });

  it('gleicher seed, gleiches Bild; das Ergebnis bleibt bei anderem seed gueltig', () => {
    const { nodes, edges } = network();
    const a = layoutNetwork(nodes, edges, { algorithm: 'force', network: { seed: 2 } });
    const b = layoutNetwork(nodes, edges, { algorithm: 'force', network: { seed: 2 } });
    const c = layoutNetwork(nodes, edges, { algorithm: 'force', network: { seed: 3 } });
    expect([...a.positions]).toEqual([...b.positions]);
    const list = [...boxes(nodes, c).values()];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++)
        expect(overlap(list[i] as Box, list[j] as Box)).toBe(false);
  });

  it('fixed bleibt stehen, die anderen weichen aus', () => {
    const nodes = [
      n('hub', { position: { x: 500, y: 500 }, layout: { fixed: true } }),
      n('x'),
      n('y'),
      n('z'),
    ];
    const edges = [e('hub', 'x'), e('hub', 'y'), e('hub', 'z')];
    const res = layoutNetwork(nodes, edges, { algorithm: 'force' });
    expect(res.positions.has('hub')).toBe(false);
    const b = boxes(nodes, res);
    for (const id of ['x', 'y', 'z']) {
      expect(overlap(b.get(id) as Box, b.get('hub') as Box)).toBe(false);
      // Nahe am festen Hub, nicht irgendwo.
      expect(dist(b.get(id) as Box, b.get('hub') as Box)).toBeLessThan(600);
    }
  });

  it('Rahmen als Gruppen: Mitglieder im Rahmen, Rahmen ueberlappen nicht', () => {
    const nodes = [
      n('f1', { frame: true, width: 10, height: 10 }),
      n('f2', { frame: true, width: 10, height: 10 }),
      n('a1', { group: 'f1' }),
      n('a2', { group: 'f1' }),
      n('a3', { group: 'f1' }),
      n('b1', { group: 'f2' }),
      n('b2', { group: 'f2' }),
      n('loose'),
    ];
    const edges = [
      e('a1', 'a2'),
      e('a2', 'a3'),
      e('a3', 'a1'),
      e('b1', 'b2'),
      e('a1', 'b1'),
      e('b2', 'a2'),
      e('loose', 'a3'),
    ];
    const res = layoutNetwork(nodes, edges, {
      algorithm: 'force',
      network: { frameLayout: 'network' },
    });
    const b = boxes(nodes, res);
    const inside = (m: string, f: string) => {
      const x = b.get(m) as Box;
      const r = b.get(f) as Box;
      return (
        x.x >= r.x &&
        x.y >= r.y + 36 &&
        x.x + x.width <= r.x + r.width &&
        x.y + x.height <= r.y + r.height
      );
    };
    for (const m of ['a1', 'a2', 'a3']) expect(inside(m, 'f1')).toBe(true);
    for (const m of ['b1', 'b2']) expect(inside(m, 'f2')).toBe(true);
    expect(overlap(b.get('f1') as Box, b.get('f2') as Box)).toBe(false);
    expect(overlap(b.get('loose') as Box, b.get('f1') as Box)).toBe(false);
    expect(overlap(b.get('a1') as Box, b.get('a2') as Box)).toBe(false);
    expect(res.sizes.get('f1')?.width).toBeGreaterThan(240);
  });

  it('ein paar hundert Nodes in vertretbarer Zeit', () => {
    const nodes: LayoutNode[] = [];
    const edges: LayoutEdge[] = [];
    for (let i = 0; i < 300; i++) {
      nodes.push(n(`n${i}`));
      if (i > 0) edges.push(e(`n${i}`, `n${Math.floor((i * 7919) % i)}`));
      if (i > 3) edges.push(e(`n${i}`, `n${i - 3}`));
    }
    const t = performance.now();
    const res = layoutNetwork(nodes, edges, { algorithm: 'force' });
    expect(performance.now() - t).toBeLessThan(3000);
    expect(res.positions.size).toBe(300);
  });
});

describe('layoutNetwork circular', () => {
  it('stellt alle Nodes auf einen Kreis, Nachbarn nebeneinander, ohne Ueberlappung', () => {
    const { nodes, edges } = network();
    const res = layoutNetwork(nodes, edges, { algorithm: 'circular' });
    const b = boxes(nodes, res);
    const cs = [...b.values()].map(center);
    const mx = cs.reduce((s, c) => s + c.x, 0) / cs.length;
    const my = cs.reduce((s, c) => s + c.y, 0) / cs.length;
    const radii = cs.map((c) => Math.hypot(c.x - mx, c.y - my));
    for (const r of radii) expect(Math.abs(r - (radii[0] as number))).toBeLessThan(3);
    const list = [...b.values()];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++)
        expect(overlap(list[i] as Box, list[j] as Box)).toBe(false);
    expect([...res.positions]).toEqual([
      ...layoutNetwork(nodes, edges, { algorithm: 'circular' }).positions,
    ]);
  });

  it('ein einzelner Node steht am Anker', () => {
    const res = layoutNetwork([n('a', { position: { x: 30, y: 40 } })], [], {
      algorithm: 'circular',
    });
    expect(res.positions.get('a')).toEqual({ x: 30, y: 40 });
  });
});

describe('kompakte Rahmen (FL-111)', () => {
  /** Drei Rahmen mit je Mensch und Agent (184x44), Agent -> eigener Mensch, viele Kanten zwischen den Rahmen. */
  function members() {
    const nodes: LayoutNode[] = [];
    const edges: LayoutEdge[] = [];
    for (const m of ['anna', 'ben', 'chris']) {
      nodes.push(n(`f-${m}`, { frame: true, width: 10, height: 10 }));
      nodes.push(n(m, { group: `f-${m}`, width: 184, height: 44 }));
      nodes.push(n(`${m}-agent`, { group: `f-${m}`, width: 184, height: 44 }));
      edges.push(e(`${m}-agent`, m));
    }
    edges.push(
      e('anna-agent', 'ben-agent'),
      e('ben-agent', 'anna-agent'),
      e('ben-agent', 'chris-agent'),
    );
    edges.push(e('chris', 'anna'), e('anna', 'chris'), e('chris-agent', 'ben'));
    return { nodes, edges };
  }

  for (const algorithm of ['circular', 'force'] as const)
    it(`${algorithm}: zwei Mitglieder eng gestapelt, Rahmen knapp`, () => {
      const { nodes, edges } = members();
      const res = layoutNetwork(nodes, edges, { algorithm });
      const b = boxes(nodes, res);
      for (const m of ['anna', 'ben', 'chris']) {
        const h = b.get(m) as Box;
        const a = b.get(`${m}-agent`) as Box;
        expect(h.x).toBe(a.x);
        expect(Math.abs(h.y - a.y)).toBe(44 + 40);
        // 2 x 44 + gap 40 + Rand 2 x 24 + Kopf 36.
        expect(res.sizes.get(`f-${m}`)).toEqual({ width: 184 + 48, height: 88 + 40 + 48 + 36 });
      }
      const fs = ['f-anna', 'f-ben', 'f-chris'].map((id) => b.get(id) as Box);
      for (let i = 0; i < fs.length; i++)
        for (let j = i + 1; j < fs.length; j++)
          expect(overlap(fs[i] as Box, fs[j] as Box)).toBe(false);
      expect([...res.positions]).toEqual([...layoutNetwork(nodes, edges, { algorithm }).positions]);
    });

  it('Raster bei mehr Mitgliedern, stack als eine Spalte, network wie bisher', () => {
    const nodes = [
      n('f', { frame: true }),
      ...[1, 2, 3, 4, 5, 6].map((i) => n(`m${i}`, { group: 'f' })),
    ];
    const grid = layoutNetwork(nodes, [], { algorithm: 'circular' });
    // 6 Nodes 120x48: zwei Spalten (280 x 224) sind quadratischer als eine (120 x 528).
    expect(grid.sizes.get('f')).toEqual({ width: 280 + 48, height: 224 + 48 + 36 });
    const stack = layoutNetwork(nodes, [], {
      algorithm: 'circular',
      network: { frameLayout: 'stack' },
    });
    expect(stack.sizes.get('f')?.width).toBe(120 + 48);
    const net = layoutNetwork(nodes, [], { algorithm: 'circular', network: { compactFrames: 3 } });
    expect(net.sizes.get('f')).not.toEqual(grid.sizes.get('f'));
  });

  it('Mitglieder mit Kanten zum selben Rahmen draussen stehen nebeneinander', () => {
    const nodes = [
      n('f', { frame: true }),
      n('a', { group: 'f' }),
      n('b', { group: 'f' }),
      n('c', { group: 'f' }),
      n('g', { frame: true }),
      n('x', { group: 'g' }),
      n('h', { frame: true }),
      n('y', { group: 'h' }),
    ];
    const edges = [e('a', 'x'), e('b', 'y'), e('c', 'x')];
    const res = layoutNetwork(nodes, edges, {
      algorithm: 'circular',
      network: { frameLayout: 'stack' },
    });
    const y = (id: string) => (res.positions.get(id) as { y: number }).y;
    const order = ['a', 'b', 'c'].sort((p, q) => y(p) - y(q));
    expect(Math.abs(order.indexOf('a') - order.indexOf('c'))).toBe(1);
  });
});

describe('frameGap (FL-112)', () => {
  function members() {
    const nodes: LayoutNode[] = [];
    const edges: LayoutEdge[] = [];
    for (const m of ['anna', 'ben', 'chris']) {
      nodes.push(n(`f-${m}`, { frame: true, width: 10, height: 10 }));
      nodes.push(n(m, { group: `f-${m}`, width: 184, height: 44 }));
      nodes.push(n(`${m}-agent`, { group: `f-${m}`, width: 184, height: 44 }));
      edges.push(e(`${m}-agent`, m));
    }
    nodes.push(n('board'));
    edges.push(e('anna-agent', 'ben-agent'), e('ben-agent', 'chris-agent'), e('chris', 'anna'));
    edges.push(e('board', 'anna'));
    return { nodes, edges };
  }
  /** Kleinster Abstand zweier Rechtecke (0 bei Ueberlappung): der groessere der beiden Achsabstaende. */
  const spacing = (a: Box, b: Box) =>
    Math.max(
      Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width),
      Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height),
      0,
    );

  for (const algorithm of ['circular', 'force'] as const)
    it(`${algorithm}: Mitglieder mit gap, Rahmen und lose Nodes mit frameGap`, () => {
      const { nodes, edges } = members();
      const res = layoutNetwork(nodes, edges, { algorithm, network: { gap: 24, frameGap: 72 } });
      const b = boxes(nodes, res);
      for (const m of ['anna', 'ben', 'chris'])
        expect(Math.abs((b.get(m) as Box).y - (b.get(`${m}-agent`) as Box).y)).toBe(44 + 24);
      const top = ['f-anna', 'f-ben', 'f-chris', 'board'].map((id) => b.get(id) as Box);
      for (let i = 0; i < top.length; i++)
        for (let j = i + 1; j < top.length; j++)
          expect(spacing(top[i] as Box, top[j] as Box)).toBeGreaterThanOrEqual(72 - 1);
    });

  it('ohne frameGap gilt gap auch zwischen Rahmen (Verhalten von 0.9.0)', () => {
    const { nodes, edges } = members();
    const a = layoutNetwork(nodes, edges, { algorithm: 'circular', network: { gap: 30 } });
    const b = layoutNetwork(nodes, edges, {
      algorithm: 'circular',
      network: { gap: 30, frameGap: 30 },
    });
    expect([...a.positions]).toEqual([...b.positions]);
  });
});

describe('ohne networkLayout()', () => {
  it('layoutGraph meldet unknown-algorithm und bewegt nichts', () => {
    const res = layoutGraph([n('a'), n('b')], [e('a', 'b')], { algorithm: 'circular' });
    expect(res.positions.size).toBe(0);
    expect(res.warnings.map((w) => w.code)).toEqual(['unknown-algorithm']);
  });
});
