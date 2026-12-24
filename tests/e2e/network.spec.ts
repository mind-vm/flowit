import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type XY = { x: number; y: number };
type N = {
  id: string;
  type: string;
  position: XY;
  width?: number;
  height?: number;
  parentId?: string;
};
type W = {
  flow: {
    getNodes(): N[];
    getEdges(): { id: string; source: string; target: string }[];
    layout(o?: Record<string, unknown>): Promise<{ changed: number; warnings: unknown[] }>;
    updateNode(id: string, patch: Record<string, unknown>): void;
    toSVGString(): string;
    getViewport(): { zoom: number };
  };
};

const open = async (page: Page, theme: 'light' | 'dark' = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/examples/network/');
  await expect(page.locator('#info')).toContainText('force');
};

/** Rechtecke der Nodes (ohne Rahmen) im Bildschirm. */
const rects = (page: Page) =>
  page.locator('.flowit-node:not(.flowit-comment)').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return {
        id: (e as HTMLElement).dataset.id as string,
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
      };
    }),
  );
/** Start- und Endpunkt eines Pfads im Bildschirm. */
const ends = (page: Page, id: string) =>
  page.locator(`.flowit-edge[data-id="${id}"] .flowit-edge-path`).evaluate((p) => {
    const path = p as SVGPathElement;
    const m = path.getScreenCTM() as DOMMatrix;
    const at = (l: number) => {
      const q = path.getPointAtLength(l);
      return { x: q.x * m.a + m.e, y: q.y * m.d + m.f };
    };
    return { a: at(0), b: at(path.getTotalLength()), mid: at(path.getTotalLength() / 2) };
  });

for (const theme of ['light', 'dark'] as const) {
  test(`Netzwerk: Layout ohne Ueberlappung, Mitglieder im Rahmen (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    const rs = await rects(page);
    expect(rs.length).toBe(9);
    for (let i = 0; i < rs.length; i++)
      for (let k = i + 1; k < rs.length; k++) {
        const a = rs[i] as (typeof rs)[number];
        const b = rs[k] as (typeof rs)[number];
        const hit = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(hit, `${a.id} / ${b.id}`).toBe(false);
      }
    const inFrame = await page.evaluate(() => {
      const f = (window as never as W).flow;
      const nodes = f.getNodes();
      const byId = new Map(nodes.map((n) => [n.id, n]));
      return nodes
        .filter((n) => n.parentId)
        .every((n) => {
          const fr = byId.get(n.parentId as string) as N;
          return (
            n.position.x >= fr.position.x &&
            n.position.y >= fr.position.y &&
            n.position.x + (n.width ?? 0) <= fr.position.x + (fr.width ?? 0) &&
            n.position.y + (n.height ?? 0) <= fr.position.y + (fr.height ?? 0)
          );
        });
    });
    expect(inFrame).toBe(true);
    await docShot(page, `docs/screenshots/p75/network-force-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}

test('Floating Edges enden am Rand, Gegenrichtungen liegen nicht aufeinander', async ({ page }) => {
  await open(page);
  const rs = Object.fromEntries((await rects(page)).map((r) => [r.id, r]));
  // m1: anna-planner -> ben-coder, m2: ben-coder -> anna-planner.
  const e1 = await ends(page, 'm1');
  const e2 = await ends(page, 'm2');
  const onBorder = (p: XY, r: { x: number; y: number; w: number; h: number }) => {
    const dx = Math.min(Math.abs(p.x - r.x), Math.abs(p.x - (r.x + r.w)));
    const dy = Math.min(Math.abs(p.y - r.y), Math.abs(p.y - (r.y + r.h)));
    const inX = p.x >= r.x - 6 && p.x <= r.x + r.w + 6;
    const inY = p.y >= r.y - 6 && p.y <= r.y + r.h + 6;
    return inX && inY && Math.min(dx, dy) <= 6;
  };
  expect(onBorder(e1.a, rs['anna-planner'] as never)).toBe(true);
  expect(onBorder(e1.b, rs['ben-coder'] as never)).toBe(true);
  expect(onBorder(e2.a, rs['ben-coder'] as never)).toBe(true);
  // Spur-Abstand 28 Flow-Pixel am Scheitel (Mitte des Pfads), im Bildschirm mal Zoom.
  const zoom = await page.evaluate(() => (window as never as W).flow.getViewport().zoom);
  expect(Math.hypot(e1.mid.x - e2.mid.x, e1.mid.y - e2.mid.y)).toBeGreaterThan(20 * zoom);
  // Ausgewaehlt: keine Griffe zum Umhaengen (die Enden sind Nodes, nicht Handles).
  await page.evaluate(() =>
    (window as never as { flow: { setSelection(s: { edges: string[] }): void } }).flow.setSelection(
      {
        edges: ['m1'],
      },
    ),
  );
  await expect(page.locator('.flowit-edge[data-id="m1"]')).toHaveClass(/is-selected/);
  await expect(page.locator('.flowit-reconnect')).toBeHidden();
  // Selbstbezug (m21: ben -> ben) ist eine Schleife mit Pfad.
  await expect(page.locator('.flowit-edge[data-id="m21"] .flowit-edge-path')).toHaveAttribute(
    'd',
    / C /,
  );
});

test('Floating Edge folgt dem Ziehen eines Nodes', async ({ page }) => {
  await open(page);
  const before = await ends(page, 'm1');
  const node = page.locator('.flowit-node[data-id="anna-planner"]');
  const box = await node.boundingBox();
  if (!box) throw new Error('kein Node');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 80, { steps: 6 });
  const during = await ends(page, 'm1');
  await page.mouse.up();
  expect(Math.hypot(during.a.x - before.a.x, during.a.y - before.a.y)).toBeGreaterThan(20);
});

test('Algorithmen wechseln, deterministisch; Kreis; Nur-Lese-Modus ordnet per allowReadonly', async ({
  page,
}) => {
  await open(page);
  const positions = () =>
    page.evaluate(() =>
      Object.fromEntries((window as never as W).flow.getNodes().map((n) => [n.id, n.position])),
    );
  await page.locator('[data-alg="circular"]').click();
  await expect(page.locator('#info')).toContainText('circular');
  const c1 = await positions();
  await page.locator('#arrange').click();
  await expect(page.locator('#info')).toContainText('circular: 0 moved');
  expect(await positions()).toEqual(c1);
  await docShot(page, 'docs/screenshots/p75/network-circular-light.png');

  await page.locator('#readonly').check();
  await page.locator('[data-alg="force"]').click();
  await expect(page.locator('#info')).toContainText(/force: [1-9]/);
  await page.locator('[data-alg="layered"]').click();
  await expect(page.locator('#info')).toContainText(/layered: [1-9]/);
});

test('Kantentyp wechseln, Nachricht live, SVG-Export zeichnet Floating Edges', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.locator('[data-type="floating-curved"]').click();
  await expect(page.locator('.flowit-edge[data-id="m9"] .flowit-edge-path')).toHaveAttribute(
    'd',
    / Q /,
  );
  const count = await page.locator('.flowit-edge').count();
  await page.locator('#message').click();
  await expect(page.locator('.flowit-edge')).toHaveCount(count + 1);
  await expect(page.locator('.flowit-edge.is-animated')).toHaveCount(1);
  const svg = await page.evaluate(() => (window as never as W).flow.toSVGString());
  expect(svg).toMatch(/ Q /);
  await page.locator('[data-type="bezier"]').click();
  await expect(page.locator('.flowit-edge[data-id="m1"] .flowit-edge-path')).toHaveAttribute(
    'd',
    / C /,
  );
  expect(consoleErrors).toEqual([]);
});

test('Web Component: Tokens network-layout und floating-edges', async ({ page, consoleErrors }) => {
  await open(page);
  const res = await page.evaluate(async () => {
    const el = document.createElement('flowit-editor');
    el.setAttribute('plugins', 'layout network-layout floating-edges');
    el.setAttribute('layout-algorithm', 'circular');
    el.setAttribute('default-edge-type', 'floating');
    el.setAttribute('height', '300px');
    const json = document.createElement('script');
    json.type = 'application/json';
    const node = (id: string) => ({
      id,
      type: 'default',
      position: { x: 0, y: 0 },
      data: { label: id },
    });
    const edge = (id: string, s: string, t: string) => ({
      id,
      source: s,
      sourceHandle: 'out',
      target: t,
      targetHandle: 'in',
    });
    json.textContent = JSON.stringify({
      version: 1,
      nodes: [node('a'), node('b'), node('c')],
      edges: [edge('e1', 'a', 'b'), edge('e2', 'b', 'a'), edge('e3', 'b', 'c')],
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    el.append(json);
    document.body.append(el);
    await new Promise((r) => setTimeout(r, 200));
    const flow = (el as unknown as { flow: W['flow'] }).flow;
    const out = await flow.layout();
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const d = el.querySelector('.flowit-edge[data-id="e1"] .flowit-edge-path')?.getAttribute('d');
    return { out, d };
  });
  expect(res.out.warnings).toEqual([]);
  expect(res.out.changed).toBeGreaterThan(0);
  // Floating (Bogen wegen Gegenrichtung), nicht Bezier von Handle zu Handle.
  expect(res.d).toMatch(/ Q /);
  expect(consoleErrors).toEqual([]);
});
