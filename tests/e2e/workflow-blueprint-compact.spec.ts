import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type W = {
  flow: {
    getEdges(): { source: string; sourceHandle: string; target: string; targetHandle: string }[];
  };
  compactIds: string[];
};

const COND = '#prüfung/branch:über Limit#cond';
const TIMEOUT = '#zahlung/wait:signal zahlungseingang#timeout';
const NICHT = 'demo:nicht';

const open = async (page: Page, theme: 'light' | 'dark' = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/examples/workflow-blueprint/compact.html');
  await page.waitForSelector('body[data-ready="1"]');
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const center = async (page: Page, sel: string) => {
  const b = (await page.locator(sel).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test('>, ?? und NICHT sind kompakt: kein Kopf, Titel zwischen den Spalten', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  // Die Fixture (Golden aus thinking-core) setzt compact an 11 Nodes, die Demo fuegt NICHT hinzu.
  const ids = await page.evaluate(() => (window as never as W).compactIds);
  expect(ids).toHaveLength(12);
  expect(ids).toEqual(expect.arrayContaining([COND, TIMEOUT, NICHT, '#const:LIMIT']));
  await expect(page.locator('.flowit-bp.is-compact')).toHaveCount(12);
  for (const [id, title] of [
    [COND, '>'],
    [TIMEOUT, 'Standard (??)'],
    [NICHT, 'NICHT'],
  ] as const) {
    const n = node(page, id);
    await expect(n).toHaveClass(/is-compact/);
    await expect(n.locator('.flowit-bp-header')).toHaveCount(0);
    await expect(n.locator('.flowit-bp-body > .flowit-bp-title')).toHaveText(title);
    // Titel steht zwischen Eingangs- und Ausgangsspalte.
    const [inp, t, out] = await Promise.all(
      ['.flowit-bp-col.is-in', '.flowit-bp-title', '.flowit-bp-col.is-out'].map(
        async (s) => (await n.locator(s).boundingBox())?.x ?? Number.NaN,
      ),
    );
    expect(inp).toBeLessThanOrEqual(t as number);
    expect(t).toBeLessThan(out as number);
  }
  // Das Feld des ??-Nodes bleibt wie sonst.
  await expect(node(page, TIMEOUT).locator('.flowit-bp-pin[data-pin="a:1"] input')).toHaveValue(
    '30d',
  );
  // Nodes ohne compact behalten ihren Kopf.
  await expect(node(page, 'prüfung/approval:finance').locator('.flowit-bp-header')).toHaveCount(1);
  await expect(page.locator('.flowit-bp:not(.is-compact) .flowit-bp-header')).toHaveCount(15);
  expect(consoleErrors).toEqual([]);
});

test('Verbinden wie sonst: > (Ausgang) auf NICHT (Eingang)', async ({ page, consoleErrors }) => {
  await open(page);
  const edges = () =>
    page.evaluate(
      (n) => (window as never as W).flow.getEdges().filter((e) => e.target === n),
      NICHT,
    );
  expect(await edges()).toEqual([]);
  const from = await center(
    page,
    `.flowit-node[data-id="${COND}"] .flowit-handle[data-handle="v:"]`,
  );
  const to = await center(page, `.flowit-node[data-id="${NICHT}"] .flowit-handle[data-handle="a"]`);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  const e = await edges();
  expect(e.map((x) => [x.source, x.sourceHandle, x.targetHandle])).toEqual([[COND, 'v:', 'a']]);
  await expect(node(page, NICHT).locator('.flowit-handle[data-handle="a"]')).toHaveClass(
    /is-connected/,
  );
  // Die bestehende Kante des >-Ausgangs zur Verzweigung bleibt (Daten-Ausgang ohne Grenze).
  const cond = await page.evaluate(
    (c) => (window as never as W).flow.getEdges().filter((x) => x.source === c).length,
    COND,
  );
  expect(cond).toBe(2);
  expect(consoleErrors).toEqual([]);
});

test('kompakt ist niedriger als derselbe Node ohne compact; Umschalten baut neu auf', async ({
  page,
}) => {
  await open(page);
  const heights = () =>
    page.evaluate(
      (ids) =>
        ids.map((id) => {
          const el = document.querySelector(`.flowit-node[data-id="${id}"]`) as HTMLElement;
          return el.offsetHeight;
        }),
      [COND, TIMEOUT, NICHT],
    );
  const compact = await heights();
  await page.locator('#compact').uncheck();
  await expect(page.locator('.flowit-bp.is-compact')).toHaveCount(0);
  await expect(node(page, NICHT).locator('.flowit-bp-header .flowit-bp-title')).toHaveText('NICHT');
  const full = await heights();
  for (let i = 0; i < full.length; i++) expect(compact[i]).toBeLessThan(full[i] as number);
  await page.locator('#compact').check();
  await expect(page.locator('.flowit-bp.is-compact')).toHaveCount(12);
  expect(await heights()).toEqual(compact);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Rand in der Node-Farbe, Screenshot ${theme}`, async ({ page, consoleErrors }) => {
    await open(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    const [border, color, title, bg] = await node(page, COND).evaluate((el) => {
      const s = getComputedStyle(el);
      const t = getComputedStyle(el.querySelector('.flowit-bp-title') as HTMLElement);
      return [
        s.borderTopColor,
        s.getPropertyValue('--flowit-bp-c').trim(),
        t.color,
        s.backgroundColor,
      ];
    });
    expect(color).not.toBe('');
    // Rand = --flowit-bp-c (indigo), nicht der neutrale Node-Rand.
    const indigo = await page.evaluate((c) => {
      const d = document.createElement('div');
      d.style.color = c;
      document.body.append(d);
      const v = getComputedStyle(d).color;
      d.remove();
      return v;
    }, color);
    expect(border).toBe(indigo);
    expect(title).not.toBe(bg);
    // Auswahl: Rand in der Akzentfarbe wie bei jedem Node, nicht von der Node-Farbe ueberdeckt.
    await node(page, COND).locator('.flowit-bp-title').click();
    await expect(node(page, COND)).toHaveClass(/is-selected/);
    const accent = await page.locator('#canvas > .flowit').evaluate((el) => {
      const d = document.createElement('div');
      d.style.color = 'var(--flowit-accent)';
      el.append(d);
      const v = getComputedStyle(d).color;
      d.remove();
      return v;
    });
    expect(accent).not.toBe(indigo);
    // border-color hat eine Transition (node.css): auf den Endwert warten.
    await expect
      .poll(() => node(page, COND).evaluate((el) => getComputedStyle(el).borderTopColor))
      .toBe(accent);
    await node(page, COND).scrollIntoViewIfNeeded();
    await docShot(page, `docs/screenshots/p59/workflow-blueprint-compact-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}
