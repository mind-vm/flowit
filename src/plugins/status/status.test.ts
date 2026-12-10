// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { FlowEventMap } from '../../types.ts';
import { validate } from '../format/validate.ts';
import { type FlowWithStatus, status } from './index.ts';
import { edgeAuto, normalize, sameEntry, validationTargets } from './model.ts';

const nodes = ['a', 'b', 'c'].map((id, i) => ({
  id,
  type: 'default',
  position: { x: i * 200, y: 0 },
  data: { label: id.toUpperCase() },
}));
const edges = [
  { id: 'ab', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
  { id: 'bc', source: 'b', sourceHandle: 'out', target: 'c', targetHandle: 'in' },
];

const make = (opts = {}) => {
  const host = document.createElement('div');
  document.body.append(host);
  const flow = createFlow(host, { nodes, edges, plugins: [status(opts)] }) as FlowWithStatus;
  const events: FlowEventMap['statuschange'][] = [];
  flow.on('statuschange', (e) => events.push(e));
  return { flow, host, events };
};

describe('Modell', () => {
  it('normalize: idle ist kein Eintrag, Fortschritt wird begrenzt', () => {
    expect(normalize('idle', { message: 'x' })).toBeNull();
    expect(normalize('running', { progress: 4 })?.progress).toBe(1);
    expect(normalize('running', { progress: -1 })?.progress).toBe(0);
    expect(normalize('done', { badge: '1,2 s', message: '' })).toEqual({
      status: 'done',
      badge: '1,2 s',
    });
  });
  it('sameEntry', () => {
    expect(sameEntry(normalize('done'), normalize('done'))).toBe(true);
    expect(sameEntry(normalize('done'), normalize('done', { badge: 'x' }))).toBe(false);
    expect(sameEntry(null, null)).toBe(true);
  });
  it('edgeAuto', () => {
    expect(edgeAuto('done', 'running')).toBe('active');
    expect(edgeAuto('running', 'running')).toBe('active');
    expect(edgeAuto('done', 'done')).toBe('done');
    expect(edgeAuto('done', 'error')).toBe('error');
    expect(edgeAuto('queued', 'running')).toBeNull();
    expect(edgeAuto('idle', 'idle')).toBeNull();
  });
});

describe('Plugin', () => {
  it('setzt Status, meldet statuschange nur bei Wechsel, ohne Changes', () => {
    const { flow, events } = make();
    const changes: unknown[] = [];
    flow.on('changes', (c) => changes.push(c));
    flow.setNodeStatus('a', 'running', { progress: 0.2 });
    flow.setNodeStatus('a', 'running', { progress: 0.5 });
    flow.setNodeStatus('a', 'done');
    expect(events).toEqual([
      { id: 'a', kind: 'node', status: 'running', prev: 'idle' },
      { id: 'a', kind: 'node', status: 'done', prev: 'running' },
    ]);
    expect(changes).toEqual([]);
    expect(JSON.stringify(flow.toJSON())).not.toContain('running');
    expect(flow.getStatus('a')).toEqual({ status: 'done' });
    expect(flow.getStatus('b')).toEqual({ status: 'idle' });
  });
  it('malt Attribut und Meldung, ignoriert unbekannte IDs', () => {
    const { flow, host } = make();
    flow.setNodeStatus('zz', 'error');
    expect(flow.getStatus('zz').status).toBe('idle');
    flow.setNodeStatus('a', 'error', { message: 'Boom' });
    const el = host.querySelector('.flowit-node[data-id="a"]') as HTMLElement;
    expect(el.getAttribute('data-flowit-status')).toBe('error');
    expect(el.querySelector('.flowit-status-msg')?.textContent).toBe('Boom');
    expect(el.getAttribute('aria-describedby')).toBe(el.querySelector('.flowit-status')?.id);
    flow.clearStatus();
    expect(el.hasAttribute('data-flowit-status')).toBe(false);
    expect(el.querySelector('.flowit-status')).toBeNull();
  });
  it('Status uebersteht fromJSON mit gleichen IDs', () => {
    const { flow, host } = make();
    flow.setNodeStatus('b', 'done', { badge: '1 s' });
    flow.setEdgeStatus('ab', 'done');
    flow.fromJSON(flow.toJSON());
    expect(flow.getStatus('b').status).toBe('done');
    expect(flow.getStatus('ab').status).toBe('done');
    expect(
      host.querySelector('.flowit-node[data-id="b"]')?.getAttribute('data-flowit-status'),
    ).toBe('done');
    expect(
      host.querySelector('.flowit-edge[data-id="ab"]')?.classList.contains('is-status-done'),
    ).toBe(true);
  });
  it('edge: Klasse folgt dem Status', () => {
    const { flow, host, events } = make();
    const q = () => host.querySelector('.flowit-edge[data-id="ab"]') as Element;
    flow.setEdgeStatus('ab', 'active');
    expect(q().classList.contains('is-status-active')).toBe(true);
    flow.setEdgeStatus('ab', null);
    expect(q().classList.contains('is-status-active')).toBe(false);
    expect(events.map((e) => [e.kind, e.status, e.prev])).toEqual([
      ['edge', 'active', 'idle'],
      ['edge', 'idle', 'active'],
    ]);
  });
  it('edgesFollowNodes setzt und raeumt automatische Edges, manuelle bleiben', () => {
    const { flow } = make({ edgesFollowNodes: true });
    flow.setNodeStatus('a', 'running');
    expect(flow.getStatus('ab').status).toBe('idle');
    flow.setNodeStatus('a', 'done');
    flow.setNodeStatus('b', 'running');
    expect(flow.getStatus('ab').status).toBe('active');
    flow.setNodeStatus('b', 'done');
    expect(flow.getStatus('ab').status).toBe('done');
    flow.setEdgeStatus('bc', 'error');
    flow.setNodeStatus('c', 'running');
    expect(flow.getStatus('bc').status).toBe('error');
    flow.clearStatus();
    expect(flow.getStatus('ab').status).toBe('idle');
  });
  it('setStatuses als Batch', () => {
    const { flow, events } = make();
    flow.setStatuses({ a: 'done', b: { status: 'error', message: 'x' } }, { ab: 'error' });
    expect(events).toHaveLength(3);
    expect(flow.getStatus('b')).toEqual({ status: 'error', message: 'x' });
  });
  it('API entfaellt nach destroy', () => {
    const { flow } = make();
    flow.destroy();
    expect((flow as unknown as Record<string, unknown>).setNodeStatus).toBeUndefined();
  });
});

describe('showValidation', () => {
  const doc = {
    nodes: [{ id: 'a', type: 'default', position: { x: 0, y: 0 }, data: {} }],
    edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'x', targetHandle: 'in' }],
  };
  it('ordnet Fehler ueber den JSON-Pointer zu', () => {
    const t = validationTargets(
      {
        errors: [
          { path: '/nodes/0/type', code: 'unknown-node-type', message: 'unbekannt' },
          { path: '/edges/0/target', code: 'edge-target-missing', message: 'Ziel fehlt' },
          { path: '/version', code: 'bad-version', message: 'v' },
        ],
      },
      doc as never,
    );
    expect(t.nodes.get('a')).toEqual({ status: 'warning', message: 'unbekannt' });
    expect(t.edges.get('e')?.status).toBe('error');
    expect(t.nodes.get('x')?.status).toBe('warning');
    expect(t.unmatched).toHaveLength(1);
  });
  it('setzt Status am Flow und ersetzt fruehere', () => {
    const { flow } = make();
    const json = flow.toJSON();
    const r1 = {
      errors: [{ path: '/nodes/1/position', code: 'node-position' as const, message: 'bad pos' }],
    };
    const out = flow.showValidation(r1, json);
    expect(out.nodes).toEqual(['b']);
    expect(flow.getStatus('b')).toEqual({ status: 'error', message: 'bad pos' });
    flow.showValidation(validate(json));
    expect(flow.getStatus('b').status).toBe('idle');
  });
});
