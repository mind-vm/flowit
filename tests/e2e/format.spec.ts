import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import Ajv2020 from 'ajv/dist/2020.js';
import { docShot, expect, test } from './fixtures';

type W = { flow: { toJSON(): unknown; getNodes(): { id: string }[] } };

const schema = JSON.parse(
  readFileSync(new URL('../../schema/flowit.schema.json', import.meta.url), 'utf8'),
);
const check = new Ajv2020({ allErrors: true, allowUnionTypes: true }).compile(schema);

const open = async (page: Page) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/examples/format/');
  await page.waitForFunction(() => !!(window as never as W).flow);
};

test('Builder-Beispiel laedt, ist gueltig und ueberlappungsfrei', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Create example with builder' }).click();
  await expect(page.locator('.flowit-node')).toHaveCount(5);
  await expect(page.locator('#errors .alert')).toHaveCount(0);
  const rects = await page
    .locator('.flowit-node')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  for (let i = 0; i < rects.length; i++) {
    for (let k = i + 1; k < rects.length; k++) {
      const a = rects[i];
      const b = rects[k];
      const overlap =
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlap, `Node ${i} / ${k}`).toBe(false);
    }
  }
  await expect(page.locator('#code')).toContainText('graph()');
  const doc = await page.evaluate(() => (window as never as W).flow.toJSON());
  expect(check(doc) ? [] : check.errors).toEqual([]);
  await docShot(page, 'docs/screenshots/p31/format-light.png');
  expect(consoleErrors).toEqual([]);
});

test('Export und erneutes Laden bilden das Dokument ab', async ({ page }) => {
  await open(page);
  await page.locator('#json').fill('');
  await page.getByRole('button', { name: 'Export' }).click();
  const text = await page.locator('#json').inputValue();
  const doc = JSON.parse(text);
  expect(doc.version).toBe(1);
  expect(doc.nodes).toHaveLength(3);
  expect(check(doc) ? [] : check.errors).toEqual([]);
  doc.nodes[0].data.label = 'Renamed';
  await page.locator('#json').fill(JSON.stringify(doc));
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.locator('.flowit-node-title').first()).toHaveText('Renamed');
});

test('Validierungsfehler erscheinen als Alert-Liste und laden nichts', async ({ page }) => {
  await open(page);
  const doc = {
    version: 1,
    nodes: [{ id: 'a', type: 'default', position: { x: 0, y: 0 }, data: { label: 'A' } }],
    edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'ghost', targetHandle: 'in' }],
  };
  await page.locator('#json').fill(JSON.stringify(doc));
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  const alert = page.locator('#errors .alert');
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText('edge-target-missing');
  await expect(alert).toContainText('/edges/0/target');
  await expect(page.locator('.flowit-node')).toHaveCount(3);

  await page.locator('#json').fill('{ not json');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(page.locator('#errors .alert')).toContainText('parse');
  await docShot(page, 'docs/screenshots/p31/format-errors.png');
});

test('Dark Mode und Handy', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('flowit-theme', 'dark'));
  await open(page);
  await page.getByRole('button', { name: 'Create example with builder' }).click();
  await expect(page.locator('.flowit-node')).toHaveCount(5);
  await page.waitForTimeout(300);
  await docShot(page, 'docs/screenshots/p31/format-dark.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await docShot(page, 'docs/screenshots/p31/format-mobile.png');
});

test('Flowit.validate und Builder stehen in der IIFE', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const F = (window as never as { Flowit: Record<string, (...a: never[]) => never> }).Flowit;
    return [typeof F.validate, typeof F.graph, typeof F.createGraph];
  });
  expect(r).toEqual(['function', 'function', 'function']);
});

// Dokumente aus den Demos (soweit sie `window.flow` zeigen) muessen dem Schema entsprechen.
for (const demo of ['blueprint', 'blueprint-comfort', 'basic', 'connect', 'history']) {
  test(`toJSON der Demo ${demo} entspricht dem Schema`, async ({ page }) => {
    await page.goto(`/examples/${demo}/`);
    await page.waitForFunction(() => !!(window as never as W).flow);
    await page.waitForTimeout(200);
    const doc = await page.evaluate(() => (window as never as W).flow.toJSON());
    expect(check(doc) ? [] : check.errors, demo).toEqual([]);
  });
}
