import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type N = { id: string; type: string; data: { pins?: { id: string; kind: string }[] } };
type W = {
  flow: {
    getNodes(): N[];
    getNode(id: string): N | undefined;
    addNodes(n: unknown): void;
    updateNode(id: string, p: unknown): void;
    getViewport(): { x: number; y: number; zoom: number };
    setViewport(v: { x: number; y: number; zoom: number }): void;
  };
  sf: {
    path(): string[];
    leave(n?: number): Promise<boolean>;
    enter(id: string): Promise<boolean>;
  };
  hist: { canUndo(): boolean };
  docs: Record<string, { nodes: { id: string }[] }>;
  saveCount(): number;
};
const open = async (page: Page) => {
  await page.goto('/examples/subflows/');
  await expect(page.locator('.flowit-node[data-id="order"]')).toBeVisible();
};
const path = (page: Page) => page.evaluate(() => (window as unknown as W).sf.path().join('/'));
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const crumbs = (page: Page) => page.locator('nav.flowit-subflows .breadcrumb-item');
const current = (page: Page) => page.locator('nav.flowit-subflows [aria-current="page"]');
const saves = (page: Page) => page.evaluate(() => (window as unknown as W).saveCount());

test('Doppelklick öffnet, Änderung, zurück per Breadcrumb speichert, Änderung bleibt', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await expect(page.locator('nav.flowit-subflows')).toHaveAttribute('aria-label', /Unter-Flows/);
  await expect(current(page)).toHaveText('Hauptablauf');
  await node(page, 'order').locator('.flowit-bp-title').dblclick();
  await expect(current(page)).toHaveText('Bestellung');
  expect(await path(page)).toBe('root/order');
  expect(await saves(page)).toBe(1);
  await expect(page.locator('.flowit-live')).toContainText('Bestellung geöffnet');
  await page.evaluate(() =>
    (window as unknown as W).flow.addNodes({
      id: 'neu',
      type: 'default',
      position: { x: 240, y: 200 },
      data: { label: 'Neu' },
    }),
  );
  await crumbs(page).first().locator('button').click();
  await expect(current(page)).toHaveText('Hauptablauf');
  expect(await saves(page)).toBe(2);
  expect(
    await page.evaluate(() =>
      (window as unknown as W).docs.order?.nodes.some((n) => n.id === 'neu'),
    ),
  ).toBe(true);
  await node(page, 'order').locator('.flowit-bp-title').dblclick();
  await expect(node(page, 'neu')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('Enter auf dem fokussierten Node öffnet, Alt+Pfeil hoch kehrt zurück und fokussiert den Node', async ({
  page,
}) => {
  await open(page);
  await node(page, 'order').focus();
  await page.keyboard.press('Enter');
  await expect(current(page)).toHaveText('Bestellung');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(current(page)).toHaveText('Hauptablauf');
  await expect(node(page, 'order')).toBeFocused();
});

test('Sprung über zwei Ebenen, Pins aktualisieren sich, entfallene Pins verlieren ihre Edges', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).sf.enter('order'));
  await node(page, 'pay').locator('.flowit-subflow-open').click();
  await expect(current(page)).toHaveText('Zahlung');
  await expect(crumbs(page)).toHaveCount(3);
  // Neuer Ausgang in "Zahlung", der Eingang "Betrag" entfällt.
  await page.evaluate(() => {
    const { flow } = window as unknown as W;
    flow.addNodes({
      id: 'p-fee',
      type: 'subflow-output',
      position: { x: 480, y: 160 },
      data: { label: 'Gebühr', dataType: 'number' },
    });
  });
  await page.evaluate(() =>
    (window as unknown as { flow: { removeNodes(ids: string[]): void } }).flow.removeNodes([
      'p-in',
    ]),
  );
  await crumbs(page).first().locator('button').click();
  await expect(current(page)).toHaveText('Hauptablauf');
  expect(await path(page)).toBe('root');
  // Zwischenebene "Bestellung" wurde mit neuen Pins gespeichert.
  const pay = await page.evaluate(() => {
    const d = (window as unknown as W).docs.order as unknown as {
      nodes: N[];
      edges: { id: string }[];
    };
    return {
      pins: d.nodes.find((n) => n.id === 'pay')?.data.pins?.map((p) => p.id),
      edges: d.edges.map((e) => e.id),
    };
  });
  expect(pay.pins).toEqual(['p-out', 'p-fee']);
  expect(pay.edges).not.toContain('oe2');
  await page.evaluate(() => (window as unknown as W).sf.enter('order'));
  await expect(node(page, 'pay').locator('.flowit-handle[data-handle="p-fee"]')).toBeAttached();
  await expect(node(page, 'pay').locator('.flowit-handle[data-handle="p-in"]')).toHaveCount(0);
});

test('Zyklus wird abgelehnt und angesagt', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).sf.enter('order'));
  await expect(current(page)).toHaveText('Bestellung');
  await page.evaluate(() => (window as unknown as W).sf.enter('payment'));
  await expect(current(page)).toHaveText('Zahlung');
  await node(page, 'again').locator('.flowit-bp-title').dblclick();
  await expect(page.locator('#error')).toHaveText('cycle: order');
  await expect(page.locator('.flowit-live')).toContainText('schon geöffnet');
  expect(await path(page)).toBe('root/order/payment');
});

test('Speichern schlägt fehl: Ebene bleibt, Fehler gemeldet', async ({ page }) => {
  await open(page);
  await page.locator('#fail-save').check();
  await node(page, 'order').locator('.flowit-bp-title').dblclick();
  await expect(page.locator('#error')).toHaveText('save: root');
  await expect(page.locator('.flowit-live')).toContainText('nicht gespeichert');
  expect(await path(page)).toBe('root');
});

test('Viewport und Undo je Ebene', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { flow } = window as unknown as W;
    flow.updateNode('done', { position: { x: 600, y: 120 } });
    flow.setViewport({ x: 30, y: 40, zoom: 0.8 });
  });
  expect(await page.evaluate(() => (window as unknown as W).hist.canUndo())).toBe(true);
  await page.evaluate(() => (window as unknown as W).sf.enter('order'));
  await expect(current(page)).toHaveText('Bestellung');
  expect(await page.evaluate(() => (window as unknown as W).hist.canUndo())).toBe(false);
  await page.evaluate(() => {
    const { flow } = window as unknown as W;
    flow.updateNode('check', { position: { x: 260, y: 120 } });
    flow.setViewport({ x: -10, y: 5, zoom: 1.2 });
  });
  await page.evaluate(() => (window as unknown as W).sf.leave());
  await expect(current(page)).toHaveText('Hauptablauf');
  expect(await page.evaluate(() => (window as unknown as W).flow.getViewport())).toEqual({
    x: 30,
    y: 40,
    zoom: 0.8,
  });
  // Undo wirkt auf die Hauptebene, nicht auf "Bestellung".
  await page.locator('.flowit').focus();
  await page.keyboard.press('Control+z');
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { flow: { getNode(id: string): { position: { x: number } } } }
        ).flow.getNode('done').position.x,
    ),
  ).toBe(560);
  await page.evaluate(() => (window as unknown as W).sf.enter('order'));
  await expect(current(page)).toHaveText('Bestellung');
  expect(await page.evaluate(() => (window as unknown as W).flow.getViewport())).toEqual({
    x: -10,
    y: 5,
    zoom: 1.2,
  });
  expect(await page.evaluate(() => (window as unknown as W).hist.canUndo())).toBe(true);
});

test.describe('Handy (Touch)', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  for (const theme of ['light', 'dark'] as const) {
    test(`Breadcrumb und Nodes in ${theme}, Handy-Viewport`, async ({ page, consoleErrors }) => {
      await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
      await open(page);
      await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
      await node(page, 'order').locator('.flowit-subflow-open').tap();
      await expect(current(page)).toHaveText('Bestellung');
      await page.waitForTimeout(100);
      await page.screenshot({ path: `test-results/subflows-${theme}.png` });
      const nav = page.locator('nav.flowit-subflows');
      const box = await nav.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
      const colors = await nav.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, fg: s.color };
      });
      expect(colors.bg).not.toBe(colors.fg);
      await crumbs(page).first().locator('button').click();
      await expect(current(page)).toHaveText('Hauptablauf');
      expect(consoleErrors).toEqual([]);
    });
  }
});
