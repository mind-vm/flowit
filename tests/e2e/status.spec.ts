import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type St = { status: string; message?: string; progress?: number; badge?: string };
type W = {
  flow: {
    setNodeStatus(id: string, s: string, o?: object): void;
    setEdgeStatus(id: string, s: string | null): void;
    getStatus(id: string): St;
    clearStatus(): void;
    fromJSON(j: unknown): void;
    toJSON(): unknown;
    on(name: string, cb: (e: unknown) => void): () => void;
  };
  checkFlow: { getStatus(id: string): St };
  hist: { canUndo(): boolean };
  Flowit: Record<string, any>;
};

const open = async (page: Page, theme = 'light', query = '?fast') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto(`/examples/status/${query}`);
  await page.waitForFunction(() => document.querySelectorAll('#run .flowit-node').length === 5);
};
const node = (page: Page, id: string) => page.locator(`#run .flowit-node[data-id="${id}"]`);
const edge = (page: Page, id: string) => page.locator(`#run .flowit-edge[data-id="${id}"]`);

test('Lauf: queued, running, done; Fehler mit Meldung; Retry', async ({ page, consoleErrors }) => {
  // Ohne `?fast`: Die Zwischenzustaende dauern je Node eine Sekunde, so verpasst keine Abfrage sie (sonst flaky).
  test.setTimeout(60_000);
  await open(page, 'light', '');
  await page.click('#start');
  await expect(node(page, 'fetch')).toHaveAttribute('data-flowit-status', 'running');
  await expect(node(page, 'fetch').locator('.flowit-status-bar')).toHaveCount(1);
  await expect(node(page, 'parse')).toHaveAttribute('data-flowit-status', 'queued');
  // Edge zwischen fertig und laufend ist aktiv
  await expect(node(page, 'parse')).toHaveAttribute('data-flowit-status', 'running');
  await expect(edge(page, 'fetch-parse')).toHaveClass(/is-status-active/);
  await expect(node(page, 'transform')).toHaveAttribute('data-flowit-status', 'error');
  const msg = node(page, 'transform').locator('.flowit-status-msg');
  await expect(msg).toContainText('Row 42');
  await expect(node(page, 'load')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(node(page, 'parse').locator('.flowit-status-badge')).toContainText(/\d,\d s/);
  await expect(edge(page, 'fetch-parse')).toHaveClass(/is-status-done/);
  await expect(page.locator('#retry')).toBeVisible();
  // Klick auf die Meldung: statusclick, klappt auf, waehlt den Node nicht
  const clicks = await page.evaluate(() => {
    const w = window as unknown as W;
    const got: unknown[] = [];
    w.flow.on('statusclick', (e) => got.push(e));
    (window as unknown as { got: unknown[] }).got = got;
    return got.length;
  });
  expect(clicks).toBe(0);
  await msg.click();
  await expect(msg).toHaveClass(/is-open/);
  const got = await page.evaluate(() => (window as unknown as { got: { id: string }[] }).got);
  expect(got.map((g) => g.id)).toEqual(['transform']);
  await expect(node(page, 'transform')).not.toHaveClass(/is-selected/);
  // a11y: describedby zeigt auf Status und Meldung
  const desc = await node(page, 'transform').evaluate((el) => {
    const id = el.getAttribute('aria-describedby') ?? '';
    return document.getElementById(id)?.textContent ?? '';
  });
  expect(desc).toContain('Status: Error');
  expect(desc).toContain('Row 42');
  await expect(page.locator('#run .flowit-live')).toContainText('Error');
  await docShot(page, `docs/screenshots/p36/status-error-${await themeOf(page)}-desktop.png`);
  await page.click('#retry');
  await expect(node(page, 'notify')).toHaveAttribute('data-flowit-status', 'done', {
    timeout: 15_000,
  });
  await expect(node(page, 'transform')).toHaveAttribute('data-flowit-status', 'done');
  await expect(node(page, 'transform').locator('.flowit-status-msg')).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

const themeOf = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute('data-bs-theme') ?? 'light');

for (const theme of ['light', 'dark'] as const) {
  for (const [name, size] of [
    ['desktop', { width: 1280, height: 800 }],
    ['mobile', { width: 390, height: 844 }],
  ] as const) {
    test(`Screenshot mitten im Lauf (${theme}, ${name})`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, theme);
      await page.evaluate(() => {
        const f = (window as unknown as W).flow;
        f.setNodeStatus('fetch', 'done', { badge: '1,0 s' });
        f.setNodeStatus('parse', 'running', { progress: 0.6 });
        f.setNodeStatus('transform', 'error', {
          message: 'Row 42: expected a number',
          badge: 'failed',
        });
        f.setNodeStatus('load', 'queued');
        f.setNodeStatus('notify', 'skipped');
        f.setEdgeStatus('fetch-parse', 'active');
        f.setEdgeStatus('fetch-transform', 'error');
      });
      await expect(edge(page, 'fetch-parse')).toHaveClass(/is-status-active/);
      await page.waitForTimeout(150);
      await docShot(page, `docs/screenshots/p36/status-${theme}-${name}.png`);
      // Farben: Rand folgt dem Status
      const c = await node(page, 'transform').evaluate((e) => getComputedStyle(e).borderTopColor);
      expect(c).not.toBe(
        await node(page, 'load').evaluate((e) => getComputedStyle(e).borderTopColor),
      );
    });
  }
}

test('Status ist kein Change und kein Undo-Eintrag, fromJSON mit gleichen IDs behaelt ihn', async ({
  page,
}) => {
  await open(page);
  const r = await page.evaluate(() => {
    const w = window as unknown as W;
    let changes = 0;
    w.flow.on('changes', () => changes++);
    w.flow.setNodeStatus('fetch', 'done', { badge: '1 s' });
    w.flow.setEdgeStatus('fetch-parse', 'done');
    const json = JSON.stringify(w.flow.toJSON());
    return { changes, undo: w.hist.canUndo(), leaked: /done|badge/.test(json) };
  });
  expect(r).toEqual({ changes: 0, undo: false, leaked: false });
  await page.evaluate(() => {
    const w = window as unknown as W;
    w.flow.fromJSON(w.flow.toJSON());
  });
  await expect(node(page, 'fetch')).toHaveAttribute('data-flowit-status', 'done');
  await expect(edge(page, 'fetch-parse')).toHaveClass(/is-status-done/);
  expect(await page.evaluate(() => (window as unknown as W).flow.getStatus('fetch').badge)).toBe(
    '1 s',
  );
});

test('showValidation markiert Nodes und Edges und laesst sich zuruecknehmen', async ({ page }) => {
  await open(page);
  await page.click('#check');
  const n = (id: string) => page.locator(`#check-canvas .flowit-node[data-id="${id}"]`);
  await expect(n('b')).toHaveAttribute('data-flowit-status', 'warning');
  await expect(n('c')).toHaveAttribute('data-flowit-status', /warning|error/);
  await expect(page.locator('#check-canvas .flowit-edge[data-id="ac"]')).toHaveClass(
    /is-status-error/,
  );
  await expect(n('b').locator('.flowit-status-msg')).toHaveCount(1);
  await docShot(page, 'docs/screenshots/p36/validation-light-desktop.png');
  await page.click('#fix');
  await expect(n('b')).not.toHaveAttribute('data-flowit-status', /.+/);
  await expect(page.locator('#check-canvas .flowit-status')).toHaveCount(0);
});

/** Eigener Editor mit `count` Nodes auf der Demo-Seite (Plugin-Bundle ist geladen). */
const bigFlow = (page: Page, count: number, culling: boolean | 'auto') =>
  page.evaluate(
    ([n, cull]) => {
      const { createFlow } = (window as unknown as W).Flowit;
      const { status } = (window as unknown as W).Flowit.plugins.status;
      const host = document.createElement('div');
      host.id = 'big';
      host.style.cssText = 'height:500px;width:900px';
      document.body.append(host);
      const nodes = Array.from({ length: n as number }, (_, i) => ({
        id: `n${i}`,
        type: 'default',
        position: { x: (i % 40) * 200, y: Math.floor(i / 40) * 100 },
        data: { label: `N${i}` },
      }));
      const f = createFlow(host, { nodes, culling: cull, plugins: [status()] });
      (window as unknown as { big: unknown }).big = f;
      return n;
    },
    [count, culling] as const,
  );

test('Culling: Status gecullter Nodes erscheint beim Mounten', async ({ page, consoleErrors }) => {
  await open(page);
  await bigFlow(page, 1500, true);
  const far = '#big .flowit-node[data-id="n1499"]';
  await expect(page.locator('#big .flowit-node[data-id="n0"]')).toHaveCount(1);
  expect(await page.locator(far).count()).toBe(0); // nicht gemountet
  await page.evaluate(() => {
    const f = (window as unknown as { big: any }).big;
    f.setNodeStatus('n1499', 'error', { message: 'weit weg' });
    f.setNodeStatus('n0', 'done');
  });
  await expect(page.locator('#big .flowit-node[data-id="n0"]')).toHaveAttribute(
    'data-flowit-status',
    'done',
  );
  await page.evaluate(() => (window as unknown as { big: any }).big.ensureVisible('n1499'));
  await expect(page.locator(far)).toHaveAttribute('data-flowit-status', 'error');
  await expect(page.locator(`${far} .flowit-status-msg`)).toHaveText('weit weg');
  expect(consoleErrors).toEqual([]);
});

test('Perf: setStatuses an 1.000 Nodes ohne Long Task > 50 ms @perf', async ({ page }) => {
  await open(page);
  await bigFlow(page, 1000, false);
  await expect(page.locator('#big .flowit-node')).toHaveCount(1000);
  await page.waitForTimeout(1500); // Erstaufbau (Messen, Layout) abwarten
  const r = await page.evaluate(async () => {
    const f = (window as unknown as { big: any }).big;
    const tasks: number[] = [];
    const po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) tasks.push(e.duration);
    });
    po.observe({ entryTypes: ['longtask'] });
    const map = (s: string) =>
      Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`n${i}`, s]));
    const times: number[] = [];
    const marks: number[] = [];
    for (const s of ['queued', 'running', 'done', 'error']) {
      marks.push(tasks.length);
      const t0 = performance.now();
      f.setStatuses(map(s));
      times.push(performance.now() - t0);
      await new Promise((res) => setTimeout(res, 400));
    }
    await new Promise((res) => setTimeout(res, 100));
    po.disconnect();
    return { times, tasks, marks };
  });
  // Der erste Lauf erzeugt die Statuselemente (hier ca. 20-30 ms), die weiteren aendern sie nur.
  expect(Math.max(...r.times.slice(1))).toBeLessThan(50);
  expect(Math.max(0, ...r.tasks)).toBeLessThan(50);
});

test('Blueprint: Status an Blueprint-Nodes und Exec-Edges', async ({ page, consoleErrors }) => {
  await page.goto('/examples/blueprint/');
  await page.waitForSelector('.flowit-node');
  const ok = await page.evaluate(() => {
    const { createFlow } = (window as unknown as W).Flowit;
    const { status } = (window as unknown as W).Flowit.plugins.status;
    const { blueprint, definePinType } = (window as unknown as W).Flowit.plugins.blueprint;
    const host = document.createElement('div');
    host.style.cssText = 'height:300px;width:600px';
    document.body.append(host);
    const pin = (id: string, kind: string, type: string) => ({ id, kind, type, label: id });
    const f = createFlow(host, {
      plugins: [blueprint({ pinTypes: [definePinType({ id: 'exec', label: 'Exec' })] }), status()],
      nodes: [
        {
          id: 'a',
          type: 'blueprint',
          position: { x: 0, y: 0 },
          data: { title: 'A', pins: [pin('out', 'output', 'exec')] },
        },
        {
          id: 'b',
          type: 'blueprint',
          position: { x: 300, y: 0 },
          data: { title: 'B', pins: [pin('in', 'input', 'exec')] },
        },
      ],
      edges: [{ id: 'e', source: 'a', sourceHandle: 'out', target: 'b', targetHandle: 'in' }],
    }) as any;
    f.setNodeStatus('b', 'running');
    f.setEdgeStatus('e', 'active');
    return {
      node: host.querySelector('.flowit-node[data-id="b"]')?.getAttribute('data-flowit-status'),
      edge: host.querySelector('.flowit-edge[data-id="e"]')?.classList.contains('is-status-active'),
    };
  });
  expect(ok).toEqual({ node: 'running', edge: true });
  expect(consoleErrors).toEqual([]);
});

test('Web Component: Token status, Methoden am Element, flowit:statuschange', async ({ page }) => {
  const DOC = `<script type="application/json">{"version":1,"nodes":[{"id":"a","type":"default","position":{"x":0,"y":0},"data":{"label":"A"}},{"id":"b","type":"default","position":{"x":250,"y":0},"data":{"label":"B"}}],"edges":[]}</script>`;
  await page.route('**/wc-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/flowit.css"><script src="/dist/flowit.iife.js"></script></head><body><flowit-editor plugins="status">${DOC}</flowit-editor></body></html>`,
    }),
  );
  await page.goto('/wc-test');
  await page.waitForSelector('flowit-editor .flowit-node');
  const got = await page.evaluate(() => {
    const el = document.querySelector('flowit-editor') as any;
    const seen: unknown[] = [];
    el.addEventListener('flowit:statuschange', (e: CustomEvent) => seen.push(e.detail));
    el.setNodeStatus('a', 'running', { progress: 0.5 });
    return { seen, st: el.getStatus('a') };
  });
  expect(got.seen).toEqual([{ id: 'a', kind: 'node', status: 'running', prev: 'idle' }]);
  expect(got.st).toEqual({ status: 'running', progress: 0.5 });
  await expect(page.locator('flowit-editor .flowit-node[data-id="a"]')).toHaveAttribute(
    'data-flowit-status',
    'running',
  );
});
