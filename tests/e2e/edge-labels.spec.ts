import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    getEdges(): { id: string; target: string }[];
    getNodes(): { id: string }[];
    getSelection(): { nodes: string[]; edges: string[] };
    getViewport(): { x: number; y: number; zoom: number };
  };
};

const open = async (page: Page) => {
  await page.goto('/examples/edge-labels/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};

for (const theme of ['light', 'dark'] as const) {
  test(`eigener Label-Inhalt sitzt am Labelpunkt (${theme})`, async ({ page, consoleErrors }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await open(page);
    const yes = page.locator('.flowit-edge-label[data-id="e2"]');
    await expect(yes).toHaveClass(/is-custom/);
    await expect(yes.locator('.demo-cond-pill')).toHaveText('ja');
    await expect(page.locator('.flowit-edge-label[data-id="e3"] .demo-cond-pill')).toHaveText(
      'nein',
    );
    // Label ohne edge.label ist trotzdem sichtbar (nur der Knopf).
    await expect(page.locator('.flowit-edge-label[data-id="e1"] .demo-cond-add')).toBeVisible();
    const gap = await page.evaluate(() => {
      const l = document.querySelector('.flowit-edge-label[data-id="e2"]') as HTMLElement;
      const p = document.querySelector(
        '.flowit-edge[data-id="e2"] .flowit-edge-path',
      ) as SVGPathElement;
      const pt = p.getPointAtLength(p.getTotalLength() / 2);
      const m = p.getScreenCTM() as DOMMatrix;
      const r = l.getBoundingClientRect();
      return Math.hypot(
        r.left + r.width / 2 - (pt.x * m.a + m.e),
        r.top + r.height / 2 - (pt.y * m.d + m.f),
      );
    });
    // smoothstep: Labelpunkt liegt in der Mitte zwischen den Enden, nicht zwingend auf halber Pfadlaenge.
    expect(gap).toBeLessThan(60);
    expect(consoleErrors).toEqual([]);
  });
}

test('Knopf im Label fügt ein, ohne Pan oder Kantenauswahl', async ({ page, consoleErrors }) => {
  await open(page);
  const before = await page.evaluate(() => (window as unknown as W).flow.getViewport());
  const add = page.locator('.flowit-edge-label[data-id="e1"] .demo-cond-add');
  const box = await add.boundingBox();
  if (!box) throw new Error('kein Knopf');
  // Ziehen auf dem Knopf darf nicht pannen.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 60, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as unknown as W).flow.getViewport())).toEqual(before);
  await add.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as W).flow.getNodes().length))
    .toBe(5);
  const st = await page.evaluate(() => {
    const f = (window as unknown as W).flow;
    return { edges: f.getEdges(), sel: f.getSelection() };
  });
  expect(st.edges.find((e) => e.id === 'e1')?.target).toBe('neu1');
  expect(st.edges.some((e) => e.id === 'neu1-check')).toBe(true);
  expect(st.sel.edges).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('Nicht interaktiver Inhalt lässt Klicks durch; Entf im Knopf löscht nichts', async ({
  page,
}) => {
  await open(page);
  const pill = page.locator('.flowit-edge-label[data-id="e2"] .demo-cond-pill');
  const b = await pill.boundingBox();
  if (!b) throw new Error('kein Label');
  const under = await page.evaluate(
    ([x, y]: number[]) =>
      (document.elementFromPoint(x as number, y as number) as Element).closest(
        '.flowit-edge-label',
      ) === null,
    [b.x + b.width / 2, b.y + b.height / 2],
  );
  expect(under).toBe(true);
  await page.evaluate(() =>
    (window as unknown as { flow: { setSelection(s: object): void } }).flow.setSelection({
      edges: ['e2'],
    }),
  );
  await expect(page.locator('.flowit-edge-label[data-id="e2"]')).toHaveClass(/is-selected/);
  await page.locator('.flowit-edge-label[data-id="e2"] .demo-cond-add').focus();
  await page.keyboard.press('Delete');
  expect(await page.evaluate(() => (window as unknown as W).flow.getEdges().length)).toBe(3);
});

test('Lauf zählt, Nur-Lese blendet den Knopf aus, Export zeichnet das Label', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.click('#run');
  await expect(page.locator('.flowit-edge-label[data-id="e1"] .demo-cond-count')).toHaveText('1×');
  await expect(page.locator('.flowit-edge-label[data-id="e1"]')).toHaveClass(/is-status-done/);
  await page.click('#ro');
  await expect(page.locator('.flowit-edge-label[data-id="e1"] .demo-cond-add')).toBeHidden();
  await page.click('#svg');
  await expect(page.locator('#out svg text', { hasText: 'ja · 1×' })).toHaveCount(1);
  expect(consoleErrors).toEqual([]);
});
