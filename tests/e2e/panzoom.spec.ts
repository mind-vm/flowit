import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Vp = { x: number; y: number; zoom: number };
type W = {
  flow: {
    getViewport(): Vp;
    setViewport(v: Vp, o?: { duration?: number }): void;
    fitView(o?: object): void;
    screenToFlow(p: { x: number; y: number }): { x: number; y: number };
    on(n: string, cb: () => void): void;
  };
};

const open = async (page: Page) => {
  await page.goto('/examples/panzoom/');
  await page.waitForSelector('.flowit-node');
  await page.evaluate(() => (window as unknown as W).flow.setViewport({ x: 0, y: 0, zoom: 1 }));
};
const vp = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getViewport());
const rootBox = async (page: Page) => {
  const b = await page.locator('.flowit').boundingBox();
  if (!b) throw new Error('kein Root');
  return b;
};
const flowAt = (page: Page, x: number, y: number) =>
  page.evaluate(([a, b]) => (window as unknown as W).flow.screenToFlow({ x: a, y: b }), [x, y] as [
    number,
    number,
  ]);

test('Pane-Drag verschiebt um das Delta', async ({ page }) => {
  await open(page);
  const b = await rootBox(page);
  const x = b.x + 20;
  const y = b.y + b.height - 20;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y - 30, { steps: 5 });
  await page.mouse.up();
  const v = await vp(page);
  expect(v.x).toBeCloseTo(60, 0);
  expect(v.y).toBeCloseTo(-30, 0);
});

test('Wheel-Zoom haelt den Flow-Punkt unter dem Cursor, Zoom wird geklemmt', async ({ page }) => {
  await open(page);
  const b = await rootBox(page);
  await page.mouse.move(b.x + 300, b.y + 200);
  const before = await flowAt(page, 300, 200);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await vp(page)).zoom).toBeGreaterThan(1);
  const after = await flowAt(page, 300, 200);
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await vp(page)).zoom).toBeCloseTo(4, 5);
  for (let i = 0; i < 80; i++) await page.mouse.wheel(0, 100);
  await expect.poll(async () => (await vp(page)).zoom).toBeCloseTo(0.1, 5);
});

test('Wheel ueber .nowheel scrollt das Element, nicht den Viewport', async ({ page }) => {
  await open(page);
  const box = page.locator('#nowheel-box');
  await box.hover();
  await page.mouse.wheel(0, 40);
  await expect.poll(() => box.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect((await vp(page)).zoom).toBe(1);
});

test('Drag auf .nopan pannt nicht', async ({ page }) => {
  await open(page);
  const n = page.locator('.flowit-node', { hasText: 'Fixiert' });
  const b = await n.boundingBox();
  if (!b) throw new Error('kein Node');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 50, b.y + b.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  expect(await vp(page)).toEqual({ x: 0, y: 0, zoom: 1 });
});

test.describe('Touch', () => {
  test.use({ hasTouch: true });
  test('Pinch mit zwei Touch-Pointern zoomt', async ({ page }) => {
    await open(page);
    const b = await rootBox(page);
    const cdp = await page.context().newCDPSession(page);
    const cy = b.y + b.height - 40;
    const cx = b.x + 300;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', d: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints:
          type === 'touchEnd'
            ? []
            : [
                { x: cx - d, y: cy, id: 1 },
                { x: cx + d, y: cy, id: 2 },
              ],
      });
    await touch('touchStart', 40);
    await touch('touchMove', 60);
    await touch('touchMove', 80);
    await touch('touchEnd', 80);
    expect((await vp(page)).zoom).toBeCloseTo(2, 1);
  });
});

test('fitView umschliesst alle Nodes, auch animiert', async ({ page }) => {
  await open(page);
  const check = async () => {
    const r = await page.evaluate(() => {
      const root = document.querySelector('.flowit')?.getBoundingClientRect();
      const rects = [...document.querySelectorAll('.flowit-node')].map((n) =>
        n.getBoundingClientRect(),
      );
      return { root, rects };
    });
    if (!r.root) throw new Error('kein Root');
    for (const n of r.rects) {
      expect(n.left).toBeGreaterThanOrEqual(r.root.left - 1);
      expect(n.top).toBeGreaterThanOrEqual(r.root.top - 1);
      expect(n.right).toBeLessThanOrEqual(r.root.right + 1);
      expect(n.bottom).toBeLessThanOrEqual(r.root.bottom + 1);
    }
  };
  await page.evaluate(() => (window as unknown as W).flow.fitView());
  await check();
  await page.evaluate(() => (window as unknown as W).flow.setViewport({ x: 0, y: 0, zoom: 1 }));
  await page.evaluate(
    () =>
      new Promise<void>((res) => {
        const f = (window as unknown as W).flow;
        f.on('viewportchangeend', () => res());
        f.fitView({ duration: 200 });
      }),
  );
  await check();
});
