import { expect, test } from './fixtures';

const open = async (page: import('@playwright/test').Page) => {
  await page.goto('/examples/web-component/');
  await page.waitForSelector('flowit-editor .flowit-node');
};

test('rendert aus eingebettetem JSON, ohne Konsolenfehler', async ({ page, consoleErrors }) => {
  await open(page);
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  await expect(page.locator('flowit-editor .flowit-bg.is-lines')).toHaveCount(1);
  expect(consoleErrors).toEqual([]);
});

test('Attribute wirken: readonly und Rebuild (background)', async ({ page }) => {
  await open(page);
  await page.evaluate(() => document.querySelector('flowit-editor')?.setAttribute('readonly', ''));
  await expect(page.locator('flowit-editor .flowit.is-readonly')).toHaveCount(1);
  await page.evaluate(() =>
    document.querySelector('flowit-editor')?.setAttribute('background', 'cross'),
  );
  await expect(page.locator('flowit-editor .flowit-bg.is-cross')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
});

test('Events kommen als flowit:<name> an, Formular sendet aktuelles JSON', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as never as { got: string[] };
    w.got = [];
    const ed = document.querySelector('flowit-editor') as HTMLElement & {
      flow: { addNodes(n: unknown): void };
    };
    ed.addEventListener('flowit:changes', () => w.got.push('changes'));
    document.addEventListener('flowit:nodeclick', () => w.got.push('nodeclick'));
    ed.flow.addNodes({ id: 'c', position: { x: 0, y: 200 }, data: { label: 'Neu' } });
  });
  await page.locator('flowit-editor .flowit-node[data-id="a"]').click();
  const got = await page.evaluate(() => (window as never as { got: string[] }).got);
  expect(got).toContain('changes');
  expect(got).toContain('nodeclick');
  await page.click('button[type=submit]');
  const out = JSON.parse((await page.locator('#out').textContent()) ?? '{}');
  expect(out.nodes.map((n: { id: string }) => n.id)).toEqual(['a', 'b', 'c']);
});

test('Entfernen aus dem DOM raeumt auf', async ({ page }) => {
  await open(page);
  const destroyed = await page.evaluate(() => {
    const ed = document.querySelector('flowit-editor') as HTMLElement;
    let n = 0;
    ed.addEventListener('flowit:destroy', () => n++);
    ed.remove();
    return { n, left: ed.querySelectorAll('.flowit, input').length };
  });
  expect(destroyed).toEqual({ n: 1, left: 0 });
});

test('Tabler-Styles greifen (Hintergrund = Tabler-Variable)', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const root = document.querySelector('flowit-editor .flowit') as HTMLElement;
    const probe = document.createElement('div');
    probe.style.background = 'var(--tblr-bg-surface-secondary)';
    document.body.append(probe);
    const expected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { actual: getComputedStyle(root).backgroundColor, expected };
  });
  expect(r.actual).toBe(r.expected);
  expect(r.actual).not.toBe('rgba(0, 0, 0, 0)');
});

test('blueprint-Attribut mit Pin-Typen aus data-pin-types', async ({ page, consoleErrors }) => {
  await open(page);
  await page.evaluate(() => {
    const ed = document.createElement('flowit-editor');
    ed.id = 'bp';
    ed.setAttribute('blueprint', '');
    ed.innerHTML = `<script type="application/json" data-pin-types>[{"id":"exec","label":"Ausf"},{"id":"string","label":"Text"}]</script>
      <script type="application/json">{"version":1,"edges":[],"viewport":{"x":0,"y":0,"zoom":1},"nodes":[{"id":"n","type":"blueprint","position":{"x":20,"y":20},"data":{"title":"BP","pins":[{"id":"o","kind":"source","side":"right","dataType":"string","label":"Text"}]}}]}</script>`;
    document.body.append(ed);
  });
  await expect(page.locator('#bp .flowit-node')).toHaveCount(1);
  expect(consoleErrors).toEqual([]);
});

// --- P20: plugins, height, lang, change, Aufbau nach dem Parsen, strikte CSP ---

const DOC = `<script type="application/json">{"version":1,"nodes":[
  {"id":"a","type":"default","position":{"x":40,"y":40},"data":{"label":"A"}},
  {"id":"b","type":"default","position":{"x":300,"y":120},"data":{"label":"B"}}],
  "edges":[],"viewport":{"x":0,"y":0,"zoom":1}}</script>`;

/** Liefert eine eigene Seite unter /wc-test; Flowit liegt im Head ohne `defer` (Aufbau waehrend des Parsens). */
async function serve(
  page: import('@playwright/test').Page,
  body: string,
  { lang = '', csp = '' }: { lang?: string; csp?: string } = {},
) {
  await page.route('**/wc-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      headers: csp ? { 'content-security-policy': csp } : {},
      body: `<!doctype html><html${lang ? ` lang="${lang}"` : ''}><head><meta charset="utf-8">
<link rel="stylesheet" href="/dist/flowit.css" nonce="n0nce">
<script src="/dist/flowit.iife.js" nonce="n0nce"></script></head><body>${body}</body></html>`,
    }),
  );
  await page.goto('/wc-test');
  await page.waitForSelector('flowit-editor .flowit');
}

test('Script im Head ohne defer: Element wird nach dem Parsen mit JSON-Kindern aufgebaut', async ({
  page,
  consoleErrors,
}) => {
  await serve(page, `<flowit-editor>${DOC}</flowit-editor>`);
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  expect(consoleErrors).toEqual([]);
});

test('Attribut plugins baut Controls, MiniMap und Standard-Kontextmenue', async ({ page }) => {
  await serve(
    page,
    `<flowit-editor plugins="controls minimap history clipboard context-menu">${DOC}</flowit-editor>`,
  );
  await expect(page.locator('flowit-editor .flowit-controls')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-minimap')).toHaveCount(1);
  await page.locator('flowit-editor .flowit-node[data-id="a"]').click({ button: 'right' });
  const menu = page.locator('flowit-editor .flowit-context-menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Copy', 'Cut', 'Duplicate', 'Delete']);
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(1);
  await page
    .locator('flowit-editor .flowit')
    .click({ button: 'right', position: { x: 500, y: 300 } });
  await expect(menu.getByRole('menuitem')).toHaveText(['Paste', 'Select all', 'Fit view']);
});

test('plugins: Optionen aus data-plugin-options, unbekanntes Token meldet flowit:error', async ({
  page,
}) => {
  await serve(
    page,
    `<flowit-editor plugins="controls minimap">${DOC}
      <script type="application/json" data-plugin-options>{"controls":{"position":"top-right"}}</script>
    </flowit-editor>`,
  );
  await expect(page.locator('flowit-editor .flowit-controls.is-top-right')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-minimap')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  const msg = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('flowit:error', (e) =>
          resolve((e as CustomEvent).detail.message),
        );
        document.querySelector('flowit-editor')?.setAttribute('plugins', 'controls bogus');
      }),
  );
  expect(msg).toContain('bogus');
});

test('height setzt die Hoehe; ungueltige Werte melden flowit:error', async ({ page }) => {
  await serve(page, `<flowit-editor height="260px">${DOC}</flowit-editor>`);
  const box = page.locator('flowit-editor');
  expect((await box.boundingBox())?.height).toBe(262); // 260 + Rahmen
  const msg = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('flowit:error', (e) =>
          resolve((e as CustomEvent).detail.message),
        );
        document.querySelector('flowit-editor')?.setAttribute('height', 'viel');
      }),
  );
  expect(msg).toContain('height');
  expect((await box.boundingBox())?.height).toBe(402);
});

test('Sprache: Default Englisch, lang="de" Deutsch, messages ueberschreibt', async ({
  page,
  context,
}) => {
  await serve(page, `<flowit-editor plugins="controls">${DOC}</flowit-editor>`);
  await expect(page.locator('flowit-editor .flowit')).toHaveAttribute('aria-label', 'Flow editor');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lock editing' })).toBeVisible();
  await page.evaluate(() => {
    const ed = document.querySelector('flowit-editor') as HTMLElement & {
      messages: Record<string, string>;
    };
    ed.messages = { 'controls.zoomIn': 'Plus' };
  });
  await expect(page.getByRole('button', { name: 'Plus' })).toBeVisible();

  const de = await context.newPage();
  await serve(de, `<div lang="de"><flowit-editor plugins="controls">${DOC}</flowit-editor></div>`);
  await expect(de.locator('flowit-editor .flowit')).toHaveAttribute('aria-label', 'Flow-Editor');
  await expect(de.getByRole('button', { name: 'Vergrößern' })).toBeVisible();
  const at = await context.newPage();
  await serve(at, `<flowit-editor plugins="controls">${DOC}</flowit-editor>`, { lang: 'de-AT' });
  await expect(at.getByRole('button', { name: 'Alles einpassen' })).toBeVisible();
});

test('natives change-Event nur fuer nicht-transiente Aenderungen (bubbles)', async ({ page }) => {
  await serve(page, `<form id="f"><flowit-editor>${DOC}</flowit-editor></form>`);
  await page.evaluate(() => {
    const w = window as never as { n: number; bubbled: number };
    w.n = 0;
    w.bubbled = 0;
    const ed = document.querySelector('flowit-editor') as HTMLElement;
    ed.addEventListener('change', () => w.n++);
    document.getElementById('f')?.addEventListener('change', () => w.bubbled++);
  });
  const count = () => page.evaluate(() => (window as never as { n: number }).n);
  const node = page.locator('flowit-editor .flowit-node[data-id="a"]');
  const bb = (await node.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + 80, bb.y + 60, { steps: 6 });
  expect(await count()).toBe(0); // Drag laeuft: nur transiente Changes
  await page.mouse.up();
  await expect.poll(count).toBeGreaterThan(0);
  expect(
    await page.evaluate(() => (window as never as { bubbled: number }).bubbled),
  ).toBeGreaterThan(0);
});

test('strikte CSP (kein unsafe-inline, style-src mit Nonce): Aufbau, Plugins, Hoehe ohne Verstoss', async ({
  page,
  consoleErrors,
}) => {
  await page.addInitScript(() => {
    (window as never as { violations: string[] }).violations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as never as { violations: string[] }).violations.push(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    );
  });
  await serve(
    page,
    `<flowit-editor height="300px" plugins="controls minimap history clipboard context-menu box-select helper-lines" snap-grid="20" fit-view>${DOC}</flowit-editor>`,
    {
      csp: "default-src 'none'; script-src 'self' 'nonce-n0nce'; style-src 'self' 'nonce-n0nce'; img-src 'self' data:",
    },
  );
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  await expect(page.locator('flowit-editor .flowit-controls')).toHaveCount(1);
  expect((await page.locator('flowit-editor').boundingBox())?.height).toBe(302);
  await page.locator('flowit-editor .flowit-node[data-id="a"]').click({ button: 'right' });
  await expect(page.locator('flowit-editor .flowit-context-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  const node = page.locator('flowit-editor .flowit-node[data-id="b"]');
  const bb = (await node.boundingBox()) as { x: number; y: number };
  await page.mouse.move(bb.x + 10, bb.y + 10);
  await page.mouse.down();
  await page.mouse.move(bb.x + 60, bb.y + 40, { steps: 5 });
  await page.mouse.up();
  expect(
    await page.evaluate(() => (window as never as { violations: string[] }).violations),
  ).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

// --- P21: alle Ladevarianten (Aufbau erst nach dem Setzen von window.Flowit) ---

const WC = `<flowit-editor plugins="controls minimap" blueprint>${DOC}</flowit-editor>`;
const CSS = '<link rel="stylesheet" href="/dist/flowit.css">';

/** Seite unter /wc-load; `head` und `body` frei, damit jede Ladevariante nachgestellt werden kann. */
async function load(page: import('@playwright/test').Page, head: string, body: string) {
  await page.route('**/wc-load', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta charset="utf-8">${CSS}${head}</head><body>${body}</body></html>`,
    }),
  );
  await page.goto('/wc-load');
}

/** Aufbau samt Plugins und Blueprint, ohne `flowit:error` und ohne Konsolenfehler. */
async function expectBuilt(page: import('@playwright/test').Page, errors: string[]) {
  await page.waitForSelector('flowit-editor .flowit');
  await expect(page.locator('flowit-editor .flowit-node')).toHaveCount(2);
  await expect(page.locator('flowit-editor .flowit-controls')).toHaveCount(1);
  await expect(page.locator('flowit-editor .flowit-minimap')).toHaveCount(1);
  expect(await page.evaluate(() => (window as never as { wcErrors: string[] }).wcErrors)).toEqual(
    [],
  );
  expect(errors).toEqual([]);
}

const listen = `<script>window.wcErrors=[];document.addEventListener('flowit:error',e=>window.wcErrors.push(e.detail.message));</script>`;

test('Ladevariante: defer im Head, Element schon im DOM', async ({ page, consoleErrors }) => {
  await load(page, `${listen}<script defer src="/dist/flowit.iife.js"></script>`, WC);
  await expectBuilt(page, consoleErrors);
});

test('Ladevariante: Script im Head ohne defer', async ({ page, consoleErrors }) => {
  await load(page, `${listen}<script src="/dist/flowit.iife.js"></script>`, WC);
  await expectBuilt(page, consoleErrors);
});

test('Ladevariante: Script am Body-Ende', async ({ page, consoleErrors }) => {
  await load(page, listen, `${WC}<script src="/dist/flowit.iife.js"></script>`);
  await expectBuilt(page, consoleErrors);
});

test('Ladevariante: ESM mit defineFlowitEditor', async ({ page, consoleErrors }) => {
  await load(
    page,
    `${listen}<script type="importmap">{"imports":{"@preact/signals-core":"/node_modules/@preact/signals-core/dist/signals-core.module.js"}}</script>`,
    `${WC}<script type="module">
      import * as F from '/dist/flowit.js';
      F.defineFlowitEditor({ plugins: { controls: F.controls, minimap: F.minimap }, blueprint: F.blueprint });
    </script>`,
  );
  await expectBuilt(page, consoleErrors);
});

test('Ladevariante: dynamisch nachgeladen, Element schon im DOM', async ({
  page,
  consoleErrors,
}) => {
  await load(
    page,
    listen,
    `${WC}<script>setTimeout(() => {
      const s = document.createElement('script');
      s.src = '/dist/flowit.iife.js';
      document.head.append(s);
    }, 200);</script>`,
  );
  await expectBuilt(page, consoleErrors);
});
