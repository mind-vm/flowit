import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    getNodes(): { id: string; position: { x: number; y: number } }[];
    getEdges(): { id: string; source: string; target: string }[];
    getSelection(): { nodes: string[]; edges: string[] };
  };
  changes: { origin: string; changes: { type: string }[] }[];
};

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const open = async (page: Page) => {
  await page.goto('/examples/comfort-menu/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 2);
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const nodes = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getNodes());
const edges = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getEdges());
const sel = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getSelection());
const mod = 'Control';
const hasFragment = (page: Page) =>
  page.waitForFunction(() =>
    navigator.clipboard.readText().then((t) => t.includes('flowit-fragment')),
  );

test('Kopieren und Einfügen: neue IDs, Edge zwischen kopierten Nodes, ein ChangeSet', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await node(page, 'a').click();
  await node(page, 'b').click({ modifiers: ['Shift'] });
  await page.keyboard.press(`${mod}+c`);
  await hasFragment(page);
  await page.evaluate(() => ((window as unknown as W).changes.length = 0));
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(async () => (await nodes(page)).length).toBe(5);
  const fresh = (await nodes(page)).filter((n) => !['a', 'b', 'c'].includes(n.id));
  expect(fresh).toHaveLength(2);
  const es = await edges(page);
  expect(es).toHaveLength(3);
  const ne = es.find((e) => !['e1', 'e2'].includes(e.id));
  expect(fresh.map((n) => n.id).sort()).toEqual([ne?.source, ne?.target].sort());
  expect((await sel(page)).nodes.sort()).toEqual(fresh.map((n) => n.id).sort());
  const sets = await page.evaluate(() => (window as unknown as W).changes);
  expect(sets).toHaveLength(1);
  expect(sets[0]?.origin).toBe('user');
  expect(consoleErrors).toEqual([]);
});

test('Duplizieren und Ausschneiden', async ({ page }) => {
  await open(page);
  await node(page, 'c').click();
  await page.keyboard.press(`${mod}+d`);
  await expect.poll(async () => (await nodes(page)).length).toBe(4);
  await page.keyboard.press(`${mod}+x`);
  await expect.poll(async () => (await nodes(page)).length).toBe(3);
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(async () => (await nodes(page)).length).toBe(4);
});

test('Einfügen aus fremdem Text wird ignoriert', async ({ page }) => {
  await open(page);
  await node(page, 'a').click();
  await page.keyboard.press(`${mod}+c`);
  await hasFragment(page);
  await page.evaluate(() => navigator.clipboard.writeText('nur ein Text'));
  await page.keyboard.press(`${mod}+v`);
  await page.waitForTimeout(200);
  expect(await nodes(page)).toHaveLength(3);
});

test('Kontextmenü: öffnet an Position, Eintrag führt Aktion aus', async ({ page }) => {
  await open(page);
  const box = await node(page, 'c').boundingBox();
  if (!box) throw new Error('keine Box');
  await node(page, 'c').click({ button: 'right' });
  const menu = page.locator('.flowit-context-menu');
  await expect(menu).toBeVisible();
  const m = await menu.boundingBox();
  expect(Math.abs((m?.x ?? 0) - (box.x + box.width / 2))).toBeLessThan(box.width);
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
  await menu.getByRole('menuitem', { name: /Löschen/ }).click();
  await expect(menu).toHaveCount(0);
  expect((await nodes(page)).map((n) => n.id)).not.toContain('c');
});

test('Kontextmenü: Escape und Klick außen schließen', async ({ page }) => {
  await open(page);
  const menu = page.locator('.flowit-context-menu');
  await node(page, 'a').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // Das Menü verbraucht Escape: die Selektion bleibt.
  expect((await sel(page)).nodes).toEqual(['a']);
  await node(page, 'a').click({ button: 'right' });
  await expect(menu).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(menu).toHaveCount(0);
});

test('Kontextmenü auf Pane: Einfügen an Klickposition', async ({ page }) => {
  await open(page);
  await node(page, 'a').click();
  await page.keyboard.press(`${mod}+c`);
  await hasFragment(page);
  const canvas = await page.locator('#canvas').boundingBox();
  if (!canvas) throw new Error('kein Canvas');
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height - 30, {
    button: 'right',
  });
  await page
    .locator('.flowit-context-menu')
    .getByRole('menuitem', { name: /Einfügen/ })
    .click();
  await expect.poll(async () => (await nodes(page)).length).toBe(4);
});
