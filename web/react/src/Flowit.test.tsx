import { type Flow, type HistoryPlugin, history } from '@mind-vm/flowit';
import { act, render, screen } from '@testing-library/react';
import { createContext, StrictMode, useContext } from 'react';
import { describe, expect, it } from 'vitest';
import { FlowitProvider, useFlow } from './context.tsx';
import { Flowit } from './Flowit.tsx';
import { useFlowState, useHistoryState, useSelection } from './hooks.ts';
import { reactNodeType } from './nodeType.tsx';

const Theme = createContext('none');

const card = reactNodeType<{ label: string }>(
  ({ node }) => {
    const theme = useContext(Theme);
    return (
      <span data-testid={`card-${node.id}`}>
        {node.data.label}/{theme}
      </span>
    );
  },
  { handles: [{ id: 'in', kind: 'target', side: 'left' }] },
);

function Counter() {
  const flow = useFlow();
  const n = useFlowState(flow, (f) => f.getNodes().length, -1);
  const sel = useSelection(flow);
  return (
    <output data-testid="count">
      {n}:{sel.nodes.join(',')}
    </output>
  );
}

function UndoState({ history: h }: { history: HistoryPlugin }) {
  const { canUndo } = useHistoryState(h);
  return <output data-testid="undo">{String(canUndo)}</output>;
}

describe('<Flowit>', () => {
  it('baut den Flow, teilt ihn ueber den Provider und rendert React-Nodes mit App-Kontext', async () => {
    let flow: Flow | null = null;
    render(
      <StrictMode>
        <Theme.Provider value="dark">
          <FlowitProvider>
            <Flowit
              testId="canvas"
              style={{ height: 300 }}
              options={{
                nodeTypes: { card },
                nodes: [{ id: 'a', type: 'card', position: { x: 0, y: 0 }, data: { label: 'A' } }],
              }}
              onReady={(f) => {
                flow = f;
                return undefined;
              }}
            />
            <Counter />
          </FlowitProvider>
        </Theme.Provider>
      </StrictMode>,
    );
    expect(screen.getByTestId('canvas').querySelector('.flowit')).not.toBeNull();
    expect(await screen.findByTestId('card-a')).toHaveProperty('textContent', 'A/dark');
    expect(screen.getByTestId('count').textContent).toBe('1:');

    const f = flow as unknown as Flow;
    act(() => {
      f.addNodes({ id: 'b', type: 'card', position: { x: 50, y: 0 }, data: { label: 'B' } });
      f.setSelection({ nodes: ['b'] });
    });
    expect(screen.getByTestId('count').textContent).toBe('2:b');
    expect((await screen.findByTestId('card-b')).textContent).toBe('B/dark');

    act(() => f.updateNodeData('b', { label: 'B2' }));
    expect(screen.getByTestId('card-b').textContent).toBe('B2/dark');

    act(() => f.removeNodes(['b']));
    expect(screen.queryByTestId('card-b')).toBeNull();
    // StrictMode baut einmal ab und wieder auf: genau ein Editor im Container.
    expect(screen.getByTestId('canvas').querySelectorAll('.flowit')).toHaveLength(1);
  });

  it('useHistoryState folgt dem Plugin history', () => {
    const hist = history();
    let flow: Flow | null = null;
    render(
      <>
        <Flowit
          options={{ plugins: [hist] }}
          onReady={(f) => {
            flow = f;
            return undefined;
          }}
        />
        <UndoState history={hist} />
      </>,
    );
    expect(screen.getByTestId('undo').textContent).toBe('false');
    act(() =>
      (flow as unknown as Flow).addNodes({
        id: 'x',
        type: 'default',
        position: { x: 0, y: 0 },
        data: {},
      }),
    );
    expect(screen.getByTestId('undo').textContent).toBe('true');
  });
});
