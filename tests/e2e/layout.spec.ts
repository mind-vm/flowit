import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type XY = { x: number; y: number };
type N = {
  id: string;
  type: string;
  position: XY;
  width?: number;
  height?: number;
  layout?: Record<string, unknown>;
};
type W = {
  flow: {
    getNodes(): N[];
    getSelection(): { nodes: string[] };
    setSelection(s: { nodes: string[] }): void;
    layout?: (o?: Record<string, unknown>) => Promise<{ changed: number; warnings: unknown[] }>;
    toJSON(): { nodes: N[] };
    fromJSON(d: unknown): void;
  };
};

const open = async (page: Page, example = 'hints') => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/examples/layout/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-node').length > 0);
  if (example !== 'hints') {
    await page.locator(`[data-example="${example}"]`).click();
    await page.waitForTimeout(100);
  }
  await page.waitForFunction(
    () => document.querySelectorAll('.flowit-node').length > 0 && !!(window as never as W).flow,
  );
  await page.waitForTimeout(300);
  await page.locator('#animate').uncheck();
};

const nodes = (page: Page) => page.evaluate(() => (window as never as W).flow.getNodes());
const pos = async (page: Page) =>
  Object.fromEntries((await nodes(page)).map((n) => [n.id, n.position]));
const domOverlap = (page: Page) =>
  page.locator('.flowit-node:not(.flowit-comment)').evaluateAll((els) => {
    const r = els.map((e) => e.getBoundingClientRect());
    for (let i = 0; i < r.length; i++)
      for (let k = i + 1; k < r.length; k++) {
        const a = r[i] as DOMRect;
        const b = r[k] as DOMRect;
        if (a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom) return true;
      }
    return false;
  });
const arrangeBtn = (page: Page) => page.locator('.flowit-controls-btn.is-layout');

test('Button "Anordnen": Ebenen von links nach rechts, Hinweise wirken, fixed bleibt', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const before = await pos(page);
  await arrangeBtn(page).click();
  await expect.poll(async () => (await pos(page)).start).not.toEqual(before.start);
  const p = await pos(page);
  const x = (id: string) => (p[id] as XY).x;
  const y = (id: string) => (p[id] as XY).y;
  expect(x('start')).toBeLessThan(x('parse'));
  expect(x('parse')).toBeLessThan(x('check'));
  expect(x('check')).toBeLessThan(x('store'));
  expect(x('config')).toBe(x('start')); // rank: first
  expect(x('audit')).toBe(x('check')); // sameRank
  expect(x('notify')).toBe(x('store')); // place: below
  expect(y('notify')).toBeGreaterThan(y('store'));
  expect(x('log')).toBeGreaterThanOrEqual(x('store')); // rank: last
  expect(p.archive).toEqual({ x: 560, y: 260 }); // fixed
  expect(await domOverlap(page)).toBe(false);
  await docShot(page, 'docs/screenshots/p33/layout-lr-light.png');
  expect(consoleErrors).toEqual([]);
});

test('Undo macht das Anordnen in einem Schritt rueckgaengig', async ({ page }) => {
  await open(page);
  const before = await pos(page);
  await arrangeBtn(page).click();
  await expect.poll(async () => (await pos(page)).start).not.toEqual(before.start);
  await page.locator('#undo').click();
  await expect.poll(() => pos(page)).toEqual(before);
  // ein Schritt: ein zweites Undo aendert nichts mehr
  await page.locator('#undo').click();
  expect(await pos(page)).toEqual(before);
});

test('Richtungen: TB legt Ebenen untereinander, RL und BT spiegeln', async ({ page }) => {
  await open(page);
  await page.locator('[data-dir="TB"]').click();
  await expect.poll(async () => (await pos(page)).parse?.y).toBeGreaterThan(0);
  let p = await pos(page);
  expect((p.start as XY).y).toBeLessThan((p.parse as XY).y);
  expect((p.parse as XY).y).toBeLessThan((p.check as XY).y);
  expect(await domOverlap(page)).toBe(false);
  await docShot(page, 'docs/screenshots/p33/layout-tb-light.png');
  await page.locator('[data-dir="RL"]').click();
  await expect.poll(async () => (await pos(page)).start?.x).toBeGreaterThan(0);
  p = await pos(page);
  expect((p.start as XY).x).toBeGreaterThan((p.parse as XY).x);
  await page.locator('[data-dir="BT"]').click();
  await expect.poll(async () => (await pos(page)).start?.y).toBeGreaterThan(0);
  p = await pos(page);
  expect((p.start as XY).y).toBeGreaterThan((p.parse as XY).y);
});

test('Animation: Ergebnis wie ohne, trotzdem ein Undo-Schritt', async ({ page }) => {
  await open(page);
  const before = await pos(page);
  const res = await page.evaluate(() =>
    (window as never as W).flow.layout?.({ animate: true, direction: 'LR' }),
  );
  expect(res?.changed).toBeGreaterThan(0);
  const after = await pos(page);
  expect(after.start).not.toEqual(before.start);
  await page.locator('#undo').click();
  expect(await pos(page)).toEqual(before);
});

test('selectionOnly: nur die Auswahl wird angeordnet, der Rest bleibt', async ({ page }) => {
  await open(page);
  const before = await pos(page);
  await page.evaluate(() =>
    (window as never as W).flow.setSelection({ nodes: ['parse', 'check', 'store'] }),
  );
  await page.evaluate(() => (window as never as W).flow.layout?.({ selectionOnly: true }));
  const after = await pos(page);
  for (const id of ['start', 'config', 'notify', 'audit', 'log', 'archive'])
    expect(after[id], id).toEqual(before[id]);
  expect((after.parse as XY).x).toBeLessThan((after.check as XY).x);
  expect((after.check as XY).x).toBeLessThan((after.store as XY).x);
  expect(await domOverlap(page)).toBe(false);
});

test('Kontextmenue "Arrange" und Tastenkuerzel Strg+Shift+L', async ({ page }) => {
  await open(page);
  const before = await pos(page);
  await page.locator('.flowit').click({ button: 'right', position: { x: 40, y: 40 } });
  const item = page.getByRole('menuitem', { name: /Arrange/ });
  await expect(item).toBeVisible();
  await item.click();
  await expect.poll(async () => (await pos(page)).start).not.toEqual(before.start);
  await page.locator('#undo').click();
  await expect.poll(() => pos(page)).toEqual(before);
  await page.locator('.flowit').focus();
  await page.keyboard.press('Control+Shift+L');
  await expect.poll(async () => (await pos(page)).start).not.toEqual(before.start);
});

test('Blueprint: Exec-Pfad auf einer Linie, True vor False', async ({ page }) => {
  await open(page, 'blueprint');
  await arrangeBtn(page).click();
  await expect.poll(async () => (await pos(page)).branch?.x).toBeGreaterThan(0);
  const p = await pos(page);
  const y = (id: string) => (p[id] as XY).y;
  expect(y('request')).toBe(y('branch'));
  expect(y('branch')).toBe(y('answer'));
  expect(y('answer')).toBe(y('done'));
  expect(y('answer')).toBeLessThan(y('reject'));
  expect(await domOverlap(page)).toBe(false);
  await docShot(page, 'docs/screenshots/p33/layout-blueprint-light.png');
});

test('Kommentar-Rahmen: Inhalt bleibt zusammen, Rahmen waechst mit (Box + Rand)', async ({
  page,
}) => {
  await open(page, 'frames');
  const before = await nodes(page);
  const frameBefore = before.find((n) => n.id === 'input') as N;
  await page.locator('[data-dir="TB"]').click();
  await expect
    .poll(async () => (await pos(page)).read)
    .not.toEqual(before.find((n) => n.id === 'read')?.position);
  const after = await nodes(page);
  const by = (id: string) => after.find((n) => n.id === id) as N;
  const dom = async (id: string) =>
    (await page.locator(`.flowit-node[data-id="${id}"]`).boundingBox()) as {
      width: number;
      height: number;
    };
  for (const [frame, members] of [
    ['input', ['read', 'clean']],
    ['work', ['split', 'count']],
  ] as const) {
    const f = by(frame);
    const rs = await Promise.all(
      members.map(async (m) => {
        const b = await dom(m);
        return { ...by(m).position, width: b.width, height: b.height };
      }),
    );
    // Zoom ist ungleich 1 moeglich: DOM-Groesse zurueckrechnen ueber das Verhaeltnis zum Frame-Node.
    const scale = (await dom(frame)).width / (f.width as number);
    const x0 = Math.min(...rs.map((m) => m.x));
    const y0 = Math.min(...rs.map((m) => m.y));
    const x1 = Math.max(...rs.map((m) => m.x + m.width / scale));
    const y1 = Math.max(...rs.map((m) => m.y + m.height / scale));
    expect(f.position.x).toBeCloseTo(x0 - 24, 0);
    expect(f.position.y).toBeCloseTo(y0 - 24 - 36, 0);
    expect((f.width as number) + f.position.x).toBeCloseTo(x1 + 24, 0);
    expect((f.height as number) + f.position.y).toBeCloseTo(y1 + 24, 0);
  }
  expect(by('input').width).not.toBe(frameBefore.width);
  // die beiden Rahmen ueberlappen nicht
  const a = by('input');
  const b = by('work');
  const hit =
    a.position.x < b.position.x + (b.width as number) &&
    b.position.x < a.position.x + (a.width as number) &&
    a.position.y < b.position.y + (b.height as number) &&
    b.position.y < a.position.y + (a.height as number);
  expect(hit).toBe(false);
  await docShot(page, 'docs/screenshots/p33/layout-frames-light.png');
  // ein Undo-Schritt stellt Positionen und Rahmengroessen her
  await page.locator('#undo').click();
  await expect
    .poll(async () => (await nodes(page)).find((n) => n.id === 'input')?.width)
    .toBe(frameBefore.width);
  expect((await pos(page)).read).toEqual(before.find((n) => n.id === 'read')?.position);
});

test('Web Component: Token layout und Attribut layout-direction', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const el = document.createElement('flowit-editor') as HTMLElement & {
      flow: W['flow'] | null;
      value: unknown;
    };
    el.setAttribute('plugins', 'layout');
    el.setAttribute('layout-direction', 'TB');
    el.style.height = '300px';
    document.body.append(el);
    await new Promise((r) => setTimeout(r, 200));
    const flow = el.flow as W['flow'];
    const node = (id: string, x: number) => ({
      id,
      type: 'default',
      position: { x, y: 0 },
      data: { label: id },
    });
    flow.fromJSON({
      version: 1,
      nodes: [node('a', 0), node('b', 0)],
      edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
    });
    await new Promise((r) => setTimeout(r, 100));
    await flow.layout?.();
    return { has: typeof flow.layout, nodes: flow.getNodes().map((n) => n.position) };
  });
  expect(result.has).toBe('function');
  const [a, b] = result.nodes as XY[];
  expect(b?.y).toBeGreaterThan((a as XY).y);
  expect(b?.x).toBe((a as XY).x);
});

test('Dark und Handy', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flowit-theme', 'dark'));
  await open(page);
  await arrangeBtn(page).click();
  await page.waitForTimeout(400);
  await docShot(page, 'docs/screenshots/p33/layout-lr-dark.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.evaluate(() => (window as never as W).flow.layout?.({ fitView: true }));
  await docShot(page, 'docs/screenshots/p33/layout-mobile.png');
});
