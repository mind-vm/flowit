/**
 * P48: Runner-Demo gegen die Go-Engine (`go/engine`) im Beispielserver `flowit-run`, Transporte `sse` und
 * `websocket`. Der Spec baut den Server selbst (`go build` in ein Temp-Verzeichnis), startet ihn auf einem freien
 * Port (`-addr 127.0.0.1:0`, die Adresse kommt aus seiner ersten Zeile auf stdout) und prüft `/healthz` auf die
 * Kennung `flowit-run`; ein fremder Server auf einem festen Port kann so nicht antworten. Ohne Go wird übersprungen.
 * Seit 0.5.1 steuert die Demo SSE-Läufe über die Option `controlUrl` (keine eigene `control`-Funktion); dazu die
 * Web Component `examples/web-component/runner-go.html`, die alle Runner-Optionen als JSON bekommt.
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const hasGo = spawnSync('go', ['version']).status === 0;

let server = '';
let proc: ChildProcess | undefined;
let dir = '';

// Ein Server für alle Tests der Datei: Tests laufen nacheinander in einem Worker.
test.describe.configure({ mode: 'default' });

test.beforeAll(async () => {
  const info = test.info();
  test.skip(
    !hasGo,
    'Go nicht gefunden: runner-go.spec.ts braucht `go` im PATH (Go >= 1.24, FL-86).',
  );
  info.setTimeout(180_000);
  dir = mkdtempSync(join(tmpdir(), 'flowit-run-'));
  const bin = join(dir, process.platform === 'win32' ? 'flowit-run.exe' : 'flowit-run');
  const build = spawnSync('go', ['build', '-o', bin, './go/engine/ws/cmd/flowit-run'], {
    cwd: repo,
    encoding: 'utf8',
  });
  if (build.status !== 0) throw new Error(`go build flowit-run: ${build.stderr}`);
  const origin = new URL(String(info.project.use.baseURL)).origin;
  const p = spawn(bin, ['-addr', '127.0.0.1:0', '-allow-origin', origin, '-slow', '150ms'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc = p;
  server = await new Promise<string>((resolve, reject) => {
    let out = '';
    const t = setTimeout(() => reject(new Error(`flowit-run startet nicht: ${out}`)), 20_000);
    p.stdout?.on('data', (d: Buffer) => {
      out += d.toString();
      const m = /listening on (http:\/\/\S+)/.exec(out);
      if (m?.[1]) {
        clearTimeout(t);
        resolve(m[1]);
      }
    });
    p.on('exit', (code) => reject(new Error(`flowit-run beendet (${code}): ${out}`)));
  });
  const health = await (await fetch(`${server}/healthz`)).json();
  expect(health).toEqual({ service: 'flowit-run', transports: ['sse', 'websocket'] });
});

test.afterAll(() => {
  proc?.kill();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const open = async (page: Page, transport: string, srv = server) => {
  await page.goto(`/examples/runner/go.html?${new URLSearchParams({ transport, server: srv })}`);
  await page.waitForFunction(() => document.querySelectorAll('#canvas .flowit-node').length === 7);
  await expect(page.locator('#transport')).toHaveValue(transport);
};
const node = (page: Page, id: string) => page.locator(`#canvas .flowit-node[data-id="${id}"]`);
const edge = (page: Page, id: string) => page.locator(`#canvas .flowit-edge[data-id="${id}"]`);
const root = (page: Page) => page.locator('#canvas .flowit');

// `sse`: Flow als Query; `sse-post`: Lauf vorher per POST anlegen (Runner-Option `startUrl`, P49).
for (const transport of ['sse', 'sse-post', 'websocket'] as const) {
  test(`${transport}: Lauf mit denselben Status wie local`, async ({ page, consoleErrors }) => {
    await open(page, transport);
    await expect(page.locator('#health')).toHaveText('flowit-run (sse, websocket)');
    await page.click('#run');
    await expect(page.locator('#state')).toHaveText('running');
    await expect(root(page)).toHaveAttribute('aria-readonly', 'true');
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'running');
    await expect(node(page, 'slow').locator('.flowit-status-bar')).toHaveCount(1);
    await expect(edge(page, 'x1')).toHaveClass(/is-status-active/);
    await expect(edge(page, 'd3')).toHaveClass(/is-status-active/);
    await expect(node(page, 'mul')).toHaveAttribute('data-flowit-status', 'done');
    await expect(node(page, 'mul').locator('.flowit-status-badge')).toHaveText('42');
    await expect(page.locator('#result')).toHaveText('84', { timeout: 10_000 });
    await expect(page.locator('#state')).toHaveText('idle');
    await expect(root(page)).toHaveAttribute('aria-readonly', 'false');
    for (const id of ['start', 'a', 'b', 'mul', 'slow', 'check', 'show'])
      await expect(node(page, id)).toHaveAttribute('data-flowit-status', 'done');
    await expect(edge(page, 'x3')).toHaveClass(/is-status-done/);
    await expect(node(page, 'show').locator('.flowit-status-badge')).toHaveText('84');
    // Die Lauf-ID vergibt der Runner (UUID), der Server übernimmt sie (eigene wären `run-…`).
    expect(
      await page.evaluate(() => (window as unknown as { runner: { runId?: string } }).runner.runId),
    ).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(consoleErrors).toEqual([]);
  });

  test(`${transport}: Fehler am Node, nachgelagert skipped`, async ({ page, consoleErrors }) => {
    await open(page, transport);
    await page.check('#fail');
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('Fehler: failed: check', { timeout: 10_000 });
    await expect(node(page, 'check')).toHaveAttribute('data-flowit-status', 'error');
    await expect(node(page, 'check').locator('.flowit-status-msg')).toContainText(
      '84 ist größer als 50',
    );
    await expect(node(page, 'show')).toHaveAttribute('data-flowit-status', 'skipped');
    await expect(edge(page, 'x2')).toHaveClass(/is-status-error/);
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'done');
    expect(consoleErrors).toEqual([]);
  });

  test(`${transport}: Stopp bricht auf dem Server ab`, async ({ page, consoleErrors }) => {
    await open(page, transport);
    await page.click('#run');
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'running');
    await page.click('#stop');
    await expect(page.locator('#result')).toHaveText('Fehler: stopped');
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'skipped');
    await expect(node(page, 'check')).toHaveAttribute('data-flowit-status', 'skipped');
    await expect(edge(page, 'x1')).toHaveClass(/is-status-error/);
    await expect(page.locator('#state')).toHaveText('idle');
    await expect(root(page)).toHaveAttribute('aria-readonly', 'false');
    expect(consoleErrors).toEqual([]);
  });

  test(`${transport}: Einzelschritt und frei weiterlaufen`, async ({ page, consoleErrors }) => {
    await open(page, transport);
    // Der erste Schritt geht sofort nach dem Start an den Server, vor `run.start`: mit der Lauf-ID des Runners.
    const controls: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/runs\/[^/]+\/(step|resume|stop)$/.test(r.url()))
        controls.push(r.url());
    });
    await page.click('#step');
    await expect(node(page, 'start')).toHaveAttribute('data-flowit-status', 'done');
    await expect(page.locator('#state')).toHaveText('paused');
    await expect(node(page, 'slow')).toHaveAttribute('data-flowit-status', 'queued');
    await page.click('#step'); // Zahl A
    await expect(node(page, 'a')).toHaveAttribute('data-flowit-status', 'done');
    await expect(node(page, 'b')).not.toHaveAttribute('data-flowit-status', 'done');
    await expect(page.locator('#state')).toHaveText('paused');
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('84', { timeout: 10_000 });
    await expect(page.locator('#state')).toHaveText('idle');
    const runId = await page.evaluate(
      () => (window as unknown as { runner: { runId?: string } }).runner.runId,
    );
    if (transport !== 'websocket') {
      expect(controls.length).toBeGreaterThanOrEqual(3); // step, step, resume
      for (const u of controls) expect(u).toContain(`/runs/${runId}/`);
    }
    expect(consoleErrors).toEqual([]);
  });
}

test('sse: Steuerung über controlUrl, ohne eigene control-Funktion', async ({ page }) => {
  await open(page, 'sse-post');
  // Reines JSON: keine Funktion in den Optionen.
  expect(JSON.parse((await page.locator('#config').textContent()) ?? '')).toEqual({
    transport: 'sse',
    url: `${server}/runs/stream`,
    startUrl: `${server}/runs/`,
    controlUrl: `${server}/runs/{runId}/{cmd}`,
  });
  await open(page, 'sse');
  expect(JSON.parse((await page.locator('#config').textContent()) ?? '')).toMatchObject({
    url: '(req) => …',
    controlUrl: `${server}/runs/{runId}/{cmd}`,
  });
  expect((await page.locator('#config').textContent()) ?? '').not.toContain('"control"');
});

for (const theme of ['light', 'dark']) {
  test(`Web Component mit reinem JSON: Einzelschritt, Weiter und Stopp per controlUrl (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    const controls: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().startsWith(`${server}/runs/`)) controls.push(r.url());
    });
    await page.goto(`/examples/web-component/runner-go.html?${new URLSearchParams({ server })}`);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    await page.waitForFunction(() => document.querySelectorAll('#ed .flowit-node').length === 7);
    const ids: string[] = [];
    await page.exposeFunction('pushRunId', (id: string) => ids.push(id));
    await page.evaluate(() =>
      document.getElementById('ed')?.addEventListener('flowit:runstatechange', (e) => {
        const id = (e as CustomEvent<{ runId?: string }>).detail.runId;
        if (id) (window as unknown as { pushRunId(id: string): void }).pushRunId(id);
      }),
    );
    const nd = (id: string) => page.locator(`#ed .flowit-node[data-id="${id}"]`);
    await page.click('#step');
    await expect(nd('start')).toHaveAttribute('data-flowit-status', 'done');
    await expect(page.locator('#state')).toHaveText('paused');
    await page.click('#step');
    await expect(nd('a')).toHaveAttribute('data-flowit-status', 'done');
    await expect(nd('b')).not.toHaveAttribute('data-flowit-status', 'done');
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('84', { timeout: 10_000 });
    await expect(nd('show').locator('.flowit-status-badge')).toHaveText('84');
    await expect(page.locator('#state')).toHaveText('idle');
    const runId = ids[0];
    expect(runId).toBeTruthy();
    // Anlegen und erster Schritt gehen im selben Tick raus; der Server lässt den Schritt warten (ControlWait). Die
    // Reihenfolge der `request`-Events beider ist nicht festgelegt: Mit `page.route` (Fixture) meldet Playwright eine
    // Anfrage erst bei `Fetch.requestPaused`, und das Anlegen (JSON, CORS-Preflight) pausiert erst nach dem Preflight.
    // Deshalb Anlegen und Steuerbefehle getrennt prüfen, die Steuerbefehle in Reihenfolge.
    expect(controls.filter((u) => u === `${server}/runs/`)).toHaveLength(1);
    expect(controls.filter((u) => u !== `${server}/runs/`)).toEqual([
      `${server}/runs/${runId}/step`,
      `${server}/runs/${runId}/step`,
      `${server}/runs/${runId}/resume`,
    ]);
    // Stopp geht ebenfalls an den Server; der Server meldet das Ende.
    controls.length = 0;
    await page.click('#run');
    await expect(nd('slow')).toHaveAttribute('data-flowit-status', 'running');
    await page.click('#stop');
    await expect(page.locator('#result')).toHaveText('Fehler: stopped');
    await expect(nd('check')).toHaveAttribute('data-flowit-status', 'skipped');
    expect(controls.filter((u) => u.endsWith('/stop'))).toHaveLength(1);
    expect(consoleErrors).toEqual([]);
  });
}

test('sse-post: großer Flow geht per POST, der Strom trägt nur die runId', async ({ page }) => {
  await open(page, 'sse-post');
  const reqs: { method: string; url: string; body: string | null }[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${server}/runs/`) && r.method() !== 'OPTIONS')
      reqs.push({ method: r.method(), url: r.url(), body: r.postData() });
  });
  // Viel Ballast im Dokument: als Query wäre die URL zu lang (Go: 1 MiB Header), per POST kein Problem.
  await page.evaluate(() => {
    const f = (window as unknown as { flow: { updateNodeData(id: string, d: object): void } }).flow;
    f.updateNodeData('show', { note: 'x'.repeat(1_200_000) });
  });
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('84', { timeout: 10_000 });
  const runId = await page.evaluate(
    () => (window as unknown as { runner: { runId?: string } }).runner.runId,
  );
  const create = reqs.find((r) => r.method === 'POST' && r.url === `${server}/runs/`);
  expect(create).toBeTruthy();
  const body = JSON.parse(create?.body ?? '{}');
  expect(body).toMatchObject({ runId, step: false, inputs: {} });
  expect(body.flow.nodes).toHaveLength(7);
  const stream = reqs.find((r) => r.method === 'GET' && r.url.includes('/runs/stream'));
  expect(stream?.url).toBe(`${server}/runs/stream?runId=${runId}`);
});

test('Server nicht erreichbar: Lauf endet mit Verbindungsfehler', async ({ page }) => {
  await open(page, 'sse', 'http://127.0.0.1:1');
  await expect(page.locator('#health')).toHaveText('nicht erreichbar');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('Fehler: connection lost');
  await expect(page.locator('#state')).toHaveText('idle');
  await open(page, 'sse-post', 'http://127.0.0.1:1');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('Fehler: connection lost');
  await open(page, 'websocket', 'http://127.0.0.1:1');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('Fehler: connection closed');
});

// P53: Pipeline-Demo gegen den Go-Server; der Runner schickt den Unter-Flow als `flow.flows` mit (Option `resolve`),
// der Server löst ihn daraus auf. Status je Ebene wie lokal.
for (const transport of ['websocket', 'sse'] as const) {
  test(`Pipeline ${transport}: Unter-Flow im Go-Server, Status je Ebene`, async ({
    page,
    consoleErrors,
  }) => {
    await page.goto(`/examples/pipeline/?${new URLSearchParams({ fast: '', transport, server })}`);
    await page.waitForFunction(
      () => document.querySelectorAll('#canvas .flowit-node').length === 6,
    );
    await expect(page.locator('#engine')).toContainText(`Go-Server ${server} (${transport})`);
    await page.check('#fail-sub');
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('Fehler: failed: prep', { timeout: 15_000 });
    await expect(node(page, 'prep')).toHaveAttribute('data-flowit-status', 'error');
    await expect(node(page, 'prep').locator('.flowit-status-msg')).toContainText('subflow: enrich');
    await expect(node(page, 'out')).toHaveAttribute('data-flowit-status', 'skipped');
    await page.uncheck('#fail-sub');
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 15_000 });
    await expect(node(page, 'out').locator('.flowit-status-badge')).toHaveText('566,49 €');
    await node(page, 'prep').dblclick();
    await expect(page.locator('#canvas .flowit-node')).toHaveCount(4);
    for (const id of ['in', 'norm', 'enrich', 'out'])
      await expect(node(page, id)).toHaveAttribute('data-flowit-status', 'done');
    await expect(node(page, 'enrich').locator('.flowit-status-badge')).toHaveText('5 Zeilen');
    expect(consoleErrors).toEqual([]);
  });
}
