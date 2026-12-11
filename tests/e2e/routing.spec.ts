/**
 * P41: Plugin `routing` (Edge-Type `orthogonal`) in `examples/routing/`. Ausweichen, Neuberechnung nach Drag,
 * Fallback bei LOD `far`, Light und Dark.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: { setViewport(v: { x: number; y: number; zoom: number }): void; fitView(): void };
  flowCtx: { store: { edges: Map<string, { path: { value: { d: string } | null } }> } };
  routing: { pending: number };
};

const open = async (page: Page, theme = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/routing/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 4);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).routing.pending)).toBe(0);
};

const d = (page: Page, id: string) =>
  page.evaluate(
    (e) =>
      document.querySelector(`.flowit-edge[data-id="${e}"] .flowit-edge-path`)?.getAttribute('d') ??
      '',
    id,
  );

/** Wie viele Abtastpunkte der Edge liegen im Rechteck des Nodes (Bildschirmkoordinaten, 1 px eingerueckt)? */
const hits = (page: Page, edge: string, node: string) =>
  page.evaluate(
    ([e, n]) => {
      const p = document.querySelector(
        `.flowit-edge[data-id="${e}"] .flowit-edge-path`,
      ) as SVGPathElement;
      const r = (
        document.querySelector(`.flowit-node[data-id="${n}"]`) as HTMLElement
      ).getBoundingClientRect();
      const m = p.getScreenCTM() as DOMMatrix;
      const len = p.getTotalLength();
      let count = 0;
      for (let i = 0; i <= 200; i++) {
        const pt = p.getPointAtLength((len * i) / 200);
        const x = pt.x * m.a + m.e;
        const y = pt.y * m.d + m.f;
        if (x > r.left + 1 && x < r.right - 1 && y > r.top + 1 && y < r.bottom - 1) count++;
      }
      return count;
    },
    [edge, node],
  );

/** Zieht einen Node am Titel um (dx, dy) Bildschirm-Pixel. */
async function drag(page: Page, id: string, dx: number, dy: number) {
  const box = await page.locator(`.flowit-node[data-id="${id}"]`).boundingBox();
  if (!box) throw new Error(`Node ${id} fehlt`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await page.mouse.up();
}

for (const theme of ['light', 'dark']) {
  test(`Edge weicht dem Node zwischen Quelle und Ziel aus (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    const path = await d(page, 'e1');
    expect(path).not.toContain('C'); // kein Bezier
    expect(await hits(page, 'e1', 'x')).toBe(0);
    // Auch die uebrigen Edges laufen durch keinen fremden Node.
    for (const [e, n] of <const>[
      ['e2', 'y'],
      ['e3', 'y'],
      ['e4', 'x'],
      ['e4', 'y'],
    ])
      expect(await hits(page, e, n), `${e} durch ${n}`).toBe(0);
    // Sichtbar mit Theme-Farbe
    const stroke = await page
      .locator('.flowit-edge[data-id="e1"] .flowit-edge-path')
      .evaluate((p) => getComputedStyle(p).stroke);
    expect(stroke).not.toBe('none');
    expect(consoleErrors).toEqual([]);
  });
}

test('nach dem Ziehen eines Hindernisses wird neu geroutet', async ({ page, consoleErrors }) => {
  await open(page);
  const around = await d(page, 'e1');
  // Hindernis weit nach unten aus dem Weg: e1 wird gerade.
  await drag(page, 'x', 0, 120);
  await expect.poll(() => d(page, 'e1')).not.toBe(around);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).routing.pending)).toBe(0);
  const straight = await d(page, 'e1');
  expect(straight.split(' L ').length).toBe(2);
  // Zurueck zwischen Quelle und Ziel: nach dem Loslassen weicht e1 wieder aus.
  await drag(page, 'x', 0, -120);
  await expect.poll(() => d(page, 'e1')).not.toBe(straight);
  expect(await hits(page, 'e1', 'x')).toBe(0);
  expect(consoleErrors).toEqual([]);
});

test('Drag einer Quelle routet deren Edges sofort, ohne die anderen anzufassen', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const other = await d(page, 'e2');
  const before = await d(page, 'e1');
  const box = await page.locator('.flowit-node[data-id="a"]').boundingBox();
  if (!box) throw new Error('a fehlt');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 40, { steps: 5 });
  // Waehrend der Geste: e1 ist neu, rechtwinklig, e2 unveraendert
  const during = await d(page, 'e1');
  expect(during).not.toBe(before);
  expect(during).not.toContain('C');
  expect(await d(page, 'e2')).toBe(other);
  await page.mouse.up();
  expect(consoleErrors).toEqual([]);
});

test('LOD far: smoothstep statt Routing, danach wieder geroutet', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const routed = await d(page, 'e1');
  const storePath = () =>
    page.evaluate(
      () => (window as unknown as W).flowCtx.store.edges.get('e1')?.path.value?.d ?? '',
    );
  expect(await storePath()).toBe(routed);
  await page.evaluate(() =>
    (window as unknown as W).flow.setViewport({ x: 300, y: 200, zoom: 0.2 }),
  );
  await expect(page.locator('.flowit-edges')).toHaveClass(/is-lod-far/);
  const far = await storePath();
  expect(far).not.toBe(routed);
  // smoothstep laeuft mittig durch das Hindernis (kein Ausweichen)
  expect(far).toContain('Q');
  await page.evaluate(() => (window as unknown as W).flow.fitView());
  await expect(page.locator('.flowit-edges')).not.toHaveClass(/is-lod-far/);
  await expect.poll(storePath).toBe(routed);
  expect(consoleErrors).toEqual([]);
});
