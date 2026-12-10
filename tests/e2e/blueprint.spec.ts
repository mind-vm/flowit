import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type P = { x: number; y: number };
type W = {
  flow: {
    getEdges(): { source: string; sourceHandle: string; target: string; targetHandle: string }[];
    getNode(id: string): { data: { values?: Record<string, unknown> } };
  };
};

const open = async (page: Page) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/examples/blueprint/');
  await page.waitForFunction(
    () => document.querySelectorAll('.flowit-node').length === 6 && !!(window as never as W).flow,
  );
  await page.waitForTimeout(300);
};
const pin = (page: Page, node: string, h: string): Promise<P> =>
  page.evaluate(
    ([n, hh]) => {
      const r = document
        .querySelector(`.flowit-node[data-id="${n}"] .flowit-handle[data-handle="${hh}"]`)
        ?.getBoundingClientRect() as DOMRect;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    [node, h],
  );
const edges = (page: Page) =>
  page.evaluate(() =>
    (window as never as W).flow
      .getEdges()
      .map((e) => `${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}`),
  );
const handle = (page: Page, node: string, h: string) =>
  page.locator(`.flowit-node[data-id="${node}"] .flowit-handle[data-handle="${h}"]`);

async function drag(page: Page, from: P, to: P, hold = false) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  if (!hold) await page.mouse.up();
}

test('Demo rendert Nodes, Pins mit Beschriftung und Inline-Felder', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await expect(page.locator('.flowit-bp-header').first()).toBeVisible();
  await expect(page.locator('.flowit-node[data-id="branch"] .flowit-bp-label').first()).toHaveText(
    'Bedingung',
  );
  // Verbunden: kein Inline-Feld; unverbunden: sichtbar
  await expect(
    page.locator('.flowit-node[data-id="llm"] .flowit-bp-pin[data-pin="prompt"] .flowit-bp-field'),
  ).toBeHidden();
  await expect(
    page.locator('.flowit-node[data-id="llm"] .flowit-bp-pin[data-pin="temp"] input'),
  ).toBeVisible();
  expect(await edges(page)).toHaveLength(10);
  expect(consoleErrors).toEqual([]);
});

test('Edge-Farbe folgt dem Quell-Pin, Exec-Edges sind dicker', async ({ page }) => {
  await open(page);
  const w = (id: string) =>
    page.locator(`.flowit-edge[data-id="${id}"] .flowit-edge-path`).evaluate((el) => {
      const cs = getComputedStyle(el);
      return { stroke: cs.stroke, width: Number.parseFloat(cs.strokeWidth) };
    });
  const exec = await w('e1');
  const str = await w('e2');
  const bool = await w('e3');
  expect(exec.width).toBeGreaterThan(str.width);
  expect(str.stroke).not.toBe(bool.stroke);
  expect(str.stroke).not.toBe(exec.stroke);
});

test('Beim Ziehen leuchten passende Pins, unpassende werden abgeblendet', async ({ page }) => {
  await open(page);
  const from = await pin(page, 'http', 'status'); // number
  await drag(page, from, { x: from.x + 60, y: from.y + 40 }, true);
  await expect(handle(page, 'result', 'content')).toHaveClass(/is-compatible/); // number -> string
  await expect(handle(page, 'result', 'code')).toHaveClass(/is-compatible/); // number -> number
  await expect(handle(page, 'branch', 'cond')).toHaveClass(/is-incompatible/); // boolean akzeptiert kein number
  await expect(handle(page, 'llm', 'exec')).toHaveClass(/is-incompatible/); // exec
  await expect(page.locator('.flowit.is-bp-connecting')).toHaveCount(1);
  await page.screenshot({ path: 'docs/screenshots/p8/highlight.png' });
  await page.mouse.up();
  await expect(page.locator('.is-compatible')).toHaveCount(0);
  await expect(page.locator('.flowit.is-bp-connecting')).toHaveCount(0);
});

test('ungültige Verbindung wird abgelehnt und begründet', async ({ page }) => {
  await open(page);
  const from = await pin(page, 'http', 'response'); // object
  const to = await pin(page, 'branch', 'cond'); // boolean, bereits verbunden
  await drag(page, from, to, true);
  await expect(page.locator('.flowit-bp-hint')).toContainText('lässt sich nicht');
  await expect(page.locator('.flowit-bp-hint')).toBeVisible();
  await page.screenshot({ path: 'docs/screenshots/p8/invalid.png' });
  await page.mouse.up();
  expect(await edges(page)).not.toContain('http.response>branch.cond');
  expect(await edges(page)).toHaveLength(10);
});

test('Exec und Daten lassen sich nicht verbinden', async ({ page }) => {
  await open(page);
  await drag(page, await pin(page, 'event', 'then'), await pin(page, 'llm', 'temp'));
  expect(await edges(page)).toHaveLength(10);
});

test('Konvertierung number nach string funktioniert, Edge ist als konvertiert markiert', async ({
  page,
}) => {
  await open(page);
  await drag(page, await pin(page, 'http', 'status'), await pin(page, 'result', 'content'));
  const list = await edges(page);
  expect(list).toContain('http.status>result.content');
  // Daten-Eingang max. 1: die alte Edge llm.answer wurde ersetzt
  expect(list).not.toContain('llm.answer>result.content');
  await expect(page.locator('.flowit-edge.is-converted')).toHaveCount(1);
});

test('Exec-Ausgang max. 1: neue Verbindung ersetzt die alte', async ({ page }) => {
  await open(page);
  await drag(page, await pin(page, 'branch', 'true'), await pin(page, 'http', 'exec'));
  const list = await edges(page);
  expect(list).toContain('branch.true>http.exec');
  expect(list).not.toContain('branch.true>llm.exec');
});

test('Inline-Feld verschwindet bei Verbindung und erscheint nach Löschen wieder', async ({
  page,
}) => {
  await open(page);
  const field = page.locator(
    '.flowit-node[data-id="llm"] .flowit-bp-pin[data-pin="temp"] .flowit-bp-field',
  );
  await expect(field).toBeVisible();
  await drag(page, await pin(page, 'http', 'status'), await pin(page, 'llm', 'temp'));
  await expect(field).toBeHidden();
  await page.evaluate(() => {
    const f = (
      window as never as {
        flow: {
          getEdges(): { id: string; targetHandle: string }[];
          applyChanges(c: unknown[], o: string): void;
        };
      }
    ).flow;
    const e = f.getEdges().find((x) => x.targetHandle === 'temp');
    f.applyChanges([{ type: 'edge.remove', id: e?.id, prev: e }], 'api');
  });
  await expect(field).toBeVisible();
});

test('Inline-Wert wird im Node-Data gespeichert, Fokus bleibt beim Tippen', async ({ page }) => {
  await open(page);
  const input = page.locator('.flowit-node[data-id="llm"] .flowit-bp-pin[data-pin="temp"] input');
  await input.fill('');
  await input.pressSequentially('0.25');
  await expect(input).toBeFocused();
  const v = await page.evaluate(() => (window as never as W).flow.getNode('llm').data.values?.temp);
  expect(v).toBe(0.25);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Screenshot ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    await open(page);
    await page.screenshot({ path: `docs/screenshots/p8/blueprint-${theme}.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `docs/screenshots/p8/blueprint-${theme}-mobile.png` });
  });
}
