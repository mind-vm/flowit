// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { Flow, FlowJSON, FlowNode } from '../../types.ts';
import { history } from '../history/index.ts';
import { type SubflowError, subflows } from './index.ts';

const vp = { x: 0, y: 0, zoom: 1 };
const store = (): Record<string, FlowJSON> => ({
  A: {
    version: 1,
    viewport: vp,
    nodes: [
      { id: 'in', type: 'subflow-input', position: { x: 0, y: 0 }, data: { label: 'x' } },
      { id: 'b', type: 'subflow', position: { x: 200, y: 0 }, data: { flowId: 'B', pins: [] } },
      { id: 'out', type: 'subflow-output', position: { x: 400, y: 0 }, data: { label: 'y' } },
    ],
    edges: [],
  },
  B: {
    version: 1,
    viewport: vp,
    nodes: [{ id: 'loop', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'A' } }],
    edges: [],
  },
});

let flow: Flow | null = null;
afterEach(() => {
  flow?.destroy();
  flow = null;
  document.body.replaceChildren();
});

function setup(extra: { failSave?: boolean } = {}) {
  const docs = store();
  const saved: string[] = [];
  const errors: SubflowError[] = [];
  const hist = history();
  const sf = subflows({
    resolve: (id) => structuredClone(docs[id] as FlowJSON),
    save(id, json) {
      if (extra.failSave) throw new Error('offline');
      saved.push(id);
      docs[id] = json;
    },
    history: hist,
    fitView: false,
    onError: (e) => errors.push(e),
  });
  const el = document.createElement('div');
  document.body.append(el);
  flow = createFlow(el, {
    nodes: [
      {
        id: 's',
        type: 'subflow',
        position: { x: 0, y: 0 },
        data: { flowId: 'A', label: 'Unter A', pins: [{ id: 'gone', kind: 'target' }] },
      },
      { id: 'n', type: 'default', position: { x: -200, y: 0 }, data: { label: 'n' } },
    ],
    edges: [{ id: 'e', source: 'n', sourceHandle: 'out', target: 's', targetHandle: 'gone' }],
    plugins: [hist, sf],
  });
  const events: string[] = [];
  flow.on('subflowenter', (e) => events.push(`enter ${e.flowId} ${e.path.join('/')}`));
  flow.on('subflowleave', (e) => events.push(`leave ${e.flowId} ${e.path.join('/')}`));
  return { f: flow, sf, hist, docs, saved, errors, events, el };
}

describe('subflows', () => {
  it('rendert Subflow-Node mit Pins aus data.pins und Breadcrumb', () => {
    const { el } = setup();
    expect(
      el.querySelector('.flowit-node[data-id="s"] .flowit-handle[data-handle="gone"]'),
    ).not.toBeNull();
    const nav = el.querySelector('nav.flowit-subflows');
    expect(nav?.getAttribute('aria-label')).toBeTruthy();
    expect(nav?.querySelector('[aria-current="page"]')?.textContent).toBe('Main flow');
  });

  it('enter/leave: save, Events, Pfad, Pins und entfallene Edges', async () => {
    const { f, sf, saved, events, el } = setup();
    expect(await sf.enter('A', 'Unter A')).toBe(true);
    expect(saved).toEqual(['root']);
    expect(sf.path()).toEqual(['root', 'A']);
    expect(f.getNode('in')?.type).toBe('subflow-input');
    expect(el.querySelectorAll('.breadcrumb-item')).toHaveLength(2);
    f.updateNodeData('in', { label: 'neu' });
    expect(await sf.leave()).toBe(true);
    expect(saved).toEqual(['root', 'A']);
    expect(sf.path()).toEqual(['root']);
    const pins = ((f.getNode('s') as FlowNode).data as { pins: { id: string; label?: string }[] })
      .pins;
    expect(pins.map((p) => `${p.id}:${p.label}`)).toEqual(['in:neu', 'out:y']);
    expect(f.getEdges()).toEqual([]);
    expect(events).toEqual(['enter A root/A', 'leave A root']);
  });

  it('nodePath: IDs der Subflow-Nodes bis zur Ebene; load ueber resolve (P53)', async () => {
    const { sf } = setup();
    expect(sf.nodePath()).toEqual([]);
    expect(await sf.enter('A')).toBe(true);
    expect(sf.nodePath()).toEqual(['s']);
    expect(await sf.enter('B')).toBe(true);
    expect(sf.nodePath()).toEqual(['s', 'b']);
    expect(await sf.goTo(0)).toBe(true);
    expect(sf.nodePath()).toEqual([]);
    expect((await sf.load('B')).nodes[0]?.id).toBe('loop');
  });

  it('Zyklus wird abgelehnt', async () => {
    const { sf, errors } = setup();
    await sf.enter('A');
    await sf.enter('B');
    expect(await sf.enter('A')).toBe(false);
    expect(errors.map((e) => e.code)).toEqual(['cycle']);
    expect(sf.path()).toEqual(['root', 'A', 'B']);
  });

  it('subflowerror am Flow; Zyklus beim Anlegen wird gemeldet, nicht beim Laden einer Ebene', async () => {
    const { f, sf, errors } = setup();
    const ev: string[] = [];
    f.on('subflowerror', (e) => ev.push(`${e.code} ${e.flowId}`));
    await sf.enter('A');
    await sf.enter('B'); // B enthaelt einen Subflow-Node auf A: beim Laden kein Fehler
    expect(ev).toEqual([]);
    f.addNodes({ id: 'c', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'root' } });
    expect(ev).toEqual(['cycle root']);
    f.addNodes({ id: 'ok', type: 'subflow', position: { x: 0, y: 0 }, data: { flowId: 'C' } });
    f.updateNodeData('ok', { flowId: 'B' });
    expect(ev).toEqual(['cycle root', 'cycle B']);
    expect(await sf.enter('X')).toBe(false);
    expect(ev.at(-1)).toBe('resolve X');
    expect(errors.map((e) => e.code)).toEqual(['cycle', 'cycle', 'resolve']);
  });

  it('rootJSON: Start-Dokument auch in einer Unterebene', async () => {
    const { f, sf } = setup();
    expect(sf.rootJSON().nodes.map((n) => n.id)).toEqual(['s', 'n']);
    await sf.enter('A');
    expect(f.toJSON().nodes.map((n) => n.id)).toEqual(['in', 'b', 'out']);
    expect(sf.rootJSON().nodes.map((n) => n.id)).toEqual(['s', 'n']);
  });

  it('reset: speichert die Ebene, zurueck zur Wurzel mit neuem Dokument, subflowleave je Ebene', async () => {
    const { f, sf, saved, events, hist } = setup();
    f.updateNode('n', { position: { x: -300, y: 0 } });
    await sf.enter('A');
    await sf.enter('B');
    sf.reset({
      version: 1,
      viewport: vp,
      nodes: [{ id: 'z', type: 'default', position: { x: 0, y: 0 }, data: {} }],
      edges: [],
    });
    expect(sf.path()).toEqual(['root']);
    expect(f.getNodes().map((n) => n.id)).toEqual(['z']);
    expect(events.slice(-2)).toEqual(['leave B root/A', 'leave A root']);
    await vi.waitFor(() => expect(saved).toEqual(['root', 'A', 'B']));
    expect(hist.canUndo()).toBe(true); // Undo-Stand der Wurzel ist zurueck
  });

  it('Sprung ueber zwei Ebenen speichert Zwischenebene nur bei neuen Pins', async () => {
    const { f, sf, saved, events } = setup();
    await sf.enter('A');
    await sf.enter('B');
    f.addNodes({ id: 'o2', type: 'subflow-output', position: { x: 0, y: 99 }, data: {} });
    expect(await sf.goTo(0)).toBe(true);
    expect(saved).toEqual(['root', 'A', 'B', 'A']);
    expect(sf.path()).toEqual(['root']);
    expect(events.slice(-2)).toEqual(['leave B root/A', 'leave A root']);
  });

  it('save schlaegt fehl: Ebene bleibt, onError', async () => {
    const { sf, errors } = setup({ failSave: true });
    expect(await sf.enter('A')).toBe(false);
    expect(sf.path()).toEqual(['root']);
    expect(errors[0]?.code).toBe('save');
  });

  it('resolve schlaegt fehl: Ebene bleibt', async () => {
    const { sf, errors } = setup();
    expect(await sf.enter('X')).toBe(false);
    expect(errors[0]?.code).toBe('resolve');
  });

  it('Viewport und Undo je Ebene', async () => {
    const { f, sf, hist } = setup();
    f.updateNode('n', { position: { x: -300, y: 0 } });
    f.setViewport({ x: 10, y: 20, zoom: 1.5 });
    expect(hist.canUndo()).toBe(true);
    await sf.enter('A');
    expect(hist.canUndo()).toBe(false);
    f.setViewport({ x: 5, y: 5, zoom: 0.5 });
    await sf.leave();
    expect(f.getViewport()).toEqual({ x: 10, y: 20, zoom: 1.5 });
    expect(hist.canUndo()).toBe(true);
    hist.undo();
    expect(f.getNode('n')?.position.x).toBe(-200);
    await sf.enter('A');
    expect(f.getViewport()).toEqual({ x: 5, y: 5, zoom: 0.5 });
  });

  it('Port-Nodes: Zeile traegt den Pin-Namen, Kopf die Art (0.6.2)', async () => {
    const { f, sf, el } = setup();
    await sf.enter('A');
    const text = (id: string, sel: string) =>
      [...el.querySelectorAll(`.flowit-node[data-id="${id}"] ${sel}`)].map((e) => e.textContent);
    expect(text('in', '.flowit-bp-title')).toEqual(['Input']);
    expect(text('in', '.flowit-bp-label')).toEqual(['x']);
    expect(text('out', '.flowit-bp-label')).toEqual(['y']);
    // Ohne Namen zeigt ein Pin seinen Typ; mehrere Pins: `label` benennt die Gruppe.
    f.updateNodeData('in', { label: undefined, dataType: 'number' });
    f.updateNodeData('out', {
      label: 'Ergebnis',
      pins: [
        { id: 'sum', label: 'Summe', dataType: 'number' },
        { id: 'then', dataType: 'exec' },
      ],
    });
    await vi.waitFor(() => expect(text('in', '.flowit-bp-label')).toEqual(['number']));
    await vi.waitFor(() => expect(text('out', '.flowit-bp-title')).toEqual(['Ergebnis']));
    expect(text('out', '.flowit-bp-label')).toEqual(['Summe']);
  });

  it('refresh gleicht Pins an, Doppelklick oeffnet', async () => {
    const { f, sf } = setup();
    expect(await sf.refresh()).toBe(2);
    expect(f.getEdges()).toEqual([]);
    f.container
      .querySelector('.flowit-node[data-id="s"] .flowit-subflow-open')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await vi.waitFor(() => expect(sf.path()).toEqual(['root', 'A']));
  });
});
