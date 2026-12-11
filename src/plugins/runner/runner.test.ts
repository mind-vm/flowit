// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../../engine/engine.ts';
import type { RunMessage } from '../../engine/protocol.ts';
import { createFlow } from '../../flow.ts';
import type { FlowEdge, FlowNode } from '../../types.ts';
import { type FlowWithStatus, status } from '../status/index.ts';
import { subflows } from '../subflows/index.ts';
import { type RunnerOptions, type RunnerState, runner } from './index.ts';

const N = (id: string, op: string, data: Record<string, unknown> = {}): FlowNode => ({
  id,
  type: 'default',
  position: { x: 0, y: 0 },
  data: { label: id, op, ...data },
});
const E = (s: string, t: string): FlowEdge => ({
  id: `${s}-${t}`,
  source: s,
  sourceHandle: 'out',
  target: t,
  targetHandle: 'in',
});
const nodes = [N('a', 'const', { values: { value: 2 } }), N('b', 'double'), N('c', 'fail')];
const edges = [E('a', 'b'), E('b', 'c')];
let gate: (() => void) | null = null;
const engine = createEngine({
  nodeTypes: {
    const: (i) => ({ out: i.value }),
    double: (i) => ({ out: Number(i.in) * 2 }),
    wait: () =>
      new Promise((r) => {
        gate = () => r({ out: 1 });
      }),
    fail: () => {
      throw new Error('kaputt');
    },
  },
});

const make = (opts: RunnerOptions = {}, withStatus = true, n = nodes, e = edges) => {
  const host = document.createElement('div');
  document.body.append(host);
  const r = runner({ engine, ...opts });
  const flow = createFlow(host, {
    nodes: n,
    edges: e,
    plugins: withStatus ? [r, status()] : [r],
  }) as FlowWithStatus;
  const states: RunnerState[] = [];
  const msgs: RunMessage[] = [];
  const runIds: (string | undefined)[] = [];
  flow.on('runstatechange', (ev) => {
    states.push(ev.state);
    runIds.push(ev.runId);
  });
  flow.on('runmessage', (m) => msgs.push(m));
  return { flow, r, states, msgs, runIds };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('runner (local)', () => {
  it('schreibt Status, Ausgaben und Events; Ergebnis mit Fehler', async () => {
    const { flow, r, states, msgs, runIds } = make({ outputBadge: true });
    const res = await r.run();
    expect(res).toMatchObject({
      ok: false,
      error: 'failed: c',
      outputs: { a: { out: 2 }, b: { out: 4 } },
    });
    expect(flow.getStatus('a')).toMatchObject({ status: 'done', badge: '2' });
    expect(flow.getStatus('b')).toMatchObject({ status: 'done', badge: '4' });
    expect(flow.getStatus('c')).toMatchObject({ status: 'error', message: 'kaputt' });
    expect(flow.getStatus('a-b').status).toBe('done');
    expect(flow.getStatus('b-c').status).toBe('error');
    expect(states).toEqual(['running', 'idle']);
    expect(msgs[0]?.type).toBe('run.start');
    expect(r.state).toBe('idle');
    expect(r.runId).toBe(msgs[0]?.runId);
    // `running` kommt vor `run.start` (noch ohne runId), `idle` mit der ID des beendeten Laufs.
    expect(runIds).toEqual([undefined, msgs[0]?.runId]);
  });

  it('lockWhileRunning setzt readonly und stellt den vorigen Wert wieder her', async () => {
    const { flow, r } = make({ lockWhileRunning: true }, true, [N('w', 'wait')], []);
    const ro = () => flow.container.querySelector('.flowit')?.getAttribute('aria-readonly');
    expect(ro()).toBe('false');
    const p = r.run();
    expect(r.state).toBe('running');
    expect(ro()).toBe('true');
    await tick();
    gate?.();
    expect((await p).ok).toBe(true);
    expect(ro()).toBe('false');
    flow.setReadonly(true);
    const p2 = r.run();
    await tick();
    gate?.();
    await p2;
    expect(ro()).toBe('true');
  });

  it('Ebenenwechsel waehrend des Laufs: Status nur auf der Ebene des Laufs, beim Zurueckkehren wiederhergestellt', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const sub = {
      version: 1 as const,
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [N('w', 'const')], // gleiche ID wie im Hauptablauf: darf keinen Status bekommen
      edges: [],
    };
    const sf = subflows({ resolve: () => structuredClone(sub), fitView: false });
    const r = runner({ engine });
    const flow = createFlow(host, {
      nodes: [N('a', 'const', { values: { value: 1 } }), N('w', 'wait')],
      edges: [E('a', 'w')],
      plugins: [status(), sf, r],
    }) as FlowWithStatus;
    const p = r.run();
    await tick();
    expect(flow.getStatus('w').status).toBe('running');
    expect(await sf.enter('S')).toBe(true);
    expect(flow.getStatus('w').status).toBe('idle');
    gate?.();
    expect((await p).ok).toBe(true);
    expect(flow.getStatus('w').status).toBe('idle');
    expect(await sf.leave()).toBe(true);
    expect(flow.getStatus('a').status).toBe('done');
    expect(flow.getStatus('w').status).toBe('done');
    expect(flow.getStatus('a-w').status).toBe('done');
    flow.destroy();
  });

  it('stop und Einzelschritt', async () => {
    const { flow, r, states } = make(
      {},
      true,
      [N('a', 'const', { values: { value: 1 } }), N('w', 'wait')],
      [E('a', 'w')],
    );
    const p = r.step();
    expect(r.state).not.toBe('idle');
    await tick();
    expect(flow.getStatus('a').status).toBe('done');
    expect(r.state).toBe('paused');
    r.step();
    await tick();
    expect(r.state).toBe('running');
    r.stop();
    const res = await p;
    expect(res).toMatchObject({ ok: false, error: 'stopped' });
    expect(flow.getStatus('w')).toMatchObject({ status: 'skipped', message: 'stopped' });
    expect(states).toContain('paused');
    expect(r.state).toBe('idle');
  });

  it('run() im Einzelschritt laeuft frei weiter; run() waehrend eines Laufs liefert denselben Lauf', async () => {
    const { r } = make(
      {},
      true,
      [N('a', 'const', { values: { value: 1 } }), N('b', 'double')],
      [E('a', 'b')],
    );
    const p = r.step();
    const q = r.run();
    expect(q).toBe(p);
    expect((await p).ok).toBe(true);
  });

  it('klare Fehler ohne status, ohne engine, ohne Installation', () => {
    expect(() => make({}, false).r.run()).toThrow(/status/);
    expect(() => make({ engine: undefined }).r.run()).toThrow(/engine/);
    expect(() => runner().run()).toThrow(/not installed/);
    expect(runner().state).toBe('idle');
  });
});

describe('runner (Transporte mit Fakes)', () => {
  const msg = (runId: string, rest: Partial<RunMessage> & { type: string }) =>
    JSON.stringify({ runId, ...rest });

  it('sse: Nachrichten, ungueltige und fremde ignoriert, Ende schliesst', async () => {
    const inst: any[] = [];
    class FakeES {
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      closed = false;
      constructor(public url: string) {
        inst.push(this);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal('EventSource', FakeES);
    const control = vi.fn();
    const { flow, r } = make({
      transport: 'sse',
      url: (req) => `/run?n=${req.flow.nodes.length}`,
      control,
    });
    const p = r.run();
    const es = inst[0];
    expect(es.url).toBe('/run?n=3');
    const send = (d: string) => es.onmessage({ data: d });
    send(msg('r1', { type: 'run.start' }));
    send('kein json');
    send(JSON.stringify({ type: 'node.status', runId: 'r1', id: 'a', status: 'bogus' }));
    send(msg('r2', { type: 'node.status', id: 'a', status: 'error' } as any));
    send(msg('r1', { type: 'node.status', id: 'a', status: 'running', progress: 0.5 } as any));
    expect(flow.getStatus('a')).toMatchObject({ status: 'running', progress: 0.5 });
    r.step();
    r.stop();
    expect(control.mock.calls).toEqual([
      ['step', 'r1'],
      ['stop', 'r1'],
    ]);
    send(msg('r1', { type: 'run.end' }));
    expect((await p).ok).toBe(true);
    expect(es.closed).toBe(true);
  });

  it('sse: Abbruch der Verbindung und stop ohne control', async () => {
    const inst: any[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: any;
        onerror: any;
        constructor() {
          inst.push(this);
        }
        close() {}
      },
    );
    const { flow, r } = make({ transport: 'sse', url: '/x' });
    const p = r.run();
    inst[0].onmessage({ data: msg('r1', { type: 'run.start' }) });
    inst[0].onmessage({
      data: msg('r1', { type: 'node.status', id: 'b', status: 'running' } as any),
    });
    inst[0].onerror();
    expect(await p).toMatchObject({ ok: false, error: 'connection lost' });
    expect(flow.getStatus('b').status).toBe('skipped');
    const p2 = r.run();
    expect(() => r.step()).toThrow(/control/);
    r.stop();
    expect(await p2).toMatchObject({ ok: false, error: 'stopped' });
  });

  it('websocket: Anfrage nach dem Oeffnen, Befehle, Ende', async () => {
    const inst: any[] = [];
    class FakeWS {
      readyState = 0;
      sent: string[] = [];
      onopen: any;
      onmessage: any;
      onclose: any;
      constructor(public url: string) {
        inst.push(this);
      }
      send(s: string) {
        this.sent.push(s);
      }
      close() {
        this.readyState = 3;
      }
    }
    vi.stubGlobal('WebSocket', FakeWS);
    const { r } = make({ transport: 'websocket', url: 'ws://x/run' });
    const p = r.run({ a: { value: 5 } });
    const ws = inst[0];
    r.stop(); // vor dem Oeffnen: wird nachgereicht
    ws.readyState = 1;
    ws.onopen();
    const first = JSON.parse(ws.sent[0]);
    expect(first).toMatchObject({ type: 'run', step: false, inputs: { a: { value: 5 } } });
    expect(first.flow.nodes).toHaveLength(3);
    expect(JSON.parse(ws.sent[1])).toEqual({ type: 'stop' });
    ws.onmessage({ data: msg('s1', { type: 'run.start' }) });
    r.step();
    expect(JSON.parse(ws.sent[2])).toEqual({ type: 'step', runId: 's1' });
    ws.onmessage({ data: msg('s1', { type: 'run.error', message: 'stopped' } as any) });
    expect(await p).toMatchObject({ ok: false, error: 'stopped', runId: 's1' });
    ws.onclose(); // nach dem Ende: kein zweites Ergebnis
    const p2 = r.run();
    inst[1].onclose();
    expect(await p2).toMatchObject({ ok: false, error: 'connection closed' });
  });

  it('eigener Transport und destroy beendet den Lauf', async () => {
    const stop = vi.fn();
    const { flow, r } = make({
      transport: (_req, sink) => {
        sink.message({ type: 'run.start', runId: 'x' });
        return { stop, step() {}, resume() {}, close() {} };
      },
    });
    const p = r.run();
    flow.destroy();
    expect(stop).toHaveBeenCalled();
    expect(await p).toMatchObject({ ok: false, error: 'destroyed' });
  });
});
