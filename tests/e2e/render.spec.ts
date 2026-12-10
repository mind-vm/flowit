import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = {
  flow: {
    setViewport(v: { x: number; y: number; zoom: number }): void;
    updateNode(id: string, p: object): void;
    updateNodeData(id: string, p: object): void;
    removeNodes(ids: string[]): void;
    getEdges(): { id: string }[];
    on(name: string, cb: (e: unknown) => void): () => void;
    setReadonly(on: boolean): void;
  };
  Flowit: {
    createFlow(el: HTMLElement, o?: object): W['flow'] & { destroy(): void };
  };
};

const open = async (page: Page) => {
  await page.goto('/examples/basic/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 4);
};

/** Abweichung zwischen Edge-Pfadenden und Handle-Mitten in Flow-Koordinaten (px). */
const edgeEndError = (page: Page, edgeId: string, src: [string, string], dst: [string, string]) =>
  page.evaluate(
    ([id, s, t]) => {
      const root = document.querySelector('.flowit') as HTMLElement;
      const rr = root.getBoundingClientRect();
      // Der Viewport-Transform liegt in einer WAAPI-Animation, nicht im style-Attribut.
      const vp = (
        window as unknown as { flow: { getViewport(): { x: number; y: number; zoom: number } } }
      ).flow.getViewport();
      const [vx, vy, z] = [vp.x, vp.y, vp.zoom];
      const center = (node: string, handle: string) => {
        const r = document
          .querySelector(`.flowit-node[data-id="${node}"] .flowit-handle[data-handle="${handle}"]`)
          ?.getBoundingClientRect() as DOMRect;
        return {
          x: (r.left + r.width / 2 - rr.left - vx) / z,
          y: (r.top + r.height / 2 - rr.top - vy) / z,
        };
      };
      const d = document
        .querySelector(`.flowit-edge[data-id="${id}"] .flowit-edge-path`)
        ?.getAttribute('d') as string;
      const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
      const a = center(s[0] as string, s[1] as string);
      const b = center(t[0] as string, t[1] as string);
      const n = nums.length;
      return Math.max(
        Math.abs((nums[0] as number) - a.x),
        Math.abs((nums[1] as number) - a.y),
        Math.abs((nums[n - 2] as number) - b.x),
        Math.abs((nums[n - 1] as number) - b.y),
      );
    },
    [edgeId, src, dst] as const,
  );

test('Nodes stehen an der richtigen Position (Zoom 1, 0.5, 2)', async ({ page, consoleErrors }) => {
  await open(page);
  for (const zoom of [1, 0.5, 2]) {
    await page.evaluate(
      (z) => (window as unknown as W).flow.setViewport({ x: 30, y: 20, zoom: z }),
      zoom,
    );
    const pos = await page.evaluate(() => {
      const rr = (document.querySelector('.flowit') as HTMLElement).getBoundingClientRect();
      const r = (
        document.querySelector('.flowit-node[data-id="b"]') as HTMLElement
      ).getBoundingClientRect();
      return { x: r.left - rr.left, y: r.top - rr.top };
    });
    expect(Math.abs(pos.x - (30 + 300 * zoom))).toBeLessThanOrEqual(1);
    expect(Math.abs(pos.y - (20 + 20 * zoom))).toBeLessThanOrEqual(1);
  }
  expect(consoleErrors).toEqual([]);
});

test('Edge-Pfade enden an der Handle-Mitte, auch bei Zoom 0.5 und 2', async ({ page }) => {
  await open(page);
  const edges: [string, [string, string], [string, string]][] = [
    ['e1', ['a', 'out'], ['b', 'in']],
    ['e2', ['a', 'out'], ['c', 'in']],
    ['e3', ['b', 'out'], ['d', 'in']],
    ['e4', ['c', 'out'], ['e', 'in']],
  ];
  for (const zoom of [1, 0.5, 2]) {
    await page.evaluate(
      (z) => (window as unknown as W).flow.setViewport({ x: 20, y: 10, zoom: z }),
      zoom,
    );
    for (const [id, s, t] of edges) {
      expect(await edgeEndError(page, id, s, t)).toBeLessThanOrEqual(1);
    }
  }
});

test('updateNode verschiebt Node und Edge', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).flow.setViewport({ x: 0, y: 0, zoom: 1 }));
  const before = await page
    .locator('.flowit-edge[data-id="e1"] .flowit-edge-path')
    .getAttribute('d');
  await page.evaluate(() =>
    (window as unknown as W).flow.updateNode('b', { position: { x: 400, y: 120 } }),
  );
  const box = await page.locator('.flowit-node[data-id="b"]').boundingBox();
  const root = await page.locator('.flowit').boundingBox();
  expect(Math.abs((box?.x ?? 0) - (root?.x ?? 0) - 400)).toBeLessThanOrEqual(1);
  expect(Math.abs((box?.y ?? 0) - (root?.y ?? 0) - 120)).toBeLessThanOrEqual(1);
  expect(
    await page.locator('.flowit-edge[data-id="e1"] .flowit-edge-path').getAttribute('d'),
  ).not.toBe(before);
  expect(await edgeEndError(page, 'e1', ['a', 'out'], ['b', 'in'])).toBeLessThanOrEqual(1);
});

test('removeNodes entfernt angrenzende Edges', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).flow.removeNodes(['b']));
  await expect(page.locator('.flowit-node')).toHaveCount(4);
  await expect(page.locator('.flowit-edge')).toHaveCount(2);
  expect(
    await page.evaluate(() => (window as unknown as W).flow.getEdges().map((e) => e.id)),
  ).toEqual(['e2', 'e4']);
});

test('wachsender Text zieht Edges nach', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as unknown as W).flow.setViewport({ x: 0, y: 0, zoom: 1 }));
  const startX = async () =>
    page.locator('.flowit-edge[data-id="e3"] .flowit-edge-path').getAttribute('d');
  const before = await startX();
  await page.evaluate(() =>
    (window as unknown as W).flow.updateNodeData('b', {
      label: 'Ein sehr viel längerer Titel für diesen Node',
    }),
  );
  await expect.poll(startX).not.toBe(before);
  await expect
    .poll(() => edgeEndError(page, 'e3', ['b', 'out'], ['d', 'in']))
    .toBeLessThanOrEqual(1);
});

test('Formular-Node: Eingabe landet in node.data, Fokus bleibt', async ({ page }) => {
  await open(page);
  const input = page.locator('.flowit-node[data-id="c"] input');
  await input.click();
  await input.pressSequentially('abc');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('abc');
  await page.locator('.flowit-node[data-id="c"] select').selectOption('genau');
  const data = await page.evaluate(
    () =>
      (window as unknown as { flow: { getNode(id: string): { data: unknown } } }).flow.getNode('c')
        .data,
  );
  expect(data).toMatchObject({ text: 'abc', mode: 'genau' });
});

test('changes-Event, Readonly-Klasse und selectionchange', async ({ page }) => {
  await open(page);
  const log = await page.evaluate(() => {
    const f = (window as unknown as W).flow;
    const sets: { origin: string; n: number; transient: boolean }[] = [];
    f.on('changes', (e) => {
      const s = e as { origin: string; changes: unknown[]; transient: boolean };
      sets.push({ origin: s.origin, n: s.changes.length, transient: s.transient });
    });
    f.updateNode('a', { position: { x: 10, y: 10 } });
    const sels: unknown[] = [];
    f.on('selectionchange', (e) => sels.push(e));
    (f as unknown as { setSelection(s: object): void }).setSelection({ nodes: ['a'] });
    f.removeNodes(['a']);
    f.setReadonly(true);
    return { sets, sels, ro: document.querySelector('.flowit')?.classList.contains('is-readonly') };
  });
  expect(log.sets.map((x) => x.origin)).toEqual(['api', 'api']);
  expect(log.sets[0]).toEqual({ origin: 'api', n: 1, transient: false });
  expect(log.sels).toEqual([
    { nodes: ['a'], edges: [] },
    { nodes: [], edges: [] },
  ]);
  expect(log.ro).toBe(true);
});

test('destroy() hinterlässt leeren Container; Plugin install und Cleanup laufen', async ({
  page,
}) => {
  await open(page);
  const r = await page.evaluate(() => {
    const el = document.createElement('div');
    el.style.cssText = 'width:400px;height:300px';
    document.body.append(el);
    const calls: string[] = [];
    const f = (window as unknown as W).Flowit.createFlow(el, {
      nodes: [{ id: 'x', type: 'default', position: { x: 0, y: 0 }, data: { label: 'X' } }],
      plugins: [
        {
          name: 'probe',
          install(
            _flow: unknown,
            ctx: { layers: { ui: HTMLElement }; handleDecorators: unknown[] },
          ) {
            calls.push('install');
            ctx.handleDecorators.push((_h: unknown, h: HTMLElement) =>
              h.setAttribute('data-probe', '1'),
            );
            return () => calls.push('cleanup');
          },
        },
      ],
    });
    const decorated = el.querySelectorAll('.flowit-handle[data-probe]').length;
    const nodes = el.querySelectorAll('.flowit-node').length;
    f.destroy();
    const empty = el.childElementCount === 0;
    el.remove();
    return { calls, decorated, nodes, empty };
  });
  expect(r).toEqual({ calls: ['install', 'cleanup'], decorated: 2, nodes: 1, empty: true });
});

test('Theme-Umschalter: Dark ändert die Node-Farbe', async ({ page }) => {
  await open(page);
  const bg = () =>
    page
      .locator('.flowit-node[data-id="a"]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole('button', { name: 'Light' }).click();
  const light = await bg();
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  expect(await bg()).not.toBe(light);
});
