// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlow } from '../../flow.ts';
import { expandDragIds } from '../../interaction/drag.ts';
import { edgeHidden, endOf } from '../../store/store.ts';
import type { FlowContext, FlowEdge, FlowNode } from '../../types.ts';
import { history } from '../history/index.ts';
import { type FlowWithStatus, status } from '../status/index.ts';
import { comment, summarize } from './index.ts';

const n = (id: string, x: number, y: number, extra: Partial<FlowNode> = {}): FlowNode => ({
  id,
  type: 'default',
  position: { x, y },
  width: 100,
  height: 40,
  data: { label: id },
  ...extra,
});
const fr = (id: string, x: number, y: number, w: number, h: number, data = {}): FlowNode => ({
  id,
  type: 'comment',
  position: { x, y },
  width: w,
  height: h,
  zIndex: -1,
  data: { title: id, ...data },
});
const e = (id: string, source: string, target: string): FlowEdge => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
});

// happy-dom hat kein Layout: Nodes messen ihre `style`-Groesse (Rahmen) bzw. 100x40.
const dims = { offsetWidth: ['width', 100], offsetHeight: ['height', 40] } as const;
const saved = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [prop, [css, fallback]] of Object.entries(dims)) {
    saved.set(prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop));
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get(this: HTMLElement) {
        if (!this.classList.contains('flowit-node')) return 0;
        return Number.parseFloat(this.style[css]) || fallback;
      },
    });
  }
});
afterAll(() => {
  for (const [prop, d] of saved) if (d) Object.defineProperty(HTMLElement.prototype, prop, d);
});

const setup = (nodes: FlowNode[], edges: FlowEdge[] = []) => {
  const root = document.createElement('div');
  document.body.append(root);
  let ctx: FlowContext | null = null;
  const cm = comment();
  const hist = history();
  const st = status();
  const flow = createFlow(root, {
    nodes,
    edges,
    plugins: [
      cm,
      hist,
      st,
      {
        name: 'grab',
        install(_f, c) {
          ctx = c;
        },
      },
    ],
  });
  const c = ctx as unknown as FlowContext;
  return { root, flow: flow as FlowWithStatus, ctx: c, cm, hist };
};

// Rahmen f (0,0 400x300) mit a und b innen, c draussen; Edges a->b (innen), b->c (nach aussen), c->a (herein).
const doc = () => ({
  nodes: [fr('f', 0, 0, 400, 300), n('a', 20, 60), n('b', 200, 160), n('c', 600, 100)],
  edges: [e('ab', 'a', 'b'), e('bc', 'b', 'c'), e('ca', 'c', 'a')],
});

describe('comment: Einklappen (FL-107)', () => {
  it('verbirgt Mitglieder, Kanten nach aussen enden am Rahmen, innere Kanten verschwinden', () => {
    const { nodes, edges } = doc();
    const { flow, ctx, cm, root } = setup(nodes, edges);
    cm.setCollapsed('f', true);
    expect(ctx.visibility.isHidden('a')).toBe(true);
    expect(ctx.visibility.isHidden('b')).toBe(true);
    expect(ctx.visibility.isHidden('c')).toBe(false);
    expect(cm.collapsedMembers('f').sort()).toEqual(['a', 'b']);
    expect(endOf(ctx.store, 'b')).toBe('f');
    expect(edgeHidden(ctx.store, 'ab')).toBe(true);
    expect(edgeHidden(ctx.store, 'bc')).toBe(false);
    expect(edgeHidden(ctx.store, 'ca')).toBe(false);
    // Ersatz-Endpunkt: Quelle am rechten Rand des Rahmens, Ziel am linken, auf Hoehe der Kopfzeile.
    const nums = (id: string) =>
      (
        ctx.store.edges
          .get(id)
          ?.path.peek()
          ?.d.match(/-?\d+(\.\d+)?/g) ?? []
      ).map(Number);
    expect(nums('bc').slice(0, 2)).toEqual([400, 16]);
    expect(nums('ca').slice(-2)).toEqual([0, 16]);
    const el = root.querySelector<HTMLElement>('.flowit-node[data-id="f"]');
    expect(el?.classList.contains('is-collapsed')).toBe(true);
    expect(el?.dataset.flowitCount).toBe('2');
    expect(el?.querySelector('.flowit-comment-toggle')?.getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(flow.toJSON().nodes.find((x) => x.id === 'f')?.data).toMatchObject({ collapsed: true });
    // Dokument bleibt unveraendert ausser data.collapsed.
    expect(flow.toJSON().edges.map((x) => x.source)).toEqual(['a', 'b', 'c']);
  });

  it('Aufklappen und Undo geben die Mitglieder frei', () => {
    const { nodes, edges } = doc();
    const { ctx, cm, hist } = setup(nodes, edges);
    cm.setCollapsed('f');
    expect(ctx.visibility.isHidden('a')).toBe(true);
    hist.undo();
    expect(ctx.visibility.isHidden('a')).toBe(false);
    expect(edgeHidden(ctx.store, 'ab')).toBe(false);
    hist.redo();
    expect(ctx.visibility.isHidden('a')).toBe(true);
    cm.setCollapsed('f', false);
    expect(ctx.visibility.isHidden('a')).toBe(false);
    expect(ctx.store.redirects.peek().size).toBe(0);
  });

  it('Dokument mit collapsed beim Laden; Toggle per Klick, auch im Readonly-Modus', () => {
    const { nodes, edges } = doc();
    nodes[0] = fr('f', 0, 0, 400, 300, { collapsed: true });
    const { flow, ctx, root } = setup(nodes, edges);
    expect(ctx.visibility.isHidden('a')).toBe(true);
    flow.setReadonly(true);
    root.querySelector<HTMLElement>('.flowit-comment-toggle')?.click();
    expect(ctx.visibility.isHidden('a')).toBe(false);
  });

  it('eingefrorene Mitglieder: ein spaeter unter den Rahmen gezogener Node bleibt sichtbar', () => {
    const { nodes, edges } = doc();
    const { flow, ctx, cm } = setup(nodes, edges);
    cm.setCollapsed('f', true);
    flow.applyChanges([
      { type: 'node.update', id: 'c', patch: { position: { x: 50, y: 50 } }, prev: {} },
    ]);
    expect(ctx.visibility.isHidden('c')).toBe(false);
    expect(cm.collapsedMembers('f').sort()).toEqual(['a', 'b']);
  });

  it('verschachtelt: innerer eingeklappter Rahmen in aeusserem, Kette der Ersatz-Endpunkte', () => {
    const { ctx, cm } = setup(
      [
        fr('outer', 0, 0, 600, 400),
        fr('inner', 20, 40, 300, 200, { collapsed: true }),
        n('a', 40, 100),
        n('x', 800, 100),
      ],
      [e('ax', 'a', 'x')],
    );
    expect(endOf(ctx.store, 'a')).toBe('inner');
    cm.setCollapsed('outer', true);
    expect(cm.collapsedMembers('outer').sort()).toEqual(['a', 'inner']);
    expect(endOf(ctx.store, 'a')).toBe('outer');
    expect(edgeHidden(ctx.store, 'ax')).toBe(false);
    cm.setCollapsed('outer', false);
    // Innerer bleibt eingeklappt, sein Mitglied verborgen.
    expect(ctx.visibility.isHidden('a')).toBe(true);
    expect(endOf(ctx.store, 'a')).toBe('inner');
  });

  it('parentId-Modus: Mitglieder per parentId, dynamisch', () => {
    const { flow, ctx, cm } = setup([
      fr('f', 0, 0, 400, 300),
      n('a', 20, 60, { parentId: 'f' }),
      n('far', 900, 900, { parentId: 'f' }),
      n('in', 40, 100),
    ]);
    cm.setCollapsed('f', true);
    expect(cm.collapsedMembers('f').sort()).toEqual(['a', 'far']);
    expect(ctx.visibility.isHidden('in')).toBe(false);
    flow.applyChanges([{ type: 'node.update', id: 'in', patch: { parentId: 'f' }, prev: {} }]);
    expect(ctx.visibility.isHidden('in')).toBe(true);
  });

  it('Ziehen eines eingeklappten Rahmens nimmt die verborgenen Mitglieder mit, nicht spaeter darunter liegende', () => {
    const { nodes, edges } = doc();
    const { flow, ctx, cm } = setup(nodes, edges);
    cm.setCollapsed('f', true);
    flow.applyChanges([
      { type: 'node.update', id: 'c', patch: { position: { x: 50, y: 50 } }, prev: {} },
    ]);
    expect(expandDragIds(['f'], ctx).sort()).toEqual(['a', 'b', 'f']);
    cm.setCollapsed('f', false);
    expect(expandDragIds(['f'], ctx).sort()).toEqual(['a', 'b', 'c', 'f']);
  });

  it('Rahmen entfernen gibt Mitglieder frei', () => {
    const { nodes, edges } = doc();
    const { flow, ctx, cm } = setup(nodes, edges);
    cm.setCollapsed('f', true);
    flow.removeNodes(['f']);
    expect(ctx.visibility.isHidden('a')).toBe(false);
    expect(ctx.store.redirects.peek().size).toBe(0);
  });

  it('Status-Zusammenfassung im Kopf', () => {
    const { nodes, edges } = doc();
    const { flow, cm, root } = setup(nodes, edges);
    cm.setCollapsed('f', true);
    const sum = () =>
      root.querySelector<HTMLElement>('.flowit-node[data-id="f"] .flowit-comment-summary')?.dataset
        .status;
    expect(sum()).toBeUndefined();
    flow.setNodeStatus('a', 'running');
    expect(sum()).toBe('running');
    flow.setNodeStatus('b', 'error');
    expect(sum()).toBe('error');
    flow.setNodeStatus('a', 'done');
    flow.setNodeStatus('b', 'done');
    expect(sum()).toBe('done');
  });

  it('summarize', () => {
    expect(summarize([])).toBe('');
    expect(summarize(['idle', 'done'])).toBe('');
    expect(summarize(['done', 'skipped'])).toBe('done');
    expect(summarize(['done', 'queued'])).toBe('running');
    expect(summarize(['warning', 'done'])).toBe('warning');
    expect(summarize(['running', 'error'])).toBe('error');
  });
});

describe('comment: extent parent (FL-105)', () => {
  it('Modifier haelt ein Mitglied im Rahmen unter der Kopfzeile', () => {
    const { ctx } = setup([
      fr('f', 0, 0, 400, 300),
      n('a', 20, 60, { parentId: 'f', extent: 'parent' }),
    ]);
    const node = { ...n('a', 20, 60), parentId: 'f', extent: 'parent' as const };
    const mods = ctx.dragModifiers;
    const run = (x: number, y: number) =>
      mods.reduce((p, m) => m(p, node, ctx), { x, y } as { x: number; y: number });
    expect(run(-50, -50)).toEqual({ x: 0, y: 32 });
    expect(run(1000, 1000)).toEqual({ x: 300, y: 260 });
    expect(run(100, 100)).toEqual({ x: 100, y: 100 });
    // Ohne extent: frei.
    expect(
      mods.reduce((p, m) => m(p, { ...node, extent: undefined }, ctx), { x: -50, y: -50 }),
    ).toEqual({
      x: -50,
      y: -50,
    });
  });

  it('kein Begrenzen, wenn der Rahmen mitgezogen wird', () => {
    const { ctx } = setup([
      fr('f', 0, 0, 400, 300),
      n('a', 20, 60, { parentId: 'f', extent: 'parent' }),
    ]);
    const node = { ...n('a', 20, 60), parentId: 'f', extent: 'parent' as const };
    const ev = new PointerEvent('pointermove');
    ctx.emit('nodedragstart', { nodes: [fr('f', 0, 0, 400, 300), node], event: ev });
    expect(ctx.dragModifiers.reduce((p, m) => m(p, node, ctx), { x: -50, y: -50 })).toEqual({
      x: -50,
      y: -50,
    });
    ctx.emit('nodedragstop', { nodes: [], event: ev });
    expect(ctx.dragModifiers.reduce((p, m) => m(p, node, ctx), { x: -50, y: -50 })).toEqual({
      x: 0,
      y: 32,
    });
  });

  it('extent bleibt in toJSON und per Patch', () => {
    const { flow } = setup([
      fr('f', 0, 0, 400, 300),
      n('a', 20, 60, { parentId: 'f', extent: 'parent' }),
    ]);
    expect(flow.toJSON().nodes.find((x) => x.id === 'a')?.extent).toBe('parent');
    flow.applyChanges([{ type: 'node.update', id: 'a', patch: { extent: undefined }, prev: {} }]);
    expect(flow.toJSON().nodes.find((x) => x.id === 'a')?.extent).toBeUndefined();
  });
});
