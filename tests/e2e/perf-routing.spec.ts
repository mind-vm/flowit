/**
 * P41 (FL-67): Plugin `routing` unter Last. `examples/routing/?edges=1000&manual=1`: 1.000 Edges, jede springt ueber
 * einen Node (Hindernis), Culling aus, also alle Edges gemountet. Gemessen wird der laengste Long Task beim
 * initialen Routen (`flow.use(routing())` auf vorhandene Edges), beim Neuberechnen aller Eintraege (`refresh`,
 * Signal je Eintrag hochzaehlen) und beim Drag eines Hindernisses samt Neuberechnung nach dem Loslassen.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { gesture, type Pos, report, settle } from './perf-helpers';

type W = {
  flow: { use(p: unknown): () => void };
  routing: { pending: number; refresh(): void };
  Flowit: { plugins: { routing: { routing(o?: object): W['routing'] } } };
  __lt: number[];
  __po: PerformanceObserver;
};

test.describe.configure({ timeout: 180_000 });

const startLongTasks = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as W;
    w.__lt = [];
    w.__po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__lt.push(e.duration);
    });
    w.__po.observe({ entryTypes: ['longtask'] });
  });

const stopLongTasks = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as W;
    w.__po.disconnect();
    // Die fuenf laengsten Tasks (ms) zur Diagnose auf langsameren Rechnern.
    const top = [...w.__lt]
      .sort((a, b) => b - a)
      .slice(0, 5)
      .map(Math.round);
    return { longTasks: w.__lt.length, maxLongTaskMs: Math.round(Math.max(0, ...w.__lt)), top };
  });

const pending = (page: Page) => page.evaluate(() => (window as unknown as W).routing.pending);

/** Wartet, bis keine Neuberechnung mehr wartet, und gibt die Dauer in ms. */
async function drain(page: Page): Promise<number> {
  const t0 = Date.now();
  await expect.poll(() => pending(page), { timeout: 60_000, intervals: [50] }).toBe(0);
  await page.waitForTimeout(200);
  return Date.now() - t0;
}

const open = async (page: Page) => {
  await page.goto('/examples/routing/?edges=1000&manual=1');
  await page.waitForFunction(
    () => document.querySelectorAll('.flowit-edge-path[d]').length === 1000,
    undefined,
    { timeout: 60_000 },
  );
  await settle(page);
};

test('1.000 Edges: initiales Routen, Neuberechnen aller und Drag ohne Long Task > 50 ms @perf', async ({
  page,
  consoleErrors,
}) => {
  await open(page);

  // 1. Initiales Routen: Plugin auf vorhandene Edges installieren (registerEdgeType zeichnet alle neu).
  await startLongTasks(page);
  const t0 = Date.now();
  await page.evaluate(() => {
    const w = window as unknown as W;
    w.routing = w.Flowit.plugins.routing.routing();
    w.flow.use(w.routing);
  });
  const initialMs = Date.now() - t0 + (await drain(page));
  const initial = await stopLongTasks(page);
  report('routing initial 1000 Edges', { ...initial, wallMs: initialMs });
  // Alle Pfade sind rechtwinklig (kein Bezier mehr)
  expect(
    await page.evaluate(
      () =>
        [...document.querySelectorAll('.flowit-edge-path')].filter((p) =>
          (p.getAttribute('d') ?? '').includes('C'),
        ).length,
    ),
  ).toBe(0);

  // 2. Alle Eintraege neu berechnen. Der erste Durchlauf darf das Auffaechern noch angleichen (initial wurde in
  //    Mount-Reihenfolge geroutet); danach ist es stabil: gleiches Ergebnis, kein Pfad wird neu geschrieben.
  await settle(page);
  await page.evaluate(() => (window as unknown as W).routing.refresh());
  await drain(page);
  await settle(page);
  await page.evaluate(() => {
    const w = window as unknown as { __mut: number; __mo: MutationObserver };
    w.__mut = 0;
    w.__mo = new MutationObserver((l) => {
      w.__mut += l.length;
    });
    w.__mo.observe(document.querySelector('.flowit-edges') as Element, {
      attributes: true,
      subtree: true,
      attributeFilter: ['d'],
    });
  });
  await startLongTasks(page);
  const t1 = Date.now();
  await page.evaluate(() => (window as unknown as W).routing.refresh());
  const refreshMs = Date.now() - t1 + (await drain(page));
  const refresh = await stopLongTasks(page);
  const mutations = await page.evaluate(() => {
    const w = window as unknown as { __mut: number; __mo: MutationObserver };
    w.__mo.disconnect();
    return w.__mut;
  });
  report('routing refresh 1000 Edges (gleiches Ergebnis)', {
    ...refresh,
    wallMs: refreshMs,
    mutations,
  });
  expect(mutations).toBe(0);

  // 3. Alle 1.000 gemounteten Edges neu: Plugin mit anderem Radius neu installieren (registerEdgeType zaehlt das
  //    Registry-Signal hoch, jede Edge rechnet neu, die Eintraege werden gestueckelt gerechnet und geweckt).
  await settle(page);
  const sample = () =>
    page.evaluate(() =>
      document.querySelector('.flowit-edge[data-id="e5_5"] .flowit-edge-path')?.getAttribute('d'),
    );
  const rounded = await sample();
  await startLongTasks(page);
  const t2 = Date.now();
  await page.evaluate(() => {
    const w = window as unknown as W & { __off: () => void };
    w.__off = () => {};
    w.routing = w.Flowit.plugins.routing.routing({ radius: 0 });
    w.flow.use({ ...w.routing, name: 'routing-eckig' });
  });
  const rerouteMs = Date.now() - t2 + (await drain(page));
  const reroute = await stopLongTasks(page);
  report('routing alle 1000 Edges neu (Radius 0)', { ...reroute, wallMs: rerouteMs });
  expect(await sample()).not.toBe(rounded);

  // 4. Drag eines Hindernisses (nur dessen Edges neu), danach gebuendelte Neuberechnung.
  await settle(page);
  const box = await page.locator('.flowit-node[data-id="n3_5"]').boundingBox();
  if (!box) throw new Error('n3_5 fehlt');
  const from: Pos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const steps: Pos[] = [];
  for (let i = 0; i <= 40; i++) steps.push({ x: from.x + i * 2, y: from.y + i * 1.5 });
  const drag = await gesture(page, steps, 'drag');
  expect((await page.locator('.flowit-node[data-id="n3_5"]').boundingBox())?.x).not.toBe(box.x);
  await startLongTasks(page);
  const afterMs = await drain(page);
  const after = await stopLongTasks(page);
  report('routing drag 1000 Edges', drag);
  report('routing nach Drag', { ...after, wallMs: afterMs });

  expect(initial.maxLongTaskMs).toBeLessThanOrEqual(50);
  expect(refresh.maxLongTaskMs).toBeLessThanOrEqual(50);
  expect(reroute.maxLongTaskMs).toBeLessThanOrEqual(50);
  expect(drag.maxLongTaskMs).toBeLessThanOrEqual(50);
  expect(after.maxLongTaskMs).toBeLessThanOrEqual(50);
  expect(consoleErrors).toEqual([]);
});
