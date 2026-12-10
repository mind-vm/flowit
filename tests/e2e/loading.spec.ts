import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

/** P37: Core und Plugins als einzelne Dateien, Plugins dynamisch nachladen. */

const dist = join(dirname(fileURLToPath(import.meta.url)), '../../dist');
const PLUGINS = readdirSync(join(dist, 'plugins')).map((f) => f.replace('.iife.js', ''));
const camel = (s: string) => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

const DOC = `<script type="application/json">{"version":1,"nodes":[
  {"id":"a","type":"default","position":{"x":40,"y":40},"data":{"label":"A"}},
  {"id":"b","type":"default","position":{"x":300,"y":120},"data":{"label":"B"}}],
  "edges":[],"viewport":{"x":0,"y":0,"zoom":1}}</script>`;

type P = import('@playwright/test').Page;

/** Eigene Seite unter /load-test; `scripts` im Head. Sammelt `flowit:error` und CSP-Verstoesse. */
async function serve(page: P, scripts: string, body: string, csp = '') {
  await page.addInitScript(() => {
    const w = window as never as { wcErrors: string[]; violations: string[] };
    w.wcErrors = [];
    w.violations = [];
    document.addEventListener('flowit:error', (e) =>
      w.wcErrors.push((e as CustomEvent).detail.message),
    );
    document.addEventListener('securitypolicyviolation', (e) =>
      w.violations.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  await page.route('**/load-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      headers: csp ? { 'content-security-policy': csp } : {},
      body: `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/dist/flowit.css" nonce="n0nce">${scripts}</head><body>${body}</body></html>`,
    }),
  );
  await page.goto('/load-test');
}

const CORE = '<script defer src="/dist/flowit.core.iife.js" nonce="n0nce"></script>';
const CSP =
  "default-src 'none'; script-src 'self' 'nonce-n0nce'; style-src 'self' 'nonce-n0nce'; img-src 'self' data:";
const errors = (page: P) =>
  page.evaluate(() => (window as never as { wcErrors: string[] }).wcErrors);
const violations = (page: P) =>
  page.evaluate(() => (window as never as { violations: string[] }).violations);

test('Core allein laedt ohne Plugins und ohne Fehler', async ({ page, consoleErrors }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await serve(page, CORE, `<flowit-editor>${DOC}</flowit-editor>`);
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  expect(
    await page.evaluate(() =>
      Object.keys((window as never as { Flowit: { plugins: object } }).Flowit.plugins),
    ),
  ).toEqual([]);
  expect(requested.filter((p) => p.startsWith('/dist/plugins/'))).toEqual([]);
  expect(await errors(page)).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('Web Component mit plugins="minimap controls" laedt nach (aria-busy bis dahin)', async ({
  page,
  consoleErrors,
}) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await serve(page, CORE, `<flowit-editor plugins="minimap controls">${DOC}</flowit-editor>`);
  await expect(page.locator('flowit-editor .flowit-minimap')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-controls')).toHaveCount(1);
  await expect(page.locator('flowit-editor')).not.toHaveAttribute('aria-busy', /.*/);
  expect(requested.filter((p) => p.startsWith('/dist/plugins/')).sort()).toEqual([
    '/dist/plugins/controls.iife.js',
    '/dist/plugins/minimap.iife.js',
  ]);
  expect(await errors(page)).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('Flowit.loadPlugins: Dedupe, Basis per config und per Attribut', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await serve(
    page,
    '<script defer src="/dist/flowit.core.iife.js" data-flowit-plugin-base="/dist/plugins/"></script>',
    '',
  );
  await page.waitForFunction(() => 'Flowit' in window);
  await page.evaluate(async () => {
    const F = (window as never as { Flowit: { loadPlugins(n: string[]): Promise<void> } }).Flowit;
    await Promise.all([F.loadPlugins(['lod', 'history']), F.loadPlugins(['history'])]);
    await F.loadPlugins(['lod']);
  });
  expect(requested.filter((p) => p.startsWith('/dist/plugins/')).sort()).toEqual([
    '/dist/plugins/history.iife.js',
    '/dist/plugins/lod.iife.js',
  ]);
  // config({ pluginBase }) uebersteuert das Attribut
  await page.route('**/other/minimap.iife.js', (route) =>
    route.fulfill({ path: join(dist, 'plugins/minimap.iife.js'), contentType: 'text/javascript' }),
  );
  await page.evaluate(async () => {
    const F = (
      window as never as {
        Flowit: { config(o: object): void; loadPlugins(n: string[]): Promise<void> };
      }
    ).Flowit;
    F.config({ pluginBase: '/other/' });
    await F.loadPlugins(['minimap']);
  });
  expect(requested).toContain('/other/minimap.iife.js');
});

test('strikte CSP mit Nonce und SRI: Nachladen ohne Verstoss', async ({ page, consoleErrors }) => {
  await serve(
    page,
    CORE,
    `<flowit-editor height="300px" plugins="controls minimap history" blueprint>${DOC}</flowit-editor>`,
    CSP,
  );
  await expect(page.locator('flowit-editor .flowit-controls')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-minimap')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  expect(await violations(page)).toEqual([]);
  expect(await errors(page)).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('falscher Hash: Plugin wird nicht ausgefuehrt, flowit:error mit Plugin-Name', async ({
  page,
}) => {
  await page.route('**/dist/plugins/minimap.iife.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: `${await res.text()}\n/* manipuliert */` });
  });
  await serve(page, CORE, `<flowit-editor plugins="minimap">${DOC}</flowit-editor>`);
  await expect.poll(() => errors(page)).not.toEqual([]);
  expect((await errors(page))[0]).toMatch(/Plugin "minimap"/);
  expect(
    await page.evaluate(
      () => 'minimap' in (window as never as { Flowit: { plugins: object } }).Flowit.plugins,
    ),
  ).toBe(false);
});

test('Plugin ohne Core: verstaendlicher Fehler', async ({ page }) => {
  await serve(page, '', '');
  const msg = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        window.addEventListener('error', (e) => resolve(e.message), { once: true });
        const s = document.createElement('script');
        s.src = '/dist/plugins/minimap.iife.js';
        document.head.append(s);
      }),
  );
  expect(msg).toMatch(/braucht den Core/);
});

test('alle Plugins einzeln geladen entsprechen flowit.iife.js (Exporte und Aufbau)', async ({
  page,
}) => {
  const keysOf = () =>
    Object.fromEntries(
      Object.entries(
        (window as never as { Flowit: { plugins: Record<string, object> } }).Flowit.plugins,
      ).map(([k, v]) => [k, Object.keys(v).sort()]),
    );
  await serve(page, '<script src="/dist/flowit.iife.js"></script>', '');
  const expected = await page.evaluate(keysOf);
  await page.unroute('**/load-test');
  await serve(page, '<script src="/dist/flowit.core.iife.js"></script>', '');
  await page.evaluate(
    (names) =>
      (
        window as never as { Flowit: { loadPlugins(n: string[]): Promise<void> } }
      ).Flowit.loadPlugins(names),
    PLUGINS,
  );
  expect(await page.evaluate(keysOf)).toEqual(expected);
  expect(Object.keys(expected).sort()).toEqual(PLUGINS.map(camel).sort());
});

test('Stichprobe: minimap, blueprint, layout einzeln liefern dasselbe wie flowit.iife.js', async ({
  page,
  consoleErrors,
}) => {
  const check = async (scripts: string) => {
    await serve(
      page,
      scripts,
      `<flowit-editor id="e" plugins="minimap" blueprint>${DOC}</flowit-editor>`,
    );
    await page.waitForSelector('flowit-editor .flowit');
    await expect(page.locator('flowit-editor .flowit-minimap')).toHaveCount(1);
    await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
    // Blueprint-Modus aktiv und layout-Plugin nutzbar
    const r = await page.evaluate(async () => {
      const F = (
        window as never as {
          Flowit: {
            plugins: Record<string, Record<string, (o?: object) => unknown>>;
            loadPlugins(n: string[]): Promise<void>;
          };
        }
      ).Flowit;
      await F.loadPlugins(['layout']);
      return {
        blueprint: typeof F.plugins.blueprint?.blueprint,
        layout: typeof F.plugins.layout?.layout,
        mapped: typeof F.plugins.minimap?.minimap,
      };
    });
    expect(r).toEqual({ blueprint: 'function', layout: 'function', mapped: 'function' });
    expect(await errors(page)).toEqual([]);
  };
  await check(CORE);
  await page.unroute('**/load-test');
  await check('<script src="/dist/flowit.iife.js"></script>');
  expect(consoleErrors).toEqual([]);
});
