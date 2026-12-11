// @vitest-environment happy-dom
/**
 * Endpunkt-Updates im Editor (P38, FL-61): Connect-Regeln aus `checkConnection`, `edgeupdate`-Event,
 * Undo/Redo ueber `history`, Handle-Markierung und Routing-Kontext fuer `EdgeType.path` (FL-65).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blueprint } from '../blueprint/index.ts';
import { createFlow } from '../flow.ts';
import { history } from '../plugins/history/index.ts';
import type {
  EdgeType,
  FlowContext,
  FlowEventMap,
  FlowNode,
  FlowOptions,
  HandleDef,
  NodeType,
  RoutingContext,
} from '../types.ts';

const defs: HandleDef[] = [
  { id: 'in', kind: 'target', side: 'left', maxConnections: 1 },
  { id: 'in2', kind: 'target', side: 'left' },
  { id: 'out', kind: 'source', side: 'right' },
];
const type: NodeType<unknown> = { render() {}, handles: defs };
const node = (id: string, x = 0, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 't',
  position: { x, y: 0 },
  data: {},
  ...extra,
});

let warn: ReturnType<typeof vi.spyOn>;
afterEach(() => warn?.mockRestore());

function setup(opts: FlowOptions = {}, measure = true) {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const el = document.createElement('div');
  document.body.append(el);
  let ctx: FlowContext | undefined;
  const flow = createFlow(el, {
    nodeTypes: { t: type },
    nodes: [node('a'), node('b', 300), node('c', 600), node('lock', 900, { connectable: false })],
    edges: [
      {
        id: 'e1',
        source: 'a',
        sourceHandle: 'out',
        target: 'b',
        targetHandle: 'in',
        data: { k: 1 },
      },
      { id: 'e2', source: 'a', sourceHandle: 'out', target: 'c', targetHandle: 'in' },
    ],
    ...opts,
    plugins: [
      ...(opts.plugins ?? []),
      {
        name: 'grab',
        install: (_f, x) => {
          ctx = x;
        },
      },
    ],
  });
  if (!ctx) throw new Error('kein ctx');
  // happy-dom misst keine Handles: Bounds aus den Definitionen setzen (wie connect.test.ts).
  if (measure)
    for (const n of ctx.store.nodes.values())
      n.handles.value = defs.map((d) => ({
        ...d,
        x: d.kind === 'source' ? 150 : 0,
        y: d.id === 'in2' ? 30 : 10,
        width: 0,
        height: 0,
      }));
  return { flow, ctx, el };
}

describe('flow.updateEdge mit Endpunkten', () => {
  it('haengt um, behaelt ID, data und Auswahl; edgeupdate mit patch/prev/fields', () => {
    const { flow } = setup();
    flow.setSelection({ edges: ['e1'] });
    const events: FlowEventMap['edgeupdate'][] = [];
    flow.on('edgeupdate', (e) => events.push(e));
    flow.updateEdge('e1', { target: 'c', targetHandle: 'in2' });
    expect(flow.getEdge('e1')).toEqual({
      id: 'e1',
      source: 'a',
      sourceHandle: 'out',
      target: 'c',
      targetHandle: 'in2',
      data: { k: 1 },
      selected: true,
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'e1',
      patch: { target: 'c', targetHandle: 'in2' },
      prev: { target: 'b', targetHandle: 'in' },
      fields: ['target', 'targetHandle'],
      origin: 'api',
      edge: { target: 'c', targetHandle: 'in2' },
    });
    flow.destroy();
  });

  it('lehnt ungueltige Endpunkte ab (Regeln wie beim Verbinden)', () => {
    const validator = vi.fn(() => true);
    const { flow, ctx } = setup({ isValidConnection: (c) => c.target !== 'b' || c.source !== 'c' });
    ctx.connectionValidators.push(validator);
    const before = flow.getEdges();
    const changes = vi.fn();
    flow.on('changes', changes);
    const bad: [string, Parameters<typeof flow.updateEdge>[1]][] = [
      ['Node fehlt', { target: 'zzz' }],
      ['Handle fehlt', { targetHandle: 'nope' }],
      ['Richtung', { targetHandle: 'out' }],
      ['Self-Loop', { target: 'a' }],
      ['connectable', { target: 'lock' }],
      ['Dublette von e2', { target: 'c' }],
      ['maxConnections (c.in hat e2)', { target: 'c', targetHandle: 'in' }],
      ['isValidConnection', { source: 'c' }],
    ];
    for (const [why, patch] of bad) {
      flow.updateEdge('e1', patch);
      expect(flow.getEdges(), why).toEqual(before);
    }
    expect(changes).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    // Validator-Kette laeuft mit den neuen Endpunkten.
    validator.mockReturnValueOnce(false);
    flow.updateEdge('e1', { targetHandle: 'in2' });
    expect(flow.getEdge('e1')?.targetHandle).toBe('in');
    expect(validator).toHaveBeenLastCalledWith(
      { source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in2' },
      ctx,
    );
    // Die Edge selbst zaehlt nicht: belegtes `in` (max 1) am selben Node bleibt gueltig.
    flow.updateEdge('e1', { targetHandle: 'in2' });
    flow.updateEdge('e1', { targetHandle: 'in' });
    expect(flow.getEdge('e1')?.targetHandle).toBe('in');
    expect(changes).toHaveBeenCalledTimes(2);
    flow.destroy();
  });

  it('ungemessene Nodes: Handles gelten als vorhanden, Node und Regeln werden trotzdem geprueft', () => {
    const { flow } = setup({}, false);
    flow.updateEdge('e1', { target: 'zzz' });
    flow.updateEdge('e1', { target: 'a' });
    expect(flow.getEdge('e1')?.target).toBe('b');
    flow.updateEdge('e1', { targetHandle: 'in2' });
    expect(flow.getEdge('e1')?.targetHandle).toBe('in2');
    flow.destroy();
  });

  it('Undo/Redo ueber history in einem Schritt', () => {
    const h = history();
    const { flow } = setup({ plugins: [h] });
    flow.updateEdge('e1', { source: 'c', target: 'b', targetHandle: 'in2', label: 'neu' });
    expect(flow.getEdge('e1')).toMatchObject({ source: 'c', targetHandle: 'in2', label: 'neu' });
    expect(h.undo()).toBe(true);
    expect(flow.getEdge('e1')).toEqual({
      id: 'e1',
      source: 'a',
      sourceHandle: 'out',
      target: 'b',
      targetHandle: 'in',
      data: { k: 1 },
    });
    expect(h.canUndo()).toBe(false);
    expect(h.redo()).toBe(true);
    expect(flow.getEdge('e1')).toMatchObject({ source: 'c', targetHandle: 'in2', label: 'neu' });
    flow.destroy();
  });

  it('toJSON/fromJSON nach dem Umhaengen', () => {
    const { flow } = setup();
    flow.updateEdge('e1', { target: 'c', targetHandle: 'in2' });
    const json = flow.toJSON();
    const { flow: other } = setup({ nodes: [], edges: [] });
    other.fromJSON(json);
    expect(other.toJSON()).toEqual(json);
    expect(other.getEdge('e1')).toMatchObject({ target: 'c', targetHandle: 'in2' });
    flow.destroy();
    other.destroy();
  });

  it('is-connected folgt dem Umhaengen (auch am selben Node)', () => {
    const { flow, el } = setup();
    const connected = (id: string, h: string) =>
      el
        .querySelector(`.flowit-node[data-id="${id}"] [data-handle="${h}"]`)
        ?.classList.contains('is-connected');
    expect(connected('b', 'in')).toBe(true);
    flow.updateEdge('e1', { targetHandle: 'in2' });
    expect(connected('b', 'in')).toBe(false);
    expect(connected('b', 'in2')).toBe(true);
    flow.removeEdges(['e2']);
    flow.updateEdge('e1', { target: 'c', targetHandle: 'in' });
    expect(connected('b', 'in2')).toBe(false);
    expect(connected('c', 'in')).toBe(true);
    flow.destroy();
  });
});

describe('Routing-Kontext (FL-65)', () => {
  it('EdgeType.path bekommt ctx mit obstacles und nodeRect', () => {
    let seen: RoutingContext | undefined;
    const routed: EdgeType = {
      path(p, ctx) {
        seen = ctx;
        return { d: `M${p.sourceX},${p.sourceY}L${p.targetX},${p.targetY}`, labelX: 0, labelY: 0 };
      },
    };
    const { flow, ctx } = setup({ edgeTypes: { routed }, defaultEdgeType: 'routed' });
    // happy-dom misst 0x0: Groessen setzen.
    for (const id of ['a', 'b', 'c', 'lock']) flow.updateNode(id, { width: 150, height: 40 });
    expect(ctx.store.edges.get('e1')?.path.value).not.toBeNull();
    expect(seen).toBe(ctx.routing);
    expect(ctx.routing.nodeRect('b')).toEqual({ x: 300, y: 0, width: 150, height: 40 });
    expect(ctx.routing.nodeRect('zzz')).toBeUndefined();
    const ids = ctx.routing
      .obstacles({ x: 250, y: -10, width: 400, height: 20 })
      .map((o) => o.id)
      .sort();
    expect(ids).toEqual(['b', 'c']);
    expect(ctx.routing.obstacles({ x: 290, y: -10, width: 20, height: 20 })).toEqual([
      { id: 'b', rect: { x: 300, y: 0, width: 150, height: 40 } },
    ]);
    flow.destroy();
  });

  it('bestehende Edge-Types ohne zweiten Parameter bleiben gueltig', () => {
    const plain: EdgeType = { path: () => ({ d: 'M0,0L1,1', labelX: 0, labelY: 0 }) };
    const { flow, ctx } = setup({ edgeTypes: { plain }, defaultEdgeType: 'plain' });
    expect(ctx.store.edges.get('e1')?.path.value?.d).toBe('M0,0L1,1');
    flow.destroy();
  });
});

describe('Blueprint-Pin-Typen beim Umhaengen', () => {
  it('lehnt unpassende Pin-Typen ab, passende gehen', () => {
    const pins = (id: string, kind: 'source' | 'target', dataType: string) => ({
      id,
      kind,
      side: kind === 'source' ? ('right' as const) : ('left' as const),
      dataType,
    });
    const bp = (id: string, p: ReturnType<typeof pins>[]): FlowNode => ({
      id,
      type: 'blueprint',
      position: { x: 0, y: 0 },
      data: { title: id, pins: p },
    });
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const el = document.createElement('div');
    document.body.append(el);
    const flow = createFlow(el, {
      plugins: [blueprint({ pinTypes: [{ id: 'number' }, { id: 'string' }] })],
      nodes: [
        bp('src', [pins('n', 'source', 'number')]),
        bp('dst', [pins('n', 'target', 'number'), pins('s', 'target', 'string')]),
        bp('dst2', [pins('n', 'target', 'number')]),
      ],
      edges: [{ id: 'e', source: 'src', sourceHandle: 'n', target: 'dst', targetHandle: 'n' }],
    });
    flow.updateEdge('e', { targetHandle: 's' });
    expect(flow.getEdge('e')?.targetHandle).toBe('n');
    flow.updateEdge('e', { target: 'dst2' });
    expect(flow.getEdge('e')?.target).toBe('dst2');
    flow.destroy();
  });
});
