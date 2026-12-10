import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    updateNode(id: string, p: object): void;
    updateEdge(id: string, p: object): void;
    setSelection(s: object): void;
  };
};

const open = async (page: Page) => {
  await page.goto('/examples/edges/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};

test('Label sitzt am Mittelpunkt und folgt dem Verschieben', async ({ page, consoleErrors }) => {
  await open(page);
  const label = page.locator('.flowit-edge-label[data-id="e1"]');
  await expect(label).toHaveText('offen');
  const gap = () =>
    page.evaluate(() => {
      const l = document.querySelector('.flowit-edge-label[data-id="e1"]') as HTMLElement;
      const p = document.querySelector(
        '.flowit-edge[data-id="e1"] .flowit-edge-path',
      ) as SVGPathElement;
      const pt = p.getPointAtLength(p.getTotalLength() / 2);
      const m = p.getScreenCTM() as DOMMatrix;
      const lr = l.getBoundingClientRect();
      return Math.hypot(
        lr.left + lr.width / 2 - (pt.x * m.a + m.e),
        lr.top + lr.height / 2 - (pt.y * m.d + m.f),
      );
    });
  expect(await gap()).toBeLessThanOrEqual(3);
  const before = await label.boundingBox();
  await page.evaluate(() =>
    (window as unknown as W).flow.updateNode('b', { position: { x: 420, y: 120 } }),
  );
  await expect.poll(async () => (await label.boundingBox())?.x).not.toBe(before?.x);
  expect(await gap()).toBeLessThanOrEqual(3);
  expect(consoleErrors).toEqual([]);
});

test('Marker, eigener Edge-Type, Decorator, Selektionsfarbe', async ({ page }) => {
  await open(page);
  await expect(page.locator('.flowit-edge[data-id="e1"] marker .flowit-edge-arrow')).toHaveCount(1);
  await expect(page.locator('.flowit-edge[data-id="e2"] marker .is-closed')).toHaveCount(1);
  expect(
    await page.locator('.flowit-edge[data-id="e1"] .flowit-edge-path').getAttribute('marker-end'),
  ).toMatch(/^url\(#/);
  await expect(page.locator('.flowit-edge[data-id="e3"]')).toHaveClass(/is-warn/);
  await expect(page.locator('.flowit-edge[data-id="e3"]')).toHaveClass(/is-animated/);
  const d = await page.locator('.flowit-edge[data-id="e3"] .flowit-edge-path').getAttribute('d');
  expect(d).toMatch(/^M [\d. -]+ L .* L .* L /);

  const colors = () =>
    page.evaluate(() => {
      const c = (s: string) => getComputedStyle(document.querySelector(s) as Element);
      return {
        marker: c('.flowit-edge[data-id="e1"] .flowit-edge-arrow').stroke,
        path: c('.flowit-edge[data-id="e1"] .flowit-edge-path').stroke,
        label: c('.flowit-edge-label[data-id="e1"]').borderTopColor,
      };
    });
  const idle = await colors();
  expect(idle.marker).toBe(idle.path);
  await page.evaluate(() => (window as unknown as W).flow.setSelection({ edges: ['e1'] }));
  await expect(page.locator('.flowit-edge-label[data-id="e1"]')).toHaveClass(/is-selected/);
  await page.waitForTimeout(300);
  const sel = await colors();
  expect(sel.marker).toBe(sel.path);
  expect(sel.marker).not.toBe(idle.marker);
  expect(sel.label).toBe(sel.path);

  await page.evaluate(() => document.documentElement.setAttribute('data-bs-theme', 'dark'));
  await page.waitForTimeout(300);
  const dark = await colors();
  expect(dark.marker).toBe(dark.path);

  await page.evaluate(() =>
    (window as unknown as W).flow.updateEdge('e1', { label: '', markerEnd: 'none' }),
  );
  await expect(page.locator('.flowit-edge-label[data-id="e1"]')).toBeHidden();
  await expect(page.locator('.flowit-edge[data-id="e1"] marker')).toHaveCount(0);
});
