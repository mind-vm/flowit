/**
 * P25: MiniMap, Box-Select und Helper Lines arbeiten nur auf Store und Index (FL-35). Stress-Demo mit
 * 10.000 Nodes / 10.000 Edges. Unabhaengig vom DOM-Culling (P23): gemessen wird Skriptzeit je Mausbewegung
 * (`ScriptDuration`, CDP) und der laengste Long Task.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { gesture, openStress, type Pos, report, settle } from './perf-helpers';

type W = {
  flow: {
    getSelection(): { nodes: string[]; edges: string[] };
    setViewport(v: { x: number; y: number; zoom: number }): void;
    use(p: unknown): () => void;
  };
  Flowit: { plugins: Record<string, Record<string, () => unknown>> };
};

test.describe.configure({ timeout: 180_000 });

/** Mittlere `ScriptDuration` (ms) je Mausbewegung; `down`/`up` klammern die Geste (Pan per Drag). */
async function scriptPerMove(page: Page, path: Pos[], drag: boolean): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Performance.enable');
    const read = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics');
      return metrics.find((m) => m.name === 'ScriptDuration')?.value ?? 0;
    };
    await page.mouse.move(path[0]?.x ?? 0, path[0]?.y ?? 0);
    if (drag) await page.mouse.down();
    await page.waitForTimeout(100);
    const before = await read();
    for (const p of path.slice(1)) await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(100);
    const after = await read();
    if (drag) await page.mouse.up();
    return Math.round((((after - before) * 1000) / Math.max(1, path.length - 1)) * 100) / 100;
  } finally {
    await cdp.detach();
  }
}

const canvasBox = async (page: Page) => {
  const b = await page.locator('.flowit').boundingBox();
  if (!b) throw new Error('kein Canvas');
  return b;
};

const open = async (page: Page) => {
  await openStress(page, {
    nodes: 10_000,
    edges: 10_000,
    culling: 'auto',
    minimap: true,
    boxselect: true,
  });
  await expect(page.locator('.flowit-minimap-svg')).toHaveCount(1);
  await settle(page);
};

test('MiniMap: Pan bei 10.000 Nodes kostet <= 2 ms Skript je Bewegung', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  // Ein Pfad je Farbe statt ein Rechteck je Node.
  expect(await page.locator('.flowit-minimap-node').count()).toBeLessThanOrEqual(2);
  const b = await canvasBox(page);
  const path: Pos[] = [];
  for (let i = 0; i <= 60; i++) path.push({ x: b.x + 5 + i * 5, y: b.y + 5 + i * 2 });
  const ms = await scriptPerMove(page, path, true);
  report('minimap pan 10000/10000 (ScriptDuration je Bewegung, ms)', ms);
  expect(ms).toBeLessThanOrEqual(2);
  expect(consoleErrors).toEqual([]);
});

test('Box-Select ueber >= 1.000 Nodes: Plugin-Skript <= 15 ms je Bewegung', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.evaluate(() =>
    (window as unknown as W).flow.setViewport({ x: 30, y: 30, zoom: 0.15 }),
  );
  await page.waitForTimeout(500);
  const b = await canvasBox(page);
  const from = { x: b.x + 4, y: b.y + 4 };
  const path: Pos[] = [from];
  for (let i = 1; i <= 40; i++)
    path.push({ x: from.x + (i * (b.width - 40)) / 40, y: from.y + (i * (b.height - 40)) / 40 });
  await page.keyboard.down('Shift');
  // Long Tasks stammen vor allem aus Style/Paint der ~1.400 gemounteten, selektierten Nodes (Core), nicht aus
  // dem Plugin (Skript je Bewegung unten); die Grenze ist ein Regressionsschutz, das Ziel sind 50 ms.
  const stats = await gesture(page, path, 'drag');
  const selected = (await page.evaluate(() => (window as unknown as W).flow.getSelection())).nodes
    .length;
  const ms = await scriptPerMove(page, path, true);
  await page.keyboard.up('Shift');
  report('box-select 10000/10000', { scriptMsPerMove: ms, selected, ...stats });
  expect(selected).toBeGreaterThanOrEqual(1000);
  expect(ms).toBeLessThanOrEqual(15);
  expect(stats.maxLongTaskMs).toBeLessThanOrEqual(200);
  expect(consoleErrors).toEqual([]);
});

test('Drag mit Helper Lines ohne Long Task > 50 ms', async ({ page, consoleErrors }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as W;
    const create = w.Flowit.plugins.helperLines?.helperLines;
    if (!create) throw new Error('Plugin helper-lines fehlt');
    w.flow.use(create());
  });
  await page.evaluate(() => (window as unknown as W).flow.setViewport({ x: 20, y: 20, zoom: 0.5 }));
  await page.waitForTimeout(300);
  const box = await page.locator('.flowit-node[data-id="n0"]').boundingBox();
  if (!box) throw new Error('kein Node');
  const from = { x: box.x + 15, y: box.y + 8 };
  const path: Pos[] = [from];
  for (let i = 1; i <= 60; i++) path.push({ x: from.x + i * 4, y: from.y + i * 2 });
  const stats = await gesture(page, path, 'drag');
  report('drag mit helper-lines 10000/10000', stats);
  expect(stats.maxLongTaskMs).toBeLessThanOrEqual(50);
  expect(consoleErrors).toEqual([]);
});
