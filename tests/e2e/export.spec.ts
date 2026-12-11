import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type ExportFlow = {
  toSVG(o?: object): SVGSVGElement;
  toSVGString(o?: object): string;
  toPNG(o?: object): Promise<Blob>;
  getNodes(): { id: string }[];
  getEdges(): { id: string }[];
  setSelection(s: object): void;
};
type W = { flow: ExportFlow; bp: ExportFlow; Flowit: Record<string, any> };

const open = async (page: Page, theme = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/export/');
  await expect(page.locator('#wf .flowit-node')).toHaveCount(5);
  await expect(page.locator('#bp .flowit-node')).toHaveCount(5);
  // Erste Messung (Groessen, Handles) abwarten
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#bp .flowit-edge-path')].every((p) => p.getAttribute('d')),
  );
};

/** Exportiert im Browser, parst das SVG und liefert Kennzahlen. */
const inspect = (page: Page, which: 'flow' | 'bp', opts: object = {}) =>
  page.evaluate(
    ([w, o]) => {
      const f = (window as unknown as W)[w as 'flow' | 'bp'];
      const text = f.toSVGString(o as object);
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const svg = doc.documentElement;
      return {
        error: doc.querySelector('parsererror')?.textContent ?? null,
        root: svg.nodeName,
        nodes: [...svg.querySelectorAll('[data-node]')].map((g) => g.getAttribute('data-node')),
        edges: [...svg.querySelectorAll('[data-edge]')].map((g) => g.getAttribute('data-edge')),
        foreign: svg.querySelectorAll('foreignObject').length,
        width: Number(svg.getAttribute('width')),
        height: Number(svg.getAttribute('height')),
        viewBox: svg.getAttribute('viewBox'),
        texts: [...svg.querySelectorAll('text')].map((t) => t.textContent),
        nodeFill: Object.fromEntries(
          [...svg.querySelectorAll('[data-node]')].map((g) => [
            g.getAttribute('data-node'),
            g.querySelector('rect')?.getAttribute('fill') ?? null,
          ]),
        ),
        total: { nodes: f.getNodes().length, edges: f.getEdges().length },
        markers: svg.querySelectorAll('marker').length,
        xmlns: svg.getAttribute('xmlns'),
      };
    },
    [which, opts] as const,
  );

test('SVG ist wohlgeformt, je Node und Edge ein Element, kein foreignObject', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const r = await inspect(page, 'flow');
  expect(r.error).toBeNull();
  expect(r.root).toBe('svg');
  expect(r.xmlns).toBe('http://www.w3.org/2000/svg');
  expect(r.foreign).toBe(0);
  expect(r.nodes.length).toBe(r.total.nodes);
  expect(r.edges.length).toBe(r.total.edges);
  expect(r.nodes[0]).toBe('frame'); // Kommentar-Rahmen liegt hinten
  expect(r.markers).toBe(2); // offen und geschlossen, gleiche Farbe
  expect(r.texts).toEqual(
    expect.arrayContaining(['Ingest', 'Fetch data', 'Parse', 'Validate', 'rows']),
  );
  // Zu lange Titel werden einzeilig mit Auslassungszeichen gekuerzt
  expect(r.texts.find((t) => t?.startsWith('Load into'))).toMatch(/…$/);
  expect(consoleErrors).toEqual([]);
});

test('Edge-Pfade entsprechen dem Editor', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const svg = (window as unknown as W).flow.toSVG();
    return [...document.querySelectorAll('#wf .flowit-edge')].map((g) => [
      g.querySelector('.flowit-edge-path')?.getAttribute('d'),
      svg.querySelector(`[data-edge="${(g as HTMLElement).dataset.id}"]`)?.getAttribute('d'),
    ]);
  });
  expect(r.length).toBe(4);
  for (const [a, b] of r) expect(b).toBe(a);
});

test('PNG: erwartete Groesse, Canvas nicht tainted (getImageData)', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const f = (window as unknown as W).flow;
    const svg = f.toSVG({ scale: 1.5 });
    const blob = await f.toPNG({ scale: 1.5, pixelRatio: 2 });
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.drawImage(bmp, 0, 0);
    let error = '';
    let corner: number[] = [];
    try {
      corner = [...g.getImageData(1, 1, 1, 1).data];
      c.toDataURL();
    } catch (e) {
      error = String(e);
    }
    const clear = await f.toPNG({ background: false });
    const cb = await createImageBitmap(clear);
    c.width = cb.width;
    c.height = cb.height;
    g.drawImage(cb, 0, 0);
    return {
      type: blob.type,
      w: bmp.width,
      h: bmp.height,
      sw: Number(svg.getAttribute('width')),
      sh: Number(svg.getAttribute('height')),
      error,
      corner,
      clearAlpha: g.getImageData(1, 1, 1, 1).data[3],
    };
  });
  expect(r.type).toBe('image/png');
  expect(r.error).toBe('');
  expect(r.w).toBe(Math.round(r.sw * 2));
  expect(r.h).toBe(Math.round(r.sh * 2));
  expect(r.corner[3]).toBe(255); // Hintergrund deckend
  expect(r.clearAlpha).toBe(0); // background: false
});

test('PNG ueber der Canvas-Grenze: verstaendlicher Fehler', async ({ page }) => {
  await open(page);
  const msg = await page.evaluate(() =>
    (window as unknown as W).flow.toPNG({ scale: 100 }).then(
      () => '',
      (e: Error) => `${e.name}: ${e.message}`,
    ),
  );
  expect(msg).toMatch(/^RangeError: \[flowit\] export: \d+x\d+ px > Canvas-Grenze/);
});

test("area: 'selection' und 'viewport'", async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    (window as unknown as W).flow.setSelection({ nodes: ['parse', 'load'] }),
  );
  const sel = await inspect(page, 'flow', { area: 'selection', padding: 0 });
  expect(sel.nodes).toEqual(['parse', 'load']);
  expect(sel.edges).toEqual(['parse-load']);
  const all = await inspect(page, 'flow');
  expect(sel.width).toBeLessThan(all.width);
  const view = await inspect(page, 'flow', { area: 'viewport' });
  const box = await page.locator('#wf .flowit').boundingBox();
  const zoom = await page.evaluate(
    () =>
      (window as unknown as { flow: { getViewport(): { zoom: number } } }).flow.getViewport().zoom,
  );
  expect(view.width).toBeCloseTo((box?.width ?? 0) / zoom, 0);
  expect(view.nodes.length).toBe(5); // fitView: alles sichtbar
});

test('theme dark vs. light: unterschiedliche Node-Fuellung, Editor unveraendert', async ({
  page,
}) => {
  await open(page, 'light');
  const root = page.locator('#wf .flowit');
  const before = await root.evaluate((el) => [el.className, el.getAttribute('style')]);
  const light = await inspect(page, 'flow', { theme: 'light' });
  const dark = await inspect(page, 'flow', { theme: 'dark' });
  const current = await inspect(page, 'flow');
  expect(light.nodeFill.parse).toBeTruthy();
  expect(dark.nodeFill.parse).not.toBe(light.nodeFill.parse);
  expect(current.nodeFill.parse).toBe(light.nodeFill.parse);
  // Dark-Fuellung ist dunkel
  const lum = (hex: string | null) => {
    const v = Number.parseInt((hex ?? '#000000').slice(1), 16);
    return ((v >> 16) & 255) + ((v >> 8) & 255) + (v & 255);
  };
  expect(lum(dark.nodeFill.parse)).toBeLessThan(lum(light.nodeFill.parse));
  expect(await root.evaluate((el) => [el.className, el.getAttribute('style')])).toEqual(before);
  // Mess-Element ist wieder weg
  expect(await page.locator('[data-bs-theme="dark"] > .flowit').count()).toBe(0);
});

test('theme light aus einer dunklen Seite (Tabler light-dark, color-scheme)', async ({ page }) => {
  await open(page, 'dark');
  const light = await inspect(page, 'flow', { theme: 'light' });
  const current = await inspect(page, 'flow');
  const lum = (hex: string | null) => {
    const v = Number.parseInt((hex ?? '#000000').slice(1), 16);
    return ((v >> 16) & 255) + ((v >> 8) & 255) + (v & 255);
  };
  expect(lum(light.nodeFill.parse)).toBeGreaterThan(600);
  expect(lum(current.nodeFill.parse)).toBeLessThan(300);
});

test('Blueprint: Kopf, Pins in Pinfarbe, Exec-Chevron, Reroute', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const svg = (window as unknown as W).bp.toSVG();
    const cmp = svg.querySelector('[data-node="cmp"]') as SVGGElement;
    const branch = svg.querySelector('[data-node="branch"]') as SVGGElement;
    const handle = document.querySelector(
      '#bp .flowit-node[data-id="cmp"] .flowit-handle[data-handle="a"]',
    ) as HTMLElement;
    // Farbe wie im Export normalisieren (Tabler liefert ggf. `color(srgb ...)`)
    const c = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    c.fillStyle = getComputedStyle(handle).borderTopColor;
    c.fillRect(0, 0, 1, 1);
    const [cr = 0, cg = 0, cb = 0] = c.getImageData(0, 0, 1, 1).data;
    const pin = `#${((1 << 24) | (cr << 16) | (cg << 8) | cb).toString(16).slice(1)}`;
    const reroute = svg.querySelector(
      '[data-node]:not([data-node="start"]):not([data-node="cmp"]):not([data-node="branch"]):not([data-node="print"]) circle',
    );
    return {
      texts: [...cmp.querySelectorAll('text')].map((t) => t.textContent),
      circles: [...cmp.querySelectorAll('circle')].map((c) => c.getAttribute('stroke')),
      diamonds: cmp.querySelectorAll('rect[transform^="rotate(45"]').length,
      execs: branch.querySelectorAll('path[d$="z"]').length,
      pin,
      reroute: reroute?.getAttribute('stroke') ?? null,
      edges: svg.querySelectorAll('[data-edge]').length,
    };
  });
  expect(r.texts).toEqual(['Greater', 'A', 'B', 'Result']);
  // Pinfarbe (Number, gruen) wie im Editor
  expect(r.circles).toContain(r.pin);
  expect(r.diamonds).toBe(1); // Boolean-Ausgang
  expect(r.execs).toBe(3); // exec-Eingang, True, False
  expect(r.reroute).toBeTruthy();
  expect(r.edges).toBe(5);
});

test('Culling: nicht gemountete Nodes werden exportiert', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const { createFlow, plugins } = (window as unknown as W).Flowit;
    const host = document.createElement('div');
    host.style.cssText = 'height:300px;width:500px';
    document.body.append(host);
    const nodes = Array.from({ length: 400 }, (_, i) => ({
      id: `n${i}`,
      type: 'default',
      position: { x: (i % 20) * 220, y: Math.floor(i / 20) * 100 },
      data: { label: `N${i}` },
    }));
    const edges = nodes.slice(1).map((n, i) => ({
      id: `e${i}`,
      source: `n${i}`,
      sourceHandle: 'out',
      target: n.id,
      targetHandle: 'in',
    }));
    const f = createFlow(host, {
      nodes,
      edges,
      culling: true,
      plugins: [plugins.export.exporter()],
    });
    const mounted = host.querySelectorAll('.flowit-node').length;
    const svg = f.toSVG();
    const far = svg.querySelector('[data-edge="e398"]')?.getAttribute('d') ?? '';
    f.destroy();
    host.remove();
    return {
      mounted,
      nodes: svg.querySelectorAll('[data-node]').length,
      edges: svg.querySelectorAll('[data-edge]').length,
      far,
    };
  });
  expect(r.mounted).toBeLessThan(400);
  expect(r.nodes).toBe(400);
  expect(r.edges).toBe(399);
  expect(r.far).toMatch(/^M/);
});

for (const theme of ['light', 'dark']) {
  test(`Demo in ${theme}: Buttons SVG und PNG zeigen die Vorschau`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await page.getByRole('button', { name: 'SVG', exact: true }).click();
    await expect(page.locator('#info')).toContainText(/^SVG \d+/);
    await expect(page.locator('#out')).toBeVisible();
    await page.selectOption('#source', 'bp');
    await page.getByRole('button', { name: 'PNG', exact: true }).click();
    await expect(page.locator('#info')).toContainText(/^PNG \d+ x \d+ px/);
    await expect
      .poll(() => page.locator('#out').evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(100);
    await docShot(page, `docs/screenshots/export-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}

test('download: Datei mit Namen', async ({ page }) => {
  await open(page);
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download PNG' }).click(),
  ]);
  expect(dl.suggestedFilename()).toBe('flow.png');
});
