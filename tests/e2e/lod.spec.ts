import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';
import {
  best,
  gesture,
  openStress,
  type Pos,
  report,
  type Stats,
  type StressWindow,
  settle,
} from './perf-helpers';

type Flow = {
  getViewport(): { x: number; y: number; zoom: number };
  setViewport(v: { x: number; y: number; zoom: number }): void;
  getSelection?(): unknown;
  use(p: unknown): () => void;
  on(name: string, cb: (p: unknown) => void): () => void;
};
type W = { flow: Flow; Flowit: { plugins: { lod: { lod(): unknown } } } };

test.describe.configure({ timeout: 240_000 });

const view = (page: Page, v: { x: number; y: number; zoom: number }) =>
  page.evaluate((vp) => (window as unknown as W).flow.setViewport(vp), v);
const zoomOf = (page: Page) =>
  page.evaluate(() => (window as unknown as W).flow.getViewport().zoom);
const nodeCount = (page: Page) =>
  page.evaluate(() => document.querySelectorAll('.flowit-node:not([hidden])').length);
const selected = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.flowit-node.is-selected')].map((e) =>
      e.getAttribute('data-id'),
    ),
  );

/** Wheel-Zoom ueber den ganzen Bereich: 40 Events heraus (bis `minZoom`), 40 hinein; misst Long Tasks. */
async function wheelRange(
  page: Page,
  at: Pos,
): Promise<Stats & { minZoom: number; endZoom: number }> {
  await page.evaluate(() => {
    const w = window as unknown as { __t: number[]; __po: PerformanceObserver; __z: number };
    w.__t = [];
    w.__z = 99;
    w.__po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__t.push(e.duration);
    });
    w.__po.observe({ entryTypes: ['longtask'] });
    (window as unknown as W).flow.on('viewportchange', (v) => {
      w.__z = Math.min(w.__z, (v as { zoom: number }).zoom);
    });
  });
  const t0 = Date.now();
  await page.mouse.move(at.x, at.y);
  for (let i = 0; i < 80; i++) await page.mouse.wheel(0, i < 40 ? 40 : -40);
  const wallMs = Date.now() - t0;
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const w = window as unknown as { __t: number[]; __po: PerformanceObserver; __z: number };
    w.__po.disconnect();
    return {
      longTasks: w.__t.length,
      maxLongTaskMs: Math.round(Math.max(0, ...w.__t)),
      minZoom: w.__z,
    };
  });
  return {
    frames: 0,
    meanMs: 0,
    p95Ms: 0,
    maxMs: 0,
    wallMs,
    ...r,
    endZoom: await zoomOf(page),
  };
}

const center = async (page: Page): Promise<Pos> => {
  const box = await page.locator('.flowit').boundingBox();
  return {
    x: (box?.x ?? 0) + (box?.width ?? 800) / 2,
    y: (box?.y ?? 0) + (box?.height ?? 600) / 2,
  };
};

test('10.000/10.000 mit lod: Wheel-Zoom ueber den ganzen Bereich (FL-38) @perf', async ({
  page,
  consoleErrors,
}) => {
  await openStress(page, { nodes: 10_000, edges: 10_000, lod: true });
  await settle(page);
  await view(page, { x: 20, y: 20, zoom: 1 });
  await page.waitForTimeout(500);
  const at = await center(page);
  await wheelRange(page, at); // Aufwaermlauf
  await settle(page);
  const runs: (Stats & { minZoom: number; endZoom: number })[] = [];
  for (let i = 0; i < 2; i++) {
    await view(page, { x: 20, y: 20, zoom: 1 });
    await page.waitForTimeout(600);
    runs.push(await wheelRange(page, at));
    await settle(page);
  }
  report('lod wheel-zoom 10000, 1 -> minZoom -> 1 (2 Laeufe)', runs);
  expect(runs[0]?.minZoom).toBeLessThan(0.15);
  expect(best(runs)).toBeLessThanOrEqual(50);
  expect(consoleErrors).toEqual([]);
});

test('10.000/10.000 mit lod: Pan bei Zoom 0,4 und 0,15, Uebersicht, Auswahl, Doppelklick @perf', async ({
  page,
  consoleErrors,
}) => {
  await openStress(page, { nodes: 10_000, edges: 10_000, lod: true });
  await settle(page);
  const box = await page.locator('.flowit').boundingBox();
  const bx = box?.x ?? 0;
  const by = box?.y ?? 0;
  const panPath = (): Pos[] => {
    const p: Pos[] = [];
    for (let i = 0; i <= 60; i++) p.push({ x: bx + 5 + i * 6, y: by + 5 + i * 2 });
    return p;
  };
  for (const zoom of [0.4, 0.15]) {
    await view(page, { x: 20, y: 20, zoom });
    await page.waitForTimeout(500);
    await gesture(page, panPath(), 'drag');
    await settle(page);
    const runs: Stats[] = [];
    for (let i = 0; i < 2; i++) {
      runs.push(await gesture(page, panPath(), 'drag'));
      await settle(page);
    }
    report(`lod pan bei Zoom ${zoom} (2 Laeufe)`, runs);
    expect(best(runs)).toBeLessThanOrEqual(50);
  }

  // Zoom 0,15: far, kaum HTML-Nodes, Uebersicht im DOM.
  await view(page, { x: 20, y: 20, zoom: 0.15 });
  await page.waitForTimeout(600);
  const htmlNodes = await nodeCount(page);
  report('lod far: HTML-Nodes bei Zoom 0,15', { htmlNodes });
  expect(htmlNodes).toBeLessThanOrEqual(50);
  await expect(page.locator('.flowit-lod-overview')).toHaveCount(1);
  expect(await page.locator('.flowit-lod-node').count()).toBeGreaterThan(0);

  // Klick auf einen Uebersichts-Node selektiert ihn (n0 liegt bei Flow (0,0), Screen (20,20) + Mitte des Nodes).
  const click = { x: bx + 20 + 40 * 0.15, y: by + 20 + 10 * 0.15 };
  await page.mouse.click(click.x, click.y);
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector('.flowit-lod-selected')?.getAttribute('d')),
    )
    .toMatch(/^M0 0/);
  expect(await selected(page)).toContain('n0');

  // Doppelklick zoomt auf 1 am Punkt; danach wieder volle Nodes.
  await page.mouse.dblclick(click.x, click.y);
  await expect.poll(() => zoomOf(page), { timeout: 5000 }).toBeCloseTo(1, 1);
  await expect(page.locator('.flowit-lod-overview')).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator('.flowit-nodes.is-lod-simple')).toHaveCount(0);
  expect(await nodeCount(page)).toBeGreaterThan(0);
  expect(consoleErrors).toEqual([]);
});

test('far ist reine Uebersicht: Drag verschiebt nichts, Pan funktioniert', async ({ page }) => {
  await openStress(page, { nodes: 600, edges: 600, lod: true, culling: '1' });
  await view(page, { x: 20, y: 20, zoom: 0.15 });
  await page.waitForTimeout(500);
  const box = await page.locator('.flowit').boundingBox();
  const bx = box?.x ?? 0;
  const by = box?.y ?? 0;
  const before = await page.evaluate(() => (window as unknown as W).flow.getViewport());
  await page.mouse.move(bx + 26, by + 22);
  await page.mouse.down();
  await page.mouse.move(bx + 126, by + 82, { steps: 5 });
  await page.mouse.up();
  const after = await page.evaluate(() => (window as unknown as W).flow.getViewport());
  // Drag auf einem Node-Rechteck panned den Viewport, kein Node bewegt sich.
  expect(after.x).toBeGreaterThan(before.x + 50);
  expect(await page.locator('.flowit-node:not([hidden])').count()).toBeLessThanOrEqual(5);
});

test('simple blendet Handles aus, ohne Plugin bleibt alles unveraendert', async ({ page }) => {
  await page.goto('/examples/blueprint-comfort/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
  const handleVisibility = () =>
    page.evaluate(() => {
      const el = document.querySelector('.flowit-node .flowit-handle');
      return el ? getComputedStyle(el).visibility : 'none';
    });
  // Ohne Plugin: Handles sichtbar, auch bei kleinem Zoom.
  await view(page, { x: 20, y: 20, zoom: 0.45 });
  await page.waitForTimeout(300);
  expect(await handleVisibility()).toBe('visible');
  await expect(page.locator('.flowit-nodes.is-lod-simple')).toHaveCount(0);
  // Mit Plugin: simple.
  await page.evaluate(() => {
    const w = window as unknown as W;
    w.flow.use(w.Flowit.plugins.lod.lod());
  });
  await page.waitForTimeout(300);
  await expect(page.locator('.flowit-nodes.is-lod-simple')).toHaveCount(1);
  await expect(page.locator('.flowit-edges.is-lod-simple')).toHaveCount(1);
  expect(await handleVisibility()).toBe('hidden');
  // Weder .flowit noch der Viewport bekommen eine Klasse (Faustregel performance.md).
  expect(await page.evaluate(() => document.querySelector('.flowit')?.className)).not.toContain(
    'lod',
  );
  expect(
    await page.evaluate(() => document.querySelector('.flowit-viewport')?.getAttribute('class')),
  ).not.toContain('lod');
  // Hineinzoomen ueber die Hysterese: wieder alles da.
  await view(page, { x: 20, y: 20, zoom: 1 });
  await page.waitForTimeout(300);
  expect(await handleVisibility()).toBe('visible');
  await expect(page.locator('.flowit-nodes.is-lod-simple')).toHaveCount(0);
});

test('nachtraeglich gemountete Nodes tragen die Stufe (Culling)', async ({ page }) => {
  await openStress(page, { nodes: 5000, edges: 5000, lod: true, culling: '1' });
  await view(page, { x: 20, y: 20, zoom: 0.45 });
  await page.waitForTimeout(500);
  await view(page, { x: -4000, y: -1000, zoom: 0.45 });
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => {
    const el = document.querySelector('.flowit-node:not([hidden])');
    return el ? getComputedStyle(el, null).boxShadow : null;
  });
  expect(r).toBe('none');
  await expect(page.locator('.flowit-nodes.is-lod-simple')).toHaveCount(1);
});

// Doku-Screenshots (nur mit FLOWIT_DOC_SHOTS=1): je Stufe, Light und Dark.
for (const theme of ['light', 'dark'] as const) {
  test(`Doku-Screenshots Stufen ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await page.goto('/examples/blueprint-comfort/');
    await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
    await page.evaluate(() => {
      const w = window as unknown as W;
      w.flow.use(w.Flowit.plugins.lod.lod());
    });
    for (const [name, zoom] of [
      ['full', 0.9],
      ['simple', 0.45],
      ['far', 0.2],
    ] as const) {
      await view(page, { x: 40, y: 80, zoom });
      await page.waitForTimeout(700);
      await docShot(page, `docs/screenshots/p26/lod-${name}-${theme}.png`);
    }
    // Viele Nodes: Uebersicht mit Edges und Auswahl.
    await openStress(page, { nodes: 1500, edges: 1500, lod: true });
    await view(page, { x: 40, y: 40, zoom: 0.18 });
    await page.waitForTimeout(700);
    await page.mouse.click(87 + 40 + 3 * 39.6 + 10, 131 + 40 + 3 * 16.2 + 3);
    await page.waitForTimeout(300);
    await docShot(page, `docs/screenshots/p26/lod-far-stress-${theme}.png`);
    expect(await page.evaluate(() => (window as unknown as StressWindow).stress.nodes)).toBe(1500);
  });
}
