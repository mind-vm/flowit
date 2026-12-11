import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type W = {
  flow: {
    getStatus(id: string): { status: string; message?: string; badge?: string };
    setReadonly(on: boolean): void;
    toJSON(): { nodes: unknown[] };
  };
  runner: { state: string; outputs: Record<string, Record<string, unknown>> };
  Flowit: Record<string, any>;
};

const open = async (page: Page, theme = 'light', query = '?fast') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto(`/examples/runner/${query}`);
  await page.waitForFunction(() => document.querySelectorAll('#canvas .flowit-node').length === 7);
};
const node = (page: Page, id: string) => page.locator(`#canvas .flowit-node[data-id="${id}"]`);
const edge = (page: Page, id: string) => page.locator(`#canvas .flowit-edge[data-id="${id}"]`);
const root = (page: Page) => page.locator('#canvas .flowit');

for (const theme of ['light', 'dark'] as const) {
  test(`Lauf: Status, laufende Edges, Ergebnis, Sperre (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme, '');
    await expect(root(page)).toHaveAttribute('aria-readonly', 'false');
    await page.click('#run');
    await expect(page.locator('#state')).toHaveText('running');
    await expect(root(page)).toHaveAttribute('aria-readonly', 'true');
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'running');
    await expect(node(page, 'slow').locator('.flowit-status-bar')).toHaveCount(1);
    await expect(edge(page, 'x1')).toHaveClass(/is-status-active/);
    await expect(edge(page, 'd3')).toHaveClass(/is-status-active/);
    // reine Nodes wurden gezogen und sind fertig
    await expect(node(page, 'mul')).toHaveAttribute('data-flowit-status', 'done');
    await expect(node(page, 'mul').locator('.flowit-status-badge')).toHaveText('42');
    await docShot(page, `docs/screenshots/p43/runner-${theme}-desktop.png`);
    await expect(page.locator('#result')).toHaveText('84', { timeout: 10_000 });
    await expect(page.locator('#state')).toHaveText('idle');
    await expect(root(page)).toHaveAttribute('aria-readonly', 'false');
    for (const id of ['start', 'a', 'b', 'mul', 'slow', 'check', 'show'])
      await expect(node(page, id)).toHaveAttribute('data-flowit-status', 'done');
    await expect(edge(page, 'x3')).toHaveClass(/is-status-done/);
    await expect(node(page, 'show').locator('.flowit-status-badge')).toHaveText('84');
    // Laufzustand ist nicht im Dokument
    const json = await page.evaluate(() => JSON.stringify((window as unknown as W).flow.toJSON()));
    expect(json).not.toContain('running');
    expect(consoleErrors).toEqual([]);
  });
}

test('Fehler am Node, nachgelagert skipped', async ({ page, consoleErrors }) => {
  await open(page);
  await page.check('#fail');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('Fehler: failed: check');
  await expect(node(page, 'check')).toHaveAttribute('data-flowit-status', 'error');
  await expect(node(page, 'check').locator('.flowit-status-msg')).toContainText(
    '84 ist größer als 50',
  );
  await expect(node(page, 'show')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(edge(page, 'x2')).toHaveClass(/is-status-error/);
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'done');
  await docShot(page, 'docs/screenshots/p43/runner-error-light-desktop.png');
  expect(consoleErrors).toEqual([]);
});

test('Stopp bricht ab und hebt die Sperre auf', async ({ page, consoleErrors }) => {
  await open(page, 'dark', '');
  await page.click('#run');
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'running');
  await page.click('#stop');
  await expect(page.locator('#result')).toHaveText('Fehler: stopped');
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(node(page, 'check')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(edge(page, 'x1')).toHaveClass(/is-status-error/);
  await expect(page.locator('#state')).toHaveText('idle');
  await expect(root(page)).toHaveAttribute('aria-readonly', 'false');
  await expect(page.locator('#stop')).toBeDisabled();
  expect(consoleErrors).toEqual([]);
});

test('Einzelschritt: ein Node je Klick, Ausführen läuft frei weiter', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.click('#step');
  await expect(node(page, 'start')).toHaveAttribute('data-flowit-status', 'done');
  await expect(page.locator('#state')).toHaveText('paused');
  await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'queued');
  await page.click('#step'); // Zahl A
  await expect(node(page, 'a')).toHaveAttribute('data-flowit-status', 'done');
  await expect(node(page, 'b')).not.toHaveAttribute('data-flowit-status', 'done');
  await expect(page.locator('#state')).toHaveText('paused');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('84');
  expect(consoleErrors).toEqual([]);
});

test('SSE: Nachrichten aus einem text/event-stream (route.fulfill)', async ({
  page,
  consoleErrors,
}) => {
  const lines = [
    { type: 'run.start', runId: 's1' },
    { type: 'node.status', runId: 's1', id: 'start', status: 'done' },
    { type: 'edge.status', runId: 's1', id: 'x1', status: 'done' },
    { type: 'node.status', runId: 's1', id: 'slow', status: 'error', message: 'vom Server' },
    { type: 'run.error', runId: 's1', message: 'failed: slow' },
  ];
  await page.route('**/sse-run**', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
      body: lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join(''),
    }),
  );
  await open(page);
  const res = await page.evaluate(async () => {
    const w = window as unknown as W;
    const host = document.createElement('div');
    host.style.height = '200px';
    document.body.append(host);
    const { runner } = w.Flowit.plugins.runner;
    const { status } = w.Flowit.plugins.status;
    const { blueprint, definePinType } = w.Flowit.plugins.blueprint;
    const bp = blueprint({ pinTypes: [definePinType({ id: 'number' })] });
    const r = runner({
      transport: 'sse',
      url: (req: { step: boolean }) => `/sse-run?step=${req.step}`,
    });
    const f = w.Flowit.createFlow(host, { ...w.flow.toJSON(), plugins: [bp, status(), r] });
    const out = await r.run();
    return { out, slow: f.getStatus('slow'), x1: f.getStatus('x1').status };
  });
  expect(res.out).toMatchObject({ ok: false, error: 'failed: slow', runId: 's1' });
  expect(res.slow).toMatchObject({ status: 'error', message: 'vom Server' });
  expect(res.x1).toBe('done');
  expect(consoleErrors).toEqual([]);
});
