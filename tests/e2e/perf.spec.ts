import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Pos = { x: number; y: number };
type Stats = {
  frames: number;
  meanMs: number;
  p95Ms: number;
  maxMs: number;
  longTasks: number;
  maxLongTaskMs: number;
  wallMs: number;
};
type Meas = { frames: number[]; tasks: number[]; stop: boolean; po: PerformanceObserver };
type W = {
  flow: { getEdges(): { id: string; source: string; target: string }[] };
  stress: { createMs: number };
  __m: Meas;
  __mut: { n: number; ids: Set<string> };
};

/** Misst in der Seite Frame-Abstaende (rAF) und Long Tasks waehrend einer Mausgeste. */
async function gesture(
  page: Page,
  steps: Pos[],
  kind: 'drag' | 'hover' | 'wheel' = 'drag',
): Promise<Stats> {
  await page.evaluate(() => {
    const m: Meas = { frames: [], tasks: [], stop: false, po: new PerformanceObserver(() => {}) };
    m.po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) m.tasks.push(e.duration);
    });
    m.po.observe({ entryTypes: ['longtask'] });
    let last = performance.now();
    const tick = (t: number) => {
      m.frames.push(t - last);
      last = t;
      if (!m.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    (window as unknown as W).__m = m;
  });
  const t0 = Date.now();
  await page.mouse.move(steps[0]?.x ?? 0, steps[0]?.y ?? 0);
  if (kind === 'wheel') {
    // 60 Wheel-Events: erst hinein-, dann herauszoomen
    for (let i = 0; i < 60; i++) await page.mouse.wheel(0, i < 30 ? -40 : 40);
  } else {
    if (kind === 'drag') await page.mouse.down();
    for (const s of steps.slice(1)) await page.mouse.move(s.x, s.y);
    if (kind === 'drag') await page.mouse.up();
  }
  const wallMs = Date.now() - t0;
  const stats = await page.evaluate(() => {
    const m = (window as unknown as W).__m;
    m.stop = true;
    m.po.disconnect();
    const f = m.frames.slice(1).sort((a, b) => a - b);
    const at = (q: number) => f[Math.min(f.length - 1, Math.floor(f.length * q))] ?? 0;
    return {
      frames: f.length,
      meanMs: Math.round((f.reduce((a, b) => a + b, 0) / Math.max(1, f.length)) * 10) / 10,
      p95Ms: Math.round(at(0.95) * 10) / 10,
      maxMs: Math.round((f[f.length - 1] ?? 0) * 10) / 10,
      longTasks: m.tasks.length,
      maxLongTaskMs: Math.round(Math.max(0, ...m.tasks)),
    };
  });
  return { ...stats, wallMs };
}

/** Wartet, bis >= 1 s lang kein Long Task mehr kam (Ladearbeit soll nicht ins Messfenster fallen). */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let timer = setTimeout(done, 1000);
        const po = new PerformanceObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(done, 1000);
        });
        po.observe({ entryTypes: ['longtask'] });
        const cap = setTimeout(done, 20_000);
        function done() {
          clearTimeout(timer);
          clearTimeout(cap);
          po.disconnect();
          resolve();
        }
      }),
  );
}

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

const report = (name: string, s: unknown) => {
  const text = `${name}: ${JSON.stringify(s)}`;
  console.log(`[perf] ${text}`);
  test.info().annotations.push({ type: 'perf', description: text });
};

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
// Bester der zwei Laeufe: andere parallele Specs koennen einen einzelnen Lauf stoeren, eine echte
// Regression (Teilbaum-Recalc, >= 70 ms je Frame) trifft beide Laeufe.
const best = (runs: Stats[]) => Math.min(...runs.map((r) => r.maxLongTaskMs));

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
