// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { FlowEdge, FlowNode, NodeType } from '../../types.ts';
import { history } from '../history/index.ts';
import { edgeActions, type FlowWithEdgeActions } from './index.ts';

const mount = () => {
  const el = document.createElement('div');
  document.body.append(el);
  return el;
};
const nodes: FlowNode[] = [
  { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'A' } },
  { id: 'b', type: 'default', position: { x: 400, y: 0 }, data: { label: 'B' } },
];
const edges: FlowEdge[] = [
  {
    id: 'e',
    source: 'a',
    sourceHandle: 'out',
    target: 'b',
    targetHandle: 'in',
    type: 'step',
    markerEnd: 'arrow',
    data: { keep: 1 },
  },
];

const setup = (extra: Parameters<typeof createFlow>[1] = {}) => {
  const root = mount();
  const h = history();
  const flow = createFlow(root, {
    nodes,
    edges,
    generateId: (() => {
      let i = 0;
      return () => `g${++i}`;
    })(),
    plugins: [edgeActions({ remove: true }), h],
    ...extra,
  }) as FlowWithEdgeActions;
  return { root, flow, h };
};

describe('insertOnEdge', () => {
  it('schaltet den Node in die Edge: ID, data und Typ bleiben, zweite Edge zum alten Ziel', () => {
    const { flow } = setup();
    const second = flow.insertOnEdge('e', { id: 'n', type: 'default', data: { label: 'N' } });
    expect(second).toBe('g1');
    const e = flow.getEdge('e');
    expect(e).toMatchObject({ source: 'a', target: 'n', targetHandle: 'in', data: { keep: 1 } });
    expect(flow.getEdge('g1')).toMatchObject({
      source: 'n',
      sourceHandle: 'out',
      target: 'b',
      targetHandle: 'in',
      type: 'step',
      markerEnd: 'arrow',
    });
    expect(flow.getNode('n')?.position).toBeDefined();
    flow.destroy();
  });

  it('ist ein Undo-Schritt', () => {
    const { flow, h } = setup();
    flow.insertOnEdge('e', { id: 'n', type: 'default', data: {} });
    expect(h.undo()).toBe(true);
    expect(flow.getNode('n')).toBeUndefined();
    expect(flow.getEdge('e')?.target).toBe('b');
    expect(flow.getEdges()).toHaveLength(1);
    flow.destroy();
  });

  it('waehlt Handles nach dataType und nimmt explizite Handles', () => {
    const typed: NodeType = {
      render() {},
      handles: [
        { id: 'x', kind: 'target', side: 'left', dataType: 'number' },
        { id: 'y', kind: 'target', side: 'left', dataType: 'exec' },
        { id: 'o1', kind: 'source', side: 'right', dataType: 'number' },
        { id: 'o2', kind: 'source', side: 'right', dataType: 'exec' },
      ],
    };
    const { flow } = setup({ nodeTypes: { typed } });
    flow.insertOnEdge(
      'e',
      { id: 'n', type: 'typed', data: {} },
      { targetHandle: 'y', sourceHandle: 'o2' },
    );
    expect(flow.getEdge('e')?.targetHandle).toBe('y');
    expect(flow.getEdge('g1')?.sourceHandle).toBe('o2');
    flow.destroy();
  });

  it('ohne Eingang oder Edge: nichts aendern, null', () => {
    const only: NodeType = { render() {}, handles: [{ id: 'o', kind: 'source', side: 'right' }] };
    const { flow } = setup({ nodeTypes: { only } });
    expect(flow.insertOnEdge('e', { id: 'n', type: 'only', data: {} })).toBeNull();
    expect(flow.insertOnEdge('gibtsnicht', { id: 'm', type: 'default', data: {} })).toBeNull();
    expect(flow.getNodes()).toHaveLength(2);
    flow.destroy();
  });

  it('Knoepfe: Auswahl zeigt die Leiste, + loest edgeinsert aus, × entfernt, readonly blendet aus', () => {
    const { root, flow } = setup();
    const bar = root.querySelector<HTMLElement>('.flowit-edge-actions') as HTMLElement;
    expect(bar.hidden).toBe(true);
    flow.setSelection({ edges: ['e'] });
    expect(bar.hidden).toBe(false);
    const seen = vi.fn();
    flow.on('edgeinsert', seen);
    bar.querySelector<HTMLButtonElement>('.is-insert')?.click();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0]?.[0].edge.id).toBe('e');
    flow.setReadonly(true);
    expect(bar.hidden).toBe(true);
    flow.setReadonly(false);
    expect(bar.hidden).toBe(false);
    bar.querySelector<HTMLButtonElement>('.is-remove')?.click();
    expect(flow.getEdges()).toHaveLength(0);
    expect(bar.hidden).toBe(true);
    flow.destroy();
    expect(root.querySelector('.flowit-edge-actions')).toBeNull();
  });
});
