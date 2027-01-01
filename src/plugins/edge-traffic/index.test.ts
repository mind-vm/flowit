// @vitest-environment happy-dom
import { signal } from '@preact/signals-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlow } from '../../flow.ts';
import type { Flow, FlowContext, FlowPlugin } from '../../types.ts';
import { floatingEdges } from '../floating-edges/index.ts';
import { type EdgeTrafficOptions, type EdgeTrafficPlugin, edgeTraffic } from './index.ts';

/** Pfadlaenge im Test: 400 px, also 4 s Laufzeit bei 100 px/s. */
let length = 400;
let frames: FrameRequestCallback[] = [];
let now = 0;
let hidden = false;
const reduced = { matches: false, listeners: new Set<() => void>() };
let flow: Flow | undefined;

/** Spielt `s` Sekunden in Schritten von 50 ms. */
const run = (s: number): void => {
  for (let i = 0; i < Math.round(s * 20); i++) {
    now += 50;
    const list = frames;
    frames = [];
    for (const f of list) f(now);
  }
};
const settle = () => new Promise((r) => setTimeout(r, 0));
const path = (id: string) =>
  document.querySelector(`.flowit-edge[data-id="${id}"] > .flowit-edge-traffic`);
/** Lage der Punkte in px ab Pfadanfang, juengster zuerst. */
const dots = (id: string): number[] => {
  const el = path(id);
  if (!el) return [];
  const gaps = (el.getAttribute('stroke-dasharray') ?? '')
    .split(' ')
    .map(Number)
    .filter((_, i) => i % 2 === 1);
  let at = -Number(el.getAttribute('stroke-dashoffset'));
  return gaps.map((g) => {
    const p = at;
    at += g;
    return p;
  });
};

const edge = (id: string, source = 'a', target = 'b') => ({
  id,
  source,
  sourceHandle: 'out',
  target,
  targetHandle: 'in',
});
const setup = async (
  options: EdgeTrafficOptions = {},
  extra: FlowPlugin[] = [],
  before?: (t: EdgeTrafficPlugin) => void,
) => {
  const traffic = edgeTraffic({ speed: 100, ...options });
  before?.(traffic);
  const el = document.createElement('div');
  document.body.append(el);
  flow = createFlow(el, {
    defaultEdgeType: 'floating',
    nodes: [
      { id: 'a', position: { x: 0, y: 0 }, width: 100, height: 40, data: {} },
      { id: 'b', position: { x: 500, y: 0 }, width: 100, height: 40, data: {} },
    ],
    edges: [edge('e1'), edge('e2')],
    plugins: [floatingEdges(), ...extra, traffic],
  } as never);
  await settle();
  return { traffic, flow };
};

beforeEach(() => {
  length = 400;
  frames = [];
  now = 1000;
  hidden = false;
  reduced.matches = false;
  reduced.listeners.clear();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return reduced.matches;
    },
    addEventListener: (_: string, f: () => void) => reduced.listeners.add(f),
    removeEventListener: (_: string, f: () => void) => reduced.listeners.delete(f),
  }));
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.spyOn(SVGGeometryElement.prototype, 'getTotalLength').mockImplementation(() => length);
});
afterEach(() => {
  flow?.destroy();
  flow = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('edgeTraffic', () => {
  it('Rate und Geschwindigkeit ergeben Abstand und Zahl der Punkte', async () => {
    const { traffic } = await setup();
    traffic.setRate('e1', 1);
    run(10);
    const d = dots('e1');
    // 1/s bei 100 px/s: alle 100 px ein Punkt, auf 400 px also 4.
    expect(d.length).toBeGreaterThanOrEqual(4);
    expect(d.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < d.length; i++)
      expect((d[i] as number) - (d[i - 1] as number)).toBeCloseTo(100, 0);
    expect(path('e1')?.getAttribute('d')).toBe(
      document.querySelector('[data-id="e1"] > .flowit-edge-path')?.getAttribute('d'),
    );
    expect(dots('e2')).toEqual([]);
  });

  it('die letzte Luecke ist laenger als der Pfad (Muster wiederholt sich nicht)', async () => {
    const { traffic } = await setup();
    traffic.setRate('e1', 1);
    run(3);
    const gaps = path('e1')?.getAttribute('stroke-dasharray')?.split(' ').map(Number) ?? [];
    expect(gaps.at(-1)).toBeGreaterThan(length);
  });

  it('Rate 0 haelt sofort an, die Schleife endet', async () => {
    const { traffic } = await setup();
    traffic.setRate('e1', 5);
    run(2);
    expect(dots('e1').length).toBeGreaterThan(0);
    traffic.setRate('e1', 0);
    expect(path('e1')).toBeNull();
    expect(traffic.getRate('e1')).toBe(0);
    run(0.1);
    expect(frames.filter((f) => f.name === 'frame')).toEqual([]);
  });

  it('ohne Rate laeuft nichts', async () => {
    await setup();
    run(0.5);
    expect(frames.filter((f) => f.name === 'frame')).toEqual([]);
    expect(document.querySelector('.flowit-edge-traffic')).toBeNull();
  });

  it('unsinnige Raten gelten als 0', async () => {
    const { traffic } = await setup();
    traffic.setRates({ e1: -3, e2: Number.NaN });
    traffic.setRate('e1', Number.POSITIVE_INFINITY);
    run(1);
    expect([traffic.getRate('e1'), traffic.getRate('e2')]).toEqual([0, 0]);
    expect(document.querySelector('.flowit-edge-traffic')).toBeNull();
  });

  it('setRates: Map oder Objekt, `replace` haelt nicht genannte Kanten an', async () => {
    const { traffic } = await setup();
    traffic.setRates(new Map([['e1', 2]]));
    traffic.setRates({ e2: 3 });
    expect([traffic.getRate('e1'), traffic.getRate('e2')]).toEqual([2, 3]);
    traffic.setRates({ e2: 1 }, { replace: true });
    expect([traffic.getRate('e1'), traffic.getRate('e2')]).toEqual([0, 1]);
    traffic.clear();
    expect(traffic.getRate('e2')).toBe(0);
  });

  it('Deckel je Kante: gleichmaessiger Abstand statt Schub', async () => {
    const { traffic } = await setup({ maxPerEdge: 5 });
    traffic.setRate('e1', 1000);
    run(12);
    const d = dots('e1');
    expect(d.length).toBeGreaterThanOrEqual(4);
    expect(d.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < d.length; i++)
      expect((d[i] as number) - (d[i - 1] as number)).toBeGreaterThan(60);
    expect(traffic.getRate('e1')).toBe(1000);
  });

  it('Deckel im ganzen Flow, auf alle Kanten verteilt', async () => {
    const { traffic } = await setup({ maxDots: 8 });
    traffic.setRates({ e1: 50, e2: 50 });
    run(12);
    const [a, b] = [dots('e1').length, dots('e2').length];
    expect(a + b).toBeLessThanOrEqual(8);
    expect(Math.min(a, b)).toBeGreaterThanOrEqual(3);
  });

  it('pulse: ein Punkt, einmal, auch bei Rate 0', async () => {
    const { traffic } = await setup();
    expect(traffic.pulse('e1')).toBe(true);
    run(1);
    expect(dots('e1').length).toBe(1);
    expect(dots('e1')[0]).toBeGreaterThan(80);
    traffic.setRate('e1', 0);
    expect(dots('e1').length).toBe(1);
    run(4);
    expect(path('e1')).toBeNull();
    expect(frames.filter((f) => f.name === 'frame')).toEqual([]);
    expect(traffic.pulse('fehlt')).toBe(false);
  });

  it('pulse haelt den Deckel ein', async () => {
    const { traffic } = await setup({ maxPerEdge: 3, maxDots: 4 });
    expect([1, 2, 3, 4].map(() => traffic.pulse('e1'))).toEqual([true, true, true, false]);
    expect([traffic.pulse('e2'), traffic.pulse('e2')]).toEqual([true, false]);
  });

  it('folgt dem neuen Pfad und behaelt die Lage auf dem Weg', async () => {
    const { traffic, flow } = await setup();
    traffic.pulse('e1');
    run(2);
    const before = dots('e1')[0] as number;
    const d = path('e1')?.getAttribute('d');
    length = 800;
    flow.updateNode('b', { position: { x: 900, y: 200 } });
    run(0.05);
    expect(path('e1')?.getAttribute('d')).not.toBe(d);
    expect(path('e1')?.getAttribute('d')).toBe(
      document.querySelector('[data-id="e1"] > .flowit-edge-path')?.getAttribute('d'),
    );
    expect(dots('e1')[0]).toBeCloseTo(before * 2 + 5, 0);
  });

  it('verborgener Tab: steht, danach weiter an derselben Stelle ohne Sprung', async () => {
    const { traffic } = await setup();
    traffic.setRate('e1', 1);
    run(2.5);
    const before = dots('e1');
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames).toEqual([]);
    traffic.setRate('e1', 1);
    expect(traffic.pulse('e1')).toBe(false);
    expect(frames).toEqual([]);
    now += 60_000;
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    run(0.05);
    expect(dots('e1')).toEqual(before);
    run(0.05);
    expect(dots('e1')[0]).toBeCloseTo((before[0] as number) + 5, 0);
  });

  it('prefers-reduced-motion: keine Punkte, auch beim Umschalten im Betrieb', async () => {
    reduced.matches = true;
    const { traffic } = await setup();
    traffic.setRate('e1', 5);
    expect(traffic.pulse('e1')).toBe(false);
    run(2);
    expect(path('e1')).toBeNull();
    reduced.matches = false;
    for (const f of reduced.listeners) f();
    run(2);
    expect(dots('e1').length).toBeGreaterThan(0);
    reduced.matches = true;
    for (const f of reduced.listeners) f();
    expect(path('e1')).toBeNull();
    expect(traffic.getRate('e1')).toBe(5);
  });

  it('LOD far (culling.suppress) haelt an', async () => {
    let suppress = signal(false);
    const spy: FlowPlugin = {
      name: 'spy',
      install(_f, ctx: FlowContext) {
        suppress = ctx.culling.suppress;
      },
    };
    const { traffic } = await setup({}, [spy]);
    traffic.setRate('e1', 5);
    run(1);
    suppress.value = true;
    expect(path('e1')).toBeNull();
    suppress.value = false;
    run(1);
    expect(dots('e1').length).toBeGreaterThan(0);
  });

  it('Raten vor createFlow gelten; neue und wieder gezeigte Kanten laufen', async () => {
    const { traffic, flow } = await setup({}, [], (t) => t.setRates({ e1: 5, e9: 5 }));
    run(1);
    expect(dots('e1').length).toBeGreaterThan(0);
    flow.addEdges([edge('e9')]);
    await settle();
    run(1);
    expect(dots('e9').length).toBeGreaterThan(0);
    flow.updateEdge('e9', { hidden: true });
    await settle();
    run(1);
    expect(path('e9')).toBeNull();
    flow.updateEdge('e9', { hidden: false });
    run(0.05); // das Culling zeigt die Kante im naechsten Frame
    await settle();
    run(1);
    expect(dots('e9').length).toBeGreaterThan(0);
    expect(traffic.getRate('e9')).toBe(5);
  });

  it('entfernte Kante vergisst die Rate, fromJSON mit derselben ID behaelt sie', async () => {
    const { traffic, flow } = await setup();
    traffic.setRates({ e1: 2, e2: 2 });
    flow.fromJSON(flow.toJSON());
    expect(traffic.getRate('e1')).toBe(2);
    flow.removeEdges(['e1']);
    expect([traffic.getRate('e1'), traffic.getRate('e2')]).toEqual([0, 2]);
  });

  it('aendert weder Dokument noch Changes und raeumt beim Abbau auf', async () => {
    const { traffic, flow } = await setup();
    const json = JSON.stringify(flow.toJSON());
    const changes = vi.fn();
    flow.on('changes', changes);
    traffic.setRate('e1', 5);
    traffic.pulse('e2');
    run(1);
    expect(changes).not.toHaveBeenCalled();
    expect(JSON.stringify(flow.toJSON())).toBe(json);
    flow.destroy();
    expect(traffic.pulse('e1')).toBe(false);
    expect(document.querySelector('.flowit-edge-traffic')).toBeNull();
    expect(reduced.listeners.size).toBe(0);
  });
});
