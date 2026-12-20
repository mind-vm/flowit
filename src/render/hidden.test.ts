// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../flow.ts';
import type { FlowContext, FlowEdge, FlowNode } from '../types.ts';

const mount = () => {
  const el = document.createElement('div');
  document.body.append(el);
  return el;
};
const n = (id: string, x: number, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 'default',
  position: { x, y: 0 },
  data: { label: id },
  ...extra,
});
const e = (
  id: string,
  source: string,
  target: string,
  extra: Partial<FlowEdge> = {},
): FlowEdge => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
  ...extra,
});
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

const setup = (nodes: FlowNode[], edges: FlowEdge[]) => {
  const root = mount();
  let ctx: FlowContext | null = null;
  const flow = createFlow(root, {
    nodes,
    edges,
    plugins: [
      {
        name: 'grab',
        install(_f, c) {
          ctx = c;
        },
      },
    ],
  });
  const shown = (id: string) => {
    const el = root.querySelector<HTMLElement>(`.flowit-node[data-id="${id}"]`);
    return el !== null && !el.hidden;
  };
  const edgeShown = (id: string) => root.querySelector(`.flowit-edge[data-id="${id}"]`) !== null;
  return { root, flow, ctx: ctx as unknown as FlowContext, shown, edgeShown };
};

describe('hidden (FL-106)', () => {
  it('Dokument: verborgener Node und seine Edges werden nicht gerendert, toJSON behaelt hidden', () => {
    const { flow, shown, edgeShown } = setup(
      [n('a', 0), n('b', 300, { hidden: true }), n('c', 600)],
      [e('ab', 'a', 'b'), e('bc', 'b', 'c'), e('ac', 'a', 'c', { hidden: true })],
    );
    expect(shown('a')).toBe(true);
    expect(shown('b')).toBe(false);
    expect(edgeShown('ab')).toBe(false);
    expect(edgeShown('bc')).toBe(false);
    expect(edgeShown('ac')).toBe(false);
    const json = flow.toJSON();
    expect(json.nodes.find((x) => x.id === 'b')?.hidden).toBe(true);
    expect(json.nodes.find((x) => x.id === 'a')).not.toHaveProperty('hidden');
    expect(json.edges.find((x) => x.id === 'ac')?.hidden).toBe(true);
    flow.destroy();
  });

  it('updateNode/updateEdge schalten um, Undo-faehig (prev), Auswahl faellt weg', async () => {
    const { flow, shown, edgeShown } = setup([n('a', 0), n('b', 300)], [e('ab', 'a', 'b')]);
    flow.setSelection({ nodes: ['b'], edges: ['ab'] });
    const seen: string[][] = [];
    flow.on('changes', (cs) => seen.push(cs.changes.map((c) => c.type)));
    flow.updateNode('b', { hidden: true });
    await frame();
    expect(shown('b')).toBe(false);
    expect(edgeShown('ab')).toBe(false);
    expect(flow.getSelection()).toEqual({ nodes: [], edges: [] });
    expect(seen).toEqual([['node.update']]);
    flow.setSelection({ nodes: ['b'] });
    expect(flow.getSelection().nodes).toEqual([]);
    flow.updateNode('b', { hidden: false });
    await frame();
    expect(shown('b')).toBe(true);
    expect(edgeShown('ab')).toBe(true);
    expect(flow.getNode('b')).not.toHaveProperty('hidden');
    flow.updateEdge('ab', { hidden: true });
    await frame();
    expect(edgeShown('ab')).toBe(false);
    flow.updateEdge('ab', { hidden: false });
    await frame();
    expect(edgeShown('ab')).toBe(true);
    expect(flow.getEdge('ab')).not.toHaveProperty('hidden');
    flow.destroy();
  });

  it('ctx.visibility: Gruende verbergen voruebergehend, ohne Change', async () => {
    const { flow, ctx, shown, edgeShown } = setup(
      [n('a', 0), n('b', 300), n('c', 600)],
      [e('ab', 'a', 'b'), e('bc', 'b', 'c')],
    );
    let changes = 0;
    flow.on('changes', () => changes++);
    ctx.visibility.hide('frame:x', ['b']);
    ctx.visibility.hide('other', ['b', 'c']);
    await frame();
    expect(shown('b')).toBe(false);
    expect(shown('c')).toBe(false);
    expect(ctx.visibility.isHidden('ab')).toBe(true);
    ctx.visibility.show('other');
    await frame();
    expect(shown('c')).toBe(true);
    expect(shown('b')).toBe(false);
    ctx.visibility.show('frame:x');
    await frame();
    expect(shown('b')).toBe(true);
    expect(edgeShown('bc')).toBe(true);
    expect(changes).toBe(0);
    expect(flow.toJSON().nodes.some((x) => x.hidden)).toBe(false);
    flow.destroy();
  });

  it('Index und Abfragen sehen verborgene Nodes nicht', () => {
    const { flow, ctx } = setup([n('a', 0), n('far', 5000, { hidden: true })], []);
    const area = { x: -100, y: -100, width: 10000, height: 1000 };
    expect([...ctx.culling.nodes.query(area)]).toEqual(['a']);
    flow.updateNode('far', { hidden: false });
    expect([...ctx.culling.nodes.query(area)].sort()).toEqual(['a', 'far']);
    ctx.visibility.hide('x', ['a']);
    expect([...ctx.culling.nodes.query(area)]).toEqual(['far']);
    flow.destroy();
  });
});
