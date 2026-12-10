import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    getNode(id: string): { position: { x: number; y: number } } | undefined;
    getSelection(): { nodes: string[]; edges: string[] };
    getViewport(): { x: number; y: number; zoom: number };
  };
};

const open = async (page: Page, query = '') => {
  await page.goto(`/examples/comfort-edit/${query}`);
  await expect(page.locator('.flowit-node')).toHaveCount(5);
};
const sel = async (page: Page) =>
  (await page.evaluate(() => (window as unknown as W).flow.getSelection())).nodes.sort();
const viewport = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getViewport());
/** Screen-Position eines Flow-Punktes. */
const at = async (page: Page, x: number, y: number) => {
  const b = await page.locator('.flowit').boundingBox();
  if (!b) throw new Error('kein Canvas');
  const v = await viewport(page);
  return { x: b.x + v.x + x * v.zoom, y: b.y + v.y + y * v.zoom };
};
const boxDrag = async (page: Page, a: { x: number; y: number }, b: { x: number; y: number }) => {
  await page.mouse.move(a.x, a.y);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
};

test('Box (partial) waehlt beruehrte Nodes', async ({ page, consoleErrors }) => {
  await open(page);
  // Box von leerer Stelle ueber A und die obere Haelfte von E
  await boxDrag(page, await at(page, 10, 10), await at(page, 200, 270));
  expect(await sel(page)).toEqual(['a', 'e']);
  await expect(page.locator('.flowit-box-select')).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test('Box (full) waehlt nur vollstaendig umschlossene Nodes', async ({ page }) => {
  await open(page, '?mode=full');
  const a = await page.locator('.flowit-node[data-id="a"]').boundingBox();
  const e = await page.locator('.flowit-node[data-id="e"]').boundingBox();
  if (!a || !e) throw new Error('keine Nodes');
  // Box umschliesst A ganz, E nur zur Haelfte
  await boxDrag(
    page,
    { x: a.x - 10, y: a.y - 10 },
    { x: a.x + a.width + 10, y: e.y + e.height / 2 },
  );
  expect(await sel(page)).toEqual(['a']);
});

test('Shift+Klick auf Node bleibt Toggle, Pan ohne Shift unveraendert', async ({ page }) => {
  await open(page);
  const node = (id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
  await node('a').click({ position: { x: 20, y: 10 } });
  await node('b').click({ position: { x: 20, y: 10 }, modifiers: ['Shift'] });
  expect(await sel(page)).toEqual(['a', 'b']);
  await node('a').click({ position: { x: 20, y: 10 }, modifiers: ['Shift'] });
  expect(await sel(page)).toEqual(['b']);

  const before = await viewport(page);
  const p = await at(page, 10, 400);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y - 30, { steps: 5 });
  await page.mouse.up();
  const after = await viewport(page);
  expect(Math.round(after.x - before.x)).toBe(60);
  expect(Math.round(after.y - before.y)).toBe(-30);
  await expect(page.locator('.flowit-box-select')).toHaveCount(0);
});

test('Helper Line erscheint und Node rastet ein', async ({ page }) => {
  await open(page);
  const c = await page.locator('.flowit-node[data-id="c"]').boundingBox();
  if (!c) throw new Error('kein Node');
  const start = { x: c.x + 20, y: c.y + 10 };
  const z = (await viewport(page)).zoom;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // C (y 200) um 157 hoch: 43, knapp unter der Oberkante von A und B (y 40)
  await page.mouse.move(start.x + 1, start.y - 80 * z, { steps: 4 });
  await page.mouse.move(start.x + 1, start.y - 157 * z, { steps: 4 });
  await expect(page.locator('.flowit-helper-line').first()).toBeAttached();
  await page.mouse.up();
  const pos = await page.evaluate(() => (window as unknown as W).flow.getNode('c')?.position);
  expect(pos).toEqual({ x: 300, y: 40 });
  await expect(page.locator('.flowit-helper-line')).toHaveCount(0);
});
