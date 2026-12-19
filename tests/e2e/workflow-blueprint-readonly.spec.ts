import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type XY = { x: number; y: number };
type W = {
  flow: {
    getNodes(): { id: string; position: XY }[];
    getEdges(): { id: string }[];
    getNode(id: string): { position: XY; data: { values?: Record<string, unknown> } };
    setReadonly(v: boolean): void;
    layout(o?: object): Promise<{ changed: number; warnings: { code: string }[] }>;
    on(name: string, cb: (e: unknown) => void): () => void;
  };
  layoutResult: { changed: number; warnings: unknown[] };
  changeCount?: number;
};

const open = async (page: Page, query = '', theme: 'light' | 'dark' = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(`/examples/workflow-blueprint/readonly.html${query}`);
  await page.waitForSelector('body[data-ready="1"]');
  // Jede nicht-transiente Aenderung zaehlen: im Nur-Lese-Modus darf keine entstehen, ausser durch erlaubte Felder.
  await page.evaluate(() => {
    const w = window as never as W;
    w.changeCount = 0;
    w.flow.on('changes', (e) => {
      if (!(e as { transient?: boolean }).transient) w.changeCount = (w.changeCount ?? 0) + 1;
    });
  });
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const control = (page: Page, id: string, pin: string) =>
  node(page, id).locator(`.flowit-bp-pin[data-pin="${pin}"] .flowit-bp-field > *`);
const snapshot = (page: Page) =>
  page.evaluate(() => {
    const f = (window as never as W).flow;
    return {
      nodes: f.getNodes().map((n) => `${n.id}@${n.position.x},${n.position.y}`),
      edges: f.getEdges().map((e) => e.id),
    };
  });
/** Ein Punkt in der mittleren Haelfte der Kante, an dem wirklich die Kante liegt (kein Node darueber). */
const edgePoint = (page: Page, id: string) =>
  page.evaluate((id) => {
    const g = document.querySelector(`g.flowit-edge[data-id="${CSS.escape(id)}"]`) as SVGGElement;
    const p = g.querySelector('.flowit-edge-path') as SVGPathElement;
    const m = p.getScreenCTM() as DOMMatrix;
    const len = p.getTotalLength();
    for (let t = 0.5; t > 0.25; t -= 0.02) {
      for (const u of [t, 1 - t]) {
        const pt = p.getPointAtLength(len * u);
        const x = pt.x * m.a + pt.y * m.c + m.e;
        const y = pt.x * m.b + pt.y * m.d + m.f;
        if (document.elementFromPoint(x, y)?.closest('.flowit-edge') === g) return { x, y };
      }
    }
    throw new Error(`Kante ${id} ist nirgends frei anklickbar`);
  }, id);
const changes = (page: Page) => page.evaluate(() => (window as never as W).changeCount);

test('ohne valuesInReadonly sind alle Felder gesperrt, Eingabe erzeugt kein changes', async ({
  page,
  consoleErrors,
}) => {
  await open(page, '?values=0');
  const fields = page.locator('.flowit-bp-field > *');
  expect(await fields.count()).toBe(5);
  for (const c of await fields.all()) await expect(c).toBeDisabled();
  // Programmatisch ausgeloest: auch das schreibt nicht.
  await control(page, '#const:LIMIT', 'v').evaluate((el) => {
    (el as HTMLInputElement).value = '1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(await changes(page)).toBe(0);
  expect(consoleErrors).toEqual([]);
});

test('mit valuesInReadonly sind genau die Felder ohne readonly bedienbar', async ({ page }) => {
  await open(page);
  const editable: [string, string][] = [
    ['#const:LIMIT', 'v'],
    ['prüfung/approval:finance', 'a:ttl'],
    ['rechnung/fork:1', 'a:timeout'],
    ['#zahlung/wait:signal zahlungseingang#timeout', 'a:1'],
  ];
  for (const [id, pin] of editable) await expect(control(page, id, pin)).toBeEnabled();
  await expect(control(page, 'demo:gesperrt', 'v')).toBeDisabled();
  await control(page, '#const:LIMIT', 'v').fill('15000');
  await expect(page.locator('#changes li')).toHaveText(['LIMIT: 10000 → 15000']);
  expect(await changes(page)).toBeGreaterThan(0);
});

test('Drag, Connect, Löschen und Reroute-Doppelklick bleiben wirkungslos', async ({ page }) => {
  await open(page);
  const before = await snapshot(page);
  // Drag am Kopf eines Nodes
  const head = node(page, 'prüfung/approval:finance').locator('.flowit-bp-header');
  const box = (await head.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 90, { steps: 6 });
  await page.mouse.up();
  // Verbinden: Ausgang eines Nodes auf einen Eingang ziehen
  const from = (await node(page, '#input')
    .locator('.flowit-handle[data-kind="source"]')
    .first()
    .boundingBox()) as { x: number; y: number };
  const to = (await node(page, 'demo:gesperrt')
    .locator('.flowit-handle[data-kind="target"]')
    .first()
    .boundingBox()) as { x: number; y: number };
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 5, to.y + 5, { steps: 6 });
  await page.mouse.up();
  // Loeschen: Node anklicken, Entf
  await head.click();
  await page.keyboard.press('Delete');
  // Reroute: Doppelklick auf eine Exec-Kante (Mitte ihres Pfads)
  // Eine lange Kante: an einer kurzen decken nach dem ersten Klick die Umhaenge-Griffe die Mitte ab, und der
  // zweite Klick wird ein panedblclick (Core-Verhalten, nicht Teil von FL-94).
  const edgeId = 'zahlung/branch:bezahlt#else->zahlung/effect:notify';
  const mid = await edgePoint(page, edgeId);
  await page.mouse.dblclick(mid.x, mid.y);
  await page.waitForTimeout(150);
  expect(await snapshot(page)).toEqual(before);
  await expect(page.locator('.flowit-reroute')).toHaveCount(0);
  expect(await changes(page)).toBe(0);
});

test('Gegenprobe: editierbar fügt derselbe Doppelklick einen Reroute ein', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as never as W).flow.setReadonly(false));
  // Eine lange Kante: an einer kurzen decken nach dem ersten Klick die Umhaenge-Griffe die Mitte ab, und der
  // zweite Klick wird ein panedblclick (Core-Verhalten, nicht Teil von FL-94).
  const edgeId = 'zahlung/branch:bezahlt#else->zahlung/effect:notify';
  const mid = await edgePoint(page, edgeId);
  await page.mouse.dblclick(mid.x, mid.y);
  await expect(page.locator('.flowit-reroute')).toHaveCount(1);
});

test('setReadonly(false) und zurück schaltet disabled ohne Neuaufbau, der Fokus bleibt', async ({
  page,
}) => {
  await open(page, '?values=0');
  const c = control(page, '#const:LIMIT', 'v');
  await expect(c).toBeDisabled();
  await c.evaluate((el) => {
    (el as unknown as { __probe: number }).__probe = 1;
  });
  await page.evaluate(() => (window as never as W).flow.setReadonly(false));
  await expect(c).toBeEnabled();
  await c.focus();
  await page.evaluate(() => (window as never as W).flow.setReadonly(true));
  await expect(c).toBeDisabled();
  // Dasselbe Element (kein Neuaufbau)
  expect(await c.evaluate((el) => (el as unknown as { __probe?: number }).__probe)).toBe(1);
  await page.evaluate(() => (window as never as W).flow.setReadonly(false));
  await expect(c).toBeEnabled();
  await c.focus();
  await expect(c).toBeFocused();
});

test('flow.layout() mit allowReadonly ordnet an; Mod+Shift+L bleibt gesperrt', async ({ page }) => {
  await open(page);
  // Beim Laden lagen alle Nodes an {0,0}; das Layout aus Code hat sie verteilt.
  const res = await page.evaluate(() => (window as never as W).layoutResult);
  expect(res.changed).toBeGreaterThan(20);
  expect(res.warnings).not.toContainEqual(expect.objectContaining({ code: 'readonly' }));
  // Verschieben, dann das Kuerzel: im Nur-Lese-Modus ordnet es nicht an.
  await page.evaluate(() => {
    const f = (window as never as W).flow as unknown as {
      setReadonly(v: boolean): void;
      updateNode(id: string, p: object): void;
    };
    f.setReadonly(false);
    f.updateNode('#input', { position: { x: -900, y: -900 } });
    f.setReadonly(true);
  });
  await page.locator('.flowit').first().focus();
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await page.waitForTimeout(400);
  const p = await page.evaluate(() => (window as never as W).flow.getNode('#input').position);
  expect(p).toEqual({ x: -900, y: -900 });
});

test('flow.layout() ohne allowReadonly: changed 0 und Warnung readonly', async ({ page }) => {
  await open(page);
  // Eigener Editor auf derselben Seite, mit layout() ohne Option.
  const res = await page.evaluate(async () => {
    const F = (window as unknown as { Flowit: Record<string, never> }).Flowit as unknown as {
      createFlow(el: HTMLElement, o: object): { layout(): Promise<unknown>; destroy(): void };
      plugins: { layout: { layout(o?: object): unknown } };
    };
    const el = document.createElement('div');
    el.style.cssText = 'width:300px;height:200px';
    document.body.append(el);
    const f = F.createFlow(el, {
      readonly: true,
      plugins: [F.plugins.layout.layout()],
      nodes: [
        { id: 'a', position: { x: 0, y: 0 }, data: { label: 'a' } },
        { id: 'b', position: { x: 0, y: 0 }, data: { label: 'b' } },
      ],
      edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
    });
    const r = await f.layout();
    f.destroy();
    return r;
  });
  expect(res).toEqual({
    changed: 0,
    warnings: [
      {
        code: 'readonly',
        id: '',
        message: 'flow is readonly; use layout({ allowReadonly: true })',
      },
    ],
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`Ansicht ${theme}: Controls ohne Lock-Button`, async ({ page, consoleErrors }) => {
    await open(page, '', theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    await expect(page.locator('.flowit-controls button[aria-label*="perr"]')).toHaveCount(0);
    await docShot(page, `docs/screenshots/p57/workflow-blueprint-readonly-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}
