// @vitest-environment happy-dom
/**
 * Reconnect (P39, FL-62): Sitzung (`beginReconnect`), Ergebnisse, Kandidatenwahl und Tastatur.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlow } from '../flow.ts';
import { history } from '../plugins/history/index.ts';
import type {
  ChangeSet,
  FlowContext,
  FlowNode,
  FlowOptions,
  HandleDef,
  NodeType,
} from '../types.ts';
import { beginReconnect, fixedEnd, handlePoints, reconnectCandidates } from './reconnect.ts';

const defs: HandleDef[] = [
  { id: 'in', kind: 'target', side: 'left', maxConnections: 1 },
  { id: 'in2', kind: 'target', side: 'left' },
  { id: 'out', kind: 'source', side: 'right' },
];
const type: NodeType<unknown> = { render() {}, handles: defs };
const node = (id: string, x: number, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 't',
  position: { x, y: 0 },
  data: { label: id.toUpperCase() },
  ...extra,
});

let warn: ReturnType<typeof vi.spyOn> | undefined;
afterEach(() => warn?.mockRestore());

function setup(opts: FlowOptions = {}) {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const el = document.createElement('div');
  document.body.append(el);
  let ctx: FlowContext | undefined;
  const flow = createFlow(el, {
    nodeTypes: { t: type },
    nodes: [
      node('a', 0),
      node('b', 300),
      node('c', 600),
      node('lock', 900, { connectable: false }),
    ],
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
  // happy-dom misst keine Handles: Bounds aus den Definitionen setzen.
  for (const n of ctx.store.nodes.values())
    n.handles.value = defs.map((d) => ({
      ...d,
      x: d.kind === 'source' ? 150 : 0,
      y: d.id === 'in2' ? 30 : 10,
      width: 0,
      height: 0,
    }));
  const log: string[] = [];
  const sets: ChangeSet[] = [];
  for (const n of ['reconnectstart', 'reconnect', 'reconnectend', 'connectreject'] as const)
    flow.on(n, (p) => log.push(`${n}${'result' in p ? `:${p.result}` : ''}`));
  flow.on('changes', (s) => {
    sets.push(s);
    log.push('changes');
  });
  return { flow, ctx, el, log, sets };
}

const ref = (nodeId: string, handleId: string, kind: 'source' | 'target' = 'target') => ({
  nodeId,
  handleId,
  kind,
});

describe('fixedEnd', () => {
  it('liefert das stehende Ende', () => {
    const c = { source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' };
    expect(fixedEnd(c, 'target')).toEqual(ref('a', 'out', 'source'));
    expect(fixedEnd(c, 'source')).toEqual(ref('b', 'in'));
  });
});

describe('beginReconnect', () => {
  it('haengt das Ziel-Ende um: ein ChangeSet edge.update, ID und data bleiben, Events in Reihenfolge', () => {
    const { flow, ctx, log, sets } = setup();
    const s = beginReconnect(ctx, 'e1', 'target');
    expect(s?.from).toEqual(ref('a', 'out', 'source'));
    expect(ctx.store.interaction.peek()).toBe('connect');
    expect(s?.set(ref('c', 'in2'), { x: 600, y: 30 })?.ok).toBe(true);
    expect(ctx.store.connection.peek()).toMatchObject({ target: ref('c', 'in2'), valid: true });
    expect(s?.end(true)).toBe('reconnected');
    expect(flow.getEdge('e1')).toMatchObject({ target: 'c', targetHandle: 'in2', data: { k: 1 } });
    expect(sets).toHaveLength(1);
    expect(sets[0]?.origin).toBe('user');
    expect(sets[0]?.changes.map((c) => c.type)).toEqual(['edge.update']);
    expect(log).toEqual(['reconnectstart', 'reconnect', 'changes', 'reconnectend:reconnected']);
    expect(ctx.store.connection.peek()).toBeNull();
    expect(ctx.store.interaction.peek()).toBe('idle');
    flow.destroy();
  });

  it('Quell-Ende umhaengen', () => {
    const { flow, ctx } = setup();
    const s = beginReconnect(ctx, 'e1', 'source');
    expect(s?.from).toEqual(ref('b', 'in'));
    s?.set(ref('c', 'out', 'source'), { x: 0, y: 0 });
    expect(s?.end(true)).toBe('reconnected');
    expect(flow.getEdge('e1')).toMatchObject({ source: 'c', target: 'b', targetHandle: 'in' });
    flow.destroy();
  });

  it('ungueltiges Ziel: connectreject, Edge bleibt', () => {
    const { flow, ctx, log, sets } = setup();
    const s = beginReconnect(ctx, 'e1', 'target');
    expect(s?.set(ref('lock', 'in2'), { x: 0, y: 0 })?.ok).toBe(false);
    expect(s?.end(true)).toBe('cancelled');
    expect(flow.getEdge('e1')).toMatchObject({ target: 'b', targetHandle: 'in' });
    expect(sets).toHaveLength(0);
    expect(log).toEqual(['reconnectstart', 'connectreject', 'reconnectend:cancelled']);
    flow.destroy();
  });

  it('belegtes Handle: max lehnt ab, replaceOnMax entfernt im selben ChangeSet', () => {
    const a = setup();
    a.flow.updateEdge('e2', { source: 'b' }); // c.in belegt, aber keine Dublette
    const s = beginReconnect(a.ctx, 'e1', 'target');
    expect(s?.set(ref('c', 'in'), { x: 0, y: 0 })?.code).toBe('max');
    s?.end(true);
    expect(a.flow.getEdges()).toHaveLength(2);
    a.flow.destroy();

    const b = setup({ replaceOnMax: true });
    b.flow.updateEdge('e2', { source: 'b' });
    b.sets.length = 0;
    const r = beginReconnect(b.ctx, 'e1', 'target');
    expect(r?.set(ref('c', 'in'), { x: 0, y: 0 })?.ok).toBe(true);
    expect(r?.end(true)).toBe('reconnected');
    expect(b.sets).toHaveLength(1);
    expect(b.sets[0]?.changes.map((c) => c.type)).toEqual(['edge.remove', 'edge.update']);
    expect(b.flow.getEdges().map((e) => e.id)).toEqual(['e1']);
    b.flow.destroy();
  });

  it('gleiches Handle oder Abbruch aendern nichts', () => {
    const { flow, ctx, sets, log } = setup();
    let s = beginReconnect(ctx, 'e1', 'target');
    s?.set(ref('b', 'in'), { x: 0, y: 0 });
    expect(s?.end(true)).toBe('cancelled');
    s = beginReconnect(ctx, 'e1', 'target');
    s?.set(ref('c', 'in2'), { x: 0, y: 0 });
    expect(s?.end(false)).toBe('cancelled');
    expect(s?.end(true)).toBe('cancelled');
    expect(sets).toHaveLength(0);
    expect(log.filter((l) => l.startsWith('reconnectend'))).toHaveLength(2);
    flow.destroy();
  });

  it('reconnectToEmpty: cancel (Default), delete, palette', () => {
    for (const [mode, result, left] of [
      [undefined, 'cancelled', 2],
      ['cancel', 'cancelled', 2],
      ['delete', 'deleted', 1],
      ['palette', 'palette', 2],
    ] as const) {
      const { flow, ctx } = setup(mode ? { reconnectToEmpty: mode } : {});
      const s = beginReconnect(ctx, 'e1', 'target');
      s?.set(null, { x: 50, y: 50 });
      expect(s?.end(true)).toBe(result);
      expect(flow.getEdges()).toHaveLength(left);
      flow.destroy();
    }
  });

  it('nicht umhaengbar: reconnectable false, edgesReconnectable false, readonly', () => {
    let x = setup();
    x.flow.updateEdge('e1', { reconnectable: false });
    expect(beginReconnect(x.ctx, 'e1', 'target')).toBeNull();
    expect(beginReconnect(x.ctx, 'e2', 'target')).not.toBeNull();
    x.flow.destroy();
    x = setup({ edgesReconnectable: false });
    expect(beginReconnect(x.ctx, 'e2', 'target')).toBeNull();
    x.flow.destroy();
    x = setup({ readonly: true });
    expect(beginReconnect(x.ctx, 'e2', 'target')).toBeNull();
    expect(beginReconnect(x.ctx, 'nope', 'target')).toBeNull();
    x.flow.destroy();
  });

  it('Undo ueber history in einem Schritt', () => {
    const h = history();
    const { flow, ctx } = setup({ replaceOnMax: true, plugins: [h] });
    flow.updateEdge('e2', { source: 'b' });
    h.clear();
    const s = beginReconnect(ctx, 'e1', 'target');
    s?.set(ref('c', 'in'), { x: 0, y: 0 });
    s?.end(true);
    expect(flow.getEdges().map((e) => `${e.id}:${e.target}`)).toEqual(['e1:c']);
    expect(h.undo()).toBe(true);
    expect(
      flow
        .getEdges()
        .map((e) => `${e.id}:${e.target}`)
        .sort(),
    ).toEqual(['e1:b', 'e2:c']);
    expect(h.redo()).toBe(true);
    expect(flow.getEdges().map((e) => `${e.id}:${e.target}`)).toEqual(['e1:c']);
    flow.destroy();
  });
});

describe('reconnectCandidates', () => {
  it('Gegen-Handles nach Abstand, ohne den Node des festen Endes', () => {
    const { flow, ctx } = setup();
    const list = reconnectCandidates(ctx, ref('a', 'out', 'source'), { x: 300, y: 10 });
    expect(list[0]).toEqual(ref('b', 'in'));
    expect(list[1]).toEqual(ref('b', 'in2'));
    expect(list.some((r) => r.nodeId === 'a')).toBe(false);
    expect(list.every((r) => r.kind === 'target')).toBe(true);
    expect(list).toHaveLength(6);
    flow.destroy();
  });

  it('nie gemessene Nodes: Handles aus den Deklarationen geschaetzt, Reihenfolge nach Abstand', () => {
    const { flow, ctx } = setup();
    // c (x 600) nie gemessen: Groesse aus `width`/`height`, Handles mittig auf ihrer Seite.
    flow.updateNode('c', { width: 100, height: 40 });
    const c = ctx.store.nodes.get('c');
    if (c) c.handles.value = [];
    expect(handlePoints(ctx, 'c').map((h) => `${h.id}:${h.x},${h.y}`)).toEqual([
      'in:0,20',
      'in2:0,20',
      'out:100,20',
    ]);
    const list = reconnectCandidates(ctx, ref('a', 'out', 'source'), { x: 590, y: 20 });
    expect(list.slice(0, 2)).toEqual([ref('c', 'in'), ref('c', 'in2')]);
    expect(list).toHaveLength(6);
    flow.destroy();
  });
});

describe('Tastatur', () => {
  const key = (el: HTMLElement, k: string, shift = false) =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: shift, bubbles: true }));

  it('R startet am Ziel-Ende, Pfeile waehlen gueltige Kandidaten, Enter bestaetigt', () => {
    const { flow, ctx, log } = setup();
    const root = ctx.layers.root;
    flow.setSelection({ edges: ['e1'] });
    key(root, 'r');
    expect(log).toEqual(['reconnectstart']);
    expect(ctx.store.connection.peek()?.target).toEqual(ref('b', 'in'));
    key(root, 'ArrowRight');
    // b.in2 ist das naechste gueltige (c.in ist belegt, lock nicht verbindbar)
    expect(ctx.store.connection.peek()?.target).toEqual(ref('b', 'in2'));
    expect(ctx.layers.live.textContent).toMatch(/B, in2/);
    key(root, 'Enter');
    expect(flow.getEdge('e1')).toMatchObject({ target: 'b', targetHandle: 'in2' });
    expect(log.at(-1)).toBe('reconnectend:reconnected');
    flow.destroy();
  });

  it('Shift+R greift das Quell-Ende, Escape bricht ab', () => {
    const { flow, ctx, log } = setup();
    const root = ctx.layers.root;
    flow.setSelection({ edges: ['e1'] });
    key(root, 'R', true);
    expect(ctx.store.connection.peek()?.from).toEqual(ref('b', 'in'));
    key(root, 'ArrowLeft');
    key(root, 'Escape');
    expect(log.at(-1)).toBe('reconnectend:cancelled');
    expect(flow.getEdge('e1')).toMatchObject({ source: 'a' });
    // Escape gehoerte dem Reconnect: die Auswahl bleibt.
    expect(flow.getSelection().edges).toEqual(['e1']);
    flow.destroy();
  });

  it('ohne genau eine ausgewaehlte Edge passiert nichts', () => {
    const { flow, ctx, log } = setup();
    key(ctx.layers.root, 'r');
    flow.setSelection({ edges: ['e1', 'e2'] });
    key(ctx.layers.root, 'r');
    expect(log).toEqual([]);
    flow.destroy();
  });
});

describe('Overlay-Griffe', () => {
  it('erscheinen an beiden Enden der einzigen ausgewaehlten Edge', () => {
    const { flow, ctx } = setup();
    const g = ctx.layers.overlay.querySelector<SVGGElement>('.flowit-reconnect');
    expect(g?.style.display).toBe('none');
    flow.setSelection({ edges: ['e1'] });
    expect(g?.style.display).toBe('');
    expect(g?.dataset.id).toBe('e1');
    const [s, t] = [...(g?.querySelectorAll('.flowit-reconnect-grip') ?? [])];
    expect(s?.getAttribute('transform')).toBe('translate(150 10)');
    expect(t?.getAttribute('transform')).toBe('translate(300 10)');
    flow.setReadonly(true);
    expect(g?.style.display).toBe('none');
    flow.destroy();
  });
});
