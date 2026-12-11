// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { FlowContext, FlowEdge, FlowNode, FlowOptions, FlowPlugin } from '../../types.ts';
import { routing } from './index.ts';

const node = (id: string, x: number, y = 0): FlowNode => ({
  id,
  type: 'default',
  position: { x, y },
  width: 100,
  height: 40,
  data: { label: id },
});
const edge = (id: string, source: string, target: string, type?: string): FlowEdge => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
  ...(type ? { type } : {}),
});

function setup(opts: FlowOptions) {
  const el = document.createElement('div');
  document.body.append(el);
  let ctx!: FlowContext;
  const grab: FlowPlugin = {
    name: 'grab',
    install(_f, c) {
      ctx = c;
    },
  };
  const flow = createFlow(el, { ...opts, plugins: [grab, ...(opts.plugins ?? [])] });
  // happy-dom misst 0x0: Groessen setzen.
  for (const n of opts.nodes ?? []) flow.updateNode(n.id, { width: 100, height: 40 });
  const d = (id: string) => ctx.store.edges.get(id)?.path.value?.d ?? '';
  return { flow, ctx, d };
}

/** Nur gerade Segmente und Viertelboegen (kein Bezier). */
const orthogonal = (d: string) => d.startsWith('M') && !d.includes('C');

describe('registerEdgeType (Vertragsergaenzung P41)', () => {
  it('Plugin registriert in install: type und defaultEdgeType greifen beim ersten Render', () => {
    const { flow, d } = setup({
      nodes: [node('a', 0), node('b', 400, 200), node('c', 400, -200)],
      edges: [edge('e1', 'a', 'b', 'orthogonal'), edge('e2', 'a', 'c')],
      defaultEdgeType: 'orthogonal',
      plugins: [routing()],
    });
    expect(orthogonal(d('e1'))).toBe(true);
    expect(orthogonal(d('e2'))).toBe(true);
    flow.destroy();
  });

  it('nachtraeglich registrierter Typ zeichnet vorhandene Edges neu', () => {
    const { flow, d } = setup({
      nodes: [node('a', 0), node('b', 400, 200)],
      edges: [edge('e1', 'a', 'b', 'spaeter')],
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(d('e1')).toContain('C'); // unbekannt: bezier
    flow.registerEdgeType('spaeter', { path: () => ({ d: 'M 0,0 L 1,1', labelX: 0, labelY: 0 }) });
    expect(d('e1')).toBe('M 0,0 L 1,1');
    flow.use(routing({ name: 'spaeter' }));
    expect(orthogonal(d('e1'))).toBe(true);
    warn.mockRestore();
    flow.destroy();
  });
});

describe('Plugin routing', () => {
  it('weicht einem Node aus und routet nach dessen Verschieben neu', async () => {
    const plugin = routing({ radius: 0 });
    const { flow, d } = setup({
      nodes: [node('a', 0), node('b', 400), node('x', 200, 300)],
      edges: [edge('e1', 'a', 'b')],
      defaultEdgeType: 'orthogonal',
      plugins: [plugin],
    });
    await vi.waitFor(() => expect(plugin.pending).toBe(0));
    const straight = d('e1');
    expect(straight.split(' L ').length).toBe(2); // ein gerades Segment
    flow.updateNode('x', { position: { x: 200, y: -20 } });
    expect(plugin.pending).toBe(1);
    await vi.waitFor(() => expect(plugin.pending).toBe(0));
    expect(d('e1')).not.toBe(straight);
    expect(d('e1').split(' L ').length).toBeGreaterThan(3);
    flow.destroy();
  });

  it('LOD far (culling.suppress): smoothstep', () => {
    const { flow, ctx, d } = setup({
      nodes: [node('a', 0), node('b', 400), node('x', 200, -20)],
      edges: [edge('e1', 'a', 'b')],
      defaultEdgeType: 'orthogonal',
      plugins: [routing()],
    });
    const routed = d('e1');
    ctx.culling.suppress.value = true;
    expect(d('e1')).not.toBe(routed);
    ctx.culling.suppress.value = false;
    expect(d('e1')).toBe(routed);
    flow.destroy();
  });

  it('Deinstallieren faellt auf smoothstep zurueck, Pfade bleiben aus dem FlowJSON draussen', () => {
    const { flow, d } = setup({
      nodes: [node('a', 0), node('b', 400), node('x', 200, -20)],
      edges: [edge('e1', 'a', 'b', 'orthogonal')],
      plugins: [],
    });
    const off = flow.use(routing());
    expect(JSON.stringify(flow.toJSON())).not.toContain('M ');
    const routed = d('e1');
    off();
    expect(d('e1')).not.toBe(routed);
    flow.destroy();
  });
});
