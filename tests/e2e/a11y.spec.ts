import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Pos = { x: number; y: number };
type W = {
  flow: { getNode(id: string): { position: Pos } | undefined };
  changes: { transient: boolean; changes: unknown[] }[];
};

const open = async (page: Page) => {
  await page.goto('/examples/drag/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};
const pos = (page: Page, id: string) =>
  page.evaluate((i) => (window as unknown as W).flow.getNode(i)?.position as Pos, id);
const live = (page: Page) => page.locator('.flowit-live');
const focusedId = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);

/** Tab, bis ein Node den Fokus hat (hoechstens 6 Schritte). */
async function tabToNode(page: Page): Promise<string> {
  await page.locator('.flowit').focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    const cls = await page.evaluate(() => String(document.activeElement?.className ?? ''));
    if (cls.includes('flowit-node')) return (await focusedId(page)) as string;
  }
  throw new Error('Tab erreicht keinen Node');
}

test('Nodes sind per Tab erreichbar und tragen role und aria-label', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  expect(await tabToNode(page)).toBe('a');
  const el = page.locator('.flowit-node[data-id="a"]');
  await expect(el).toHaveAttribute('role', 'group');
  await expect(el).toHaveAttribute('aria-label', 'A');
  expect(consoleErrors).toEqual([]);
});

test('Enter selektiert, Pfeiltaste verschiebt (Raster), Shift = 10x, ein ChangeSet je Taste', async ({
  page,
}) => {
  await open(page);
  await tabToNode(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('.flowit-node[data-id="a"]')).toHaveAttribute(
    'aria-label',
    'A, ausgewählt',
  );
  const p0 = await pos(page, 'a');
  await page.evaluate(() => {
    (window as unknown as W).changes.length = 0;
  });
  await page.keyboard.press('ArrowRight');
  expect(await pos(page, 'a')).toEqual({ x: p0.x + 20, y: p0.y });
  await page.keyboard.press('Shift+ArrowDown');
  expect(await pos(page, 'a')).toEqual({ x: p0.x + 20, y: p0.y + 200 });
  const sets = await page.evaluate(() => (window as unknown as W).changes);
  expect(sets).toHaveLength(2);
  expect(sets.every((s) => !s.transient && s.changes.length === 1)).toBe(true);
  await expect(live(page)).toContainText('A verschoben nach');
});

test('Delete per Tastatur loescht und sagt es an; Fokus bleibt im Container', async ({ page }) => {
  await open(page);
  await tabToNode(page);
  await page.keyboard.press('Space');
  await page.keyboard.press('Delete');
  await expect(page.locator('.flowit-node[data-id="a"]')).toHaveCount(0);
  await expect(live(page)).toContainText('Gelöscht: A, 2 Verbindungen');
  const inside = await page.evaluate(() =>
    document.querySelector('.flowit')?.contains(document.activeElement),
  );
  expect(inside).toBe(true);
});

test('Live-Region ist aria-live polite', async ({ page }) => {
  await open(page);
  await expect(live(page)).toHaveAttribute('aria-live', 'polite');
});
