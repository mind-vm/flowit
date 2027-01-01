// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { Flow, FlowPlugin } from '../../types.ts';
import { edgeWidth } from './index.ts';

let flow: Flow | undefined;
const edge = (id: string) => ({
  id,
  source: 'a',
  sourceHandle: 'out',
  target: 'b',
  targetHandle: 'in',
});
const setup = (plugins: FlowPlugin[]) => {
  const el = document.createElement('div');
  document.body.append(el);
  flow = createFlow(el, {
    nodes: [
      { id: 'a', position: { x: 0, y: 0 }, data: {} },
      { id: 'b', position: { x: 300, y: 0 }, data: {} },
    ],
    edges: [edge('e1'), edge('e2')],
    plugins,
  } as never);
  return flow;
};
const width = (id: string) =>
  document
    .querySelector<SVGGElement>(`.flowit-edge[data-id="${id}"]`)
    ?.style.getPropertyValue('--flowit-edge-width');

afterEach(() => {
  flow?.destroy();
  flow = undefined;
  document.body.replaceChildren();
});

describe('edgeWidth', () => {
  it('setzt die Breite je Kante ohne Change und nimmt sie mit null zurueck', () => {
    const w = edgeWidth();
    const f = setup([w]);
    const changes = vi.fn();
    f.on('changes', changes);
    w.setWidths({ e1: 6, e2: 2.5 });
    expect([width('e1'), width('e2')]).toEqual(['6px', '2.5px']);
    w.setWidth('e1', null);
    expect([width('e1'), w.getWidth('e1')]).toEqual(['', null]);
    expect(w.getWidth('e2')).toBe(2.5);
    expect(changes).not.toHaveBeenCalled();
    expect(JSON.stringify(f.toJSON().edges)).not.toContain('idth');
  });

  it('zeichnet nur die geaenderte Kante neu', () => {
    const seen: string[] = [];
    const spy: FlowPlugin = {
      name: 'spy',
      install(_f, ctx) {
        ctx.edgeDecorators.push((e) => void seen.push(e.id));
      },
    };
    const w = edgeWidth();
    setup([w, spy]);
    seen.length = 0;
    w.setWidth('e1', 4);
    w.setWidth('e1', 4);
    expect(seen).toEqual(['e1']);
  });

  it('`replace`, `clear` und unsinnige Werte', () => {
    const w = edgeWidth();
    setup([w]);
    w.setWidths(new Map([['e1', 3]]));
    w.setWidths({ e2: 4 }, { replace: true });
    expect([width('e1'), width('e2')]).toEqual(['', '4px']);
    w.setWidth('e2', Number.NaN);
    expect(width('e2')).toBe('');
    w.setWidth('e2', -1);
    expect(w.getWidth('e2')).toBeNull();
    w.setWidth('e2', 0);
    expect(width('e2')).toBe('0px');
    w.clear();
    expect(width('e2')).toBe('');
  });

  it('Werte vor createFlow und fuer spaetere Kanten gelten', () => {
    const w = edgeWidth();
    w.setWidths({ e1: 5, e9: 7 });
    const f = setup([w]);
    expect(width('e1')).toBe('5px');
    f.addEdges([edge('e9')]);
    expect(width('e9')).toBe('7px');
  });

  it('nachtraeglich per use, Deinstallation nimmt die Breiten weg', () => {
    const f = setup([]);
    const w = edgeWidth();
    const off = f.use(w);
    w.setWidth('e1', 5);
    expect(width('e1')).toBe('5px');
    off();
    expect(width('e1')).toBe('');
  });

  it('entfernte Kante vergisst die Breite, fromJSON mit derselben ID behaelt sie', () => {
    const w = edgeWidth();
    const f = setup([w]);
    w.setWidths({ e1: 5, e2: 5 });
    f.fromJSON(f.toJSON());
    expect(width('e1')).toBe('5px');
    f.removeEdges(['e1']);
    expect([w.getWidth('e1'), w.getWidth('e2')]).toEqual([null, 5]);
  });
});
