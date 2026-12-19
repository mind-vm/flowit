// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { FlowNode } from '../../types.ts';
import { layout } from './index.ts';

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
