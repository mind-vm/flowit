// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../flow.ts';
import type {
  Connection,
  FlowContext,
  FlowNode,
  FlowOptions,
  HandleDef,
  NodeType,
} from '../types.ts';
import { checkConnection } from './connect.ts';

const defs: HandleDef[] = [
  { id: 'in', kind: 'target', side: 'left', maxConnections: 1 },
  { id: 'in2', kind: 'target', side: 'left' },
  { id: 'out', kind: 'source', side: 'right' },
];
const type: NodeType<unknown> = { render() {}, handles: defs };
const node = (id: string, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 't',
  position: { x: 0, y: 0 },
  data: {},
  ...extra,
});
const c = (s: string, t: string, th = 'in'): Connection => ({
  source: s,
  sourceHandle: 'out',
  target: t,
  targetHandle: th,
});

function setup(opts: FlowOptions = {}) {
  const el = document.createElement('div');
  document.body.append(el);
  let ctx: FlowContext | undefined;
  const flow = createFlow(el, {
    nodeTypes: { t: type },
    nodes: [node('a'), node('b'), node('c'), node('lock', { connectable: false })],
    plugins: [
      {
        name: 'grab',
        install: (_f, x) => {
          ctx = x;
        },
      },
    ],
    ...opts,
  });
  if (!ctx) throw new Error('kein ctx');
  // happy-dom misst keine Handles: Bounds aus den Definitionen setzen.
  for (const n of ctx.store.nodes.values()) {
    n.handles.value = defs.map((d) => ({ ...d, x: 0, y: 0, width: 0, height: 0 }));
  }
  return { flow, ctx };
}

describe('checkConnection', () => {
  it('gueltig, Self-Loop, connectable, Duplikat', () => {
    const { flow, ctx } = setup();
    expect(checkConnection(ctx, c('a', 'b')).ok).toBe(true);
    expect(checkConnection(ctx, c('a', 'a')).ok).toBe(false);
    expect(checkConnection(ctx, c('a', 'lock')).ok).toBe(false);
    flow.addEdges({ id: 'e', ...c('a', 'b') });
    expect(checkConnection(ctx, c('a', 'b')).reason).toMatch(/already exists/);
    flow.destroy();
  });

  it('Richtung: Handle mit falschem kind wird abgelehnt', () => {
    const { ctx, flow } = setup();
    expect(checkConnection(ctx, { ...c('a', 'b'), targetHandle: 'out' }).ok).toBe(false);
    flow.destroy();
  });

  it('maxConnections lehnt ab, replaceOnMax ersetzt', () => {
    const a = setup();
    a.flow.addEdges({ id: 'e', ...c('a', 'b') });
    const r = checkConnection(a.ctx, c('c', 'b'));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/At most 1/);
    expect(checkConnection(a.ctx, c('c', 'b', 'in2')).ok).toBe(true);
    a.flow.destroy();

    const b = setup({ replaceOnMax: true });
    b.flow.addEdges({ id: 'e', ...c('a', 'b') });
    expect(checkConnection(b.ctx, c('c', 'b'))).toEqual({ ok: true, replace: ['e'] });
    b.flow.destroy();
  });

  it('Validator-Kette und isValidConnection, Grund wird durchgereicht', () => {
    const { ctx, flow } = setup({ isValidConnection: (x) => x.target !== 'c' });
    ctx.connectionValidators.push(() => ({ ok: false, reason: 'Typ passt nicht' }));
    expect(checkConnection(ctx, c('a', 'b'))).toEqual({
      ok: false,
      code: 'validator',
      reason: 'Typ passt nicht',
      replace: [],
    });
    ctx.connectionValidators.length = 0;
    expect(checkConnection(ctx, c('a', 'c')).ok).toBe(false);
    ctx.connectionValidators.push(() => false);
    expect(checkConnection(ctx, c('a', 'b')).ok).toBe(false);
    flow.destroy();
  });
});
