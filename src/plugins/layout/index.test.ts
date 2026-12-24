// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { FlowNode } from '../../types.ts';
import { networkLayout } from '../network-layout/index.ts';
import { type FlowWithLayout, layout } from './index.ts';

const nodes: FlowNode[] = [
  { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'a' } },
  { id: 'b', type: 'default', position: { x: 0, y: 0 }, data: { label: 'b' } },
];
const edges = [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }];

const mount = (opts: { allowReadonly?: boolean }) => {
  const el = document.createElement('div');
  document.body.append(el);
  return createFlow(el, { readonly: true, plugins: [layout(opts)], nodes, edges });
};

describe('layout im Nur-Lese-Modus (FL-94)', () => {
  it('ohne allowReadonly: nichts bewegt, Warnung readonly statt stiller leerer Liste (M5)', async () => {
    const flow = mount({});
    const res = await flow.layout?.();
    expect(res).toEqual({
      changed: 0,
      warnings: [
        {
          code: 'readonly',
          id: '',
          message: 'flow is readonly; use layout({ allowReadonly: true })',
        },
      ],
    });
    expect(flow.getNode('b')?.position).toEqual({ x: 0, y: 0 });
    flow.destroy();
  });

  it('mit allowReadonly ordnet flow.layout() aus Code an, als ein ChangeSet', async () => {
    const flow = mount({ allowReadonly: true });
    let sets = 0;
    flow.on('changes', (e) => {
      if (!e.transient) sets++;
    });
    const res = await flow.layout?.();
    expect(res?.changed).toBeGreaterThan(0);
    expect(res?.warnings).toEqual([]);
    expect(flow.getNode('b')?.position).not.toEqual(flow.getNode('a')?.position);
    expect(sets).toBe(1);
    flow.destroy();
  });
});

describe('layout({ algorithm }) (FL-110)', () => {
  const ring: FlowNode[] = ['a', 'b', 'c', 'd'].map((id) => ({
    id,
    type: 'default',
    position: { x: 0, y: 0 },
    data: { label: id },
  }));
  const ringEdges = ['a>b', 'b>c', 'c>d', 'd>a', 'b>a'].map((s, i) => {
    const [source, target] = s.split('>') as [string, string];
    return { id: `e${i}`, source, sourceHandle: 'out', target, targetHandle: 'in' };
  });
  const make = (o: Parameters<typeof layout>[0]) => {
    const el = document.createElement('div');
    document.body.append(el);
    return createFlow(el, { plugins: [layout(o)], nodes: ring, edges: ringEdges });
  };

  it('Plugin-Option circular, Aufruf-Option ueberschreibt; ein ChangeSet', async () => {
    const flow = make({ algorithm: 'circular', algorithms: networkLayout() });
    let sets = 0;
    flow.on('changes', (e) => {
      if (!e.transient) sets++;
    });
    const res = await flow.layout?.();
    expect(res?.changed).toBeGreaterThanOrEqual(3);
    expect(sets).toBe(1);
    const pos = ring.map((n) => flow.getNode(n.id)?.position);
    // Kreis: oberster Node (a) mittig ueber dem untersten (c).
    expect(pos[0]?.x).toBe(pos[2]?.x);
    const forced = await flow.layout?.({ algorithm: 'force', network: { seed: 5 } });
    expect(forced?.changed).toBeGreaterThan(0);
    const again = ring.map((n) => flow.getNode(n.id)?.position);
    await flow.layout?.({ algorithm: 'force', network: { seed: 5 } });
    expect(ring.map((n) => flow.getNode(n.id)?.position)).toEqual(again);
    flow.destroy();
  });
});

describe('FlowWithLayout', () => {
  it('Typ: flow.layout ist ohne optionale Pruefung aufrufbar', async () => {
    const el = document.createElement('div');
    document.body.append(el);
    const flow = createFlow(el, { plugins: [layout()], nodes, edges }) as FlowWithLayout;
    // Ohne networkLayout(): Warnung statt still nichts; je Aufruf nachreichbar.
    const none = await flow.layout({ algorithm: 'circular' });
    expect(none).toMatchObject({ changed: 0, warnings: [{ code: 'unknown-algorithm' }] });
    const res = await flow.layout({ algorithm: 'circular', algorithms: networkLayout() });
    expect(res.warnings).toEqual([]);
    flow.destroy();
  });
});
