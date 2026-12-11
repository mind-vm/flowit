import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowNode } from '../types.ts';
import { createEngine, cycleNodes, execPins } from './engine.ts';
import type { RunMessage } from './protocol.ts';

const N = (id: string, op: string, data: Record<string, unknown> = {}): FlowNode => ({
  id,
  type: 'default',
  position: { x: 0, y: 0 },
  data: { op, ...data },
});
const E = (s: string, t: string, sh = 'out', th = 'in'): FlowEdge => ({
  id: `${s}-${t}`,
  source: s,
  sourceHandle: sh,
  target: t,
  targetHandle: th,
});
const short = (l: readonly RunMessage[]) =>
  l.map((m) =>
    m.type === 'node.status'
      ? `${m.id}:${m.status}`
      : m.type === 'edge.status'
        ? `${m.id}~${m.status}`
        : m.type === 'node.output'
          ? `${m.id}.${m.handle}=${JSON.stringify(m.value)}`
          : m.type,
  );
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Engine', () => {
  it('Fortschritt, Meldung und log', async () => {
    const logs: unknown[] = [];
    const engine = createEngine({
      nodeTypes: {
        work: (_i, ctx) => {
          ctx.progress(0.5);
          ctx.progress(7); // ausserhalb 0..1: ignoriert
          ctx.message('halb');
          ctx.log('hallo', 1);
          return 42;
        },
      },
    });
    const msgs = await engine.run(
      { nodes: [N('w', 'work')], edges: [] },
      { onLog: (id, a) => logs.push(id, ...a) },
    );
    expect(msgs.filter((m) => m.type === 'node.status' && m.status === 'running')).toEqual([
      expect.objectContaining({ status: 'running' }),
      expect.objectContaining({ progress: 0.5 }),
      expect.objectContaining({ message: 'halb' }),
    ]);
    expect(short(msgs)).toContain('w.out=42');
    expect(logs).toEqual(['w', 'hallo', 1]);
  });

  it('unbekannter Typ ist ein Node-Fehler; typeOf ist einstellbar', async () => {
    const a = await createEngine({ nodeTypes: {} }).run({ nodes: [N('x', 'nope')], edges: [] });
    expect(a.at(-2)).toMatchObject({ status: 'error', message: 'unknown node type "nope"' });
    expect(a.at(-1)).toMatchObject({ type: 'run.error', message: 'failed: x' });
    const b = await createEngine({
      nodeTypes: { default: { run: () => ({ out: 1 }) } },
      typeOf: (n) => n.type,
    }).run({ nodes: [N('x', 'egal')], edges: [] });
    expect(b.at(-1)?.type).toBe('run.end');
  });

  it('Promise-Ausgaben, Werte nur fuer definierte Handles, keine Edge zu fehlenden Nodes', async () => {
    const engine = createEngine({
      nodeTypes: { src: async () => ({ out: 1, none: undefined }), sink: () => undefined },
    });
    const msgs = await engine.run({
      nodes: [N('a', 'src'), N('b', 'sink')],
      edges: [E('a', 'b'), E('a', 'ghost')],
    });
    expect(short(msgs)).toEqual([
      'run.start',
      'a:queued',
      'a:running',
      'a.out=1',
      'a:done',
      'a-b~active',
      'b:queued',
      'b:running',
      'b:done',
      'a-b~done',
      'run.end',
    ]);
  });

  it('Einzelschritt, resume und state', async () => {
    const engine = createEngine({ nodeTypes: { c: () => 1, add: (i) => ({ out: i.in }) } });
    const run = engine.start(
      { nodes: [N('a', 'c'), N('b', 'add'), N('d', 'add')], edges: [E('a', 'b'), E('b', 'd')] },
      { step: true },
    );
    expect(run.state).toBe('paused');
    await tick();
    expect(short(run.messages)).toEqual(['run.start', 'a:queued']);
    run.step();
    await tick();
    expect(short(run.messages)).toContain('b:queued');
    expect(short(run.messages)).not.toContain('b:running');
    expect(run.state).toBe('paused');
    run.resume();
    const last = await run.done;
    expect(last.type).toBe('run.end');
    expect(run.state).toBe('done');
  });

  it('step() vor dem ersten Warten zaehlt als Guthaben', async () => {
    const engine = createEngine({ nodeTypes: { c: () => 1 } });
    const run = engine.start({ nodes: [N('a', 'c')], edges: [] }, { step: true });
    run.step();
    expect((await run.done).type).toBe('run.end');
    const free = engine.start({ nodes: [N('a', 'c')], edges: [] });
    free.step(); // schaltet in den Einzelschritt, laesst den einen wartenden Node durch
    expect((await free.done).type).toBe('run.end');
  });

  it('stop bricht das Signal ab und ignoriert spaete Ergebnisse', async () => {
    let aborted = false;
    let release: () => void = () => {};
    const engine = createEngine({
      nodeTypes: {
        slow: (_i, ctx) => {
          ctx.signal.addEventListener('abort', () => {
            aborted = true;
          });
          return new Promise((r) => {
            release = () => r({ out: 1 });
          });
        },
      },
    });
    const run = engine.start({ nodes: [N('s', 'slow')], edges: [] });
    await tick();
    run.stop();
    run.stop();
    release();
    await tick();
    expect(aborted).toBe(true);
    expect(short(run.messages)).toEqual([
      'run.start',
      's:queued',
      's:running',
      's:skipped',
      'run.error',
    ]);
    expect(run.messages.at(-1)).toMatchObject({ message: 'stopped' });
  });

  it('Controlflow: scheiternder reiner Eingang ueberspringt den Exec-Node und seine Kette', async () => {
    const pin = (id: string, kind: string, dataType: string) => ({ id, kind, dataType });
    const ex = (id: string, op: string, pins: unknown[]) => N(id, op, { pins });
    const engine = createEngine({
      nodeTypes: {
        start: () => ({}),
        bad: () => {
          throw new Error('x');
        },
        print: (i) => ({ out: i.value }),
      },
    });
    const msgs = await engine.run({
      nodes: [
        ex('st', 'start', [pin('then', 'source', 'exec')]),
        N('b', 'bad'),
        ex('p', 'print', [pin('exec', 'target', 'exec'), pin('then', 'source', 'exec')]),
        ex('q', 'print', [pin('exec', 'target', 'exec'), pin('then', 'source', 'exec')]),
      ],
      edges: [
        E('st', 'p', 'then', 'exec'),
        E('b', 'p', 'out', 'value'),
        E('p', 'q', 'then', 'exec'),
      ],
    });
    const s = short(msgs);
    expect(s).toContain('b:error');
    expect(s).toContain('p:skipped');
    expect(s).toContain('q:skipped');
    expect(s).not.toContain('p:running');
    expect(msgs.at(-1)).toMatchObject({ type: 'run.error', message: 'failed: b' });
  });

  it('leerer Flow endet sofort', async () => {
    const e = createEngine({ nodeTypes: {} });
    expect(short(await e.run({ nodes: [], edges: [] }))).toEqual(['run.start', 'run.end']);
    // Controlflow ohne Start-Node: nichts laeuft.
    const pins = [{ id: 'exec', kind: 'target', dataType: 'exec' }];
    expect(short(await e.run({ nodes: [N('p', 'print', { pins })], edges: [] }))).toEqual([
      'run.start',
      'run.end',
    ]);
  });
});

describe('Hilfsfunktionen', () => {
  it('cycleNodes findet Zyklen und Selbstschleifen, sortiert', () => {
    const nodes = ['c', 'b', 'a', 'd'].map((id) => ({ id }));
    expect(
      cycleNodes(nodes, [
        { source: 'b', target: 'a' },
        { source: 'a', target: 'b' },
        { source: 'd', target: 'd' },
        { source: 'c', target: 'a' },
      ]),
    ).toEqual(['a', 'b', 'd']);
    expect(cycleNodes(nodes, [{ source: 'a', target: 'b' }])).toEqual([]);
  });
  it('execPins liest Blueprint-Pins', () => {
    const n = N('x', 'y', {
      pins: [
        { id: 'in', kind: 'target', dataType: 'exec' },
        { id: 'v', kind: 'target', dataType: 'number' },
        { id: 'a', kind: 'source', dataType: 'exec' },
        { id: 'b', kind: 'source', dataType: 'exec' },
      ],
    });
    expect(execPins(n)).toEqual({ in: ['in'], out: ['a', 'b'] });
    expect(execPins(N('z', 'y'))).toEqual({ in: [], out: [] });
  });
});
