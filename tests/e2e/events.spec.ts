import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type W = any;

const open = async (page: Page) => {
  await page.goto('/examples/events/');
  await page.waitForSelector('.flowit-node[data-id="a"]');
};

/** Zeichnet die Events mit Namen (und optional Auswahl aus dem Payload) in `window.__ev` auf. */
const record = (page: Page, names: string[]) =>
  page.evaluate((list) => {
    const w = window as W;
    w.__ev = [];
    for (const n of list) {
      w.flow.on(n, (e: W) =>
        w.__ev.push({
          n,
          id: e?.id ?? e?.node?.id ?? e?.edge?.id,
          origin: e?.origin,
          fields: e?.fields,
          code: e?.code,
        }),
      );
    }
  }, names);
const events = (page: Page) =>
  page.evaluate(
    () =>
      (window as W).__ev as {
        n: string;
        id?: string;
        origin?: string;
        fields?: string[];
        code?: string;
      }[],
  );
const names = async (page: Page) => (await events(page)).map((e) => e.n);

const center = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`keine Box: ${sel}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test('Hover: node/edge mouseenter und mouseleave, ohne class/style am Viewport', async ({
  page,
}) => {
  await open(page);
  await record(page, ['nodemouseenter', 'nodemouseleave', 'edgemouseenter', 'edgemouseleave']);
  const before = await page
    .locator('.flowit-viewport')
    .evaluate((e) => [e.className, e.getAttribute('style')]);
  const a = await center(
    page,
    '.flowit-node[data-id="a"] .flowit-node-title, .flowit-node[data-id="a"]',
  );
  await page.mouse.move(a.x, a.y);
  await page.mouse.move(a.x + 3, a.y + 2);
  await page.mouse.move(5, 5);
  expect(await events(page)).toEqual([
    expect.objectContaining({ n: 'nodemouseenter', id: 'a' }),
    expect.objectContaining({ n: 'nodemouseleave', id: 'a' }),
  ]);
  // Edge e1 (a -> b): Mitte des Pfads.
  const pt = await page.evaluate(() => {
    const path = document.querySelector<SVGPathElement>(
      '.flowit-edge[data-id="e1"] .flowit-edge-hit',
    );
    if (!path) throw new Error('kein Pfad');
    const m = path.getPointAtLength(path.getTotalLength() / 2);
    const s = path.getScreenCTM();
    if (!s) throw new Error('keine CTM');
    return { x: m.x * s.a + s.e, y: m.y * s.d + s.f };
  });
  await page.evaluate(() => ((window as W).__ev = []));
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.move(5, 5);
  expect((await names(page)).filter((n) => n.startsWith('edge'))).toEqual([
    'edgemouseenter',
    'edgemouseleave',
  ]);
  const after = await page
    .locator('.flowit-viewport')
    .evaluate((e) => [e.className, e.getAttribute('style')]);
  expect(after).toEqual(before);
});

test('Hover funktioniert mit Culling', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as W;
    const host = document.createElement('div');
    host.id = 'cull';
    host.style.cssText =
      'position:fixed;left:0;top:0;width:300px;height:200px;z-index:9999;background:#fff';
    document.body.append(host);
    w.__ev = [];
    const f = w.Flowit.createFlow(host, {
      culling: true,
      nodes: [
        { id: 'in', type: 'default', position: { x: 40, y: 40 }, data: { label: 'In' } },
        { id: 'far', type: 'default', position: { x: 5000, y: 5000 }, data: { label: 'Far' } },
      ],
    });
    f.on('nodemouseenter', (e: W) => w.__ev.push({ n: 'enter', id: e.id }));
    f.on('nodemouseleave', (e: W) => w.__ev.push({ n: 'leave', id: e.id }));
  });
  const c = await center(page, '#cull .flowit-node[data-id="in"]');
  await page.mouse.move(c.x, c.y);
  await page.mouse.move(290, 190);
  expect(await events(page)).toEqual([
    { n: 'enter', id: 'in' },
    { n: 'leave', id: 'in' },
  ]);
  await expect(page.locator('#cull .flowit-node[data-id="far"]')).toHaveCount(0);
});

test('Einzel-Events: je Change eines, nach changes, mit origin; Drag nur am Ende', async ({
  page,
}) => {
  await open(page);
  await record(page, [
    'changes',
    'nodeadd',
    'noderemove',
    'nodeupdate',
    'edgeadd',
    'edgeremove',
    'edgeupdate',
  ]);
  await page.evaluate(() => {
    const f = (window as W).flow;
    f.addNodes({ id: 'n1', type: 'default', position: { x: 10, y: 300 }, data: { label: 'N' } });
    f.updateNode('n1', { position: { x: 20, y: 300 } });
    f.addEdges({ id: 'e9', source: 'a', sourceHandle: 'out', target: 'n1', targetHandle: 'in' });
    f.updateEdge('e9', { label: 'x' });
    f.removeEdges(['e9']);
    f.removeNodes(['n1']);
  });
  const got = await events(page);
  expect(got.map((e) => e.n)).toEqual([
    'changes',
    'nodeadd',
    'changes',
    'nodeupdate',
    'changes',
    'edgeadd',
    'changes',
    'edgeupdate',
    'changes',
    'edgeremove',
    'changes',
    'noderemove',
  ]);
  expect(got.find((e) => e.n === 'nodeupdate')).toMatchObject({
    id: 'n1',
    fields: ['position'],
    origin: 'api',
  });

  // Drag: viele transiente changes, aber genau ein nodeupdate (am Ende, origin user).
  await page.evaluate(() => ((window as W).__ev = []));
  const c = await center(page, '.flowit-node[data-id="c"]');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(c.x + i * 10, c.y + i * 5);
  await page.mouse.up();
  const drag = await events(page);
  expect(drag.filter((e) => e.n === 'nodeupdate')).toEqual([
    expect.objectContaining({ id: 'c', origin: 'user' }),
  ]);
});

test('connectreject liefert stabilen Code und lokalisierten Grund', async ({ page }) => {
  await open(page);
  await record(page, ['connectreject', 'connect']);
  const from = await center(page, '.flowit-node[data-id="c"] .flowit-handle[data-kind="source"]');
  const to = await center(page, '.flowit-node[data-id="c"] .flowit-handle[data-kind="target"]');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  const got = await events(page);
  expect(got.map((e) => e.n)).toEqual(['connectreject']);
  expect(got[0]?.code).toBe('self');
});

test('beforedelete: sync abgelehnt, async bestaetigt, doppelte Ausloesung verhindert', async ({
  page,
}) => {
  await open(page);
  await record(page, ['beforedelete', 'noderemove']);
  await page.evaluate(() => (window as W).flow.setSelection({ nodes: ['c'] }));
  await page.locator('.flowit').focus();

  await page.selectOption('#del', 'deny');
  await page.keyboard.press('Delete');
  expect(await names(page)).toEqual(['beforedelete']);
  expect(await page.locator('.flowit-node[data-id="c"]').count()).toBe(1);

  await page.evaluate(() => ((window as W).__ev = []));
  await page.selectOption('#del', 'asyncdeny');
  await page.locator('.flowit').focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(700);
  expect((await names(page)).filter((n) => n === 'beforedelete')).toHaveLength(1);
  expect(await page.locator('.flowit-node[data-id="c"]').count()).toBe(1);

  await page.evaluate(() => ((window as W).__ev = []));
  await page.selectOption('#del', 'async');
  await page.locator('.flowit').focus();
  await page.keyboard.press('Delete');
  // Bis zur Antwort steht der Node noch.
  expect(await page.locator('.flowit-node[data-id="c"]').count()).toBe(1);
  await expect(page.locator('.flowit-node[data-id="c"]')).toHaveCount(0);
  expect(await names(page)).toEqual(['beforedelete', 'noderemove']);
});

test('drop: Flow-Position; dragover nur mit Listener oder acceptDrop', async ({ page }) => {
  await open(page);
  const res = await page.evaluate(() => {
    const w = window as W;
    const mk = (opts: W) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:50px;top:50px;width:300px;height:200px';
      document.body.append(host);
      return w.Flowit.createFlow(host, opts);
    };
    const over = (f: W) => {
      const ev = new DragEvent('dragover', {
        bubbles: true,
        cancelable: true,
        dataTransfer: new DataTransfer(),
      });
      f.container.querySelector('.flowit').dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const plain = mk({});
    const accept = mk({ acceptDrop: true });
    const listened = mk({ viewport: { x: 10, y: 20, zoom: 2 } });
    const before = over(listened);
    let got: W = null;
    listened.on('drop', (e: W) => {
      got = { position: e.position, hasDt: !!e.dataTransfer };
    });
    const after = over(listened);
    const root = listened.container.querySelector('.flowit') as HTMLElement;
    const r = root.getBoundingClientRect();
    root.dispatchEvent(
      new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        clientX: r.left + 110,
        clientY: r.top + 220,
        dataTransfer: new DataTransfer(),
      }),
    );
    return { plain: over(plain), accept: over(accept), before, after, got };
  });
  expect(res).toMatchObject({ plain: false, accept: true, before: false, after: true });
  // (110 - 10) / 2, (220 - 20) / 2
  expect(res.got).toEqual({ position: { x: 50, y: 100 }, hasDt: true });
});

test('panedblclick und ready (einmal)', async ({ page }) => {
  await page.goto('/examples/events/');
  await page.waitForSelector('.flowit-node[data-id="a"]');
  const ready = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const host = document.createElement('div');
        host.style.cssText = 'height:100px';
        document.body.append(host);
        let n = 0;
        const f = (window as W).Flowit.createFlow(host, {
          nodes: [{ id: 'x', type: 'default', position: { x: 0, y: 0 }, data: {} }],
        });
        f.on('ready', () => n++);
        f.on('rendered', () => setTimeout(() => resolve(n), 50));
        setTimeout(() => f.fitView(), 10);
      }),
  );
  expect(ready).toBe(1);
  await record(page, ['panedblclick']);
  const box = await page.locator('.flowit').first().boundingBox();
  if (!box) throw new Error('keine Box');
  await page.mouse.dblclick(box.x + box.width - 30, box.y + box.height - 30);
  expect(await names(page)).toEqual(['panedblclick']);
});

test('Demo: Log zeigt Events, Filter blendet Gruppen aus', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as W).flow.updateNode('a', { position: { x: 50, y: 60 } }));
  await expect(page.locator('#log [data-event="nodeupdate"]')).toBeVisible();
  await page.locator('#filters input[data-group="Dokument"]').uncheck();
  await expect(page.locator('#log [data-event="nodeupdate"]')).toBeHidden();
});

test('Web Component: neue Events als flowit:<name>, beforedelete cancelable mit waitUntil', async ({
  page,
}) => {
  await page.goto('/examples/web-component/');
  await page.waitForSelector('flowit-editor .flowit-node');
  const out = await page.evaluate(async () => {
    const ed = document.querySelector('flowit-editor') as W;
    const log: string[] = [];
    for (const n of ['nodeadd', 'nodemouseenter', 'drop', 'panedblclick', 'ready']) {
      document.addEventListener(`flowit:${n}`, () => log.push(n));
    }
    ed.flow.addNodes({
      id: 'z',
      type: 'default',
      position: { x: 0, y: 200 },
      data: { label: 'Z' },
    });
    const root = ed.querySelector('.flowit') as HTMLElement;
    root.dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }),
    );
    // WC spiegelt alle Events, nimmt `drop` also immer an.
    const dr = new DragEvent('dragover', {
      bubbles: true,
      cancelable: true,
      dataTransfer: new DataTransfer(),
    });
    root.dispatchEvent(dr);
    log.push(dr.defaultPrevented ? 'dragover-accepted' : 'dragover-ignored');
    root.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    const nodeEl = ed.querySelector('.flowit-node[data-id="a"]') as HTMLElement;
    nodeEl.dispatchEvent(
      new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget: root }),
    );
    root.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 5, clientY: 5 }));
    // `ready` kommt per Microtask nach dem Aufbau eines neuen Elements.
    const ed2 = document.createElement('flowit-editor');
    ed2.setAttribute('height', '100px');
    ed2.innerHTML =
      '<script type="application/json">{"version":1,"nodes":[{"id":"q","type":"default","position":{"x":0,"y":0},"data":{}}],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}</script>';
    document.body.append(ed2);
    await new Promise((r) => setTimeout(r, 200));
    const wc: string[] = [];
    let mode = 'cancel';
    ed.addEventListener('flowit:beforedelete', (e: W) => {
      wc.push(`bd:${e.detail.nodes.length}:${e.cancelable}`);
      if (mode === 'cancel') e.preventDefault();
      else e.detail.waitUntil(new Promise((r) => setTimeout(() => r(mode === 'yes'), 100)));
    });
    ed.flow.setSelection({ nodes: ['z'] });
    const r1 = await ed.flow.deleteSelection();
    mode = 'no';
    const r2 = await ed.flow.deleteSelection();
    mode = 'yes';
    const r3 = await ed.flow.deleteSelection();
    return { log, wc, r: [r1, r2, r3], left: ed.flow.getNode('z') === undefined };
  });
  expect(out.log).toEqual(
    expect.arrayContaining([
      'nodeadd',
      'drop',
      'dragover-accepted',
      'nodemouseenter',
      'panedblclick',
      'ready',
    ]),
  );
  expect(out.wc).toEqual(['bd:1:true', 'bd:1:true', 'bd:1:true']);
  expect(out.r).toEqual([false, false, true]);
  expect(out.left).toBe(true);
});
