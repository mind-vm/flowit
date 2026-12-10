import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { best, gesture, type Pos, report, type Stats, settle } from './perf-helpers';

type W = {
  flow: { getEdges(): { id: string; source: string; target: string }[] };
  stress: { createMs: number };
  __mut: { n: number; ids: Set<string> };
};

const open = async (page: Page, nodes: number, edges: number, tabler = true) => {
  const t0 = Date.now();
  await page.goto(`/examples/stress/?nodes=${nodes}&edges=${edges}${tabler ? '' : '&tabler=0'}`);
  await page.waitForFunction((n) => document.querySelectorAll('.flowit-node').length === n, nodes);
  await page.waitForFunction(
    (e) => document.querySelectorAll('.flowit-edge-path[d]').length >= e * 0.99,
    edges,
  );
  return Date.now() - t0;
};

test.describe.configure({ timeout: 120_000 });

test('2.000 Nodes rendern in < 2 s', async ({ page, consoleErrors }) => {
  const total = await open(page, 2000, 2000);
  const create = await page.evaluate(() => (window as unknown as W).stress.createMs);
  report('render 2000/2000', { pageLoadToEdgesMs: total, createFlowMs: Math.round(create) });
  expect(create).toBeLessThan(2000);
  expect(consoleErrors).toEqual([]);
});

const panPath = async (page: Page): Promise<Pos[]> => {
  const box = await page.locator('.flowit').boundingBox();
  const path: Pos[] = [];
  for (let i = 0; i <= 60; i++)
    path.push({ x: (box?.x ?? 0) + 5 + i * 6, y: (box?.y ?? 0) + 5 + i * 2 });
  return path;
};

test('Pan bei 500 Nodes: Zahlen', async ({ page }) => {
  await open(page, 500, 1000);
  await settle(page);
  report('pan 500/1000 (61 Mausbewegungen)', await gesture(page, await panPath(page)));
});

const wheelPath = async (page: Page): Promise<Pos[]> => {
  const box = await page.locator('.flowit').boundingBox();
  return [{ x: (box?.x ?? 0) + 400, y: (box?.y ?? 0) + 300 }];
};
const dragPath = async (page: Page): Promise<Pos[]> => {
  // Position des Nodes jeweils neu messen, sonst wuerde nach einem Lauf der Hintergrund gepannt.
  const box = await page.locator('.flowit-node[data-id="n0"]').boundingBox();
  if (!box) throw new Error('kein Node');
  const from = { x: box.x + 15, y: box.y + 8 };
  const path: Pos[] = [from];
  for (let i = 1; i <= 60; i++) path.push({ x: from.x + i * 4, y: from.y + i * 2 });
  return path;
};
const hoverPath = async (page: Page): Promise<Pos[]> => (await panPath(page)).reverse();

const gestures = {
  pan: { kind: 'drag', path: panPath },
  wheel: { kind: 'wheel', path: wheelPath },
  hover: { kind: 'hover', path: hoverPath },
  drag: { kind: 'drag', path: dragPath },
} as const;

/** Aufwaermgeste ohne Messung, dann zwei Messlaeufe; Bericht je Lauf, Rueckgabe der Laeufe. */
async function measure(page: Page, name: keyof typeof gestures, label: string): Promise<Stats[]> {
  const g = gestures[name];
  await gesture(page, await g.path(page), g.kind);
  await settle(page);
  const runs: Stats[] = [];
  for (let i = 0; i < 2; i++) {
    runs.push(await gesture(page, await g.path(page), g.kind));
    await settle(page);
  }
  report(`${name} ${label} (2 Laeufe)`, runs);
  return runs;
}
// Pan und Wheel-Zoom bei 2.000/2.000, mit Tabler (genau das deckte die Style-Neuberechnung auf:
// Tabler-Selektoren wie [style*=background] invalidieren bei style/class-Aenderungen den ganzen Teilbaum)
// und ohne Tabler (trennt Host-CSS-Effekte von eigenen). Siehe docs/performance.md.
for (const tabler of [true, false]) {
  const label = `2000/2000 ${tabler ? 'mit' : 'ohne'} Tabler`;
  for (const g of ['pan', 'wheel'] as const) {
    test(`${g === 'pan' ? 'Pan' : 'Wheel-Zoom'} bei 2.000 Nodes ${tabler ? 'mit' : 'ohne'} Tabler: kein Long Task > 50 ms`, async ({
      page,
    }) => {
      await open(page, 2000, 2000, tabler);
      await settle(page);
      const runs = await measure(page, g, label);
      expect(best(runs)).toBeLessThanOrEqual(50);
    });
  }
}

test('Hover und Drag bei 2.000 Nodes: Zahlen', async ({ page }) => {
  await open(page, 2000, 2000);
  await settle(page);
  await measure(page, 'hover', '2000/2000 mit Tabler');
  await measure(page, 'drag', '2000/2000 mit Tabler');
});

test('Drag bei 500 Nodes / 1.000 Edges ändert nur die Edges des Nodes', async ({ page }) => {
  await open(page, 500, 1000);
  await settle(page);
  const target = await page.evaluate(() => {
    const edges = (window as unknown as W).flow.getEdges();
    const mine = edges.filter((e) => e.source === 'n0' || e.target === 'n0');
    return mine.map((e) => e.id);
  });
  expect(target.length).toBeGreaterThan(0);
  const box = await page.locator('.flowit-node[data-id="n0"]').boundingBox();
  if (!box) throw new Error('kein Node');
  await page.evaluate(() => {
    const w = window as unknown as W;
    w.__mut = { n: 0, ids: new Set() };
    new MutationObserver((rs) => {
      for (const r of rs) {
        w.__mut.n++;
        const g = (r.target as Element).closest('.flowit-edge');
        if (g) w.__mut.ids.add(g.getAttribute('data-id') ?? '');
      }
    }).observe(document.querySelector('.flowit-edges') as Element, {
      subtree: true,
      attributes: true,
      attributeFilter: ['d'],
    });
  });
  const from = { x: box.x + 15, y: box.y + 8 };
  const path: Pos[] = [from];
  for (let i = 1; i <= 30; i++) path.push({ x: from.x + i * 4, y: from.y + i * 2 });
  const s = await gesture(page, path);
  const mut = await page.evaluate(() => {
    const m = (window as unknown as W).__mut;
    return { mutations: m.n, edgesTouched: [...m.ids] };
  });
  report('drag 500/1000', { ...s, ...mut, nodeEdges: target.length });
  expect(mut.mutations).toBeGreaterThan(0);
  for (const id of mut.edgesTouched) expect(target).toContain(id);
});
