import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type P = { x: number; y: number };
type E = { id: string; source: string; sourceHandle: string; target: string; targetHandle: string };
type N = { id: string; type: string; position: P; data: { pins: { dataType: string }[] } };
type W = {
  flow: {
    getEdges(): E[];
    getNodes(): N[];
    getNode(id: string): N | undefined;
    screenToFlow(p: P): P;
    setViewport?(v: unknown): void;
  };
};

const open = async (page: Page, query = '') => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/examples/blueprint-comfort/${query}`);
  await page.waitForFunction(
    () => document.querySelectorAll('.flowit-node').length === 5 && !!(window as never as W).flow,
  );
  await page.waitForTimeout(400);
};

/** Mittelpunkt einer Edge in Bildschirmkoordinaten. */
const edgeMid = (page: Page, id: string): Promise<P> =>
  page.evaluate((eid) => {
    const path = document.querySelector<SVGPathElement>(
      `.flowit-edge[data-id="${eid}"] .flowit-edge-path`,
    ) as SVGPathElement;
    const pt = path.getPointAtLength(path.getTotalLength() / 2);
    const m = path.getScreenCTM() as DOMMatrix;
    return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
  }, id);

const graph = (page: Page) =>
  page.evaluate(() => {
    const f = (window as never as W).flow;
    return {
      edges: f.getEdges().map((e) => `${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}`),
      reroutes: f.getNodes().filter((n) => n.type === 'bp-reroute'),
    };
  });

const rerouteCenter = (page: Page, id: string): Promise<P> =>
  page.evaluate((nid) => {
    const r = document
      .querySelector(`.flowit-node[data-id="${nid}"]`)
      ?.getBoundingClientRect() as DOMRect;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, id);

const handleCenter = (page: Page, node: string, h: string): Promise<P> =>
  page.evaluate(
    ([n, hh]) => {
      const r = document
        .querySelector(`.flowit-node[data-id="${n}"] .flowit-handle[data-handle="${hh}"]`)
        ?.getBoundingClientRect() as DOMRect;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    [node, h],
  );

async function drag(page: Page, from: P, to: P) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

/** Doppelklick auf die Edge `id` an ihrem Mittelpunkt; liefert den Klickpunkt. */
async function dbl(page: Page, id: string): Promise<P> {
  const p = await edgeMid(page, id);
  await page.mouse.dblclick(p.x, p.y);
  await page.waitForTimeout(200);
  return p;
}

test('Doppelklick auf Daten-Edge setzt einen Reroute an den Punkt, zwei Edges in Pin-Farbe', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const p = await dbl(page, 'e2');
  const g = await graph(page);
  expect(g.reroutes).toHaveLength(1);
  const r = g.reroutes[0] as N;
  expect(g.edges).not.toContain('event.text>length.text');
  expect(g.edges).toContain(`event.text>${r.id}.in`);
  expect(g.edges).toContain(`${r.id}.out>length.text`);
  expect(r.data.pins.map((x) => x.dataType)).toEqual(['string', 'string']);
  const c = await rerouteCenter(page, r.id);
  expect(Math.abs(c.x - p.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(c.y - p.y)).toBeLessThanOrEqual(2);
  await expect(page.locator(`.flowit-node[data-id="${r.id}"]`)).toHaveAttribute(
    'aria-label',
    /^Umleitung \(Text\)/,
  );
  // Beide neuen Edges in der Farbe des Quell-Pins (string), gleich wie vor dem Einfuegen
  const colors = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.flowit-edge.flowit-bp-edge.is-data')].map((e) =>
      e.style.getPropertyValue('--flowit-edge-color'),
    ),
  );
  const nodeColor = await page.evaluate((id) => {
    const n = document.querySelector<HTMLElement>(`.flowit-node[data-id="${id}"]`);
    return n?.style.getPropertyValue('--flowit-pin-color');
  }, r.id);
  expect(nodeColor).toBeTruthy();
  expect(colors.filter((c) => c === nodeColor).length).toBeGreaterThanOrEqual(2);
  expect(consoleErrors).toEqual([]);
});

test('Reroute ist ziehbar, die Edges folgen; Undo stellt die urspruengliche Edge her', async ({
  page,
}) => {
  await open(page);
  await dbl(page, 'e2');
  const r = (await graph(page)).reroutes[0] as N;
  const before = await rerouteCenter(page, r.id);
  // Am Greifrand (ausserhalb der Handles in der Mitte) ziehen; Zoom der Demo ist < 1
  const w = await page.evaluate(
    (id) =>
      document.querySelector(`.flowit-node[data-id="${id}"]`)?.getBoundingClientRect().width ?? 22,
    r.id,
  );
  const off = w * 0.4;
  await drag(
    page,
    { x: before.x + off, y: before.y },
    { x: before.x + off + 60, y: before.y + 40 },
  );
  const after = await rerouteCenter(page, r.id);
  expect(Math.round(after.x - before.x)).toBe(60);
  expect(Math.round(after.y - before.y)).toBe(40);
  // Edge-Ende sitzt an der neuen Mitte
  const end = await edgeMid(
    page,
    (await page.evaluate(
      () =>
        (window as never as W).flow
          .getEdges()
          .find((e) => e.target !== 'length' && e.sourceHandle === 'text')?.id,
    )) as string,
  );
  expect(end.x).toBeLessThan(after.x);

  await page.keyboard.press('Control+z'); // Verschieben
  await page.keyboard.press('Control+z'); // Einfuegen
  await page.waitForTimeout(200);
  const g = await graph(page);
  expect(g.reroutes).toHaveLength(0);
  expect(g.edges).toContain('event.text>length.text');
  expect(g.edges).toHaveLength(5);
});

test('Exec-Reroute: zweiter Ausgang ersetzt (Kardinalitaet)', async ({ page }) => {
  await open(page);
  await dbl(page, 'e1'); // event.then > branch.exec
  const r = (await graph(page)).reroutes[0] as N;
  expect(r.data.pins[0]?.dataType).toBe('exec');
  // Zweiter Exec-Eingang: print.exec ist an branch.true; Reroute-Ausgang -> print.exec ersetzt die Edge.
  const from = await handleCenter(page, r.id, 'out');
  const to = await handleCenter(page, 'print', 'exec');
  await drag(page, from, to);
  const g = await graph(page);
  expect(g.edges.filter((e) => e.startsWith(`${r.id}.out>`))).toEqual([`${r.id}.out>print.exec`]);
  expect(g.edges).not.toContain(`${r.id}.out>branch.exec`);
});

test('Daten-Zyklus ueber Reroute wird abgelehnt', async ({ page }) => {
  await open(page);
  await dbl(page, 'e3'); // length.result > cmp.a (number)
  const r = (await graph(page)).reroutes[0] as N;
  const n = (await graph(page)).edges.length;
  // Reroute.out (number) -> length.text (string akzeptiert number): waere der Zyklus length -> r -> length
  const from = await handleCenter(page, r.id, 'out');
  const to = await handleCenter(page, 'length', 'text');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(page.locator('.flowit-bp-hint')).toContainText(/Zyklus/);
  await page.mouse.up();
  expect((await graph(page)).edges).toHaveLength(n);
});

test('Doppelklick auf eine Nicht-Blueprint-Edge tut nichts', async ({ page }) => {
  await open(page);
  // Zwei Standard-Nodes (ohne Blueprint-Pins) mit einer Edge unterhalb des Graphen
  await page.evaluate(() => {
    const f = (window as never as { flow: { applyChanges(c: unknown[]): void } }).flow;
    const node = (id: string, x: number) => ({
      type: 'node.add',
      node: { id, type: 'default', position: { x, y: 420 }, data: { label: id } },
    });
    f.applyChanges([
      node('plain-a', 0),
      node('plain-b', 300),
      {
        type: 'edge.add',
        edge: {
          id: 'plain',
          source: 'plain-a',
          sourceHandle: 'out',
          target: 'plain-b',
          targetHandle: 'in',
        },
      },
    ]);
  });
  await page.waitForTimeout(300);
  const before = await graph(page);
  await dbl(page, 'plain');
  const after = await graph(page);
  expect(after.reroutes).toHaveLength(0);
  expect(after.edges).toEqual(before.edges);
});

test('Screenshots: Reroute-Kette Light/Dark, Desktop und Handy', async ({ page }) => {
  await open(page);
  await dbl(page, 'e2');
  await dbl(page, 'e3');
  await dbl(page, 'e1');
  await page.mouse.click(5, 5);
  const dir = 'docs/screenshots/p28';
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((s) => document.documentElement.setAttribute('data-bs-theme', s), scheme);
    await page.waitForTimeout(200);
    await docShot(page, `${dir}/reroute-desktop-${scheme}.png`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await docShot(page, `${dir}/reroute-mobile-dark.png`);
});
