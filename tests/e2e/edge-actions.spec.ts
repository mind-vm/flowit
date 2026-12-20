import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type F = {
  getEdges(): { id: string; source: string; target: string; sourceHandle: string }[];
  getNodes(): { id: string; type: string; data: { title?: string } }[];
  setSelection(s: object): void;
};
type W = { std: F; bp: F; bpHistory: { undo(): boolean } };

const open = async (page: Page) => {
  await page.goto('/examples/edge-actions/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};

/** Mittelpunkt des sichtbaren Pfads einer Edge in Bildschirmkoordinaten. */
const mid = (page: Page, canvas: string, id: string) =>
  page.evaluate(
    ([c, e]) => {
      const p = document.querySelector(
        `${c} .flowit-edge[data-id="${e}"] .flowit-edge-path`,
      ) as SVGPathElement;
      const pt = p.getPointAtLength(p.getTotalLength() * 0.3);
      const m = p.getScreenCTM() as DOMMatrix;
      return { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f };
    },
    [canvas, id],
  );

for (const theme of ['light', 'dark'] as const) {
  test(`Hover zeigt die Leiste, + fügt ein, Undo nimmt alles zurück (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await open(page);
    const bar = page.locator('#std .flowit-edge-actions');
    await expect(bar).toBeHidden();
    const p = await mid(page, '#std', 'e1');
    await page.mouse.move(p.x, p.y);
    await expect(bar).toBeVisible();
    // Der Weg zum Knopf (Edge verlassen) laesst die Leiste stehen.
    await bar.locator('.is-insert').click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as W).std.getNodes().length))
      .toBe(4);
    const edges = await page.evaluate(() => (window as unknown as W).std.getEdges());
    expect(edges.find((e) => e.id === 'e1')?.target).toBe('step1');
    expect(edges.some((e) => e.source === 'step1' && e.target === 'b')).toBe(true);
    await page.click('#undo');
    await expect
      .poll(() => page.evaluate(() => (window as unknown as W).std.getEdges()))
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: 'e1', target: 'b' })]));
    expect(await page.evaluate(() => (window as unknown as W).std.getNodes().length)).toBe(3);
    expect(await page.evaluate(() => (window as unknown as W).std.getEdges().length)).toBe(2);
    expect(consoleErrors).toEqual([]);
  });
}

test('Auswahl zeigt die Leiste unter dem Label; × entfernt; Nur-Lese blendet aus', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).std.setSelection({ edges: ['e2'] }));
  const bar = page.locator('#std .flowit-edge-actions');
  await expect(bar).toBeVisible();
  const lab = await page.locator('#std .flowit-edge-label[data-id="e2"]').boundingBox();
  const b = await bar.boundingBox();
  expect(b && lab && b.y >= lab.y + lab.height - 1).toBe(true);
  await page.click('#ro');
  await expect(bar).toBeHidden();
  await page.click('#ro');
  await expect(bar).toBeVisible();
  await bar.locator('.is-remove').click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as W).std.getEdges().map((e) => e.id)))
    .toEqual(['e1']);
  expect(consoleErrors).toEqual([]);
});

test('Blueprint: + öffnet die Palette am Labelpunkt, Auswahl schaltet den Node ein', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).bp.setSelection({ edges: ['x1'] }));
  await page.locator('#bp .flowit-edge-actions .is-insert').click();
  const menu = page.locator('#bp .flowit-palette');
  await expect(menu).toBeVisible();
  // Gefiltert nach dem Exec-Ausgang: „Zahl“ hat keinen Exec-Eingang.
  await expect(menu.locator('.flowit-palette-title', { hasText: 'Zahl' })).toHaveCount(0);
  await menu.locator('.flowit-palette-input').fill('warten');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  const st = await page.evaluate(() => {
    const f = (window as unknown as W).bp;
    return { nodes: f.getNodes(), edges: f.getEdges() };
  });
  const wait = st.nodes.find((n) => n.data.title === 'Warten');
  expect(wait).toBeDefined();
  expect(st.edges.find((e) => e.id === 'x1')?.target).toBe(wait?.id);
  expect(
    st.edges.some((e) => e.source === wait?.id && e.sourceHandle === 'next' && e.target === 'end'),
  ).toBe(true);
  expect(await page.evaluate(() => (window as unknown as W).bpHistory.undo())).toBe(true);
  expect(await page.evaluate(() => (window as unknown as W).bp.getEdges())).toEqual([
    expect.objectContaining({ id: 'x1', target: 'end' }),
  ]);
  expect(consoleErrors).toEqual([]);
});
