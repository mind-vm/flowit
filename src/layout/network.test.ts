import { describe, expect, it } from 'vitest';
import { type LayoutEdge, type LayoutNode, layoutGraph } from './layered.ts';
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
    const res = layoutGraph(nodes, edges, { algorithm: 'force', anchor: { x: 100, y: 50 } });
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
    const res = layoutNetwork(nodes, edges, { algorithm: 'force' });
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
