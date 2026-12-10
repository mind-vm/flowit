// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { keyOf } from './context.ts';
import { createFlow } from './flow.ts';
import type { FlowContext, FlowNode, NodeType } from './types.ts';

const mount = () => {
  const el = document.createElement('div');
  document.body.append(el);
  return el;
};
const node = (id: string, type = 'default', label = id): FlowNode => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data: { label },
});

describe('Render-Lebenszyklus', () => {
  it('render einmal, update bei data-Aenderung, destroy beim Entfernen', () => {
    const render = vi.fn((n: Readonly<FlowNode<{ label: string }>>, el: HTMLElement) => {
      el.append(Object.assign(document.createElement('span'), { textContent: n.data.label }));
    });
    const update = vi.fn();
    const destroy = vi.fn();
    const type: NodeType<{ label: string }> = { render, update, destroy };
    const flow = createFlow(mount(), { nodeTypes: { t: type }, nodes: [node('a', 't')] });
    expect(render).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    flow.updateNodeData('a', { label: 'neu' });
    expect(render).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    flow.updateNode('a', { position: { x: 5, y: 5 } });
    expect(update).toHaveBeenCalledTimes(1);
    flow.removeNodes(['a']);
    expect(destroy).toHaveBeenCalledTimes(1);
    flow.destroy();
  });

  it('ohne update: leeren und neu rendern', () => {
    const render = vi.fn();
    const flow = createFlow(mount(), { nodeTypes: { t: { render } }, nodes: [node('a', 't')] });
    flow.updateNodeData('a', { label: 'x' });
    expect(render).toHaveBeenCalledTimes(2);
    flow.destroy();
  });

  it('Default-Node setzt data.label per textContent (kein HTML)', () => {
    const el = mount();
    const flow = createFlow(el, { nodes: [node('a', 'default', '<b>x</b>')] });
    const title = el.querySelector('.flowit-node-title');
    expect(title?.textContent).toBe('<b>x</b>');
    expect(title?.children.length).toBe(0);
    expect(el.querySelectorAll('.flowit-handle').length).toBe(2);
    flow.destroy();
  });

  it('ctx.handle platziert Handles selbst, der Rest haengt automatisch am Node', () => {
    const type: NodeType = {
      handles: [
        { id: 'in', kind: 'target', side: 'left' },
        { id: 'out', kind: 'source', side: 'right' },
      ],
      render(_n, el, ctx) {
        const row = document.createElement('div');
        row.className = 'row';
        row.append(ctx.handle('out'));
        el.append(row);
      },
    };
    const el = mount();
    const flow = createFlow(el, { nodeTypes: { t: type }, nodes: [node('a', 't')] });
    expect(el.querySelector('.row > .flowit-handle[data-handle="out"].is-placed')).not.toBeNull();
    expect(el.querySelector('.flowit-node > .flowit-handle[data-handle="in"]')).not.toBeNull();
    flow.destroy();
  });

  it('Edge-Pfad bleibt null ohne Layout, is-connected und Decorators greifen', () => {
    const el = mount();
    const flow = createFlow(el, {
      nodes: [node('a'), node('b')],
      edges: [
        {
          id: 'e',
          source: 'a',
          sourceHandle: 'out',
          target: 'b',
          targetHandle: 'in',
          type: 'step',
        },
      ],
      plugins: [
        {
          name: 'p',
          install: (_f, ctx: FlowContext) => {
            ctx.edgeDecorators.push((e) => ({
              className: `deco-${e.id}`,
              style: { '--c': 'red' },
            }));
          },
        },
      ],
    });
    const g = el.querySelector('.flowit-edge') as SVGGElement;
    expect(g.classList.contains('deco-e')).toBe(true);
    expect(g.style.getPropertyValue('--c')).toBe('red');
    expect(g.dataset.type).toBe('step');
    expect(
      el.querySelector('.flowit-node[data-id="a"] [data-handle="out"].is-connected'),
    ).not.toBeNull();
    expect(
      el.querySelector('.flowit-node[data-id="a"] [data-handle="in"].is-connected'),
    ).toBeNull();
    flow.destroy();
  });

  it('fromJSON verwirft Edges auf unbekannte Handles (Registry-Pruefung)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const flow = createFlow(mount());
    flow.fromJSON({
      version: 1,
      nodes: [node('a'), node('b')],
      edges: [
        { id: 'ok', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' },
        { id: 'bad', source: 'a', sourceHandle: 'nope', target: 'b', targetHandle: 'in' },
      ],
      viewport: { x: 1, y: 2, zoom: 2 },
    });
    expect(flow.getEdges().map((e) => e.id)).toEqual(['ok']);
    expect(flow.getViewport()).toEqual({ x: 1, y: 2, zoom: 2 });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    flow.destroy();
  });

  it('destroy leert den Container, Events und Plugins werden abgeraeumt', () => {
    const el = mount();
    const cleanup = vi.fn();
    const flow = createFlow(el, {
      nodes: [node('a')],
      plugins: [{ name: 'p', install: () => cleanup }],
    });
    const onDestroy = vi.fn();
    flow.on('destroy', onDestroy);
    flow.destroy();
    expect(el.childElementCount).toBe(0);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onDestroy).toHaveBeenCalledTimes(1);
  });

  it('filterChanges kann Aenderungen verwerfen', () => {
    const flow = createFlow(mount(), { filterChanges: () => [] });
    flow.addNodes(node('a'));
    expect(flow.getNodes()).toEqual([]);
    flow.destroy();
  });
});

describe('Pointer-Arbiter und Keymap', () => {
  const down = (target: Element, init: PointerEventInit = {}) =>
    target.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        ...init,
      }),
    );
  const up = (init: PointerEventInit = {}) =>
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, ...init }));

  const setup = () => {
    const el = mount();
    let ctx!: FlowContext;
    const flow = createFlow(el, {
      nodes: [node('a')],
      plugins: [
        {
          name: 'grab',
          install: (_f, c) => {
            ctx = c;
          },
        },
      ],
    });
    return { el, flow, ctx };
  };

  it('klassifiziert Handle, Node, Formular, Edge und Pane; .flowit-ui ist ausgenommen', () => {
    const { el, flow, ctx } = setup();
    const n = el.querySelector('.flowit-node') as HTMLElement;
    const handle = n.querySelector('.flowit-handle') as HTMLElement;
    const input = document.createElement('input');
    n.append(input);
    expect(ctx.pointer.classify(handle)).toMatchObject({
      kind: 'handle',
      nodeId: 'a',
      handleId: 'in',
    });
    expect(ctx.pointer.classify(n)).toMatchObject({ kind: 'node', nodeId: 'a', noDrag: false });
    expect(ctx.pointer.classify(input)).toMatchObject({ kind: 'node', noDrag: true });
    expect(ctx.pointer.classify(el.querySelector('.flowit-bg'))).toMatchObject({ kind: 'pane' });
    expect(ctx.pointer.classify(ctx.layers.ui)).toBeNull();
    flow.destroy();
  });

  it('hoechste Prioritaet gewinnt, null-Sessions werden uebersprungen, Tap meldet Klick', () => {
    const { el, flow, ctx } = setup();
    const order: string[] = [];
    const mk = (id: string, priority: number, take: boolean) =>
      ctx.pointer.register({
        id,
        priority,
        targets: ['node'],
        start: () => {
          order.push(id);
          return take
            ? { move: () => {}, end: () => order.push(`${id}:end`), cancel: () => {} }
            : null;
        },
      });
    mk('low', 0, true);
    mk('mid', 5, false);
    mk('high', 9, true);
    const taps: string[] = [];
    ctx.pointer.onTap((t) => taps.push(`${t.type}:${t.target.kind}`));
    down(el.querySelector('.flowit-node') as Element);
    up();
    expect(order).toEqual(['high', 'high:end']);
    expect(taps).toEqual(['click:node']);
    flow.destroy();
  });

  it('noDrag unterdrueckt Node-Gesten, nopan Pane-Gesten', () => {
    const { el, flow, ctx } = setup();
    const start = vi.fn(() => null);
    ctx.pointer.register({ id: 'g', priority: 1, targets: ['node', 'pane'], start });
    const input = document.createElement('input');
    el.querySelector('.flowit-node')?.append(input);
    down(input);
    up();
    expect(start).not.toHaveBeenCalled();
    down(ctx.layers.root);
    up();
    expect(start).toHaveBeenCalledTimes(1);
    flow.destroy();
  });

  it('PaneGesture ueber ctx.gestures laeuft nur auf der Pane', () => {
    const { el, flow, ctx } = setup();
    const start = vi.fn(() => null);
    ctx.gestures.register({ id: 'pan', priority: 1, start });
    down(el.querySelector('.flowit-node') as Element);
    up();
    expect(start).not.toHaveBeenCalled();
    down(ctx.layers.root);
    up();
    expect(start).toHaveBeenCalledTimes(1);
    flow.destroy();
  });

  it('Keymap: normalisierte Tasten, spaeter registrierte Handler zuerst, nicht in Inputs', () => {
    const { el, flow, ctx } = setup();
    expect(keyOf({ key: 'C', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })).toBe(
      'Mod+Shift+c',
    );
    const calls: string[] = [];
    ctx.keymap.register('Escape', () => void calls.push('first'));
    const off = ctx.keymap.register('Escape', () => {
      calls.push('second');
      return true;
    });
    const press = (target: Element) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    press(ctx.layers.root);
    expect(calls).toEqual(['second']);
    off();
    press(ctx.layers.root);
    expect(calls).toEqual(['second', 'first']);
    const input = document.createElement('input');
    el.querySelector('.flowit-node')?.append(input);
    press(input);
    expect(calls).toHaveLength(2);
    flow.destroy();
  });
});

describe('Regeln fuer src/', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) return files(p);
      return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
    });

  it('kein innerHTML/outerHTML/insertAdjacentHTML/eval im Code', () => {
    const bad = files('src').filter((f) =>
      /\b(innerHTML|outerHTML|insertAdjacentHTML)\b|\beval\s*\(|new Function\s*\(/.test(
        readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''),
      ),
    );
    expect(bad).toEqual([]);
  });
});
