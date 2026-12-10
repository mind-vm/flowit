import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Pos = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
type W = {
  flow: {
    getNode(id: string): { position: Pos } | undefined;
    getNodes(): unknown[];
    getEdges(): unknown[];
    getSelection(): { nodes: string[]; edges: string[] };
  };
  changes: { transient: boolean; origin: string; changes: { prev?: { position?: Pos } }[] }[];
};

const open = async (page: Page) => {
  await page.goto('/examples/drag/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const pos = (page: Page, id: string) =>
  page.evaluate((i) => (window as unknown as W).flow.getNode(i)?.position as Pos, id);
const sel = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getSelection());
const count = (page: Page, what: 'getNodes' | 'getEdges') =>
  page.evaluate((w) => (window as unknown as W).flow[w]().length, what);
const mid = (b: Box): Pos => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const header = async (page: Page, id: string): Promise<Pos> => {
  const b = await node(page, id).boundingBox();
  if (!b) throw new Error('kein Node');
  return { x: b.x + 20, y: b.y + 10 };
};
const boxOf = async (loc: ReturnType<typeof node>): Promise<Box> => {
  const b = await loc.boundingBox();
  if (!b) throw new Error('keine Box');
  return b;
};
const dragBy = async (page: Page, from: Pos, dx: number, dy: number) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  await page.mouse.up();
};
const zoom = (page: Page) =>
  page.evaluate(() => {
    const m = /scale\(([-\d.]+)\)/.exec(
      (document.querySelector('.flowit-viewport') as HTMLElement).style.transform,
    );
    return Number(m?.[1]);
  });

test('Drag bewegt Node (gerastert) und Edge mit, genau ein finales ChangeSet', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const before = await pos(page, 'b');
  const edge = page.locator('.flowit-edge[data-id="e1"] .flowit-edge-path');
  const d0 = await edge.getAttribute('d');
  const z = await zoom(page);
  await dragBy(page, await header(page, 'b'), 100, 60);
  const after = await pos(page, 'b');
  expect(after.x % 20).toBe(0);
  expect(after.y % 20).toBe(0);
  expect(Math.abs(after.x - before.x - 100 / z)).toBeLessThanOrEqual(10 / z + 1);
  expect(after.y).not.toBe(before.y);
  expect(await edge.getAttribute('d')).not.toBe(d0);
  const sets = await page.evaluate(() => (window as unknown as W).changes);
  const final = sets.filter((s) => !s.transient);
  expect(final).toHaveLength(1);
  expect(final[0]?.origin).toBe('user');
  expect(final[0]?.changes[0]?.prev?.position).toEqual(before);
  expect(sets.filter((s) => s.transient).length).toBeGreaterThan(0);
  await expect(node(page, 'b')).not.toHaveClass(/is-dragging/);
  expect(consoleErrors).toEqual([]);
});

test('Klick unter 3 px ist kein Drag, selektiert aber', async ({ page }) => {
  await open(page);
  const before = await pos(page, 'a');
  const c = await header(page, 'a');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 2, c.y + 1);
  await page.mouse.up();
  expect(await pos(page, 'a')).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as W).changes.length)).toBe(0);
  await expect(node(page, 'a')).toHaveClass(/is-selected/);
});

test('Drag aus Input und .nodrag bewegt nicht', async ({ page }) => {
  await open(page);
  const c0 = await pos(page, 'c');
  const d0 = await pos(page, 'd');
  await dragBy(page, mid(await boxOf(node(page, 'c').locator('input'))), 80, 40);
  await dragBy(page, mid(await boxOf(node(page, 'd').locator('.nodrag'))), 80, 40);
  expect(await pos(page, 'c')).toEqual(c0);
  expect(await pos(page, 'd')).toEqual(d0);
});

test('Selektion: Toggle, Multi-Drag, Klick ins Leere', async ({ page }) => {
  await open(page);
  await node(page, 'a').click({ position: { x: 20, y: 10 } });
  await node(page, 'b').click({ position: { x: 20, y: 10 }, modifiers: ['Shift'] });
  expect((await sel(page)).nodes.sort()).toEqual(['a', 'b']);
  await expect(node(page, 'b')).toHaveClass(/is-selected/);
  const a0 = await pos(page, 'a');
  const b0 = await pos(page, 'b');
  const z = await zoom(page);
  await dragBy(page, await header(page, 'a'), 120, 40);
  const a1 = await pos(page, 'a');
  const b1 = await pos(page, 'b');
  expect(a1.x - a0.x).toBeGreaterThan(0);
  expect(a1.x - a0.x).toBe(b1.x - b0.x);
  expect(a1.y - a0.y).toBe(b1.y - b0.y);
  expect(Math.abs(a1.x - a0.x - 120 / z)).toBeLessThanOrEqual(10 / z + 1);
  await node(page, 'a').click({ position: { x: 20, y: 10 }, modifiers: ['Shift'] });
  expect((await sel(page)).nodes).toEqual(['b']);
  const root = await boxOf(page.locator('.flowit'));
  await page.mouse.click(root.x + 5, root.y + 5);
  expect(await sel(page)).toEqual({ nodes: [], edges: [] });
});

test('Edge-Klick selektiert, Delete entfernt die Edge', async ({ page }) => {
  await open(page);
  const pt = await page
    .locator('.flowit-edge[data-id="e3"] .flowit-edge-hit')
    .evaluate((p: SVGPathElement) => {
      const q = p.getPointAtLength(p.getTotalLength() / 2);
      const m = p.getScreenCTM() as DOMMatrix;
      return { x: q.x * m.a + m.e, y: q.y * m.d + m.f };
    });
  await page.mouse.click(pt.x, pt.y);
  expect((await sel(page)).edges).toEqual(['e3']);
  await page.keyboard.press('Delete');
  expect(await count(page, 'getEdges')).toBe(2);
});

test('Delete entfernt Nodes samt Edges, Backspace im Input nichts', async ({ page }) => {
  await open(page);
  await node(page, 'c').locator('input').click();
  await page.keyboard.press('Backspace');
  expect(await count(page, 'getNodes')).toBe(5);
  await node(page, 'a').click({ position: { x: 20, y: 10 } });
  await node(page, 'f').click({ position: { x: 20, y: 10 }, modifiers: ['Shift'] });
  await page.keyboard.press('Backspace');
  expect(await count(page, 'getNodes')).toBe(4);
  expect(await count(page, 'getEdges')).toBe(1);
  await expect(node(page, 'f')).toHaveCount(1);
  await page.keyboard.press('Escape');
  expect(await sel(page)).toEqual({ nodes: [], edges: [] });
});
