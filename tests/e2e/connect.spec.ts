import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const open = async (page: Page) => {
  await page.goto('/examples/connect/');
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.flowit-node').length === 6 &&
      !!(window as never as { flow: unknown }).flow,
  );
  await page.waitForTimeout(100);
};

type P = { x: number; y: number };
const handle = (page: Page, node: string, h: string): Promise<P> =>
  page.evaluate(
    ([n, hh]) => {
      const r = document
        .querySelector(`.flowit-node[data-id="${n}"] .flowit-handle[data-handle="${hh}"]`)
        ?.getBoundingClientRect() as DOMRect;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    [node, h],
  );
const edges = (page: Page) =>
  page.evaluate(() =>
    (
      window as never as {
        flow: { getEdges(): { source: string; target: string; targetHandle: string }[] };
      }
    ).flow
      .getEdges()
      .map((e) => `${e.source}>${e.target}`),
  );
const line = (page: Page) => page.locator('.flowit-connection-line');

async function drag(page: Page, from: P, to: P, hold = false) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  if (!hold) await page.mouse.up();
}

test('Source nach Target legt eine Edge an, Connection-Line folgt dem Pointer und verschwindet', async ({
  page,
}) => {
  await open(page);
  const a = await handle(page, 'src', 'out');
  const b = await handle(page, 'b', 'in');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + 40, { steps: 5 });
  await expect(line(page)).toBeVisible();
  await expect(page.locator('.flowit-overlay.is-connecting')).toHaveCount(1);
  const end = async () =>
    page.evaluate(() => {
      const d = document.querySelector('.flowit-connection-path')?.getAttribute('d') ?? '';
      const n = d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      const r = document.querySelector('.flowit-overlay')?.getBoundingClientRect() as DOMRect;
      return { x: (n[n.length - 2] ?? 0) + r.left, y: (n[n.length - 1] ?? 0) + r.top };
    });
  const e1 = await end();
  expect(Math.hypot(e1.x - (a.x + 60), e1.y - (a.y + 40))).toBeLessThan(1.5);
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await expect(
    page.locator('.flowit-node[data-id="b"] .flowit-handle[data-handle="in"]'),
  ).toHaveClass(/is-valid/);
  await page.mouse.up();
  expect(await edges(page)).toEqual(['src>b']);
  await expect(line(page)).toBeHidden();
  await expect(page.locator('.is-valid, .is-invalid, .is-connecting')).toHaveCount(0);
});

test('Rückwärts: Drag vom Ziel-Handle zur Quelle', async ({ page }) => {
  await open(page);
  await drag(page, await handle(page, 'b', 'in'), await handle(page, 'src2', 'out'));
  expect(await edges(page)).toEqual(['src2>b']);
});

test('Drop neben dem Handle (Fangradius) trifft, ins Leere nicht', async ({ page }) => {
  await open(page);
  const a = await handle(page, 'src', 'out');
  const b = await handle(page, 'b', 'in');
  // 15 px links vom Handle: ausserhalb des Elements, innerhalb von 20 px.
  await drag(page, a, { x: b.x - 15, y: b.y });
  expect(await edges(page)).toEqual(['src>b']);
  await drag(page, await handle(page, 'src2', 'out'), { x: b.x - 70, y: b.y + 90 });
  expect(await edges(page)).toEqual(['src>b']);
  await expect(line(page)).toBeHidden();
});

test('Kein Klick-Edge: Klick auf Handle ohne Ziehen tut nichts', async ({ page }) => {
  await open(page);
  const a = await handle(page, 'src', 'out');
  await page.mouse.click(a.x, a.y);
  expect(await edges(page)).toEqual([]);
});

test('isValidConnection false verhindert, Ziel-Handle ist is-invalid', async ({ page }) => {
  await open(page);
  const log = await handle(page, 'log', 'in');
  await drag(page, await handle(page, 'src', 'out'), log, true);
  await expect(
    page.locator('.flowit-node[data-id="log"] .flowit-handle[data-handle="in"]'),
  ).toHaveClass(/is-invalid/);
  await expect(page.locator('.flowit-connection-line')).toHaveClass(/is-invalid/);
  await page.mouse.up();
  expect(await edges(page)).toEqual([]);
  // andere Quelle ist erlaubt
  await drag(page, await handle(page, 'src2', 'out'), log);
  expect(await edges(page)).toEqual(['src2>log']);
});

test('connectable: false und Duplikate werden abgelehnt', async ({ page }) => {
  await open(page);
  await drag(page, await handle(page, 'src', 'out'), await handle(page, 'lock', 'in'));
  expect(await edges(page)).toEqual([]);
  const b = await handle(page, 'b', 'in');
  await drag(page, await handle(page, 'src', 'out'), b);
  await drag(page, await handle(page, 'src', 'out'), b);
  expect(await edges(page)).toEqual(['src>b']);
});

test('Max-Connections 1 ersetzt die alte Edge (replaceOnMax), Ereignisse', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as never as {
      flow: { on(n: string, cb: (e: unknown) => void): void };
      ev: string[];
    };
    w.ev = [];
    for (const n of ['connectstart', 'connect', 'connectend']) w.flow.on(n, () => w.ev.push(n));
  });
  const a = await handle(page, 'a', 'in');
  await drag(page, await handle(page, 'src', 'out'), a);
  await drag(page, await handle(page, 'src2', 'out'), a);
  expect(await edges(page)).toEqual(['src2>a']);
  expect(await page.evaluate(() => (window as never as { ev: string[] }).ev)).toEqual([
    'connectstart',
    'connect',
    'connectend',
    'connectstart',
    'connect',
    'connectend',
  ]);
});

test('Escape bricht ab', async ({ page }) => {
  await open(page);
  await drag(page, await handle(page, 'src', 'out'), await handle(page, 'b', 'in'), true);
  await expect(line(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(line(page)).toBeHidden();
  await page.mouse.up();
  expect(await edges(page)).toEqual([]);
});

test.describe('Touch', () => {
  test.use({ hasTouch: true });
  test('Verbinden per Touch', async ({ page }) => {
    await open(page);
    const a = await handle(page, 'src', 'out');
    const b = await handle(page, 'b', 'in');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p: P) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: p.x, y: p.y, id: 1 }],
      });
    await touch('touchStart', a);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 });
    }
    await expect(line(page)).toBeVisible();
    await touch('touchEnd', b);
    await expect(line(page)).toBeHidden();
    expect(await edges(page)).toEqual(['src>b']);
  });
});

type CE = {
  connection: unknown;
  from?: { nodeId: string; handleId: string; kind: string };
  position?: { x: number; y: number };
  event?: unknown;
};
type FW = {
  flow: {
    on(n: string, cb: (e: never) => void): void;
    screenToFlow(p: P): P;
    addEdges(e: unknown): void;
  };
  __ce: CE[];
  __dbl: { edge: { id: string }; position: P }[];
};

test('Drop ins Leere liefert connectend mit from und position (Flow-Koordinaten, ±1 px)', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as never as FW;
    w.__ce = [];
    w.flow.on('connectend', ((e: CE) =>
      w.__ce.push({
        connection: e.connection,
        from: e.from,
        position: e.position,
        event: !!e.event,
      })) as never);
  });
  const box = await page.locator('.flowit').boundingBox();
  if (!box) throw new Error('keine Flaeche');
  const drop = { x: box.x + box.width - 12, y: box.y + box.height - 12 };
  const a = await handle(page, 'src', 'out');
  await drag(page, a, drop);
  const ce = await page.evaluate(() => (window as never as FW).__ce);
  expect(ce).toHaveLength(1);
  expect(ce[0]?.connection).toBeNull();
  expect(ce[0]?.from).toEqual({ nodeId: 'src', handleId: 'out', kind: 'source' });
  expect(ce[0]?.event).toBe(true);
  const want = await page.evaluate(
    ([x, y, bx, by]) =>
      (window as never as FW).flow.screenToFlow({
        x: (x ?? 0) - (bx ?? 0),
        y: (y ?? 0) - (by ?? 0),
      }),
    [drop.x, drop.y, box.x, box.y],
  );
  expect(Math.abs((ce[0]?.position?.x ?? 1e9) - want.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((ce[0]?.position?.y ?? 1e9) - want.y)).toBeLessThanOrEqual(1);
  expect(await edges(page)).toEqual([]);
});

test('connectend nach gueltiger Verbindung traegt die Verbindung und from', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as never as FW;
    w.__ce = [];
    w.flow.on('connectend', ((e: CE) =>
      w.__ce.push({ connection: e.connection, from: e.from, position: e.position })) as never);
  });
  await drag(page, await handle(page, 'src', 'out'), await handle(page, 'b', 'in'));
  const ce = await page.evaluate(() => (window as never as FW).__ce);
  expect(ce).toHaveLength(1);
  expect(ce[0]?.connection).not.toBeNull();
  expect(ce[0]?.from?.nodeId).toBe('src');
  expect(ce[0]?.position).toBeDefined();
});

test('Doppelklick auf eine Edge loest edgedblclick mit Flow-Position aus', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as never as FW;
    w.__dbl = [];
    w.flow.on('edgedblclick', ((e: { edge: { id: string }; position: P }) =>
      w.__dbl.push({ edge: { id: e.edge.id }, position: e.position })) as never);
    w.flow.addEdges({
      id: 'dbl',
      source: 'src',
      sourceHandle: 'out',
      target: 'b',
      targetHandle: 'in',
    });
  });
  await page.waitForSelector('.flowit-edge[data-id="dbl"] .flowit-edge-hit[d]');
  const pt = await page.evaluate(() => {
    const path = document.querySelector<SVGPathElement>(
      '.flowit-edge[data-id="dbl"] .flowit-edge-hit',
    );
    if (!path) throw new Error('kein Pfad');
    const m = path.getPointAtLength(path.getTotalLength() / 2);
    const s = path.getScreenCTM();
    if (!s) throw new Error('keine CTM');
    return { x: m.x * s.a + s.e, y: m.y * s.d + s.f, fx: m.x, fy: m.y };
  });
  await page.mouse.dblclick(pt.x, pt.y);
  const got = await page.evaluate(() => (window as never as FW).__dbl);
  expect(got).toHaveLength(1);
  expect(got[0]?.edge.id).toBe('dbl');
  expect(Math.abs((got[0]?.position.x ?? 1e9) - pt.fx)).toBeLessThanOrEqual(1.5);
  expect(Math.abs((got[0]?.position.y ?? 1e9) - pt.fy)).toBeLessThanOrEqual(1.5);
});
