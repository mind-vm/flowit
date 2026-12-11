import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Box = { x: number; y: number; width: number; height: number };
type W = {
  flow: {
    getNode(id: string): { position: { x: number; y: number }; width?: number; height?: number };
    getEdge(id: string): unknown;
    setViewport(v: { x: number; y: number; zoom: number }): void;
  };
  changes: {
    transient: boolean;
    origin: string;
    changes: { type: string; patch: Record<string, unknown>; prev: Record<string, unknown> }[];
  }[];
};

const open = async (page: Page) => {
  await page.goto('/examples/comfort-node/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 2);
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const box = async (loc: ReturnType<typeof node>): Promise<Box> => {
  const b = await loc.boundingBox();
  if (!b) throw new Error('keine Box');
  return b;
};
const select = async (page: Page, id: string) => {
  const b = await box(node(page, id));
  await page.mouse.click(b.x + 20, b.y + 8);
};
const dragBy = async (page: Page, x: number, y: number, dx: number, dy: number) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
};
const zoomOf = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { flow: { getViewport(): { zoom: number } } }).flow.getViewport().zoom,
  );
const toolbar = (page: Page) => page.locator('.flowit-node-toolbar');
const handle = (page: Page, dir: string) => page.locator(`.flowit-resize-handle.is-${dir}`);
const center = async (loc: ReturnType<typeof node>) => {
  const b = await box(loc);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const size = (page: Page, id: string) =>
  page.evaluate((i) => {
    const n = (window as unknown as W).flow.getNode(i);
    return { w: n.width, h: n.height };
  }, id);

test('Toolbar folgt Node bei Pan, Zoom und Drag und verschwindet bei Deselect', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await expect(toolbar(page)).toHaveCount(0);
  await select(page, 'c');
  await expect(toolbar(page)).toHaveCount(1);
  // Toolbar liegt mittig ueber dem Node
  const gap = async () => {
    const n = await box(node(page, 'c'));
    const t = await box(toolbar(page));
    return { dx: t.x + t.width / 2 - (n.x + n.width / 2), dy: n.y - (t.y + t.height) };
  };
  const g0 = await gap();
  expect(Math.abs(g0.dx)).toBeLessThan(2);
  expect(g0.dy).toBeGreaterThan(4);

  // Drag des Nodes
  const n0 = await box(node(page, 'c'));
  await dragBy(page, n0.x + 20, n0.y + 8, 60, 40);
  const g1 = await gap();
  expect(Math.abs(g1.dx - g0.dx)).toBeLessThan(2);
  expect(Math.abs(g1.dy - g0.dy)).toBeLessThan(2);

  // Pan und Zoom per API
  await page.evaluate(() => (window as unknown as W).flow.setViewport({ x: 40, y: 30, zoom: 0.7 }));
  const g2 = await gap();
  expect(Math.abs(g2.dx)).toBeLessThan(2);
  expect(Math.abs(g2.dy - g0.dy)).toBeLessThan(2);

  // Deselect per Klick ins Leere
  const root = await box(page.locator('.flowit'));
  await page.mouse.click(root.x + root.width - 20, root.y + root.height - 20);
  await expect(toolbar(page)).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test('Toolbar-Button wirkt (Loeschen) und Toolbar verschwindet danach', async ({ page }) => {
  await open(page);
  await select(page, 'c');
  await toolbar(page).getByRole('button', { name: 'Löschen' }).click();
  await expect(node(page, 'c')).toHaveCount(0);
  await expect(toolbar(page)).toHaveCount(0);
});

test('Resize: ein ChangeSet, Edges folgen, Element bekommt feste Groesse', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await select(page, 'c');
  await expect(page.locator('.flowit-resize-handle')).toHaveCount(8);
  const before = await box(node(page, 'c'));
  const edge = page.locator('.flowit-edge[data-id="e2"] .flowit-edge-path');
  const d0 = await edge.getAttribute('d');
  await page.evaluate(() => {
    (window as unknown as W).changes.length = 0;
  });
  const h = await center(handle(page, 'se'));
  await dragBy(page, h.x, h.y, 80, 50);
  const after = await box(node(page, 'c'));
  expect(after.width).toBeGreaterThan(before.width + 70);
  expect(after.height).toBeGreaterThan(before.height + 40);
  expect(await edge.getAttribute('d')).not.toBe(d0);
  const sets = await page.evaluate(() => (window as unknown as W).changes);
  const final = sets.filter((s) => !s.transient);
  expect(final).toHaveLength(1);
  expect(final[0]?.changes).toHaveLength(1);
  expect(final[0]?.origin).toBe('user');
  expect(Object.keys(final[0]?.changes[0]?.patch ?? {}).sort()).toEqual([
    'height',
    'position',
    'width',
  ]);
  expect(Object.keys(final[0]?.changes[0]?.prev ?? {})).toContain('width');
  const s = await size(page, 'c');
  expect(Math.round((s.w ?? 0) * (await zoomOf(page)))).toBe(Math.round(after.width));
  // Toolbar-/Griffe-Position folgt der neuen Groesse
  const hb = await center(handle(page, 'se'));
  expect(Math.abs(hb.x - (after.x + after.width))).toBeLessThan(2);
  expect(consoleErrors).toEqual([]);
});

test('Resize respektiert Minimum und Maximum, gegenueberliegende Kante bleibt', async ({
  page,
}) => {
  await open(page);
  await select(page, 'b');
  // b: min 100x60, max 360x240
  const b0 = await box(node(page, 'b'));
  const hse = await center(handle(page, 'se'));
  await dragBy(page, hse.x, hse.y, 900, 900);
  let s = await size(page, 'b');
  expect(s).toEqual({ w: 360, h: 240 });
  const hnw = await center(handle(page, 'nw'));
  await dragBy(page, hnw.x, hnw.y, 900, 900);
  s = await size(page, 'b');
  expect(s).toEqual({ w: 100, h: 60 });
  // rechte untere Ecke blieb beim Verkleinern stehen
  const b1 = await box(node(page, 'b'));
  expect(Math.abs(b1.x + b1.width - (b0.x + 360 * (await zoomOf(page))))).toBeLessThan(2);
  expect(Math.abs(b1.y + b1.height - (b0.y + 240 * (await zoomOf(page))))).toBeLessThan(2);
});

test('Handy-Viewport: Toolbar und Griffe sichtbar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await select(page, 'c');
  await expect(toolbar(page)).toBeVisible();
  await expect(page.locator('.flowit-resize-handle.is-se')).toBeVisible();
});

test('Handles und Resize-Griffe sitzen mittig auf der Aussenkante, auch bei breiterem Rahmen', async ({
  page,
}) => {
  await open(page);
  const check = async () => {
    const n = await box(node(page, 'c'));
    const left = await center(node(page, 'c').locator('.flowit-handle[data-side="left"]'));
    const right = await center(node(page, 'c').locator('.flowit-handle[data-side="right"]'));
    expect(Math.abs(left.x - n.x)).toBeLessThan(0.75);
    expect(Math.abs(right.x - (n.x + n.width))).toBeLessThan(0.75);
    expect(Math.abs(left.y - (n.y + n.height / 2))).toBeLessThan(0.75);
    const se = await center(handle(page, 'se'));
    expect(Math.abs(se.x - (n.x + n.width))).toBeLessThan(0.75);
    expect(Math.abs(se.y - (n.y + n.height))).toBeLessThan(0.75);
  };
  await select(page, 'c');
  await check();
  await page.evaluate(() =>
    document.getElementById('canvas')?.style.setProperty('--flowit-node-border-width', '4px'),
  );
  await check();
});

test('Resize mit fitContent: nie kleiner als der Inhalt, Umbruch macht den Node hoeher', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.evaluate(() => {
    const f = (
      window as unknown as {
        flow: {
          updateNodeData(id: string, d: Record<string, unknown>): void;
          updateNode(id: string, p: Record<string, unknown>): void;
          setViewport(v: { x: number; y: number; zoom: number }): void;
        };
      }
    ).flow;
    f.updateNodeData('c', { label: 'Ein Titel aus mehreren kurzen Woertern zum Umbrechen' });
    f.updateNode('c', { width: 420, height: 44 });
    f.setViewport({ x: 0, y: 0, zoom: 1 }); // breiter Node passt sonst nicht ins Bild
  });
  await select(page, 'c');
  // Ueberlauf am Titel messen: die Handles ragen absichtlich ueber den Node hinaus
  const overflow = () =>
    node(page, 'c').evaluate((el) => {
      const t = el.querySelector('.flowit-node-title') as HTMLElement;
      const n = el.getBoundingClientRect();
      const r = t.getBoundingClientRect();
      return { x: t.scrollWidth - t.clientWidth, y: r.bottom - n.bottom };
    });

  // Breite per Griff rechts stark verkleinern: Mindestbreite ist das laengste Wort, Hoehe waechst mit
  const h0 = (await box(node(page, 'c'))).height;
  const e = await center(handle(page, 'e'));
  await dragBy(page, e.x, e.y, -600, 0);
  const s = await size(page, 'c');
  expect(s.w ?? 0).toBeGreaterThan(80); // Inhalt, nicht minWidth, begrenzt
  expect((await box(node(page, 'c'))).height).toBeGreaterThan(h0);
  let o = await overflow();
  expect(o.x).toBeLessThanOrEqual(1);
  expect(o.y).toBeLessThanOrEqual(1);

  // Ecke nach oben links: auch die Hoehe bleibt ueber der Inhaltshoehe
  const se = await center(handle(page, 'se'));
  await dragBy(page, se.x, se.y, -600, -600);
  o = await overflow();
  expect(o.x).toBeLessThanOrEqual(1);
  expect(o.y).toBeLessThanOrEqual(1);
  expect(consoleErrors).toEqual([]);
});
