import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** P38 (FL-61): Endpunkt-Update per API haengt eine Edge um, ohne sie neu anzulegen. */
type W = {
  flow: {
    updateEdge(id: string, p: object): void;
    getEdge(id: string): { id: string; target: string; targetHandle: string } | undefined;
    on(name: string, cb: (e: unknown) => void): () => void;
  };
  changes?: unknown[];
};

const open = async (page: Page) => {
  await page.goto('/examples/basic/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 4);
};

/** Abstand zwischen Pfadende (e3) und Mitte des Handles in Screen-Pixeln. */
const endGap = (page: Page, nodeId: string, handle: string) =>
  page.evaluate(
    ([n, h]) => {
      const p = document.querySelector(
        '.flowit-edge[data-id="e3"] .flowit-edge-path',
      ) as SVGPathElement;
      const pt = p.getPointAtLength(p.getTotalLength());
      const m = p.getScreenCTM() as DOMMatrix;
      const r = (
        document.querySelector(
          `.flowit-node[data-id="${n}"] .flowit-handle[data-handle="${h}"]`,
        ) as HTMLElement
      ).getBoundingClientRect();
      return Math.hypot(
        r.left + r.width / 2 - (pt.x * m.a + pt.y * m.c + m.e),
        r.top + r.height / 2 - (pt.x * m.b + pt.y * m.d + m.f),
      );
    },
    [nodeId, handle] as const,
  );

const handle = (page: Page, nodeId: string, h: string) =>
  page.locator(`.flowit-node[data-id="${nodeId}"] .flowit-handle[data-handle="${h}"]`);

for (const theme of ['light', 'dark'] as const) {
  test(`updateEdge haengt das Ziel um: Pfad, Handle-Markierung, ein Change (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page);
    if (theme === 'dark')
      await page.evaluate(() => document.documentElement.setAttribute('data-bs-theme', 'dark'));
    expect(await endGap(page, 'd', 'in')).toBeLessThanOrEqual(2);
    await expect(handle(page, 'd', 'in')).toHaveClass(/is-connected/);
    await expect(handle(page, 'a', 'in')).not.toHaveClass(/is-connected/);
    const el = await page.locator('.flowit-edge[data-id="e3"]').elementHandle();

    await page.evaluate(() => {
      const w = window as unknown as W;
      w.changes = [];
      w.flow.on('changes', (s) => w.changes?.push(s));
      w.flow.updateEdge('e3', { target: 'a', targetHandle: 'in' });
    });

    await expect.poll(() => endGap(page, 'a', 'in')).toBeLessThanOrEqual(2);
    await expect(handle(page, 'd', 'in')).not.toHaveClass(/is-connected/);
    await expect(handle(page, 'a', 'in')).toHaveClass(/is-connected/);
    // Gleiches Element, gleiche ID, ein ChangeSet mit einem edge.update.
    expect(
      await page.evaluate(
        (old) => old === document.querySelector('.flowit-edge[data-id="e3"]'),
        el,
      ),
    ).toBe(true);
    const changes = await page.evaluate(() => (window as unknown as W).changes);
    expect(changes).toEqual([
      {
        changes: [
          {
            type: 'edge.update',
            id: 'e3',
            patch: { target: 'a', targetHandle: 'in' },
            prev: { target: 'd', targetHandle: 'in' },
          },
        ],
        origin: 'api',
        transient: false,
      },
    ]);
    // Verbundenes Handle hat die Edge-Farbe, das freie nicht (Token je Theme).
    const bg = (n: string) =>
      handle(page, n, 'in').evaluate((x) => getComputedStyle(x).backgroundColor);
    expect(await bg('a')).not.toBe(await bg('d'));

    // Ungueltiges Ziel (Self-Loop) bleibt beim alten Stand.
    await page.evaluate(() =>
      (window as unknown as W).flow.updateEdge('e3', { target: 'b', targetHandle: 'in' }),
    );
    expect(await page.evaluate(() => (window as unknown as W).flow.getEdge('e3')?.target)).toBe(
      'a',
    );
    expect(consoleErrors).toEqual([]);
  });
}
