import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type XY = { x: number; y: number };
type N = { id: string; type: string; position: XY; width?: number; height?: number; data: any };
type W = {
  flow: {
    getNodes(): N[];
    getNode(id: string): N | undefined;
    getEdges(): { id: string }[];
    getViewport(): { x: number; y: number; zoom: number };
    getSelection(): { nodes: string[] };
    setSelection(s: { nodes: string[] }): void;
    addNodes(n: unknown): void;
    flowToScreen(p: XY): XY;
    on(name: string, cb: (e: unknown) => void): () => void;
  };
};

const nodes = (page: Page) => page.evaluate(() => (window as unknown as W).flow.getNodes());
const posOf = async (page: Page, id: string) =>
  (await nodes(page)).find((n) => n.id === id)?.position;
const frames = async (page: Page) => (await nodes(page)).filter((n) => n.type === 'comment');
const box = async (loc: ReturnType<Page['locator']>) => {
  const b = await loc.boundingBox();
  if (!b) throw new Error('keine Box');
  return b;
};
const sel = (page: Page, ids: string[]) =>
  page.evaluate((i) => (window as unknown as W).flow.setSelection({ nodes: i }), ids);

const openComfort = async (page: Page, theme = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/blueprint-comfort/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
  await page.waitForTimeout(300);
};

/** Rahmen um `length` und `cmp` per Taste `c`. */
const frameAroundTwo = async (page: Page) => {
  await sel(page, ['length', 'cmp']);
  await page.locator('.flowit-node[data-id="length"]').focus();
  await page.keyboard.press('c');
  await expect.poll(async () => (await frames(page)).length).toBe(1);
  return (await frames(page))[0] as N;
};

const frameEl = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);

test('c um zwei selektierte Nodes: ein Rahmen hinter Nodes und Edges, ein Undo-Schritt', async ({
  page,
  consoleErrors,
}) => {
  await openComfort(page);
  const f = await frameAroundTwo(page);
  expect(f.id).toBeTruthy();
  const el = frameEl(page, f.id);
  await expect(el).toHaveClass(/flowit-comment/);
  expect(await el.evaluate((e) => (e as HTMLElement).style.zIndex)).toBe('-1');
  // Rahmen umschliesst beide Nodes.
  const fb = await box(el);
  for (const id of ['length', 'cmp']) {
    const b = await box(page.locator(`.flowit-node[data-id="${id}"]`));
    expect(b.x).toBeGreaterThanOrEqual(fb.x);
    expect(b.y).toBeGreaterThanOrEqual(fb.y);
    expect(b.x + b.width).toBeLessThanOrEqual(fb.x + fb.width + 0.5);
    expect(b.y + b.height).toBeLessThanOrEqual(fb.y + fb.height + 0.5);
  }
  // Klick auf den ueberdeckten Node trifft den Node, nicht den Rahmen.
  const nb = await box(page.locator('.flowit-node[data-id="length"]'));
  const hit = await page.evaluate(
    (p) => document.elementFromPoint(p.x, p.y)?.closest('.flowit-node')?.getAttribute('data-id'),
    { x: nb.x + nb.width / 2, y: nb.y + 12 },
  );
  expect(hit).toBe('length');
  // Inneres ist durchlaessig: ein Punkt im Rahmen ohne Node trifft die Flaeche.
  const inner = await page.evaluate(
    (p) => document.elementFromPoint(p.x, p.y)?.closest('.flowit-node') === null,
    { x: fb.x + 14, y: fb.y + fb.height - 14 },
  );
  expect(inner).toBe(true);
  // Undo: Erstellen ist ein Schritt.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await frames(page)).length).toBe(0);
  expect(consoleErrors).toEqual([]);
});

test('Drag an der Kopfzeile nimmt enthaltene Nodes mit, ein Undo-Schritt', async ({ page }) => {
  await openComfort(page);
  const f = await frameAroundTwo(page);
  const before = {
    frame: { ...f.position },
    length: await posOf(page, 'length'),
    cmp: await posOf(page, 'cmp'),
    event: await posOf(page, 'event'),
    branch: await posOf(page, 'branch'),
  };
  const zoom = await page.evaluate(() => (window as unknown as W).flow.getViewport().zoom);
  const head = await box(frameEl(page, f.id).locator('.flowit-comment-head'));
  const sx = head.x + 20;
  const sy = head.y + head.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 40, sy + 20, { steps: 4 });
  await page.mouse.move(sx + 120, sy + 80, { steps: 6 });
  await page.mouse.up();
  const dx = 120 / zoom;
  const dy = 80 / zoom;
  const near = (a: XY | undefined, b: XY | undefined, ex: XY) => {
    expect(a?.x).toBeCloseTo((b?.x ?? 0) + ex.x, 0);
    expect(a?.y).toBeCloseTo((b?.y ?? 0) + ex.y, 0);
  };
  near((await frames(page))[0]?.position, before.frame, { x: dx, y: dy });
  near(await posOf(page, 'length'), before.length, { x: dx, y: dy });
  near(await posOf(page, 'cmp'), before.cmp, { x: dx, y: dy });
  near(await posOf(page, 'event'), before.event, { x: 0, y: 0 });
  near(await posOf(page, 'branch'), before.branch, { x: 0, y: 0 });
  expect((await page.evaluate(() => (window as unknown as W).flow.getEdges())).length).toBe(5);
  // Ein Undo macht das gesamte Verschieben rueckgaengig, der Rahmen bleibt.
  await page.keyboard.press('Control+z');
  near((await frames(page))[0]?.position, before.frame, { x: 0, y: 0 });
  near(await posOf(page, 'length'), before.length, { x: 0, y: 0 });
  near(await posOf(page, 'cmp'), before.cmp, { x: 0, y: 0 });
});

test('Node halb im Rahmen bleibt stehen, Inneres greift nicht, Rand greift', async ({ page }) => {
  await openComfort(page);
  // Rahmen (500,150)-(900,550): cmp liegt ganz drin, branch (x 820..) nur halb.
  await page.evaluate(() =>
    (window as unknown as W).flow.addNodes({
      id: 'manual',
      type: 'comment',
      position: { x: 500, y: 150 },
      width: 400,
      height: 400,
      zIndex: -1,
      data: { title: 'Manuell', color: 'teal' },
    }),
  );
  await expect(frameEl(page, 'manual')).toBeVisible();
  const before = { cmp: await posOf(page, 'cmp'), branch: await posOf(page, 'branch') };
  const zoom = await page.evaluate(() => (window as unknown as W).flow.getViewport().zoom);
  // Rand greifen (unterer Rand), nicht die Mitte.
  const fb = await box(frameEl(page, 'manual'));
  const onEdge = await page.evaluate(
    (p) => document.elementFromPoint(p.x, p.y)?.closest('.flowit-comment-edge') !== null,
    { x: fb.x + fb.width / 2, y: fb.y + fb.height - 1 },
  );
  expect(onEdge).toBe(true);
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height - 1);
  await page.mouse.down();
  await page.mouse.move(fb.x + fb.width / 2 + 60, fb.y + fb.height + 40, { steps: 5 });
  await page.mouse.up();
  const cmp = await posOf(page, 'cmp');
  expect(cmp?.x).toBeCloseTo((before.cmp?.x ?? 0) + 60 / zoom, 0);
  expect(await posOf(page, 'branch')).toEqual(before.branch);
});

test('Titel editieren (Enter, Escape) und Farbe wechseln, je ein Undo-Schritt', async ({
  page,
}) => {
  await openComfort(page);
  const f = await frameAroundTwo(page);
  const el = frameEl(page, f.id);
  const title = el.locator('.flowit-comment-title');
  await title.dblclick();
  const input = el.locator('.flowit-comment-input');
  await expect(input).toBeVisible();
  await input.fill('Verworfen');
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(title).toHaveText('Kommentar');
  await title.dblclick();
  await input.fill('Berechnung');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Berechnung');
  await expect(el).toBeFocused(); // Fokus kehrt per setTimeout zurueck; erst danach gilt Strg+Z dem Editor
  expect(((await frames(page))[0] as N).data.title).toBe('Berechnung');
  // Undo des Umbenennens: genau ein Schritt.
  await page.keyboard.press('Control+z');
  await expect(title).toHaveText('Kommentar');
  await page.keyboard.press('Control+Shift+z');
  await expect(title).toHaveText('Berechnung');
  // Farbe.
  await sel(page, [f.id]);
  await el.locator('.flowit-comment-dot[data-color="purple"]').click();
  await expect(el).toHaveAttribute('data-color', 'purple');
  expect(((await frames(page))[0] as N).data.color).toBe('purple');
  await page.keyboard.press('Control+z');
  await expect(el).toHaveAttribute('data-color', 'yellow');
});

test('Resize per Eckgriff schreibt width/height in einem Schritt', async ({ page }) => {
  await openComfort(page);
  const f = await frameAroundTwo(page);
  const el = frameEl(page, f.id);
  await sel(page, [f.id]);
  const w0 = (await frames(page))[0]?.width ?? 0;
  const h0 = (await frames(page))[0]?.height ?? 0;
  const zoom = await page.evaluate(() => (window as unknown as W).flow.getViewport().zoom);
  const g = await box(el.locator('.flowit-comment-grip.is-se'));
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + 40, g.y + 30, { steps: 4 });
  await page.mouse.move(g.x + 100, g.y + 60, { steps: 4 });
  await page.mouse.up();
  const after = (await frames(page))[0] as N;
  expect(after.width).toBeCloseTo(w0 + (100 - g.width / 2) / zoom, 0);
  expect(after.height).toBeCloseTo(h0 + (60 - g.height / 2) / zoom, 0);
  await page.keyboard.press('Control+z');
  const undone = (await frames(page))[0] as N;
  expect(undone.width).toBeCloseTo(w0, 0);
  expect(undone.height).toBeCloseTo(h0, 0);
});

// Eigener Flow (Standard-Nodes, box-select) in einem festen Container oben links.
const sandbox = async (page: Page, count: number) => {
  await page.goto('/examples/blueprint-comfort/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
  await page.evaluate((n) => {
    const F = (window as any).Flowit;
    const host = document.createElement('div');
    host.id = 'sb';
    host.style.cssText =
      'position:fixed;left:0;top:0;width:1000px;height:700px;z-index:9999;background:#fff';
    document.body.append(host);
    const list: unknown[] = [
      {
        id: 'f',
        type: 'comment',
        position: { x: 100, y: 100 },
        width: 600,
        height: 400,
        zIndex: -1,
        data: { title: 'Rahmen' },
      },
      { id: 'in', type: 'default', position: { x: 140, y: 180 }, data: { label: 'innen' } },
      { id: 'half', type: 'default', position: { x: 650, y: 300 }, data: { label: 'halb' } },
    ];
    for (let i = 0; i < n; i++) {
      list.push({
        id: `m${i}`,
        type: 'default',
        position: { x: 120 + (i % 30) * 15, y: 160 + Math.floor(i / 30) * 5 },
        width: 8,
        height: 6,
        data: { label: '' },
      });
    }
    (window as any).sb = F.createFlow(host, {
      nodes: list,
      plugins: [
        F.plugins.comment.comment(),
        F.plugins.boxSelect.boxSelect(),
        F.plugins.history.history(),
      ],
    });
  }, count);
  await page.waitForSelector('#sb .flowit-node[data-id="f"]');
  await page.waitForTimeout(200);
};
const sb = <T>(page: Page, fn: string): Promise<T> =>
  page.evaluate(
    (src) => new Function('flow', `return (${src})`)((window as any).sb),
    fn,
  ) as Promise<T>;

test('Pan und Shift-Box-Select funktionieren im Inneren des Rahmens', async ({ page }) => {
  await sandbox(page, 0);
  const vp0 = await sb<{ x: number }>(page, 'flow.getViewport()');
  // Leerer Punkt im Rahmen (unten rechts) panen.
  await page.mouse.move(600, 460);
  await page.mouse.down();
  await page.mouse.move(640, 480, { steps: 5 });
  await page.mouse.up();
  const vp1 = await sb<{ x: number }>(page, 'flow.getViewport()');
  expect(vp1.x).toBeCloseTo(vp0.x + 40, 0);
  // Box-Select im Inneren waehlt 'in', nicht den Rahmen selbst.
  const s = await sb<XY>(page, 'flow.flowToScreen({x:120,y:160})');
  const e = await sb<XY>(page, 'flow.flowToScreen({x:300,y:300})');
  await page.keyboard.down('Shift');
  await page.mouse.move(e.x, e.y);
  await page.mouse.down();
  await page.mouse.move(s.x, s.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const picked = await sb<{ nodes: string[] }>(page, 'flow.getSelection()');
  expect(picked.nodes).toContain('in');
});

test('Rahmen um 1.500 Nodes: alle (auch ungemessene/gecullte) ziehen mit, halb enthaltene nicht', async ({
  page,
}) => {
  await sandbox(page, 1500);
  const before = await sb<Record<string, XY>>(
    page,
    'Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]))',
  );
  const head = await box(page.locator('#sb .flowit-node[data-id="f"] .flowit-comment-head'));
  const zoom = (await sb<{ zoom: number }>(page, 'flow.getViewport()')).zoom;
  await page.mouse.move(head.x + 30, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + 70, head.y + 30, { steps: 5 });
  await page.mouse.move(head.x + 130, head.y + 70, { steps: 5 });
  await page.mouse.up();
  const after = await sb<Record<string, XY>>(
    page,
    'Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]))',
  );
  const dx = 100 / zoom;
  const dy = (70 - head.height / 2) / zoom;
  let moved = 0;
  for (const [id, p] of Object.entries(before)) {
    const a = after[id] as XY;
    if (id === 'half') {
      expect(a).toEqual(p);
    } else {
      expect(a.x - p.x).toBeCloseTo(dx, 0);
      expect(a.y - p.y).toBeCloseTo(dy, 0);
      moved++;
    }
  }
  expect(moved).toBe(1502);
  await page.keyboard.press('Control+z');
  const undone = await sb<Record<string, XY>>(
    page,
    'Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]))',
  );
  expect(undone).toEqual(before);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Doku-Screenshot comment ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openComfort(page, theme);
    const f = await frameAroundTwo(page);
    await page.evaluate((id) => (window as unknown as W).flow.setSelection({ nodes: [id] }), f.id);
    await page.waitForTimeout(200);
    await docShot(page, `docs/screenshots/p29/comment-desktop-${theme}.png`);
  });
}

test('Doku-Screenshot comment mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openComfort(page);
  await frameAroundTwo(page);
  await page.waitForTimeout(200);
  await docShot(page, 'docs/screenshots/p29/comment-mobile-light.png');
});

test('Kommentar-Rahmen verschiebt Inhalt bei aktivem Culling, Teil der Nodes außerhalb des Viewports', async ({
  page,
}) => {
  await page.goto('/examples/blueprint-comfort/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length === 5);
  await page.evaluate(() => {
    const F = (window as any).Flowit;
    const host = document.createElement('div');
    host.id = 'sb';
    host.style.cssText =
      'position:fixed;left:0;top:0;width:1000px;height:700px;z-index:9999;background:#fff';
    document.body.append(host);
    const list: unknown[] = [
      {
        id: 'f',
        type: 'comment',
        position: { x: 100, y: 100 },
        width: 800,
        height: 400,
        zIndex: -1,
        data: { title: 'Rahmen' },
      },
    ];
    for (let i = 0; i < 200; i++) {
      list.push({
        id: `m${i}`,
        type: 'default',
        position: { x: 120 + (i % 30) * 25, y: 160 + Math.floor(i / 30) * 25 },
        width: 8,
        height: 6,
        data: { label: '' },
      });
    }
    (window as any).sb = F.createFlow(host, {
      nodes: list,
      viewport: { x: -100, y: -100, zoom: 2 },
      culling: true,
      plugins: [F.plugins.comment.comment(), F.plugins.history.history()],
    });
  });
  await page.waitForSelector('#sb .flowit-node[data-id="f"]');
  await page.waitForTimeout(500);
  const domCount = await page.locator('#sb .flowit-node:not([hidden])').count();
  expect(domCount).toBeLessThan(201);
  expect(domCount).toBeGreaterThan(20);
  const before = await sb<Record<string, XY>>(
    page,
    'Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]))',
  );
  const head = await box(page.locator('#sb .flowit-node[data-id="f"] .flowit-comment-head'));
  // Links im Kopf liegt der Pfeil zum Einklappen (startet keinen Drag): am Titel greifen.
  await page.mouse.move(head.x + 80, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(head.x + 120, head.y + 30, { steps: 5 });
  await page.mouse.move(head.x + 180, head.y + 70, { steps: 5 });
  await page.mouse.up();
  const after = await sb<Record<string, XY>>(
    page,
    'Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]))',
  );
  const dx = 100 / 2;
  const dy = (70 - head.height / 2) / 2;
  for (const [id, p] of Object.entries(before)) {
    const a = after[id] as XY;
    expect(a.x - p.x).toBeCloseTo(dx, 0);
    expect(a.y - p.y).toBeCloseTo(dy, 0);
  }
  expect(Object.keys(after).length).toBe(201);
  await page.keyboard.press('Control+z');
  const undone = await sb<Record<string, XY>>(
    page,
    'Object.fromEntries(flow.getNodes().map((n) => [n.id, n.position]))',
  );
  expect(undone).toEqual(before);
});
