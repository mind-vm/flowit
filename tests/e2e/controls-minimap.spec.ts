import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Pos = { x: number; y: number };
type W = {
  flow: {
    getViewport(): { x: number; y: number; zoom: number };
    getNode(id: string): { position: Pos } | undefined;
    screenToFlow(p: Pos): Pos;
    updateNode(id: string, patch: { position: Pos }): void;
  };
};

const open = async (page: Page) => {
  await page.goto('/examples/comfort-view/');
  await page.waitForSelector('.flowit-minimap-node');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 4);
};
const vp = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getViewport());
const pos = (page: Page, id: string) =>
  page.evaluate((i) => (window as unknown as W).flow.getNode(i)?.position as Pos, id);
const box = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`keine Box: ${sel}`);
  return b;
};

test('Zoom-Buttons und Fit View ändern den Viewport', async ({ page, consoleErrors }) => {
  await open(page);
  const z0 = (await vp(page)).zoom;
  await page.getByRole('button', { name: 'Vergrößern' }).click();
  const z1 = (await vp(page)).zoom;
  expect(z1).toBeGreaterThan(z0);
  await page.getByRole('button', { name: 'Verkleinern' }).click();
  await page.getByRole('button', { name: 'Verkleinern' }).click();
  expect((await vp(page)).zoom).toBeLessThan(z0);
  await page.evaluate(() =>
    (window as unknown as { flow: { setViewport(v: object): void } }).flow.setViewport({
      x: 500,
      y: 500,
      zoom: 1,
    }),
  );
  await page.getByRole('button', { name: 'Alles einpassen' }).click();
  expect((await vp(page)).zoom).toBeCloseTo(z0, 2);
  expect(consoleErrors).toEqual([]);
});

test('Lock verhindert Node-Drag', async ({ page }) => {
  await open(page);
  const drag = async () => {
    const b = await box(page, '.flowit-node[data-id="a"]');
    await page.mouse.move(b.x + 20, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 80, b.y + 50, { steps: 5 });
    await page.mouse.up();
  };
  const p0 = await pos(page, 'a');
  await page.getByRole('button', { name: 'Bearbeiten sperren' }).click();
  await expect(page.locator('.flowit-controls-btn.is-lock')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await drag();
  expect(await pos(page, 'a')).toEqual(p0);
  await page.getByRole('button', { name: 'Bearbeiten freigeben' }).click();
  await drag();
  const p1 = await pos(page, 'a');
  expect(p1.x).toBeGreaterThan(p0.x + 20);
});

test('MiniMap-Klick zentriert den Viewport auf den Punkt', async ({ page }) => {
  await open(page);
  const m = await box(page, '.flowit-minimap-svg');
  // Rechtecke von "Weit weg" (Node d) in der Karte anpeilen.
  const d = await box(page, '.flowit-minimap-node:nth-child(4)');
  const x = d.x + d.width / 2;
  const y = d.y + d.height / 2;
  expect(x).toBeGreaterThan(m.x);
  await page.mouse.click(x, y);
  const root = await box(page, '.flowit');
  const c = await page.evaluate(
    ([cx, cy]) => (window as unknown as W).flow.screenToFlow({ x: cx as number, y: cy as number }),
    [root.width / 2, root.height / 2],
  );
  const dn = await pos(page, 'd');
  // Mitte des Containers liegt nahe der Mitte von Node d (Node ca. 150x40, Toleranz 1 px Karte ~ 5 Flow-px).
  expect(Math.abs(c.x - (dn.x + 75))).toBeLessThan(40);
  expect(Math.abs(c.y - (dn.y + 20))).toBeLessThan(40);
});

test('MiniMap folgt dem Node-Drag', async ({ page }) => {
  await open(page);
  const before = await box(page, '.flowit-minimap-node:nth-child(1)');
  const b = await box(page, '.flowit-node[data-id="a"]');
  await page.mouse.move(b.x + 20, b.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 20, b.y + 110, { steps: 6 });
  await page.mouse.up();
  const after = await box(page, '.flowit-minimap-node:nth-child(1)');
  expect(Math.abs(after.y - before.y) + Math.abs(after.x - before.x)).toBeGreaterThan(2);
});
