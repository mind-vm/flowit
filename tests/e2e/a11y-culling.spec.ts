import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openStress } from './perf-helpers';

type XY = { x: number; y: number };
type W = {
  flow: {
    getNodes(): { id: string; position: XY }[];
    getViewport(): { x: number; y: number; zoom: number };
    setViewport(v: { x: number; y: number; zoom: number }): void;
    ensureVisible(id: string, o?: { focus?: boolean }): void;
  };
};

test.describe.configure({ timeout: 120_000 });

const active = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id ?? null);
const live = (page: Page) => page.locator('.flowit-live').textContent();
const vp = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getViewport());
const numOf = (id: string | null) => Number((id ?? '').replace('n', ''));

/** Fokussiert einen Node im Sichtbereich, dessen Nachfolger (Dokumentreihenfolge) ausserhalb liegt. */
async function focusLastMounted(page: Page): Promise<string> {
  await page.evaluate(() => {
    const f = (window as unknown as W).flow;
    const n = f.getNodes()[5000];
    if (!n) throw new Error('kein Node');
    f.setViewport({ x: 400 - n.position.x, y: 300 - n.position.y, zoom: 1 });
  });
  await page.waitForTimeout(600);
  const id = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>('.flowit-node:not([hidden])')];
    const root = document.querySelector('.flowit')?.getBoundingClientRect() as DOMRect;
    for (const e of els) {
      const b = e.getBoundingClientRect();
      const inView =
        b.left >= root.left + 20 &&
        b.right <= root.right - 20 &&
        b.top >= root.top + 20 &&
        b.bottom <= root.bottom - 20;
      const i = Number(e.dataset.id?.slice(1));
      const nx = document.querySelector(`.flowit-node[data-id="n${i + 1}"]:not([hidden])`);
      const nb = nx?.getBoundingClientRect();
      const nextIn =
        !!nb &&
        nb.left >= root.left &&
        nb.right <= root.right &&
        nb.top >= root.top &&
        nb.bottom <= root.bottom;
      if (inView && !nextIn) return e.dataset.id ?? '';
    }
    return '';
  });
  expect(id).not.toBe('');
  await page.locator(`.flowit-node[data-id="${id}"]`).focus();
  return id;
}

test('Tab springt zum naechsten Node ausserhalb des Viewports, Shift+Tab zurueck', async ({
  page,
  consoleErrors,
}) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  const first = await focusLastMounted(page);
  const next = `n${numOf(first) + 1}`;
  const before = await vp(page);
  await page.keyboard.press('Tab');
  await expect.poll(() => active(page)).toBe(next);
  const inside = await page.evaluate((id) => {
    const r = document.querySelector('.flowit')?.getBoundingClientRect() as DOMRect;
    const b = document
      .querySelector(`.flowit-node[data-id="${id}"]`)
      ?.getBoundingClientRect() as DOMRect;
    return b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom;
  }, next);
  expect(inside).toBe(true);
  const after = await vp(page);
  expect(after.x !== before.x || after.y !== before.y).toBe(true);
  const text = (await live(page)) ?? '';
  expect(text).toMatch(new RegExp(`^Node \\d[\\d.,]* (of|von) 10[.,]000: Node ${numOf(next)}$`));

  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => active(page)).toBe(first);
  await page.waitForTimeout(300);
  expect(consoleErrors).toEqual([]);
});

test('flow.ensureVisible(id, { focus: true }) fokussiert einen nicht gemounteten Node', async ({
  page,
}) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  expect(await page.locator('.flowit-node[data-id="n9000"]:not([hidden])').count()).toBe(0);
  await page.evaluate(() => (window as unknown as W).flow.ensureVisible('n9000', { focus: true }));
  await expect.poll(() => active(page)).toBe('n9000');
});

test('Tab am Ende der Dokumentreihenfolge verlaesst den Editor', async ({ page }) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  await page.evaluate(() => (window as unknown as W).flow.ensureVisible('n9999', { focus: true }));
  await expect.poll(() => active(page)).toBe('n9999');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(100);
  const inEditor = await page.evaluate(() => !!document.activeElement?.closest('.flowit-nodes'));
  expect(inEditor).toBe(false);
});

test('Pfeiltasten am Rand pannen mit, der Node bleibt im Sichtbereich', async ({ page }) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  const id = await focusLastMounted(page);
  const before = await vp(page);
  for (let i = 0; i < 40; i++) await page.keyboard.press('Shift+ArrowRight');
  const r = await page.evaluate((nid) => {
    const root = document.querySelector('.flowit')?.getBoundingClientRect() as DOMRect;
    const b = document
      .querySelector(`.flowit-node[data-id="${nid}"]`)
      ?.getBoundingClientRect() as DOMRect;
    return { left: b.left, right: b.right, rootRight: root.right, rootLeft: root.left };
  }, id);
  expect(r.right).toBeLessThanOrEqual(r.rootRight);
  expect(r.left).toBeGreaterThanOrEqual(r.rootLeft);
  expect((await vp(page)).x).toBeLessThan(before.x);
  expect(await active(page)).toBe(id);
});

test('Delete auf einem per Tab erreichten Node', async ({ page }) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  const first = await focusLastMounted(page);
  const next = `n${numOf(first) + 1}`;
  await page.keyboard.press('Tab');
  await expect.poll(() => active(page)).toBe(next);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect
    .poll(() =>
      page.evaluate(
        (id) => (window as unknown as W).flow.getNodes().some((n) => n.id === id),
        next,
      ),
    )
    .toBe(false);
  await expect(page.locator('.flowit-live')).toContainText(`Node ${numOf(next)}`);
});

test('Fokus in einer Edge haelt sie gemountet', async ({ page }) => {
  await openStress(page, { nodes: 10_000, edges: 10_000 });
  const id = await page.evaluate(() => {
    const g = document.querySelector<SVGGElement>('.flowit-edge:not([hidden])');
    if (!g) throw new Error('keine Edge');
    g.setAttribute('tabindex', '0');
    g.focus();
    return g.dataset.id ?? '';
  });
  expect(id).not.toBe('');
  await page.evaluate(() =>
    (window as unknown as W).flow.setViewport({ x: -60_000, y: -60_000, zoom: 1 }),
  );
  await page.waitForTimeout(800);
  const state = await page.evaluate((eid) => {
    const g = document.querySelector<SVGGElement>(`.flowit-edge[data-id="${eid}"]`);
    return {
      present: !!g,
      hidden: g ? g.hasAttribute('hidden') : null,
      focused: document.activeElement === g,
    };
  }, id);
  expect(state).toEqual({ present: true, hidden: false, focused: true });
});
