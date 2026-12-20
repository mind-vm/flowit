import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type VP = { x: number; y: number; zoom: number };
type W = {
  flow: {
    getViewport(): VP;
    toJSON(): { nodes: { id: string; position: { x: number; y: number } }[] };
  };
};

const open = async (page: Page, theme = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/bounds/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
};
const vp = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getViewport());
const pos = (page: Page, id: string) =>
  page.evaluate(
    (i) => (window as unknown as W).flow.toJSON().nodes.find((n) => n.id === i)?.position,
    id,
  );
/** Sichtbarer Inhalt: Abstand der Node-Rechtecke zur Mitte der Flaeche (Screen-Pixel). */
const contentNearCenter = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('.flowit')?.getBoundingClientRect();
    const nodes = [...document.querySelectorAll('.flowit-node')].map((n) =>
      n.getBoundingClientRect(),
    );
    if (!root || nodes.length === 0) return false;
    const cx = root.left + root.width / 2;
    const cy = root.top + root.height / 2;
    const l = Math.min(...nodes.map((r) => r.left));
    const r = Math.max(...nodes.map((r) => r.right));
    const t = Math.min(...nodes.map((r) => r.top));
    const b = Math.max(...nodes.map((r) => r.bottom));
    return l <= cx + 1 && r >= cx - 1 && t <= cy + 1 && b >= cy - 1;
  });

for (const theme of ['light', 'dark'] as const) {
  test(`Pan an die Grenze: Inhalt bleibt bis zur Mitte sichtbar (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    const canvas = await page.locator('#canvas').boundingBox();
    if (!canvas) throw new Error('keine Flaeche');
    // Leere Flaeche unten links greifen und weit nach rechts unten ziehen.
    const sx = canvas.x + 80;
    const sy = canvas.y + canvas.height - 30;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 3000, sy + 3000, { steps: 10 });
    await page.mouse.up();
    expect(await contentNearCenter(page)).toBe(true);
    const a = await vp(page);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 200, sy + 200, { steps: 4 });
    await page.mouse.up();
    // Am Rand: weiteres Ziehen in dieselbe Richtung aendert nichts.
    expect(await vp(page)).toEqual(a);

    // setViewport weit weg wird ebenso begrenzt.
    await page.click('#far');
    expect(await contentNearCenter(page)).toBe(true);
    // Herauszoomen: Inhalt bleibt mittig erreichbar.
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 400);
    expect(await contentNearCenter(page)).toBe(true);
    expect(consoleErrors).toEqual([]);
  });
}

test('dragHandle: Ziehen nur am Kopf, Feld bleibt bedienbar', async ({ page }) => {
  await open(page);
  const node = page.locator('.flowit-node[data-id="amount"]');
  const before = await pos(page, 'amount');
  // Am Feldbereich ziehen: Node bleibt stehen.
  const body = await node.locator('.demo-form-body').boundingBox();
  if (!body) throw new Error('kein Body');
  await page.mouse.move(body.x + 6, body.y + body.height - 4);
  await page.mouse.down();
  await page.mouse.move(body.x + 120, body.y + 120, { steps: 5 });
  await page.mouse.up();
  expect(await pos(page, 'amount')).toEqual(before);
  // Ins Feld tippen.
  const input = node.locator('input');
  await input.click();
  await input.press('End');
  await input.type('0');
  await expect(input).toHaveValue('50000');
  // Am Kopf ziehen: Node bewegt sich.
  const head = await node.locator('.demo-form-head').boundingBox();
  if (!head) throw new Error('kein Kopf');
  await page.mouse.move(head.x + 20, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + 80, head.y + 60, { steps: 5 });
  await page.mouse.up();
  const after = await pos(page, 'amount');
  expect(after && before && after.x - before.x).toBeGreaterThan(20);
  // Tastatur-Verschieben bleibt.
  await page.keyboard.press('Escape');
  await node.focus();
  const k0 = await pos(page, 'amount');
  await page.keyboard.press('ArrowRight');
  const k1 = await pos(page, 'amount');
  expect(k1 && k0 && k1.x).toBeGreaterThan(k0?.x ?? 0);
});
