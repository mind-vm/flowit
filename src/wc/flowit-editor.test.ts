// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { blueprint } from '../blueprint/index.ts';
import { createEngine } from '../engine/engine.ts';
import { history } from '../plugins/history/index.ts';
import { runner } from '../plugins/runner/index.ts';
import { status } from '../plugins/status/index.ts';
import { subflows } from '../plugins/subflows/index.ts';
import type { BlueprintOptions, FlowJSON } from '../types.ts';
import { defineFlowitEditor, type FlowitEditorElement } from './flowit-editor.ts';

/** P45a: Tokens `subflows`, `runner`, `engine`, Events am Element, Blueprint-Optionen aus `data-plugin-options`. */
const made: BlueprintOptions[] = [];
defineFlowitEditor({
  blueprint: (o) => {
    made.push(o);
    return blueprint(o);
  },
  plugins: { subflows, runner, status, history, engine: createEngine as never },
});

const vp = { x: 0, y: 0, zoom: 1 };
const doc = (nodes: FlowJSON['nodes'], edges: FlowJSON['edges'] = []): FlowJSON => ({
  version: 1,
  nodes,
  edges,
  viewport: vp,
});

const mount = (attrs: Record<string, string>, json: FlowJSON, options?: object) => {
  const el = document.createElement('flowit-editor') as FlowitEditorElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  const s = document.createElement('script');
  s.type = 'application/json';
  s.textContent = JSON.stringify(json);
  el.append(s);
  if (options) {
    const o = document.createElement('script');
    o.type = 'application/json';
    o.setAttribute('data-plugin-options', '');
    o.textContent = JSON.stringify(options);
    el.append(o);
  }
  const events: string[] = [];
  for (const n of ['runstatechange', 'runmessage', 'subflowerror', 'subflowenter', 'error'])
    el.addEventListener(`flowit:${n}`, (e) => {
      const d = (e as CustomEvent).detail;
      events.push(`${n}:${d.state ?? d.type ?? d.code ?? d.flowId ?? d.message ?? ''}`);
    });
  document.body.append(el);
  return { el, events };
};

afterEach(() => {
  document.body.replaceChildren();
  made.length = 0;
});

describe('<flowit-editor> subflows', () => {
  const root = doc([
    { id: 's', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'A', label: 'A' } },
  ]);
  const A = doc([{ id: 'in', type: 'subflow-input', position: { x: 0, y: 0 }, data: {} }]);

  it('enterSubflow/leaveSubflow mit subflowResolver; value bleibt das Start-Dokument', async () => {
    const { el, events } = mount({ plugins: 'subflows history', name: 'flow' }, root, {
      subflows: { breadcrumb: 'none', rootId: 'main' },
    });
    const saved: string[] = [];
    el.subflowResolver = {
      resolve: (id) => structuredClone(id === 'A' ? A : root),
      save: (id) => void saved.push(id),
    };
    expect(el.querySelector('nav.flowit-subflows')).toBeNull();
    expect(await el.enterSubflow('A')).toBe(true);
    expect(el.subflowPath()).toEqual(['main', 'A']);
    expect(el.flow?.getNode('in')).toBeTruthy();
    expect(el.value.nodes.map((n) => n.id)).toEqual(['s']);
    const input = el.querySelector<HTMLInputElement>('input[name="flow"]');
    expect(JSON.parse(input?.value ?? '{}').nodes[0].id).toBe('s');
    expect(await el.leaveSubflow()).toBe(true);
    expect(saved).toEqual(['main', 'A']);
    // `value` setzen gilt dem Start-Dokument: in einem Unter-Flow sichern und zur Wurzel.
    expect(await el.enterSubflow('A')).toBe(true);
    const current = el.value; // wie `el.value = el.value` eines Hosts
    el.value = current;
    expect(el.subflowPath()).toEqual(['main']);
    expect(el.flow?.getNode('s')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 0));
    expect(saved).toEqual(['main', 'A', 'main', 'A']);
    expect(events).toContain('subflowenter:A');
  });

  it('ohne Resolver: subflowerror mit code resolve; Zyklus beim Anlegen', async () => {
    const { el, events } = mount({ plugins: 'subflows' }, root);
    expect(await el.enterSubflow('A')).toBe(false);
    expect(events).toContain('subflowerror:resolve');
    el.flow?.addNodes({
      id: 'c',
      type: 'subflow',
      position: { x: 0, y: 0 },
      data: { flowId: 'root' },
    });
    expect(events).toContain('subflowerror:cycle');
  });

  it('ohne Token: Methoden sind wirkungslos', async () => {
    const { el } = mount({}, root);
    expect(await el.enterSubflow('A')).toBe(false);
    expect(el.subflowPath()).toEqual([]);
    expect(el.runState).toBe('idle');
    expect(el.runOutputs).toEqual({});
    expect(el.outputsAt(['s'])).toEqual({});
    await expect(el.run()).rejects.toThrow(/runner/);
  });
});

describe('<flowit-editor> runner', () => {
  const g = doc(
    [
      { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { op: 'one' } },
      { id: 'b', type: 'default', position: { x: 200, y: 0 }, data: { op: 'twice' } },
    ],
    [{ id: 'ab', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
  );

  it('run() mit local-Engine und engineNodeTypes: Status, Events, runState; status kommt implizit', async () => {
    const { el, events } = mount({ plugins: 'runner' }, g, { runner: { lockWhileRunning: true } });
    el.engineNodeTypes = { one: () => 1, twice: ({ in: x }) => (x as number) * 2 };
    const res = await el.run();
    expect(res.ok).toBe(true);
    expect(res.outputs.b).toEqual({ out: 2 });
    expect(el.getStatus('b')?.status).toBe('done');
    expect(el.runState).toBe('idle');
    expect(events.filter((e) => e.startsWith('runstatechange'))).toEqual([
      'runstatechange:running',
      'runstatechange:idle',
    ]);
    expect(events).toContain('runmessage:run.start');
    expect(events).toContain('runmessage:run.end');
    expect(events.filter((e) => e.startsWith('error'))).toEqual([]);
  });

  it('resolve: true: runOutputs = Start-Ebene, outputsAt(path) = Ebene im Unter-Flow', async () => {
    const root = doc(
      [
        { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { op: 'one' } },
        { id: 's', type: 'subflow', position: { x: 200, y: 0 }, data: { flowId: 'A' } },
      ],
      [{ id: 'as', source: 'a', sourceHandle: 'out', target: 's', targetHandle: 'x' }],
    );
    const A = doc(
      [
        { id: 'x', type: 'subflow-input', position: { x: 0, y: 0 }, data: {} },
        { id: 'a', type: 'default', position: { x: 200, y: 0 }, data: { op: 'twice' } },
        { id: 'y', type: 'subflow-output', position: { x: 400, y: 0 }, data: {} },
      ],
      [
        { id: 'e1', source: 'x', sourceHandle: 'out', target: 'a', targetHandle: 'in' },
        { id: 'e2', source: 'a', sourceHandle: 'out', target: 'y', targetHandle: 'in' },
      ],
    );
    const { el } = mount({ plugins: 'subflows runner' }, root, { runner: { resolve: true } });
    el.subflowResolver = { resolve: () => structuredClone(A) };
    el.engineNodeTypes = { one: () => 1, twice: ({ in: x }) => (x as number) * 2 };
    expect(el.runOutputs).toEqual({});
    expect(el.outputsAt(['s'])).toEqual({});
    const res = await el.run();
    expect(res.ok).toBe(true);
    // Gleiche ID `a` auf beiden Ebenen: jede Ebene behaelt ihre Werte.
    expect(el.runOutputs.a).toEqual({ out: 1 });
    expect(el.runOutputs.s).toEqual({ y: 2 });
    expect(el.outputsAt().a).toEqual({ out: 1 });
    expect(el.outputsAt(['s']).a).toEqual({ out: 2 });
    expect(el.outputsAt(['nope'])).toEqual({});
  });

  it('unbekannter Node-Typ: Lauf endet mit Fehler', async () => {
    const { el } = mount({ plugins: 'runner status engine' }, g);
    const res = await el.run();
    expect(res.ok).toBe(false);
  });
});

describe('<flowit-editor blueprint>', () => {
  it('palette und quickAddKey aus data-plugin-options; Pin-Typen aus data-pin-types gehen vor', () => {
    const palette = [{ id: 'p', title: 'P', data: { title: 'P', pins: [] } }];
    const el = document.createElement('flowit-editor');
    el.setAttribute('blueprint', '');
    el.setAttribute('reconnect-to-empty', 'palette');
    const pt = document.createElement('script');
    pt.type = 'application/json';
    pt.setAttribute('data-pin-types', '');
    pt.textContent = '[{ "id": "number" }]';
    const o = document.createElement('script');
    o.type = 'application/json';
    o.setAttribute('data-plugin-options', '');
    o.textContent = JSON.stringify({
      blueprint: { palette, quickAddKey: 'a', pinTypes: [{ id: 'x' }] },
    });
    el.append(pt, o);
    document.body.append(el);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ palette, quickAddKey: 'a', pinTypes: [{ id: 'number' }] });
  });
});
