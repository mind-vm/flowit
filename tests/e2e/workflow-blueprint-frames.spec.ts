import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type XY = { x: number; y: number };
type N = { id: string; type: string; position: XY; parentId?: string; width?: number };
type W = {
  flow: {
    getNodes(): N[];
    getNode(id: string): N | undefined;
    getViewport(): { zoom: number };
    updateNode(id: string, patch: object): void;
  };
  layoutResult: { changed: number; warnings: { code: string }[] };
  sections: string[];
};
type Box = { x: number; y: number; width: number; height: number };

const open = async (page: Page, query = '', theme: 'light' | 'dark' = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto(`/examples/workflow-blueprint/frames.html${query}`);
  await page.waitForSelector('body[data-ready="1"]');
};
const el = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const box = async (page: Page, id: string): Promise<Box> => {
  const b = await el(page, id).boundingBox();
  if (!b) throw new Error(`${id} ohne Box`);
  return b;
};
const inside = (o: Box, i: Box) =>
  i.x >= o.x - 1 &&
  i.y >= o.y - 1 &&
  i.x + i.width <= o.x + o.width + 1 &&
  i.y + i.height <= o.y + o.height + 1;
const hit = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const nodes = (page: Page) => page.evaluate(() => (window as never as W).flow.getNodes());

for (const theme of ['light', 'dark'] as const) {
  test(`Layout an der Demo: Rahmen untereinander, Mitglieder per parentId ganz im Rahmen (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, '', theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    const res = await page.evaluate(() => (window as never as W).layoutResult);
    expect(res.changed).toBeGreaterThan(0);
    // Die Fixture bringt eigene `order`-Hinweise mit (`order-duplicate`), das ist nicht Thema hier.
    expect(res.warnings.map((w) => w.code)).not.toContain('readonly');
    const sections = await page.evaluate(() => (window as never as W).sections);
    expect(sections).toEqual(['prüfung', 'rechnung', 'versand', 'zahlung']);

    // parentId hat das Laden ueberstanden (M7).
    const all = await nodes(page);
    expect(all.find((n) => n.id === 'prüfung/approval:finance')?.parentId).toBe('frame:prüfung');
    expect(all.find((n) => n.id === '#input')?.parentId).toBeUndefined();

    const frames: Box[] = [];
    for (const s of sections) frames.push(await box(page, `frame:${s}`));
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1] as Box;
      const b = frames[i] as Box;
      expect(b.y, `${sections[i]} unter ${sections[i - 1]}`).toBeGreaterThanOrEqual(a.y + a.height);
    }
    for (const n of all) {
      if (n.type === 'comment') continue;
      const b = await box(page, n.id);
      if (n.parentId) {
        expect(inside(await box(page, n.parentId), b), `${n.id} in ${n.parentId}`).toBe(true);
      } else {
        for (const f of frames) expect(hit(f, b), `${n.id} außerhalb aller Rahmen`).toBe(false);
      }
    }
    // Im Rahmen laeuft der Ablauf von links nach rechts.
    const a = await box(page, 'rechnung/stage:rechnung');
    const b = await box(page, 'rechnung/code:createInvoice');
    expect(b.x).toBeGreaterThan(a.x + a.width);
    await docShot(page, `docs/screenshots/p58/workflow-blueprint-frames-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}

test('Drag eines Rahmens nimmt Mitglieder per parentId mit, auch geometrisch außerhalb', async ({
  page,
}) => {
  await open(page, '?edit=1');
  // Ein Mitglied geometrisch aus dem Rahmen schieben: Es geht trotzdem mit (parentId), ein Nicht-Mitglied nicht.
  const before = await page.evaluate(() => {
    const f = (window as never as W).flow;
    const fr = f.getNode('frame:versand') as N;
    f.updateNode('versand/effect:notify', {
      position: { x: fr.position.x + (fr.width ?? 0) + 400, y: fr.position.y },
    });
    return Object.fromEntries(f.getNodes().map((n) => [n.id, n.position]));
  });
  const zoom = await page.evaluate(() => (window as never as W).flow.getViewport().zoom);
  const head = await el(page, 'frame:versand').locator('.flowit-comment-head').boundingBox();
  if (!head) throw new Error('Kopfzeile fehlt');
  const sx = head.x + 20;
  const sy = head.y + head.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 30, sy + 10, { steps: 4 });
  await page.mouse.move(sx + 90, sy + 30, { steps: 6 });
  await page.mouse.up();
  const after = Object.fromEntries((await nodes(page)).map((n) => [n.id, n.position]));
  const moved = (id: string) => {
    expect(after[id]?.x, id).toBeCloseTo((before[id]?.x ?? 0) + 90 / zoom, 0);
    expect(after[id]?.y, id).toBeCloseTo((before[id]?.y ?? 0) + 30 / zoom, 0);
  };
  const still = (id: string) => expect(after[id], id).toEqual(before[id]);
  moved('frame:versand');
  moved('versand/stage:versand');
  moved('versand/effect:notify');
  moved('#versand/effect:notify#1');
  still('rechnung/stage:rechnung');
  still('zahlung/stage:zahlung');
  still('#input');
});
