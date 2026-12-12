import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowNode } from '../types.ts';
import { createEngine, cycleNodes, execPins, loopDeps, subflowPorts } from './engine.ts';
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

  it('ctx.warn: letzte Warnung gilt, alle an onLog; Werfen nach Warnung ist error (FL-87)', async () => {
    const logs: unknown[] = [];
    const engine = createEngine({
      nodeTypes: {
        twice: (_i, ctx) => {
          ctx.warn('eins');
          ctx.warn('zwei');
          return 1;
        },
        boom: (_i, ctx) => {
          ctx.warn('vorher');
          throw new Error('kaputt');
        },
      },
    });
    const msgs = await engine.run(
      { nodes: [N('t', 'twice'), N('b', 'boom')], edges: [] },
      { onLog: (id, a) => logs.push(id, ...a) },
    );
    const st = msgs.filter((m) => m.type === 'node.status');
    expect(st).toContainEqual(
      expect.objectContaining({ id: 't', status: 'warning', message: 'zwei' }),
    );
    expect(st).toContainEqual(
      expect.objectContaining({ id: 'b', status: 'error', message: 'kaputt' }),
    );
    expect(st.filter((m) => m.status === 'warning')).toHaveLength(1);
    expect(logs).toEqual([
      't',
      'warning',
      'eins',
      't',
      'warning',
      'zwei',
      'b',
      'warning',
      'vorher',
    ]);
    expect(msgs.at(-1)).toMatchObject({ type: 'run.error', message: 'failed: b' });
  });

  it('vorgegebene runId (Runner, P49) steht in jeder Nachricht und im Kontext', async () => {
    const seen: string[] = [];
    const engine = createEngine({
      nodeTypes: {
        c: (_i, ctx) => {
          seen.push(ctx.runId);
          return 1;
        },
      },
    });
    const run = engine.start({ nodes: [N('x', 'c')], edges: [] }, { runId: 'client-1' });
    expect(run.runId).toBe('client-1');
    await run.done;
    const msgs = await engine.run({ nodes: [N('x', 'c')], edges: [] }, { runId: 'client-2' });
    expect(msgs.length).toBeGreaterThan(2);
    expect(msgs.every((m) => m.runId === 'client-2')).toBe(true);
    expect(seen).toEqual(['client-1', 'client-2']);
    const own = await engine.run({ nodes: [N('x', 'c')], edges: [] });
    expect(own[0]?.runId).not.toMatch(/^client-/);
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
  it('execPins: Port-Nodes des Plugins subflows (Pins ohne kind, Ein-Pin-Format)', () => {
    const port = (type: string, data: Record<string, unknown>): FlowNode => ({
      id: type,
      type,
      position: { x: 0, y: 0 },
      data,
    });
    const pins = [
      { id: 'exec', dataType: 'exec' },
      { id: 'rows', dataType: 'array' },
      { id: 'then', kind: 'target', dataType: 'exec' }, // kind zaehlt am Port-Node nicht
    ];
    expect(execPins(port('subflow-input', { pins }))).toEqual({ in: [], out: ['exec', 'then'] });
    expect(execPins(port('subflow-output', { pins }))).toEqual({ in: ['exec', 'then'], out: [] });
    expect(execPins(port('subflow-input', { dataType: 'exec' }))).toEqual({ in: [], out: ['out'] });
    expect(execPins(port('subflow-output', { dataType: 'exec' }))).toEqual({ in: ['in'], out: [] });
    expect(execPins(port('subflow-input', { dataType: 'number' }))).toEqual({ in: [], out: [] });
    // Ein-Pin-Format gilt nur fuer Port-Nodes
    expect(execPins(N('z', 'y', { dataType: 'exec' }))).toEqual({ in: [], out: [] });
  });
  it('Controlflow im Unter-Flow: subflow-input startet die Exec-Kette', async () => {
    const nodes: FlowNode[] = [
      {
        id: 'in',
        type: 'subflow-input',
        position: { x: 0, y: 0 },
        data: { pins: [{ id: 'exec', dataType: 'exec' }] },
      },
      N('work', 'work', {
        pins: [
          { id: 'exec', kind: 'target', dataType: 'exec' },
          { id: 'then', kind: 'source', dataType: 'exec' },
        ],
      }),
      { id: 'out', type: 'subflow-output', position: { x: 0, y: 0 }, data: { dataType: 'exec' } },
    ];
    const engine = createEngine({
      nodeTypes: { 'subflow-input': () => ({}), work: () => ({}), 'subflow-output': () => ({}) },
    });
    const l = await engine.run({
      nodes,
      edges: [E('in', 'work', 'exec', 'exec'), E('work', 'out', 'then', 'in')],
    });
    expect(short(l).filter((s) => s.endsWith(':running'))).toEqual([
      'in:running',
      'work:running',
      'out:running',
    ]);
    expect(l.at(-1)?.type).toBe('run.end');
  });
});

describe('Schleifen (FL-88, FL-89)', () => {
  const X = (id: string, kind: 'target' | 'source') => ({ id, kind, dataType: 'exec' });
  const each = (id: string, values?: Record<string, unknown>) =>
    N(id, 'loop.for-each', {
      pins: [X('exec', 'target'), X('body', 'source'), X('done', 'source')],
      ...(values ? { values } : {}),
    });
  const whileN = (id: string, values?: Record<string, unknown>) =>
    N(id, 'loop.while', {
      pins: [X('exec', 'target'), X('body', 'source'), X('done', 'source')],
      ...(values ? { values } : {}),
    });
  const start = N('s', 'start', { pins: [X('then', 'source')] });
  const work = (id: string) => N(id, 'work', { pins: [X('exec', 'target'), X('then', 'source')] });
  let calls = 0;
  const types = {
    start: () => ({}),
    work: (i: Record<string, unknown>) => {
      calls++;
      return { out: i.value };
    },
    'loop.for-each': () => {
      throw new Error('nie aufgerufen');
    },
  };
  const final = (l: readonly RunMessage[], id: string) =>
    l.filter((m) => m.type === 'node.status' && m.id === id).at(-1);

  it('maxIterations: Default, Engine-Option und Lauf-Option; for-each prueft die Laenge vorher', async () => {
    const items = Array.from({ length: 5 }, (_, i) => i);
    const flow = {
      nodes: [start, each('l', { items }), work('w')],
      edges: [E('s', 'l', 'then', 'exec'), E('l', 'w', 'body', 'exec')],
    };
    calls = 0;
    let l = await createEngine({ nodeTypes: types }).run(flow);
    expect(calls).toBe(5);
    expect(final(l, 'l')).toMatchObject({ status: 'done' });
    calls = 0;
    l = await createEngine({ nodeTypes: types, maxIterations: 4 }).run(flow);
    expect(calls).toBe(0);
    expect(final(l, 'l')).toMatchObject({ status: 'error', message: 'max iterations' });
    expect(final(l, 'w')).toMatchObject({ status: 'skipped' });
    l = await createEngine({ nodeTypes: types, maxIterations: 4 }).run(flow, { maxIterations: 5 });
    expect(final(l, 'l')).toMatchObject({ status: 'done' });
    // ungueltige Werte: Default
    l = await createEngine({ nodeTypes: types, maxIterations: 0 }).run(flow, { maxIterations: -1 });
    expect(final(l, 'l')).toMatchObject({ status: 'done' });
  });

  it('while mit Default-Grenze: 10000 Durchlaeufe ohne Koerper, dann error', async () => {
    const l = await createEngine({ nodeTypes: types }).run({
      nodes: [start, whileN('l', { cond: true })],
      edges: [E('s', 'l', 'then', 'exec')],
    });
    expect(final(l, 'l')).toMatchObject({ status: 'error', message: 'max iterations' });
    expect(l.at(-1)).toMatchObject({ type: 'run.error', message: 'failed: l' });
  });

  it('items ist kein Array: error; der eingebaute Typ geht vor nodeTypes', async () => {
    const l = await createEngine({ nodeTypes: types }).run({
      nodes: [start, each('l', { items: 'abc' })],
      edges: [E('s', 'l', 'then', 'exec')],
    });
    expect(final(l, 'l')).toMatchObject({ status: 'error', message: 'items is not an array' });
  });

  it('Einzelschritt: jede Pruefung der Schleife ist ein Schritt, dazwischen paused', async () => {
    const run = createEngine({ nodeTypes: types }).start(
      {
        nodes: [start, each('l', { items: [1, 2, 3] }), work('w')],
        edges: [E('s', 'l', 'then', 'exec'), E('l', 'w', 'body', 'exec')],
      },
      { step: true },
    );
    let steps = 0;
    while (run.state !== 'done') {
      await tick();
      if (run.state === 'paused') {
        run.step();
        steps++;
      }
    }
    expect(steps).toBe(8); // s, dann je Element l und w, zuletzt l
    expect(short(run.messages).filter((s) => s.endsWith(':running'))).toEqual([
      's:running',
      'l:running',
      'w:running',
      'l:running',
      'w:running',
      'l:running',
      'w:running',
      'l:running',
    ]);
  });

  it('Stop waehrend eines Durchlaufs: kein weiterer Durchlauf', async () => {
    let n = 0;
    const engine = createEngine({
      nodeTypes: {
        start: () => ({}),
        slow: (_i, ctx) =>
          new Promise((_r, reject) => {
            n++;
            ctx.signal.addEventListener('abort', () => reject(new Error('abgebrochen')));
          }),
      },
    });
    const run = engine.start({
      nodes: [start, each('l', { items: [1, 2] }), N('w', 'slow', { pins: [X('exec', 'target')] })],
      edges: [E('s', 'l', 'then', 'exec'), E('l', 'w', 'body', 'exec')],
    });
    await tick();
    run.stop();
    const l = [...run.messages];
    await tick();
    expect(n).toBe(1);
    expect(final(l, 'l')).toMatchObject({ status: 'skipped', message: 'stopped' });
    expect(l.at(-1)).toMatchObject({ type: 'run.error', message: 'stopped' });
  });

  it('loopDeps: abhaengig von item, Koerper-Ausgaben und (while) allem vor cond', () => {
    const P = (id: string) => N(id, 'p');
    const nodes = [
      each('l'),
      work('w'),
      P('a'), // haengt von l.item ab
      P('b'), // haengt von w.out ab
      P('c'), // unabhaengig
      P('d'), // haengt von a ab
      whileN('wh'),
      P('e'), // vor cond
      P('f'), // haengt von e ab
    ];
    const edges = [
      E('l', 'w', 'body', 'exec'),
      E('l', 'a', 'item', 'x'),
      E('w', 'b', 'out', 'x'),
      E('c', 'd', 'out', 'y'),
      E('a', 'd', 'out', 'x'),
      E('e', 'wh', 'out', 'cond'),
      E('e', 'f', 'out', 'x'),
    ];
    expect([...loopDeps({ nodes, edges }, 'l', false)].sort()).toEqual(['a', 'b', 'd']);
    expect([...loopDeps({ nodes, edges }, 'wh', true)].sort()).toEqual(['e', 'f']);
  });
});

describe('Subflows (FL-90, FL-91)', () => {
  const S = (id: string, flowId: unknown, pins?: unknown[]): FlowNode => ({
    id,
    type: 'subflow',
    position: { x: 0, y: 0 },
    data: { flowId, ...(pins ? { pins } : {}) },
  });
  const port = (id: string, type: string, data: Record<string, unknown> = {}): FlowNode => ({
    id,
    type,
    position: { x: 0, y: 0 },
    data,
  });
  /** Unter-Flow `double`: x → mul(k=2) → y. */
  const double = {
    nodes: [
      port('x', 'subflow-input', { dataType: 'number' }),
      N('dbl', 'mul', { values: { k: 2 } }),
      port('y', 'subflow-output', { dataType: 'number' }),
    ],
    edges: [E('x', 'dbl'), E('dbl', 'y')],
  };
  const types = {
    mul: (i: Record<string, unknown>) => ({
      out: Object.values(i).reduce((a: number, v) => a * Number(v), 1),
    }),
    num: (i: Record<string, unknown>) => ({ out: i.value }),
    subflow: () => ({ y: 'host' }),
    block: (_i: Record<string, unknown>, ctx: { signal: AbortSignal }) =>
      new Promise((_r, reject) =>
        ctx.signal.addEventListener('abort', () => reject(new Error('x'))),
      ),
  };
  const root = {
    nodes: [N('a', 'num', { values: { value: 5 } }), S('s', 'double'), N('z', 'mul')],
    edges: [E('a', 's', 'out', 'x'), E('s', 'z', 'y', 'in')],
  };

  it('ohne resolve ist subflow ein gewoehnlicher Node-Typ; mit resolve fuehrt die Engine ihn aus', async () => {
    const plain = await createEngine({ nodeTypes: types }).run(root);
    expect(short(plain)).toContain('s.y="host"');
    const calls: string[] = [];
    const msgs = await createEngine({
      nodeTypes: types,
      resolve: (id) => {
        calls.push(id);
        return double;
      },
    }).run(root);
    expect(calls).toEqual(['double']);
    expect(short(msgs)).toContain('s.y=10');
    expect(short(msgs)).toContain('z.out=10');
    expect(msgs.at(-1)).toEqual({ type: 'run.end', runId: expect.any(String) });
    // Wurzel ohne path, innere Ebene mit path; run.* nie
    for (const m of msgs) {
      const inner = 'id' in m && ['x', 'dbl', 'y', 'x-dbl', 'dbl-y'].includes(m.id);
      expect('path' in m ? m.path : undefined).toEqual(inner ? ['s'] : undefined);
    }
  });

  it('resolve je Lauf (P53, Plugin runner) hat Vorrang vor der Engine-Option', async () => {
    const e = createEngine({ nodeTypes: types });
    expect(short(await e.run(root, { resolve: () => double }))).toContain('s.y=10');
    expect(short(await e.run(root))).toContain('s.y="host"');
    const other = createEngine({
      nodeTypes: types,
      resolve: () => Promise.reject(new Error('alt')),
    });
    expect(short(await other.run(root, { resolve: () => double }))).toContain('s.y=10');
  });

  it('Lauf-Eingaben gelten nur auf der Wurzel; Eingaenge des Subflow-Nodes auch aus inputs', async () => {
    const msgs = await createEngine({ nodeTypes: types, resolve: () => double }).run(
      { nodes: [S('s', 'double')], edges: [] },
      { inputs: { s: { x: 3 }, dbl: { k: 100 } } },
    );
    expect(short(msgs)).toContain('s.y=6');
  });

  it('Fehler beim Aufloesen: missing flowId, resolve: <Meldung>, invalid flow', async () => {
    const engine = createEngine({
      nodeTypes: types,
      resolve: async (id) => {
        if (id === 'bad') return { nodes: 1 } as never;
        throw new Error(`no ${id}`);
      },
    });
    const msgs = await engine.run({
      nodes: [S('a', ''), S('b', 'gone'), S('c', 'bad')],
      edges: [],
    });
    const err = (id: string) =>
      msgs.find((m) => m.type === 'node.status' && m.id === id && m.status === 'error');
    expect(err('a')).toMatchObject({ message: 'missing flowId' });
    expect(err('b')).toMatchObject({ message: 'resolve: no gone' });
    expect(err('c')).toMatchObject({ message: 'resolve: invalid flow' });
    expect(msgs.at(-1)).toMatchObject({ type: 'run.error', message: 'failed: a, b, c' });
  });

  it('Zyklus im Unter-Flow: innere Nodes error cycle, Subflow-Node subflow: <ids>', async () => {
    const cyc = { nodes: [N('p', 'num'), N('q', 'num')], edges: [E('p', 'q'), E('q', 'p')] };
    const msgs = await createEngine({ nodeTypes: types, resolve: () => cyc }).run({
      nodes: [S('s', 'cyc')],
      edges: [],
    });
    expect(msgs).toContainEqual(
      expect.objectContaining({ id: 'p', status: 'error', message: 'cycle', path: ['s'] }),
    );
    expect(msgs).toContainEqual(
      expect.objectContaining({ id: 's', status: 'error', message: 'subflow: p, q' }),
    );
  });

  it('maxDepth: Engine-Option und Lauf-Option', async () => {
    const self = { nodes: [S('r', 'self')], edges: [] };
    // self enthaelt sich selbst: Die Wurzel hat keine Flow-ID, also oeffnet r einmal und scheitert auf Ebene 1
    const loop = await createEngine({ nodeTypes: types, resolve: () => self }).run(self);
    expect(loop).toContainEqual(
      expect.objectContaining({ id: 'r', status: 'error', message: 'cycle', path: ['r'] }),
    );
    const chain = (n: number) => ({ nodes: [S('r', `f${n + 1}`)], edges: [] });
    const resolve = (id: string) => chain(Number(id.slice(1)));
    const depthOf = (msgs: RunMessage[]) =>
      (
        msgs.find((m) => m.type === 'node.status' && m.message === 'max depth') as {
          path?: string[];
        }
      ).path?.length;
    expect(depthOf(await createEngine({ nodeTypes: types, resolve }).run(chain(0)))).toBe(16);
    expect(
      depthOf(await createEngine({ nodeTypes: types, resolve, maxDepth: 3 }).run(chain(0))),
    ).toBe(3);
    expect(
      depthOf(
        await createEngine({ nodeTypes: types, resolve, maxDepth: 3 }).run(chain(0), {
          maxDepth: 1,
        }),
      ),
    ).toBe(1);
  });

  it('Einzelschritt: paused, waehrend der Subflow-Node running ist und ein innerer Node wartet', async () => {
    const run = createEngine({ nodeTypes: types, resolve: async () => double }).start(root, {
      step: true,
    });
    const seen: string[] = [];
    while (run.state !== 'done') {
      await tick();
      if (run.state !== 'paused') continue;
      const st = new Map<string, string>();
      for (const m of run.messages)
        if (m.type === 'node.status')
          st.set(`${'path' in m && m.path ? `${m.path.join('/')}/` : ''}${m.id}`, m.status);
      seen.push(
        [...st]
          .filter(([, s]) => s === 'running')
          .map(([k]) => k)
          .join(','),
      );
      run.step();
    }
    // a, s, x, dbl, y, z: sechs Schritte; waehrend der inneren Ebene ist nur s running
    expect(seen).toEqual(['', '', 's', 's', 's', '']);
  });

  it('Stop waehrend des Aufloesens: Subflow-Node skipped stopped, keine innere Ebene', async () => {
    let release: (f: typeof double) => void = () => {};
    const run = createEngine({
      nodeTypes: types,
      resolve: () => new Promise((r) => (release = r)),
    }).start(root);
    await tick();
    run.stop();
    release(double);
    await tick();
    expect(short(run.messages)).toContain('s:skipped');
    expect(run.messages.some((m) => 'path' in m && m.path)).toBe(false);
    expect(run.messages.at(-1)).toMatchObject({ type: 'run.error', message: 'stopped' });
  });

  it('subflowPorts wie portsOf im Plugin subflows', () => {
    expect(subflowPorts(port('a', 'subflow-input', { dataType: 'exec' }))).toEqual([
      { inner: 'out', outer: 'a', exec: true },
    ]);
    expect(subflowPorts(port('b', 'subflow-output'))).toEqual([
      { inner: 'in', outer: 'b', exec: false },
    ]);
    expect(
      subflowPorts(
        port('c', 'subflow-input', { pins: [{ id: 'run', dataType: 'exec' }, { id: 'v' }, 3] }),
      ),
    ).toEqual([
      { inner: 'run', outer: 'run', exec: true },
      { inner: 'v', outer: 'v', exec: false },
    ]);
  });
});
