import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** P51: Schleifen-Nodes (FL-88) in der Runner-Demo (`?flow=loop`) und ihre Palette-Vorlagen. */

type W = {
  flow: { getNodes(): { id: string; data: { op?: string } }[] };
  palette: unknown[];
};

const open = async (page: Page, theme: string, query: string) => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto(`/examples/runner/${query}`);
};
const node = (page: Page, id: string) => page.locator(`#canvas .flowit-node[data-id="${id}"]`);
const edge = (page: Page, id: string) => page.locator(`#canvas .flowit-edge[data-id="${id}"]`);

for (const theme of ['light', 'dark'] as const) {
  test(`Schleife: Prüfung und Körper je Durchlauf, danach done (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme, '?flow=loop&fast');
    await expect(page.locator('#canvas .flowit-node')).toHaveCount(5);
    await page.click('#run');
    // waehrend des Koerpers ist die Pruefung der Schleife fertig, ihre eingehende Edge bleibt active
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'running');
    await expect(node(page, 'each')).toHaveAttribute('data-flowit-status', 'done');
    await expect(edge(page, 'x1')).toHaveClass(/is-status-active/);
    await expect(edge(page, 'x2')).toHaveClass(/is-status-active/);
    await expect(page.locator('#result')).toHaveText('6', { timeout: 10_000 });
    for (const id of ['start', 'each', 'slow', 'show', 'total'])
      await expect(node(page, id)).toHaveAttribute('data-flowit-status', 'done');
    await expect(node(page, 'total').locator('.flowit-status-badge')).toHaveText('2');
    await expect(edge(page, 'x4')).toHaveClass(/is-status-done/);
    // drei Durchlaeufe, vier Pruefungen im Laufprotokoll
    const log = await page.locator('#log').textContent();
    expect(log?.match(/"id":"slow","status":"running"}/g)?.length).toBe(3);
    expect(log?.match(/"id":"each","status":"running"}/g)?.length).toBe(4);
    expect(consoleErrors).toEqual([]);
  });
}

test('Einzelschritt in der Schleife: ein Körper-Node je Klick', async ({ page, consoleErrors }) => {
  await open(page, 'light', '?flow=loop&fast');
  await page.click('#step'); // start
  await expect(page.locator('#state')).toHaveText('paused');
  await page.click('#step'); // erste Pruefung der Schleife
  await expect(node(page, 'each')).toHaveAttribute('data-flowit-status', 'done');
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'queued');
  await expect(page.locator('#state')).toHaveText('paused');
  await page.click('#step'); // slow, Durchlauf 1
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'done');
  await expect(node(page, 'show')).toHaveAttribute('data-flowit-status', 'queued');
  await page.click('#step'); // show
  await page.click('#step'); // zweite Pruefung
  await expect(node(page, 'each')).toHaveAttribute('data-flowit-status', 'done');
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'queued');
  await expect(page.locator('#state')).toHaveText('paused');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('6', { timeout: 10_000 });
  expect(consoleErrors).toEqual([]);
});

test('Palette: Vorlagen für loop.for-each und loop.while', async ({ page, consoleErrors }) => {
  await open(page, 'light', '?fast');
  await expect(page.locator('#canvas .flowit-node')).toHaveCount(7);
  const box = (await page.locator('#canvas').boundingBox()) as { x: number; y: number };
  await page.mouse.move(box.x + 30, box.y + 30);
  await page.locator('#canvas .flowit').focus();
  await page.keyboard.press(' ');
  const menu = page.locator('.flowit-palette');
  await expect(menu).toBeVisible();
  await menu.locator('input').fill('schleife');
  await expect(menu.locator('[role=option] .flowit-palette-title')).toHaveText([
    'Für jedes',
    'Solange',
  ]);
  await menu.locator('input').fill('solange');
  await page.keyboard.press('Enter');
  const ops = await page.evaluate(() =>
    (window as unknown as W).flow.getNodes().map((n) => n.data.op),
  );
  expect(ops).toContain('loop.while');
  expect(consoleErrors).toEqual([]);
});
