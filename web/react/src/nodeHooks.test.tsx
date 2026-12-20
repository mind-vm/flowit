import { type Flow, status } from '@mind-vm/flowit';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FlowitProvider } from './context.tsx';
import { reactEdgeLabel } from './edgeLabel.tsx';
import { Flowit } from './Flowit.tsx';
import {
  useEdgeId,
  useNodeConnections,
  useNodeData,
  useNodeId,
  useNodeStatus,
  useViewport,
} from './nodeHooks.ts';
import { reactNodeType } from './nodeType.tsx';

const step = reactNodeType<{ label: string }>(
  () => {
    const id = useNodeId();
    const data = useNodeData<{ label: string }>();
    const st = useNodeStatus();
    const outs = useNodeConnections(undefined, { kind: 'source' });
    const ins = useNodeConnections(undefined, { kind: 'target', handle: 'in' });
    return (
      <span data-testid={`step-${id}`}>
        {data?.label}|{st.status}|{outs.length}|{ins.length}
      </span>
    );
  },
  {
    handles: [
      { id: 'in', kind: 'target', side: 'left' },
      { id: 'out', kind: 'source', side: 'right' },
    ],
    dragHandle: '.head',
  },
);

const cond = reactEdgeLabel<{ when?: string }>(({ edge, ctx }) => {
  const id = useEdgeId();
  return (
    <b data-testid={`label-${id}`}>
      {edge.data?.when ?? '–'}
      {ctx.selected ? '*' : ''}
    </b>
  );
});

function Zoom() {
  const vp = useViewport();
  return <output data-testid="zoom">{vp.zoom}</output>;
}

const setup = () => {
  let flow: Flow | null = null;
  render(
    <FlowitProvider>
      <Flowit
        style={{ height: 300 }}
        options={{
          nodeTypes: { step },
          edgeTypes: {
            cond: { path: (p) => ({ d: '', labelX: p.sourceX, labelY: p.sourceY }), label: cond },
          },
          nodes: [
            { id: 'a', type: 'step', position: { x: 0, y: 0 }, data: { label: 'A' } },
            { id: 'b', type: 'step', position: { x: 300, y: 0 }, data: { label: 'B' } },
          ],
          edges: [
            {
              id: 'ab',
              type: 'cond',
              source: 'a',
              sourceHandle: 'out',
              target: 'b',
              targetHandle: 'in',
              data: { when: 'ok' },
            },
          ],
          plugins: [status()],
        }}
        onReady={(f) => {
          flow = f;
          return undefined;
        }}
      />
      <Zoom />
    </FlowitProvider>,
  );
  return () => flow as unknown as Flow & { setNodeStatus(id: string, s: string): void };
};

afterEach(cleanup);

describe('Node-Hooks (P74, FL-108)', () => {
  it('useNodeId, useNodeData, useNodeStatus, useNodeConnections im React-Node', async () => {
    const flow = setup();
    expect((await screen.findByTestId('step-a')).textContent).toBe('A|idle|1|0');
    expect(screen.getByTestId('step-b').textContent).toBe('B|idle|0|1');
    act(() => flow().updateNode('a', { data: { label: 'A2' } }));
    expect(screen.getByTestId('step-a').textContent).toBe('A2|idle|1|0');
    act(() => flow().setNodeStatus('a', 'running'));
    expect(screen.getByTestId('step-a').textContent).toBe('A2|running|1|0');
    act(() => flow().removeEdges(['ab']));
    expect(screen.getByTestId('step-a').textContent).toBe('A2|running|0|0');
  });

  it('reactEdgeLabel mit useEdgeId und Auswahl im Kontext; useViewport', async () => {
    const flow = setup();
    expect((await screen.findByTestId('label-ab')).textContent).toBe('ok');
    act(() => flow().setSelection({ edges: ['ab'] }));
    expect(screen.getByTestId('label-ab').textContent).toBe('ok*');
    act(() => flow().updateEdge('ab', { data: { when: 'Betrag > 100' } }));
    expect(screen.getByTestId('label-ab').textContent).toBe('Betrag > 100*');
    act(() => flow().setViewport({ x: 0, y: 0, zoom: 2 }));
    expect(screen.getByTestId('zoom').textContent).toBe('2');
  });

  it('dragHandle wird durchgereicht', () => {
    expect(step.dragHandle).toBe('.head');
  });
});
