// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createFlow } from '../flow.ts';
import { edgePath } from '../registry.ts';
import type { EdgeLabelContext, EdgeLabelType, FlowEdge, FlowNode } from '../types.ts';

const mount = () => {
  const el = document.createElement('div');
  document.body.append(el);
  return el;
};
const nodes: FlowNode[] = [
  { id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'A' } },
  { id: 'b', type: 'default', position: { x: 300, y: 0 }, data: { label: 'B' } },
];
const edge = (type?: string, label?: string): FlowEdge => ({
  id: 'e',
  source: 'a',
  sourceHandle: 'out',
  target: 'b',
  targetHandle: 'in',
  ...(type ? { type } : {}),
  ...(label ? { label } : {}),
  data: { n: 1 },
});
const labelOf = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('.flowit-edge-label[data-id="e"]') as HTMLElement;

const spyType = () => {
  const render = vi.fn((e: Readonly<FlowEdge>, el: HTMLElement, c: EdgeLabelContext) => {
    const b = document.createElement('button');
    b.className = 'flowit-edge-label-interactive';
    b.textContent = `${(e.data as { n: number }).n}${c.readonly ? ' ro' : ''}`;
    el.append(b);
  });
  const update = vi.fn((e: Readonly<FlowEdge>, el: HTMLElement, c: EdgeLabelContext) => {
    (el.firstChild as HTMLElement).textContent =
      `${(e.data as { n: number }).n}${c.readonly ? ' ro' : ''}${c.selected ? ' sel' : ''}`;
  });
  const destroy = vi.fn();
  const label: EdgeLabelType = { render, update, destroy };
  return { label, render, update, destroy };
};

describe('EdgeType.label (FL-104)', () => {
  it('ohne label-Typ bleibt der Text aus edge.label', () => {
    const root = mount();
    const flow = createFlow(root, { nodes, edges: [edge(undefined, 'ja')] });
    const l = labelOf(root);
    expect(l.textContent).toBe('ja');
    expect(l.classList.contains('is-custom')).toBe(false);
    flow.destroy();
  });

  it('render einmal, update bei data/readonly/Auswahl, destroy beim Entfernen', () => {
    const root = mount();
    const s = spyType();
    const flow = createFlow(root, {
      nodes,
      edges: [edge('cond')],
      edgeTypes: { cond: { ...edgePath('smoothstep'), label: s.label } },
    });
    const l = labelOf(root);
    expect(s.render).toHaveBeenCalledTimes(1);
    expect(l.classList.contains('is-custom')).toBe(true);
    expect(l.textContent).toBe('1');

    flow.updateEdge('e', { data: { n: 2 } });
    expect(s.render).toHaveBeenCalledTimes(1);
    expect(s.update).toHaveBeenCalledTimes(1);
    expect(l.textContent).toBe('2');

    flow.setReadonly(true);
    expect(l.textContent).toBe('2 ro');
    flow.setSelection({ edges: ['e'] });
    expect(l.textContent).toBe('2 ro sel');

    flow.removeEdges(['e']);
    expect(s.destroy).toHaveBeenCalledTimes(1);
    expect(labelOf(root)).toBeNull();
    flow.destroy();
  });

  it('Typwechsel baut das Label neu bzw. faellt auf Text zurueck', () => {
    const root = mount();
    const s = spyType();
    const flow = createFlow(root, {
      nodes,
      edges: [edge('cond', 'nein')],
      edgeTypes: { cond: { ...edgePath('bezier'), label: s.label } },
    });
    const l = labelOf(root);
    expect(l.textContent).toBe('1');
    flow.updateEdge('e', { type: 'bezier' });
    expect(s.destroy).toHaveBeenCalledTimes(1);
    expect(l.classList.contains('is-custom')).toBe(false);
    expect(l.textContent).toBe('nein');
    flow.updateEdge('e', { type: 'cond' });
    expect(s.render).toHaveBeenCalledTimes(2);
    expect(l.textContent).toBe('1');
    flow.destroy();
    expect(s.destroy).toHaveBeenCalledTimes(2);
  });

  it('ohne update: leeren und render erneut', () => {
    const root = mount();
    const render = vi.fn((e: Readonly<FlowEdge>, el: HTMLElement) => {
      el.append(String((e.data as { n: number }).n));
    });
    const flow = createFlow(root, {
      nodes,
      edges: [edge('cond')],
      edgeTypes: { cond: { ...edgePath('straight'), label: { render } } },
    });
    flow.updateEdge('e', { data: { n: 5 } });
    expect(render).toHaveBeenCalledTimes(2);
    expect(labelOf(root).textContent).toBe('5');
    flow.destroy();
  });

  it('Fehler im Label-Typ bricht den Editor nicht ab', () => {
    const root = mount();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const flow = createFlow(root, {
      nodes,
      edges: [edge('cond')],
      edgeTypes: {
        cond: {
          ...edgePath('bezier'),
          label: {
            render() {
              throw new Error('kaputt');
            },
          },
        },
      },
    });
    expect(err).toHaveBeenCalled();
    expect(flow.getEdges()).toHaveLength(1);
    err.mockRestore();
    flow.destroy();
  });
});

describe('edgePath', () => {
  it('liefert den Pfad des eingebauten Typs, unbekannt = bezier', () => {
    const p = {
      sourceX: 0,
      sourceY: 0,
      sourcePosition: 'right' as const,
      targetX: 100,
      targetY: 50,
      targetPosition: 'left' as const,
    };
    expect(edgePath('straight').path(p).d).toBe('M 0,0 L 100,50');
    // @ts-expect-error unbekannter Name
    expect(edgePath('gibtsnicht').path(p).d).toBe(edgePath('bezier').path(p).d);
  });
});
