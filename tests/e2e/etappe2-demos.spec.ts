import { docShot, expect, test } from './fixtures';
import { openStress, type StressWindow, taskPerMove } from './perf-helpers';

test.describe.configure({ timeout: 120_000 });

test('Stress-Demo mit 10.000 Nodes laedt ohne Konsolenfehler und meldet rendered', async ({
  page,
  consoleErrors,
}) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  const s = await page.evaluate(() => {
    const w = window as unknown as StressWindow;
    return { nodes: w.stress.nodes, ready: w.stress.readyMs, mounted: w.stress.mountedNodes() };
  });
  expect(s.nodes).toBe(10_000);
  expect(s.ready).not.toBeNull();
  expect(s.mounted).toBeGreaterThan(0); // seit P23 Culling: nur der Sichtbereich
  expect(s.mounted).toBeLessThan(10_000);
  expect(consoleErrors).toEqual([]);
});

test('Stress-Demo: Parameter culling/lod/minimap/boxselect werden ohne Fehler angenommen', async ({
  page,
  consoleErrors,
}) => {
  await openStress(page, {
    nodes: 200,
    edges: 200,
    culling: 'auto',
    lod: true,
    minimap: true,
    boxselect: true,
  });
  expect(consoleErrors).toEqual([]);
});

test('taskPerMove liefert eine Zahl', async ({ page }) => {
  await openStress(page, { nodes: 200, edges: 200 });
  const box = await page.locator('.flowit').boundingBox();
  const path = Array.from({ length: 11 }, (_, i) => ({
    x: (box?.x ?? 0) + 5 + i * 6,
    y: (box?.y ?? 0) + 5 + i * 2,
  }));
  const ms = await taskPerMove(page, path);
  expect(Number.isFinite(ms)).toBe(true);
});

for (const theme of ['light', 'dark'] as const) {
  test(`blueprint-comfort: ohne Konsolenfehler (${theme}), Palette-Vorlagen vollstaendig`, async ({
    page,
    consoleErrors,
  }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await page.goto('/examples/blueprint-comfort/');
    await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    const info = await page.evaluate(() => {
      const p = (window as unknown as { palette: { category: string }[] }).palette;
      return { n: p.length, cats: new Set(p.map((t) => t.category)).size };
    });
    expect(info.n).toBeGreaterThanOrEqual(12);
    expect(info.cats).toBe(4);
    expect(consoleErrors).toEqual([]);
  });
}

test('blueprint-comfort: englische Titel mit ?lang=en', async ({ page, consoleErrors }) => {
  await page.goto('/examples/blueprint-comfort/?lang=en');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
  const titles = await page.evaluate(() =>
    (window as unknown as { palette: { title: string }[] }).palette.map((t) => t.title),
  );
  expect(titles).toContain('Branch');
  expect(consoleErrors).toEqual([]);
});

// Doku-Screenshots (nur mit FLOWIT_DOC_SHOTS=1): Desktop 1280x800 und Handy 390x844, Light und Dark.
for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`Doku-Screenshot blueprint-comfort ${name} ${theme}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
      await page.goto('/examples/blueprint-comfort/');
      await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
      await page.waitForTimeout(400);
      await docShot(page, `docs/screenshots/p22/blueprint-comfort-${name}-${theme}.png`);
    });
  }
}
