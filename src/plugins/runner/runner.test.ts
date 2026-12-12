// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../../engine/engine.ts';
import type { RunMessage } from '../../engine/protocol.ts';
import { createFlow } from '../../flow.ts';
import type { FlowEdge, FlowNode } from '../../types.ts';
import { type FlowWithStatus, status } from '../status/index.ts';
import { subflows } from '../subflows/index.ts';
import { controlUrlOf, type RunnerOptions, type RunnerState, runner } from './index.ts';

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
    warn: (i, ctx) => {
      ctx.warn('gekappt');
      return { out: i.in };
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
    // Die Lauf-ID vergibt der Runner (P49): `running` traegt sie schon vor `run.start`, die Engine uebernimmt sie.
    expect(runIds).toEqual([msgs[0]?.runId, msgs[0]?.runId]);
    expect(msgs.every((m) => m.runId === r.runId)).toBe(true);
  });

  it('warning aus ctx.warn: Status mit Meldung und Badge, Lauf ok (FL-87)', async () => {
    const { flow, r } = make(
      { outputBadge: true },
      true,
      [nodes[0] as FlowNode, N('w', 'warn')],
      [E('a', 'w')],
    );
    const res = await r.run();
    expect(res).toMatchObject({ ok: true, outputs: { w: { out: 2 } } });
    expect(flow.getStatus('w')).toMatchObject({
      status: 'warning',
      message: 'gekappt',
      badge: '2',
    });
    expect(flow.getStatus('a-w').status).toBe('done');
  });

  it('vergibt je Lauf eine neue Lauf-ID, auch ohne crypto.randomUUID', async () => {
    const { r, runIds } = make();
    await r.run();
    const first = r.runId;
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    vi.stubGlobal('crypto', {});
    await r.run();
    expect(r.runId).toMatch(/^run-[0-9a-z]+-[0-9a-z]+$/);
    expect(r.runId).not.toBe(first);
    expect(runIds[2]).toBe(r.runId);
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
    expect(es.url).toBe(`/run?n=3&runId=${r.runId}`);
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

  it('sse: Einzelschritt vor run.start mit der Lauf-ID des Clients, runId in der URL', async () => {
    const inst: any[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: any;
        onerror: any;
        constructor(public url: string) {
          inst.push(this);
        }
        close() {}
      },
    );
    const control = vi.fn();
    const { r } = make({ transport: 'sse', url: '/s?runId=fix', control });
    const p = r.step();
    const id = r.runId as string;
    expect(id).toBeTruthy();
    expect(control.mock.calls).toEqual([['step', id]]);
    expect(inst[0].url).toBe('/s?runId=fix'); // vorhandene runId bleibt
    inst[0].onmessage({ data: msg(id, { type: 'run.start' }) });
    inst[0].onmessage({ data: msg(id, { type: 'run.end' }) });
    expect(await p).toMatchObject({ ok: true, runId: id });
  });

  it('sse mit startUrl: POST legt den Lauf an, danach der Strom mit runId', async () => {
    const inst: any[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: any;
        onerror: any;
        constructor(public url: string) {
          inst.push(this);
        }
        close() {}
      },
    );
    let answer: (r: { ok: boolean; status: number }) => void = () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<{ ok: boolean; status: number }>((res) => {
          answer = res;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const control = vi.fn();
    const { r } = make({
      transport: 'sse',
      startUrl: '/runs/',
      url: '/runs/stream',
      control,
    });
    const p = r.step({ a: { value: 1 } });
    const id = r.runId as string;
    expect(control.mock.calls).toEqual([['step', id]]); // vor dem POST-Ende, mit gueltiger ID
    expect(inst).toHaveLength(0);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/runs/');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ runId: id, step: true, inputs: { a: { value: 1 } } });
    expect(body.flow.nodes).toHaveLength(3);
    answer({ ok: true, status: 201 });
    await tick();
    expect(inst[0].url).toBe(`/runs/stream?runId=${id}`);
    inst[0].onmessage({ data: msg(id, { type: 'run.start' }) });
    inst[0].onmessage({ data: msg(id, { type: 'run.end' }) });
    expect(await p).toMatchObject({ ok: true, runId: id });

    // Abgelehnt (z. B. 409): Lauf endet, kein Strom.
    const p2 = r.run();
    answer({ ok: false, status: 409 });
    expect(await p2).toMatchObject({ ok: false, error: 'start failed: HTTP 409' });
    expect(inst).toHaveLength(1);

    // Server nicht erreichbar.
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')));
    expect(await r.run()).toMatchObject({ ok: false, error: 'connection lost' });

    // Stop vor der Antwort ohne control: lokal beendet, danach kein Strom.
    const { r: r2 } = make({ transport: 'sse', startUrl: () => '/runs/', url: '/runs/stream' });
    const p3 = r2.run();
    r2.stop();
    expect(await p3).toMatchObject({ ok: false, error: 'stopped' });
    answer({ ok: true, status: 201 });
    await tick();
    expect(inst).toHaveLength(1);
  });

  it('controlUrlOf: Platzhalter URL-kodiert, Funktion roh', () => {
    expect(controlUrlOf('/runs/{runId}/{cmd}', 'step', 'a/b c?')).toBe('/runs/a%2Fb%20c%3F/step');
    expect(controlUrlOf('/c?id={runId}&do={cmd}&again={runId}', 'resume', 'x&y')).toBe(
      '/c?id=x%26y&do=resume&again=x%26y',
    );
    expect(controlUrlOf('/fest', 'stop', 'r1')).toBe('/fest');
    expect(controlUrlOf((c, id) => `/f/${id}/${c}`, 'stop', 'a/b')).toBe('/f/a/b/stop');
  });

  it('sse mit controlUrl: step/resume/stop per POST, control hat Vorrang', async () => {
    const inst: any[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: any;
        onerror: any;
        closed = false;
        constructor(public url: string) {
          inst.push(this);
        }
        close() {
          this.closed = true;
        }
      },
    );
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { r } = make({
      transport: 'sse',
      url: '/runs/stream',
      controlUrl: '/runs/{runId}/{cmd}',
    });
    const p = r.step();
    const id = r.runId as string;
    r.step();
    r.run(); // frei weiter: resume
    r.stop();
    expect(fetchMock.mock.calls).toEqual(
      ['step', 'step', 'resume', 'stop'].map((c) => [`/runs/${id}/${c}`, { method: 'POST' }]),
    );
    await tick();
    expect(inst[0].closed).toBe(false); // 2xx: Lauf laeuft weiter, das Ende meldet der Server
    inst[0].onmessage({ data: msg(id, { type: 'run.start' }) });
    inst[0].onmessage({ data: msg(id, { type: 'run.error', message: 'stopped' } as any) });
    expect(await p).toMatchObject({ ok: false, error: 'stopped' });

    // control und controlUrl: nur control.
    fetchMock.mockClear();
    const control = vi.fn();
    const { r: r2 } = make({ transport: 'sse', url: '/x', control, controlUrl: '/c/{cmd}' });
    r2.step();
    r2.stop();
    expect(control.mock.calls).toEqual([
      ['step', r2.runId],
      ['stop', r2.runId],
    ]);
    expect(fetchMock).not.toHaveBeenCalled();

    // Funktion: bekommt Befehl und Lauf-ID.
    const { r: r3 } = make({
      transport: 'sse',
      url: '/x',
      controlUrl: (c, rid) => `/fn/${rid}?do=${c}`,
    });
    r3.step();
    expect(fetchMock).toHaveBeenLastCalledWith(`/fn/${r3.runId}?do=step`, { method: 'POST' });
  });

  it('sse mit controlUrl: fehlgeschlagener Befehl beendet den Lauf', async () => {
    const inst: any[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: any;
        onerror: any;
        closed = false;
        constructor() {
          inst.push(this);
        }
        close() {
          this.closed = true;
        }
      },
    );
    const fetchMock = vi.fn(() => Promise.resolve({ ok: false, status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    const { flow, r } = make({ transport: 'sse', url: '/x', controlUrl: '/c/{runId}/{cmd}' });
    const p = r.step();
    inst[0].onmessage({ data: msg(r.runId as string, { type: 'run.start' }) });
    inst[0].onmessage({
      data: msg(r.runId as string, { type: 'node.status', id: 'a', status: 'running' } as any),
    });
    expect(await p).toMatchObject({ ok: false, error: 'control failed: HTTP 404' });
    expect(inst[0].closed).toBe(true);
    expect(flow.getStatus('a').status).toBe('skipped');
    expect(r.state).toBe('idle');

    // Netzfehler: der Lauf endet mit `connection lost`.
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')));
    const p3 = r.run();
    r.step();
    expect(await p3).toMatchObject({ ok: false, error: 'connection lost' });

    // stop schlaegt fehl: lokal beendet wie ohne Rueckkanal.
    fetchMock.mockImplementationOnce(() => Promise.resolve({ ok: false, status: 500 }));
    const p4 = r.run();
    r.stop();
    expect(await p4).toMatchObject({ ok: false, error: 'stopped' });
    expect(inst.at(-1).closed).toBe(true);
  });

  it('Server mit eigener Lauf-ID: die erste Nachricht gilt, Steuerung nutzt sie', async () => {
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
    const control = vi.fn();
    const { r } = make({ transport: 'sse', url: '/x', control });
    const p = r.run();
    inst[0].onmessage({ data: msg('srv', { type: 'run.start' }) });
    expect(r.runId).toBe('srv');
    r.stop();
    expect(control).toHaveBeenLastCalledWith('stop', 'srv');
    inst[0].onmessage({ data: msg('srv', { type: 'run.error', message: 'stopped' } as any) });
    expect(await p).toMatchObject({ ok: false, runId: 'srv' });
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
    const id = r.runId;
    r.stop(); // vor dem Oeffnen: wird nachgereicht, schon mit der Lauf-ID des Clients
    ws.readyState = 1;
    ws.onopen();
    const first = JSON.parse(ws.sent[0]);
    expect(first).toMatchObject({
      type: 'run',
      runId: id,
      step: false,
      inputs: { a: { value: 5 } },
    });
    expect(first.flow.nodes).toHaveLength(3);
    expect(JSON.parse(ws.sent[1])).toEqual({ type: 'stop', runId: id });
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

/**
 * P53 (FL-91): Ebenen mit `path`. Wurzel `a` (const 3) -> Subflow-Node `s` -> `b` (double); Unter-Flow `inner`:
 * `in` -> `a` (warn) -> `b` (double) -> `out`. Gleiche IDs auf beiden Ebenen (`a`, `b`, Edge `a-b`).
 */
describe('runner (Ebenen, P53)', () => {
  const EI = (id: string, s: string, t: string): FlowEdge => ({ ...E(s, t), id });
  const inner = {
    version: 1 as const,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      { id: 'in', type: 'subflow-input', position: { x: 0, y: 0 }, data: {} },
      N('a', 'warn'),
      N('b', 'double'),
      { id: 'out', type: 'subflow-output', position: { x: 0, y: 0 }, data: {} },
    ] as FlowNode[],
    edges: [EI('in-a', 'in', 'a'), EI('a-b', 'a', 'b'), EI('b-out', 'b', 'out')],
  };
  const rootNodes: FlowNode[] = [
    N('a', 'const', { values: { value: 3 } }),
    { id: 's', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'inner' } },
    N('b', 'double'),
  ];
  const rootEdges = [EI('a-s', 'a', 's'), { ...EI('a-b', 's', 'b'), sourceHandle: 'out' }];
  rootEdges[0] = { ...rootEdges[0], targetHandle: 'in' } as FlowEdge;
  const resolve = () => structuredClone(inner);

  const mount = (opts: RunnerOptions) => {
    const host = document.createElement('div');
    document.body.append(host);
    const sf = subflows({ resolve, fitView: false });
    const r = runner({ engine, ...opts });
    const flow = createFlow(host, {
      nodes: rootNodes,
      edges: rootEdges,
      plugins: [status(), sf, r],
    }) as FlowWithStatus;
    const states: RunnerState[] = [];
    flow.on('runstatechange', (ev) => states.push(ev.state));
    return { flow, r, sf, states };
  };

  it('local mit resolve: Status je Ebene, outputs nur Wurzel, Reinklicken zeigt die innere Ebene', async () => {
    const { flow, r, sf } = mount({ resolve, outputBadge: true });
    const res = await r.run();
    expect(res.ok).toBe(true);
    // Befund 1: innere Nachrichten faerben die Wurzel nicht ein
    expect(flow.getStatus('a').status).toBe('done');
    expect(flow.getStatus('s').status).toBe('done');
    expect(flow.getStatus('b')).toMatchObject({ status: 'done', badge: '12' });
    expect(flow.getStatus('a-b').status).toBe('done');
    expect(flow.getStatus('in').status).toBe('idle');
    // Befund 2: outputs nur Wurzel, innere ueber outputsAt
    expect(Object.keys(res.outputs).sort()).toEqual(['a', 'b', 's']);
    expect(res.outputs).toEqual({ a: { out: 3 }, s: { out: 6 }, b: { out: 12 } });
    expect(r.outputs).toBe(res.outputs);
    expect(r.outputsAt(['s'])).toMatchObject({ a: { out: 3 }, b: { out: 6 } });
    expect(r.outputsAt(['x'])).toEqual({});
    // Reinklicken: Status der inneren Ebene (Nodes, Edges, Badges)
    expect(await sf.enter('inner')).toBe(true);
    expect(sf.nodePath()).toEqual(['s']);
    expect(flow.getStatus('a')).toMatchObject({ status: 'warning', message: 'gekappt' });
    expect(flow.getStatus('b')).toMatchObject({ status: 'done', badge: '6' });
    expect(flow.getStatus('in').status).toBe('done');
    expect(flow.getStatus('a-b').status).toBe('done');
    expect(await sf.leave()).toBe(true);
    expect(flow.getStatus('a').status).toBe('done');
    expect(flow.getStatus('b').badge).toBe('12');
    flow.destroy();
  });

  it('Lauf in der offenen Unter-Ebene gestartet: Status dort, Wurzel ohne Status', async () => {
    const { flow, r, sf } = mount({ resolve });
    expect(await sf.enter('inner')).toBe(true);
    // Auf der Start-Ebene sind die Ports keine eingebauten Nodes (Engine): `in` endet mit error.
    const res = await r.run();
    expect(res.ok).toBe(false);
    expect(flow.getStatus('in').status).toBe('error');
    expect(flow.getStatus('a').status).toBe('skipped');
    expect(await sf.leave()).toBe(true);
    expect(flow.getStatus('a').status).toBe('idle');
    flow.destroy();
  });

  it('Befund 3: Einzelschritt ueber Ebenen haengt nicht (paused, waehrend der Subflow-Node laeuft)', async () => {
    const { flow, r, sf } = mount({ resolve });
    const p = r.step();
    let steps = 1;
    const seen: string[] = [];
    for (let i = 0; i < 50 && r.state !== 'idle'; i++) {
      await tick();
      if (r.state !== 'paused') continue;
      seen.push(`${flow.getStatus('s').status}`);
      r.step();
      steps++;
    }
    const res = await p;
    expect(res.ok).toBe(true);
    // Start + je Node ein Schritt: a, s, in, a, b, out, b
    expect(steps).toBe(7);
    expect(seen.filter((s) => s === 'running').length).toBeGreaterThanOrEqual(3);
    expect(sf.nodePath()).toEqual([]);
    flow.destroy();
  });

  it('Einzelschritt im Unter-Flow sichtbar, Wechsel der Ebene waehrend des Laufs', async () => {
    const { flow, r, sf } = mount({ resolve });
    void r.step();
    // bis der innere Node `a` wartet
    for (let i = 0; i < 20; i++) {
      await tick();
      if (r.state === 'paused' && r.outputsAt(['s']).in) break;
      if (r.state === 'paused') r.step();
    }
    expect(r.state).toBe('paused');
    expect(flow.getStatus('s').status).toBe('running');
    expect(flow.getStatus('a').status).toBe('done');
    expect(await sf.enter('inner')).toBe(true);
    expect(flow.getStatus('in').status).toBe('done');
    expect(flow.getStatus('a').status).toBe('queued');
    r.step();
    await tick();
    expect(flow.getStatus('a').status).toBe('warning');
    expect(await sf.leave()).toBe(true);
    expect(flow.getStatus('a').status).toBe('done');
    expect(flow.getStatus('s').status).toBe('running');
    expect((await r.run()).ok).toBe(true);
    flow.destroy();
  });

  it('Transport-Nachrichten mit path (sse/websocket/eigen): Zuordnung und paused wie in der Engine', async () => {
    let sink: RunSinkLike | null = null;
    const step = vi.fn();
    const { flow, r, states } = mount({
      transport: (_req, s) => {
        sink = s;
        return { stop() {}, step, resume() {}, close() {} };
      },
    });
    const p = r.step();
    const send = (m: Record<string, unknown>) =>
      (sink as unknown as RunSinkLike).message({ runId: 'srv', ...m });
    send({ type: 'run.start' });
    send({ type: 'node.status', id: 's', status: 'running' });
    expect(r.state).toBe('running');
    send({ type: 'node.status', id: 'in', status: 'queued', path: ['s'] });
    expect(r.state).toBe('paused');
    send({ type: 'node.status', id: 'a', status: 'running', path: ['s'] });
    expect(r.state).toBe('running');
    send({ type: 'node.output', id: 'a', handle: 'out', value: 9, path: ['s'] });
    send({ type: 'node.status', id: 'a', status: 'error', message: 'innen', path: ['s'] });
    send({ type: 'edge.status', id: 'a-b', status: 'error', path: ['s'] });
    expect(r.state).toBe('paused');
    expect(flow.getStatus('a').status).toBe('idle');
    expect(flow.getStatus('a-b').status).toBe('idle');
    send({ type: 'node.status', id: 's', status: 'error', message: 'subflow: a' });
    send({ type: 'run.error', message: 'failed: s' });
    const res = await p;
    expect(res.outputs).toEqual({});
    expect(r.outputsAt(['s'])).toEqual({ a: { out: 9 } });
    expect(states).toEqual(['paused', 'running', 'paused', 'running', 'paused', 'idle']);
    flow.destroy();
  });

  it('Server-Transport mit resolve: Unter-Flows als flow.flows, Befehle bis dahin gemerkt', async () => {
    const nested = {
      ...structuredClone(inner),
      nodes: [
        ...structuredClone(inner.nodes),
        { id: 'deep', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'deep' } },
        { id: 'gone', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'gone' } },
      ],
    };
    const docs: Record<string, unknown> = { inner: nested, deep: structuredClone(inner) };
    const calls: string[] = [];
    let req = null as { flow: { flows?: Record<string, unknown> } } | null;
    const step = vi.fn();
    const { flow, r } = mount({
      resolve: async (id) => {
        calls.push(id);
        if (!docs[id]) throw new Error('unbekannt');
        return structuredClone(docs[id]) as typeof inner;
      },
      transport: (q) => {
        req = q as never;
        return { stop() {}, step, resume() {}, close() {} };
      },
    });
    void r.step();
    expect(req).toBeNull();
    expect(r.state).toBe('paused');
    await tick();
    expect(Object.keys(req?.flow.flows ?? {}).sort()).toEqual(['deep', 'inner']);
    expect(calls.sort()).toEqual(['deep', 'gone', 'inner']);
    expect(step).toHaveBeenCalledTimes(1);
    // Stop waehrend des Ladens beendet sofort, ohne Verbindung
    req = null;
    r.stop();
    flow.destroy();
  });

  it('Stop waehrend die Unter-Flows laden; resolve: true nutzt das Plugin subflows', async () => {
    let connected = false;
    const { flow, r } = mount({
      resolve: () => new Promise(() => {}),
      transport: () => {
        connected = true;
        return { stop() {}, step() {}, resume() {}, close() {} };
      },
    });
    const p = r.run();
    r.stop();
    expect(await p).toMatchObject({ ok: false, error: 'stopped' });
    expect(connected).toBe(false);
    flow.destroy();

    const viaPlugin = mount({ resolve: true });
    expect((await viaPlugin.r.run()).outputs.b).toEqual({ out: 12 });
    viaPlugin.flow.destroy();
    expect(() => make({ resolve: true }).r.run()).toThrow(/subflows/);
  });
});

type RunSinkLike = { message(m: unknown): void; fail(reason: string): void };
