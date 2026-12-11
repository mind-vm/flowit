/**
 * Web Component: Plugin-Tokens `routing` und `export`, Attribut `default-edge-type`, Export-Methoden am Element.
 * Demo `examples/web-component/routing.html`, Light und Dark; dazu Nachladen beider Tokens mit der Core-Datei.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Ed = HTMLElement & {
  toSVG(o?: object): SVGSVGElement | undefined;
  toSVGString(o?: object): string | undefined;
  toPNG(o?: object): Promise<Blob>;
  flow: { getNodes(): { id: string }[] } | null;
};

const open = async (page: Page, theme = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/web-component/routing.html');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 2);
};

const d = (page: Page, id: string) =>
  page.evaluate(
    (e) =>
      document.querySelector(`.flowit-edge[data-id="${e}"] .flowit-edge-path`)?.getAttribute('d') ??
      '',
    id,
  );

/** Pfad nur aus geraden Segmenten (`M`/`L`, `radius: 0`), jedes waagerecht oder senkrecht; Zahl der Punkte. */
const orthogonalPoints = (path: string): number => {
  expect(path).toMatch(/^M[\d\s.,L-]+$/);
  const n = (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i] as number, n[i + 1] as number]);
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1] as [number, number], pts[i] as [number, number]];
    expect(Math.abs(a[0] - b[0]) < 0.5 || Math.abs(a[1] - b[1]) < 0.5, path).toBe(true);
  }
  return pts.length;
};

for (const theme of ['light', 'dark']) {
  test(`Token routing mit default-edge-type="orthogonal": waagerechte und senkrechte Segmente (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    await expect.poll(() => d(page, 'e1')).not.toContain('C');
    // e1 laeuft um das Hindernis x herum: mehr als zwei Punkte, alles rechtwinklig.
    expect(orthogonalPoints(await d(page, 'e1'))).toBeGreaterThan(2);
    orthogonalPoints(await d(page, 'e2'));
    const stroke = await page
      .locator('.flowit-edge[data-id="e1"] .flowit-edge-path')
      .evaluate((p) => getComputedStyle(p).stroke);
    expect(stroke).not.toBe('none');
    expect(consoleErrors).toEqual([]);
  });

  test(`Token export: toSVG am Element enthaelt alle Nodes und Edges (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    const r = await page.evaluate(async () => {
      const ed = document.querySelector('flowit-editor') as Ed;
      const svg = ed.toSVG() as SVGSVGElement;
      const text = ed.toSVGString({ theme: 'dark' }) ?? '';
      const png = await ed.toPNG();
      return {
        tag: svg.tagName,
        nodes: [...svg.querySelectorAll('[data-node]')].map((n) => n.getAttribute('data-node')),
        edges: [...svg.querySelectorAll('[data-edge]')].map((n) => n.getAttribute('data-edge')),
        ids: ed.flow?.getNodes().map((n) => n.id),
        foreign: svg.querySelectorAll('foreignObject').length,
        text: text.startsWith('<svg'),
        png: png.type,
      };
    });
    expect(r.tag).toBe('svg');
    expect([...new Set(r.nodes)].sort()).toEqual([...(r.ids ?? [])].sort());
    expect([...new Set(r.edges)].sort()).toEqual(['e1', 'e2']);
    expect(r.foreign).toBe(0);
    expect(r.text).toBe(true);
    expect(r.png).toBe('image/png');
    expect(consoleErrors).toEqual([]);
  });
}

test('download am Element speichert eine Datei', async ({ page }) => {
  await open(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#svg')]);
  expect(dl.suggestedFilename()).toBe('flow.svg');
});

test('ohne Token export: Methoden liefern undefined bzw. lehnen ab', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const ed = document.querySelector('flowit-editor') as Ed;
    ed.setAttribute('plugins', 'controls routing');
    await new Promise((res) => setTimeout(res, 50));
    const err = await ed.toPNG().then(
      () => '',
      (e: Error) => e.message,
    );
    return { svg: ed.toSVG(), err };
  });
  expect(r.svg).toBeUndefined();
  expect(r.err).toContain('export');
});

test('Core-Datei: Tokens routing und export werden nachgeladen', async ({
  page,
  consoleErrors,
}) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await page.route('**/wc-core-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/dist/flowit.css"><script defer src="/dist/flowit.core.iife.js"></script></head><body>
<flowit-editor plugins="routing export" default-edge-type="orthogonal">
<script type="application/json">{"version":1,"viewport":{"x":0,"y":0,"zoom":1},"nodes":[
  {"id":"a","type":"default","position":{"x":0,"y":100},"data":{"label":"A"}},
  {"id":"x","type":"default","position":{"x":220,"y":80},"data":{"label":"X"}},
  {"id":"b","type":"default","position":{"x":460,"y":100},"data":{"label":"B"}}],
  "edges":[{"id":"e1","source":"a","sourceHandle":"out","target":"b","targetHandle":"in"}]}</script>
<script type="application/json" data-plugin-options>{"routing":{"radius":0}}</script>
</flowit-editor></body></html>`,
    }),
  );
  await page.goto('/wc-core-test');
  await page.waitForFunction(() => !!document.querySelector('.flowit-edge-path[d]'));
  await expect.poll(() => d(page, 'e1')).not.toContain('C');
  expect(orthogonalPoints(await d(page, 'e1'))).toBeGreaterThan(2);
  const nodes = await page.evaluate(() =>
    [
      ...((document.querySelector('flowit-editor') as Ed)
        .toSVG()
        ?.querySelectorAll('[data-node]') ?? []),
    ].map((n) => n.getAttribute('data-node')),
  );
  expect([...new Set(nodes)].sort()).toEqual(['a', 'b', 'x']);
  expect(requested.filter((p) => p.startsWith('/dist/plugins/')).sort()).toEqual([
    '/dist/plugins/export.iife.js',
    '/dist/plugins/routing.iife.js',
  ]);
  expect(consoleErrors).toEqual([]);
});
