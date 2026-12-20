import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    toJSON(): {
      nodes: { id: string; position: { x: number; y: number }; data?: { collapsed?: boolean } }[];
    };
    setNodeStatus(id: string, s: string): void;
  };
  hist: { undo(): boolean };
};

const open = async (page: Page, theme: string) => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/frames/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 4);
};
const visibleNodes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.flowit-node:not(.flowit-comment)')]
      .filter((el) => !el.hidden && el.offsetParent !== null)
      .map((el) => el.dataset.id)
      .sort(),
  );
const edges = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<SVGElement>('.flowit-edge')]
      .filter((g) => g.querySelector('.flowit-edge-path')?.getAttribute('d'))
      .map((g) => g.dataset.id)
      .sort(),
  );
const pos = (page: Page, id: string) =>
  page.evaluate(
    (i) => (window as unknown as W).flow.toJSON().nodes.find((n) => n.id === i)?.position,
    id,
  );

for (const theme of ['light', 'dark'] as const) {
  test(`Rahmen einklappen, Kanten am Rahmen, Undo (${theme})`, async ({ page, consoleErrors }) => {
    await open(page, theme);
    // "Buchung" ist im Dokument eingeklappt: Buchen/Bezahlen verborgen, Kanten nach aussen enden am Rahmen.
    expect(await visibleNodes(page)).toEqual(['check', 'done', 'in', 'ok']);
    expect(await edges(page)).toEqual(['check-ok', 'in-check', 'ok-post', 'pay-done']);
    const booking = page.locator('.flowit-node[data-id="booking"]');
    await expect(booking).toHaveClass(/is-collapsed/);
    await expect(booking.locator('.flowit-comment-summary')).toHaveText('2');
    const head = await booking.locator('.flowit-comment-head').boundingBox();
    const end = await page.evaluate(() => {
      const p = document.querySelector<SVGPathElement>(
        '.flowit-edge[data-id="ok-post"] .flowit-edge-path',
      );
      const len = p?.getTotalLength() ?? 0;
      const pt = p?.getPointAtLength(len);
      const m = p?.getScreenCTM();
      return pt && m ? { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f } : null;
    });
    expect(head && end).toBeTruthy();
    if (head && end) {
      expect(Math.abs(end.x - head.x)).toBeLessThan(3);
      expect(end.y).toBeGreaterThan(head.y);
      expect(end.y).toBeLessThan(head.y + head.height);
    }

    // "Prüfung" per Pfeil einklappen: Prüfen/Freigeben weg, innere Kante weg.
    const review = page.locator('.flowit-node[data-id="review"]');
    await review.locator('.flowit-comment-toggle').click();
    await expect(review).toHaveClass(/is-collapsed/);
    await expect(review.locator('.flowit-comment-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect.poll(() => visibleNodes(page)).toEqual(['done', 'in']);
    // ok-post verbindet jetzt zwei eingeklappte Rahmen und bleibt sichtbar.
    await expect.poll(() => edges(page)).toEqual(['in-check', 'ok-post', 'pay-done']);

    await page.click('#undo');
    await expect.poll(() => visibleNodes(page)).toEqual(['check', 'done', 'in', 'ok']);
    await expect(review).not.toHaveClass(/is-collapsed/);

    // Aufklappen von "Buchung" per Klick.
    await booking.locator('.flowit-comment-toggle').click();
    await expect
      .poll(() => visibleNodes(page))
      .toEqual(['check', 'done', 'in', 'ok', 'pay', 'post']);
    await expect.poll(() => edges(page)).toHaveLength(5);
    const json = await page.evaluate(() => (window as unknown as W).flow.toJSON());
    expect(json.nodes.find((n) => n.id === 'booking')?.data?.collapsed).toBeUndefined();
    expect(consoleErrors).toEqual([]);
  });
}

test('Laufstatus der Mitglieder im Kopf des eingeklappten Rahmens', async ({ page }) => {
  await open(page, 'light');
  const sum = page.locator('.flowit-node[data-id="booking"] .flowit-comment-summary');
  await expect(sum).not.toHaveAttribute('data-status', /./);
  await page.evaluate(() => (window as unknown as W).flow.setNodeStatus('post', 'running'));
  await expect(sum).toHaveAttribute('data-status', 'running');
  await page.evaluate(() => (window as unknown as W).flow.setNodeStatus('pay', 'error'));
  await expect(sum).toHaveAttribute('data-status', 'error');
  await page.evaluate(() => {
    const f = (window as unknown as W).flow;
    f.setNodeStatus('post', 'done');
    f.setNodeStatus('pay', 'done');
  });
  await expect(sum).toHaveAttribute('data-status', 'done');
});

test('eingeklappten Rahmen ziehen nimmt verborgene Mitglieder mit', async ({ page }) => {
  await open(page, 'light');
  const before = await pos(page, 'post');
  const head = await page
    .locator('.flowit-node[data-id="booking"] .flowit-comment-title')
    .boundingBox();
  if (!head) throw new Error('kein Kopf');
  await page.mouse.move(head.x + 10, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + 40, head.y + 80, { steps: 5 });
  await page.mouse.up();
  const after = await pos(page, 'post');
  expect(after && before && after.y - before.y).toBeGreaterThan(20);
});

test("extent: 'parent' haelt den Schritt im Rahmen", async ({ page }) => {
  await open(page, 'light');
  const box = await page.locator('.flowit-node[data-id="check"]').boundingBox();
  if (!box) throw new Error('kein Node');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 400, box.y - 300, { steps: 6 });
  await page.mouse.up();
  const p = await pos(page, 'check');
  // Rahmen "Prüfung" liegt bei (200, -20); Kopfzeile 32.
  expect(p).toEqual({ x: 200, y: 12 });
});
