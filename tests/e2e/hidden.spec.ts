import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    getSelection(): { nodes: string[]; edges: string[] };
    setSelection(s: object): void;
    toJSON(): { nodes: { id: string; hidden?: boolean }[] };
  };
};

const open = async (page: Page) => {
  await page.goto('/examples/hidden/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};
const visibleNodes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.flowit-node')]
      .filter((el) => !el.hidden && el.offsetParent !== null)
      .map((el) => el.dataset.id)
      .sort(),
  );
/** Anzahl der Rechtecke in der MiniMap (je Rechteck ein `M` im Pfad). */
const minimapRects = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.flowit-minimap-nodes path')].reduce(
      (n, p) => n + ((p.getAttribute('d') ?? '').match(/M/g)?.length ?? 0),
      0,
    ),
  );

for (const theme of ['light', 'dark'] as const) {
  test(`verborgener Fehlerpfad und technische Schritte (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await open(page);
    expect(await visibleNodes(page)).toEqual(['check', 'in', 'ok', 'pay']);
    await expect.poll(() => minimapRects(page)).toBe(4);
    await page.click('#errors');
    await expect
      .poll(() => visibleNodes(page))
      .toEqual(['alert', 'check', 'in', 'ok', 'pay', 'retry']);
    await expect(page.locator('.flowit-edge[data-id="check-retry"]')).toHaveCount(1);
    await expect.poll(() => minimapRects(page)).toBe(6);
    await page.click('#tech');
    await expect.poll(async () => (await visibleNodes(page)).length).toBe(8);
    // Technische Schritte sind nur voruebergehend verborgen: nie im Dokument.
    const json = await page.evaluate(() => (window as unknown as W).flow.toJSON());
    expect(json.nodes.filter((n) => n.hidden).map((n) => n.id)).toEqual([]);
    await page.click('#errors');
    await expect.poll(() => visibleNodes(page)).not.toContain('retry');
    const json2 = await page.evaluate(() => (window as unknown as W).flow.toJSON());
    expect(json2.nodes.filter((n) => n.hidden).map((n) => n.id)).toEqual(['retry', 'alert']);
    expect(consoleErrors).toEqual([]);
  });
}

test('Box-Select und Fit View ignorieren Verborgenes', async ({ page }) => {
  await open(page);
  const canvas = page.locator('#canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('kein Canvas');
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, box.y + box.height - 5, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const sel = await page.evaluate(() => (window as unknown as W).flow.getSelection().nodes.sort());
  expect(sel).toEqual(['check', 'in', 'ok', 'pay']);
  // Fit View richtet sich nach dem Sichtbaren: mit Fehlerpfad (weiter unten) verschiebt sich der Ausschnitt.
  const vp = () =>
    page.evaluate(() =>
      (
        window as unknown as { flow: { getViewport(): { x: number; y: number; zoom: number } } }
      ).flow.getViewport(),
    );
  await page.click('#fit');
  const a = await vp();
  await page.click('#errors');
  await page.click('#fit');
  await expect
    .poll(async () => {
      const b = await vp();
      return b.y !== a.y || b.zoom !== a.zoom;
    })
    .toBe(true);
});
