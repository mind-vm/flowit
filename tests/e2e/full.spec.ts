import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type N = {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
};
type W = {
  flow: {
    getNodes(): N[];
    getSelection(): { nodes: string[] };
  };
};
const nodes = (page: Page) => page.evaluate(() => (window as never as W).flow.getNodes());

const open = async (page: Page, size = { width: 1280, height: 800 }) => {
  await page.setViewportSize(size);
  await page.goto('/examples/full/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 6);
  await page.waitForTimeout(400);
};

test('Palette: Klick fügt einen Node hinzu und wählt ihn aus', async ({ page, consoleErrors }) => {
  await open(page);
  await page.locator('[data-palette="Aufgabe"]').click();
  expect(await nodes(page)).toHaveLength(7);
  expect(await page.evaluate(() => (window as never as W).flow.getSelection().nodes)).toHaveLength(
    1,
  );
  await expect(page.locator('#inspector input[aria-label="Titel"]')).toHaveValue('Aufgabe');
  expect(consoleErrors).toEqual([]);
});

test('Palette: Drag & Drop setzt den Node unter den Zeiger', async ({ page }) => {
  await open(page);
  const canvas = await page.locator('#canvas').boundingBox();
  if (!canvas) throw new Error('kein Canvas');
  await page
    .locator('[data-palette="Entscheidung"]')
    .dragTo(page.locator('#canvas'), { targetPosition: { x: 200, y: 120 } });
  const ns = await nodes(page);
  expect(ns).toHaveLength(7);
  const added = ns.find((n) => n.type === 'decision' && n.id !== 'ok');
  expect(added).toBeTruthy();
  const box = await page.locator(`.flowit-node[data-id="${added?.id}"]`).boundingBox();
  if (!box) throw new Error('Node nicht sichtbar');
  // Der Zeiger (200, 120 im Canvas) liegt innerhalb des neuen Nodes.
  expect(box.x - canvas.x).toBeLessThanOrEqual(200);
  expect(box.x - canvas.x + box.width).toBeGreaterThanOrEqual(200);
  expect(box.y - canvas.y).toBeLessThanOrEqual(120);
  expect(box.y - canvas.y + box.height).toBeGreaterThanOrEqual(120);
});

test('Inspector ändert data und Position über die API', async ({ page }) => {
  await open(page);
  await page.locator('.flowit-node[data-id="check"]').click();
  const title = page.locator('#inspector input[aria-label="Titel"]');
  await expect(title).toHaveValue('Antrag prüfen');
  await title.fill('Neu geprüft');
  await expect(page.locator('.flowit-node[data-id="check"] .flowit-node-title')).toHaveText(
    'Neu geprüft',
  );
  await expect(title).toBeFocused();
  await page.locator('#inspector input[aria-label="X"]').fill('300');
  const n = (await nodes(page)).find((x) => x.id === 'check');
  expect(n?.data.label).toBe('Neu geprüft');
  expect(n?.position.x).toBe(300);
  await page.locator('#inspector').getByRole('button', { name: 'Node löschen' }).click();
  expect(await nodes(page)).toHaveLength(5);
});

test('Rückgängig und Wiederholen über die Schaltflächen', async ({ page }) => {
  await open(page);
  await expect(page.locator('#undo')).toBeDisabled();
  await page.locator('[data-palette="Ende"]').click();
  await expect(page.locator('#undo')).toBeEnabled();
  await page.locator('#undo').click();
  expect(await nodes(page)).toHaveLength(6);
  await page.locator('#redo').click();
  expect(await nodes(page)).toHaveLength(7);
});

test('Modus-Umschalter wechselt zwischen Standard und Blueprint und merkt sich beide Dokumente', async ({
  page,
}) => {
  await open(page);
  await page.locator('[data-palette="Ende"]').click();
  await page.locator('[data-mode="blueprint"]').click();
  await expect(page.locator('.flowit-node[data-id="llm"]')).toBeVisible();
  await expect(page.locator('[data-palette="LLM-Aufruf"]')).toBeVisible();
  await page.locator('[data-mode="standard"]').click();
  await expect(page.locator('.flowit-node')).toHaveCount(7);
});

test('Speichern und Laden über den Browser-Speicher', async ({ page }) => {
  await open(page);
  const download = page.waitForEvent('download');
  await page.locator('#save').click();
  expect((await download).suggestedFilename()).toBe('flowit-standard.json');
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('flowit-full-demo') ?? 'null'),
  );
  expect(stored.mode).toBe('standard');
  expect(stored.flow.nodes).toHaveLength(6);
  await page.locator('[data-palette="Start"]').click();
  expect(await nodes(page)).toHaveLength(7);
  await page.locator('#load').click();
  await expect(page.locator('.flowit-node')).toHaveCount(6);
});

test('Handy: Palette und Inspector sind Offcanvas', async ({ page, consoleErrors }) => {
  await open(page, { width: 390, height: 844 });
  await expect(page.locator('#palette-panel')).toBeHidden();
  await page.getByRole('button', { name: 'Bausteine' }).click();
  await expect(page.locator('#palette-panel')).toBeVisible();
  await page.locator('[data-palette="Aufgabe"]').click();
  await expect(page.locator('#palette-panel')).toBeHidden();
  expect(await nodes(page)).toHaveLength(7);
  await page.getByRole('button', { name: /Eigenschaften/ }).click();
  await expect(page.locator('#inspector-panel')).toBeVisible();
  await expect(page.locator('#inspector input[aria-label="Titel"]')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('Blueprint-Demo: Ausschnitt zeigt alle Nodes (auch auf dem Handy)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/examples/blueprint/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 6);
  await page.waitForTimeout(400);
  const c = await page.locator('#canvas').boundingBox();
  if (!c) throw new Error('kein Canvas');
  for (const n of await page.locator('.flowit-node').all()) {
    const b = await n.boundingBox();
    if (!b) throw new Error('Node ohne Box');
    expect(b.x).toBeGreaterThanOrEqual(c.x - 1);
    expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width + 1);
    expect(b.y).toBeGreaterThanOrEqual(c.y - 1);
    expect(b.y + b.height).toBeLessThanOrEqual(c.y + c.height + 1);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`Screenshots Gesamtdemo ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await open(page);
    await page.locator('.flowit-node[data-id="check"]').click();
    await docShot(page, `docs/screenshots/p16/full-desktop-${theme}.png`);
    await open(page, { width: 390, height: 844 });
    await docShot(page, `docs/screenshots/p16/full-mobile-${theme}.png`);
    await page.locator('.flowit-node[data-id="check"]').click();
    await page.getByRole('button', { name: /Eigenschaften/ }).click();
    await page.waitForTimeout(400);
    await docShot(page, `docs/screenshots/p16/full-mobile-inspector-${theme}.png`);
  });
}

// P30: Kommentar-Rahmen, Suchmenü (Palette) und Detailstufen in der Gesamtdemo.
test('Gesamtdemo: Taste c legt einen Kommentar-Rahmen um die Auswahl', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.locator('.flowit-node[data-id="check"]').click();
  await page.locator('.flowit-node[data-id="ok"]').click({ modifiers: ['Shift'] });
  await page.keyboard.press('c');
  const frame = (await nodes(page)).find((n) => n.type === 'comment');
  expect(frame).toBeTruthy();
  await expect(page.locator('.flowit-comment').first()).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

const openBlueprintPalette = async (page: Page) => {
  await page.locator('[data-mode="blueprint"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
  await page.waitForTimeout(300);
  const c = (await page.locator('.flowit').boundingBox()) as {
    x: number;
    y: number;
    height: number;
  };
  await page.mouse.move(c.x + 300, c.y + c.height - 260);
  await page.locator('.flowit').focus();
  await page.keyboard.press(' ');
  await expect(page.locator('.flowit-palette')).toBeVisible();
};

test('Gesamtdemo: Blueprint-Modus öffnet das Suchmenü mit Leertaste, Enter legt einen Node an', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await openBlueprintPalette(page);
  const menu = page.locator('.flowit-palette');
  await expect(menu.locator('[role=option]')).toHaveCount(6);
  await menu.locator('input').fill('http');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  expect(await nodes(page)).toHaveLength(6);
  expect(consoleErrors).toEqual([]);
});

test('Gesamtdemo: bei kleinem Zoom schaltet lod auf die einfache Darstellung', async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    (window as never as { flow: { setViewport(v: object): void } }).flow.setViewport({
      x: 0,
      y: 0,
      zoom: 0.45,
    }),
  );
  await expect(page.locator('.flowit-nodes.is-lod-simple')).toHaveCount(1);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Screenshots Gesamtdemo P30 ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await open(page);
    await page.locator('.flowit-node[data-id="check"]').click();
    await page.locator('.flowit-node[data-id="ok"]').click({ modifiers: ['Shift'] });
    await page.keyboard.press('c');
    await page.waitForTimeout(300);
    await docShot(page, `docs/screenshots/p30/full-comment-${theme}.png`);
    await openBlueprintPalette(page);
    await docShot(page, `docs/screenshots/p30/full-palette-${theme}.png`);
  });
}

test('Screenshots Demo-Übersicht und Stress mit lod/culling (P30)', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/examples/');
  await expect(page.locator('[data-demo="stress-lod"]')).toBeVisible();
  await docShot(page, 'docs/screenshots/p30/examples-index.png');
  for (const theme of ['light', 'dark'] as const) {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await page.goto('/examples/stress/?nodes=10000&edges=10000&lod=1&culling=auto&minimap=1');
    await page.waitForFunction(
      () => (window as never as { stress: { readyMs: number | null } }).stress.readyMs !== null,
    );
    await page.waitForTimeout(500);
    await docShot(page, `docs/screenshots/p30/stress-10k-${theme}.png`);
    await page.evaluate(() =>
      (window as never as { flow: { fitView(o?: object): void } }).flow.fitView({ padding: 0.02 }),
    );
    await page.waitForTimeout(1500);
    await docShot(page, `docs/screenshots/p30/stress-10k-far-${theme}.png`);
  }
});
