import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    getNodes(): { id: string; position: { x: number; y: number } }[];
    getEdges(): { id: string; source: string; target: string }[];
    toJSON(): unknown;
  };
  hist: { canUndo(): boolean; canRedo(): boolean; undo(): boolean; redo(): boolean };
};
type P = { x: number; y: number };

const mod = 'Control';
const open = async (page: Page) => {
  await page.goto('/examples/history/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 1);
  await page.waitForTimeout(100);
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const nodes = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getNodes());
const edges = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as W).flow.getEdges().map((e) => `${e.source}>${e.target}`),
  );
const pos = async (page: Page, id: string) =>
  (await nodes(page)).find((n) => n.id === id)?.position;
const center = async (loc: ReturnType<typeof node>): Promise<P> => {
  const b = await loc.boundingBox();
  if (!b) throw new Error('keine Box');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const handle = (page: Page, n: string, h: string): Promise<P> =>
  page.evaluate(
    ([nn, hh]) => {
      const r = document
        .querySelector(`.flowit-node[data-id="${nn}"] .flowit-handle[data-handle="${hh}"]`)
        ?.getBoundingClientRect() as DOMRect;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    [n, h],
  );
async function drag(page: Page, from: P, to: P) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}
const undo = (page: Page) => page.keyboard.press(`${mod}+z`);
const redo = (page: Page) => page.keyboard.press(`${mod}+Shift+z`);

test('Drag: ein Schritt, Undo/Redo per Tastatur und Buttons mit disabled-Zustand', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#redo')).toBeDisabled();
  const start = await pos(page, 'b');
  const c = await center(node(page, 'b'));
  await drag(page, c, { x: c.x + 60, y: c.y + 40 });
  const moved = await pos(page, 'b');
  expect(moved?.x).toBeGreaterThan((start?.x ?? 0) + 20);
  await expect(page.locator('#undo')).toBeEnabled();
  await undo(page);
  expect(await pos(page, 'b')).toEqual(start);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#redo')).toBeEnabled();
  await redo(page);
  expect(await pos(page, 'b')).toEqual(moved);
  await undo(page);
  await page.keyboard.press(`${mod}+y`);
  expect(await pos(page, 'b')).toEqual(moved);
  await page.locator('#undo').click();
  expect(await pos(page, 'b')).toEqual(start);
  await page.locator('#redo').click();
  expect(await pos(page, 'b')).toEqual(moved);
  expect(consoleErrors).toEqual([]);
});

test('Resize ist ein Schritt', async ({ page }) => {
  await open(page);
  await node(page, 'a').click();
  const before = await node(page, 'a').boundingBox();
  const h = await center(page.locator('.flowit-resize-handle.is-se'));
  await drag(page, h, { x: h.x + 70, y: h.y + 40 });
  const after = await node(page, 'a').boundingBox();
  expect(after?.width).toBeGreaterThan((before?.width ?? 0) + 50);
  await undo(page);
  await expect
    .poll(async () => Math.round((await node(page, 'a').boundingBox())?.width ?? 0))
    .toBe(Math.round(before?.width ?? 0));
  await redo(page);
  await expect
    .poll(async () => Math.round((await node(page, 'a').boundingBox())?.width ?? 0))
    .toBe(Math.round(after?.width ?? 0));
});

test('Connect mit replaceOnMax (remove+add) ist ein Schritt', async ({ page }) => {
  await open(page);
  expect(await edges(page)).toEqual(['a>c']);
  await drag(page, await handle(page, 'b', 'out'), await handle(page, 'c', 'in'));
  expect(await edges(page)).toEqual(['b>c']);
  await undo(page);
  expect(await edges(page)).toEqual(['a>c']);
  await redo(page);
  expect(await edges(page)).toEqual(['b>c']);
});

test('Löschen mit Kaskade und Paste sind je ein Schritt', async ({ page }) => {
  await open(page);
  await node(page, 'c').click();
  await page.keyboard.press('Delete');
  expect((await nodes(page)).map((n) => n.id)).not.toContain('c');
  expect(await edges(page)).toEqual([]);
  await undo(page);
  expect((await nodes(page)).map((n) => n.id)).toContain('c');
  expect(await edges(page)).toEqual(['a>c']);

  // Paste: Duplizieren (Mod+D) legt Node an, ein Undo entfernt ihn wieder.
  await page.keyboard.press(`${mod}+d`);
  await expect.poll(async () => (await nodes(page)).length).toBe(5);
  await undo(page);
  await expect.poll(async () => (await nodes(page)).length).toBe(4);
  await redo(page);
  await expect.poll(async () => (await nodes(page)).length).toBe(5);
});

test('Eigene Anwendung wird nicht aufgezeichnet, fromJSON leert den Stapel', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as W & { flow: { updateNode(id: string, p: unknown): void } };
    w.flow.updateNode('a', { position: { x: 10, y: 10 } });
    w.hist.undo();
  });
  expect(await page.evaluate(() => (window as unknown as W).hist.canUndo())).toBe(false);
  expect(await page.evaluate(() => (window as unknown as W).hist.canRedo())).toBe(true);
  await page.evaluate(() => {
    const w = window as unknown as W & { flow: { fromJSON(j: unknown): void } };
    w.flow.fromJSON(w.flow.toJSON());
  });
  await expect(page.locator('#redo')).toBeDisabled();
  await expect(page.locator('#undo')).toBeDisabled();
});

test('Texteingabe wird zusammengefasst und ein Undo stellt den Ausgangstext her', async ({
  page,
}) => {
  await open(page);
  const input = node(page, 'd').locator('input');
  await input.click();
  await page.keyboard.type('hallo');
  await page.waitForTimeout(700);
  await page.locator('#undo').click();
  await expect(input).toHaveValue('');
  await expect(page.locator('#undo')).toBeDisabled();
});
