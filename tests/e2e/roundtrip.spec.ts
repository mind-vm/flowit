import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openStress } from './perf-helpers';

type Doc = {
  nodes: {
    id: string;
    type: string;
    position: { x: number; y: number };
    data: { label?: string };
  }[];
  edges: { id: string }[];
};

const demos = readdirSync(join(process.cwd(), 'examples')).filter(
  (d) => d !== 'shared' && statSync(join(process.cwd(), 'examples', d)).isDirectory(),
);

/** Flow einer Demo: `window.flow` oder das Element `<flowit-editor>`. */
const FLOW = `(window.flow ?? document.querySelector('flowit-editor')?.flow ?? null)`;
const toJSON = (page: Page) => page.evaluate(`${FLOW}?.toJSON() ?? null`) as Promise<Doc | null>;
const mountedCount = (page: Page) => page.locator('.flowit-node:not([hidden])').count();

test.describe('Round-Trip fromJSON(toJSON()) aller Demos', () => {
  for (const demo of demos) {
    test(demo, async ({ page, consoleErrors }) => {
      const warnings: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'warning' && m.text().includes('verworfen')) warnings.push(m.text());
      });
      await page.goto(`/examples/${demo}/`);
      await page.waitForTimeout(600);
      const before = await toJSON(page);
      test.skip(before === null, 'Demo ohne Flow (reine Markup-Seite)');
      if (!before) return;
      const domBefore = await mountedCount(page);
      await page.evaluate(`(() => { const f = ${FLOW}; f.fromJSON(f.toJSON()); })()`);
      await page.waitForTimeout(400);
      expect(await toJSON(page)).toEqual(before);
      expect(warnings).toEqual([]);
      expect(await mountedCount(page)).toBe(domBefore);
      expect(consoleErrors).toEqual([]);
    });
  }
});

test('Demo edges (Nodes ohne type): toJSON schreibt type, Round-Trip verliert nichts', async ({
  page,
}) => {
  await page.goto('/examples/edges/');
  await page.waitForFunction(() => document.querySelectorAll('.flowit-edge-path[d]').length === 3);
  const doc = (await toJSON(page)) as Doc;
  expect(doc.nodes.length).toBe(6);
  expect(doc.nodes.every((n) => n.type === 'default')).toBe(true);
  await page.evaluate(
    `(() => { const f = ${FLOW}; f.fromJSON(JSON.parse(JSON.stringify(f.toJSON()))); })()`,
  );
  await expect(page.locator('.flowit-node')).toHaveCount(6);
  await expect(page.locator('.flowit-edge')).toHaveCount(3);
});

test.describe('fromJSON mit gleichen IDs aktualisiert das DOM', () => {
  const changeAll = (page: Page) =>
    page.evaluate(`(() => {
      const f = ${FLOW};
      const d = f.toJSON();
      for (const n of d.nodes) {
        n.data = { ...n.data, label: 'neu-' + n.id };
        n.position = { x: n.position.x + 37, y: n.position.y + 11 };
      }
      d.edges = d.edges.map((e) => ({ ...e, label: 'E-' + e.id }));
      f.fromJSON(d);
    })()`);

  test('ohne Culling: Label, Position und Edge-Label sind sichtbar neu', async ({ page }) => {
    await page.goto('/examples/edges/');
    await page.waitForFunction(
      () => document.querySelectorAll('.flowit-edge-path[d]').length === 3,
    );
    const el = page.locator('.flowit-node[data-id="a"]');
    const x0 = (await el.boundingBox())?.x ?? 0;
    const zoom = (await page.evaluate(`${FLOW}.getViewport().zoom`)) as number;
    await changeAll(page);
    await expect(el).toContainText('neu-a');
    await expect(page.locator('.flowit-node')).toHaveCount(6);
    await expect.poll(async () => (await el.boundingBox())?.x ?? 0).toBeCloseTo(x0 + 37 * zoom, 0);
    await expect(page.locator('.flowit-edge-label[data-id="e1"]')).toHaveText('E-e1');
    await expect(page.locator('.flowit-edge')).toHaveCount(3);
    await expect(page.locator('.flowit-edge-path[d]')).toHaveCount(3);
  });

  test('mit Culling (2000 Nodes): gemountete Nodes und Edges zeigen den neuen Stand', async ({
    page,
  }) => {
    await openStress(page, { nodes: 2000, edges: 2000, culling: '1' });
    await page.waitForTimeout(500);
    const before = await mountedCount(page);
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(2000);
    await changeAll(page);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const els = [...document.querySelectorAll<HTMLElement>('.flowit-node:not([hidden])')];
          return els.length > 0 && els.every((n) => n.textContent?.includes(`neu-${n.dataset.id}`));
        }),
      )
      .toBe(true);
    expect(await mountedCount(page)).toBeLessThan(2000);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const ls = [...document.querySelectorAll('.flowit-edge-label:not([hidden])')];
          return ls.length > 0 && ls.every((l) => l.textContent?.startsWith('E-'));
        }),
      )
      .toBe(true);
    // Kein Element mit alter Position.
    const stale = await page.evaluate(() => {
      const f = (window as unknown as { flow: { toJSON(): Doc } }).flow;
      const pos = new Map(f.toJSON().nodes.map((n) => [n.id, n.position]));
      let bad = 0;
      for (const el of document.querySelectorAll<HTMLElement>('.flowit-node')) {
        const p = pos.get(el.dataset.id ?? '');
        if (!p || el.style.transform !== `translate(${p.x}px, ${p.y}px)`) bad++;
      }
      return bad;
    });
    expect(stale).toBe(0);
  });
});
