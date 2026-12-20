// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlow } from '../flow.ts';
import type { FlowContext, FlowOptions } from '../types.ts';
import { clampToExtent, constrainViewport, viewportExtent } from './extent.ts';

const view = { width: 800, height: 600 };
const box = { x: 0, y: 0, width: 2000, height: 1000 };

describe('clampToExtent (FL-108)', () => {
  it('laesst einen Viewport innerhalb unveraendert', () => {
    const vp = { x: -100, y: -50, zoom: 1 };
    expect(clampToExtent(vp, box, view)).toBe(vp);
  });
  it('haelt linke/obere und rechte/untere Kante', () => {
    expect(clampToExtent({ x: 300, y: 200, zoom: 1 }, box, view)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(clampToExtent({ x: -5000, y: -5000, zoom: 1 }, box, view)).toEqual({
      x: 800 - 2000,
      y: 600 - 1000,
      zoom: 1,
    });
    // Zoom 2: Grenzen in Screen-Pixeln skaliert.
    expect(clampToExtent({ x: -5000, y: 10, zoom: 2 }, box, view)).toEqual({
      x: 800 - 4000,
      y: 0,
      zoom: 2,
    });
  });
  it('zentriert, wenn der Ausschnitt groesser ist als der Bereich', () => {
    // Zoom 0.25: 2000 -> 500 px < 800, 1000 -> 250 < 600.
    expect(clampToExtent({ x: 0, y: 0, zoom: 0.25 }, box, view)).toEqual({
      x: 400 - 1000 * 0.25,
      y: 300 - 500 * 0.25,
      zoom: 0.25,
    });
  });
});

// happy-dom hat kein Layout: Container 800x600, Nodes 100x40.
const fake: Record<string, (el: HTMLElement) => number> = {
  clientWidth: (el) => (el.classList.contains('flowit') ? 800 : 0),
  clientHeight: (el) => (el.classList.contains('flowit') ? 600 : 0),
  offsetWidth: (el) => (el.classList.contains('flowit-node') ? 100 : 0),
  offsetHeight: (el) => (el.classList.contains('flowit-node') ? 40 : 0),
};
const saved = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [prop, get] of Object.entries(fake)) {
    const proto = HTMLElement.prototype;
    saved.set(prop, Object.getOwnPropertyDescriptor(proto, prop));
    Object.defineProperty(proto, prop, {
      configurable: true,
      get(this: HTMLElement) {
        return get(this);
      },
    });
  }
});
afterAll(() => {
  for (const [prop, d] of saved) {
    const proto = HTMLElement.prototype;
    if (d) Object.defineProperty(proto, prop, d);
  }
});

const setup = (opts: FlowOptions) => {
  const root = document.createElement('div');
  document.body.append(root);
  let ctx: FlowContext | null = null;
  const flow = createFlow(root, {
    ...opts,
    plugins: [
      {
        name: 'grab',
        install(_f, c) {
          ctx = c;
        },
      },
    ],
  });
  return { flow, ctx: ctx as unknown as FlowContext };
};
const node = (id: string, x: number, y: number, extra = {}) => ({
  id,
  type: 'default',
  position: { x, y },
  width: 100,
  height: 40,
  data: {},
  ...extra,
});

describe('translateExtent', () => {
  it('ohne Option keine Grenze', () => {
    const { flow } = setup({ nodes: [node('a', 0, 0)] });
    flow.setViewport({ x: 99999, y: 99999, zoom: 1 });
    expect(flow.getViewport()).toEqual({ x: 99999, y: 99999, zoom: 1 });
  });
  it('festes Rechteck: setViewport haelt es ein', () => {
    const { flow } = setup({
      nodes: [node('a', 0, 0)],
      translateExtent: [
        [0, 0],
        [2000, 1000],
      ],
    });
    flow.setViewport({ x: 500, y: 500, zoom: 1 });
    expect(flow.getViewport()).toEqual({ x: 0, y: 0, zoom: 1 });
  });
  it("'content': Rahmen der sichtbaren Nodes plus halbe Flaeche, verborgene zaehlen nicht", () => {
    const { ctx } = setup({
      nodes: [node('a', 0, 0), node('b', 900, 400), node('far', 5000, 5000, { hidden: true })],
      translateExtent: 'content',
    });
    // Nodes 0..1000 x 0..440; Rand 400/300 bei Zoom 1.
    expect(viewportExtent(ctx, 1, view)).toEqual({ x: -400, y: -300, width: 1800, height: 1040 });
    // Ganz nach rechts unten geschoben: rechte untere Node-Ecke steht in der Mitte.
    const vp = constrainViewport(ctx, { x: -99999, y: -99999, zoom: 1 });
    expect(vp).toEqual({ x: 400 - 1000, y: 300 - 440, zoom: 1 });
  });
  it("'content' ohne Nodes: keine Grenze", () => {
    const { ctx } = setup({ nodes: [], translateExtent: 'content' });
    const vp = { x: 1234, y: 1, zoom: 1 };
    expect(constrainViewport(ctx, vp)).toBe(vp);
  });
});
