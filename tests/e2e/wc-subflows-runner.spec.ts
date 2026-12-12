/**
 * Web Component (P45a): Tokens `subflows`, `runner` (mit `engine`), Events `runmessage`, `runstatechange`,
 * `subflowerror` am Element und Blueprint-Palette per `data-plugin-options` mit `reconnect-to-empty="palette"`.
 * Demo `examples/web-component/subflows-runner.html`, Light und Dark; dazu Nachladen mit der Core-Datei.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

type Ed = HTMLElement & {
  subflowPath(): string[];
  enterSubflow(id: string): Promise<boolean>;
  leaveSubflow(n?: number): Promise<boolean>;
  run(): Promise<{ ok: boolean; outputs: Record<string, Record<string, unknown>> }>;
  runState: string;
  value: { nodes: { id: string }[] };
  flow: { getNodes(): { id: string }[]; setSelection(s: { edges: string[] }): void } | null;
};
type W = { events: string[] };

const open = async (page: Page, theme = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto('/examples/web-component/subflows-runner.html');
  await page.waitForFunction(
    () =>
      document.querySelectorAll('#ed .flowit-node').length === 4 &&
      document.querySelectorAll('#bp .flowit-node').length === 2,
  );
  await page.waitForTimeout(100);
};
const events = (page: Page) => page.evaluate(() => (window as never as W).events);
const path = (page: Page) =>
  page.evaluate(() => (document.getElementById('ed') as Ed).subflowPath());

for (const theme of ['light', 'dark']) {
  test(`Subflow per Doppelklick und Element-Methoden oeffnen und verlassen (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    await expect(page.locator('#ed nav.flowit-subflows [aria-current="page"]')).toHaveText(
      'Hauptablauf',
    );
    await page.locator('#ed .flowit-node[data-id="s"]').dblclick();
    await expect.poll(() => path(page)).toEqual(['root', 'calc']);
    await expect(page.locator('#ed .flowit-node[data-id="mul"]')).toBeVisible();
    await expect(page.locator('#path')).toHaveText('root › calc');
    // Formularfeld und `value` bleiben beim Start-Dokument.
    const field = await page.locator('#ed input[name="flow"]').inputValue();
    expect(JSON.parse(field).nodes.map((n: { id: string }) => n.id)).toContain('s');
    await page.locator('#ed nav.flowit-subflows button').click();
    await expect.poll(() => path(page)).toEqual(['root']);
    // Pins aus dem Unter-Flow am Subflow-Node.
    await expect(page.locator('#ed .flowit-node[data-id="s"] .flowit-handle')).toHaveCount(2);
    expect(
      await page.evaluate(() => (document.getElementById('ed') as Ed).enterSubflow('calc')),
    ).toBe(true);
    expect(await page.evaluate(() => (document.getElementById('ed') as Ed).leaveSubflow())).toBe(
      true,
    );
    expect(await events(page)).toEqual([
      'subflowenter:calc',
      'subflowleave:calc',
      'subflowenter:calc',
      'subflowleave:calc',
    ]);
    expect(consoleErrors).toEqual([]);
  });

  test(`Zyklus im Unter-Flow: flowit:subflowerror, Ebene bleibt (${theme})`, async ({ page }) => {
    await open(page, theme);
    await page.locator('#enter').click();
    await expect.poll(() => path(page)).toEqual(['root', 'calc']);
    await page.locator('#ed .flowit-node[data-id="loop"]').dblclick();
    await expect.poll(() => events(page)).toContain('subflowerror:cycle root');
    expect(await path(page)).toEqual(['root', 'calc']);
    // Anlegen eines Subflow-Nodes auf eine Ebene im Pfad meldet ebenfalls.
    await page.evaluate(() =>
      (
        document.getElementById('ed') as Ed & { flow: { addNodes(n: unknown): void } }
      ).flow.addNodes({
        id: 'again',
        type: 'subflow',
        position: { x: 0, y: 300 },
        data: { flowId: 'calc' },
      }),
    );
    await expect.poll(() => events(page)).toContain('subflowerror:cycle calc');
  });

  test(`value setzen im Unter-Flow: save der Ebene, Wurzel mit neuem Dokument (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await page.locator('#enter').click();
    await expect.poll(() => path(page)).toEqual(['root', 'calc']);
    // Im Unter-Flow etwas aendern, damit `save` den Stand mitnimmt.
    await page.evaluate(() =>
      (
        document.getElementById('ed') as Ed & { flow: { addNodes(n: unknown): void } }
      ).flow.addNodes({
        id: 'neu',
        type: 'default',
        position: { x: 0, y: 200 },
        data: { label: 'Neu' },
      }),
    );
    await page.evaluate(() => {
      const ed = document.getElementById('ed') as unknown as { value: unknown };
      ed.value = {
        version: 1,
        nodes: [
          { id: 'x', type: 'default', position: { x: 0, y: 0 }, data: { label: 'Vom Server' } },
        ],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
      };
    });
    expect(await path(page)).toEqual(['root']);
    await expect(page.locator('#ed nav.flowit-subflows .breadcrumb-item')).toHaveCount(1);
    await expect(page.locator('#ed nav.flowit-subflows [aria-current="page"]')).toHaveText(
      'Hauptablauf',
    );
    await expect(page.locator('#ed .flowit-node')).toHaveCount(1);
    await expect(page.locator('#ed .flowit-node[data-id="x"]')).toBeVisible();
    const field = await page.locator('#ed input[name="flow"]').inputValue();
    expect(JSON.parse(field).nodes.map((n: { id: string }) => n.id)).toEqual(['x']);
    await expect
      .poll(() => page.evaluate(() => (window as never as { saved: string[] }).saved))
      .toEqual(['root', 'calc']);
    const calc = await page.evaluate(() =>
      (window as never as { docs: { calc: { nodes: { id: string }[] } } }).docs.calc.nodes.map(
        (n) => n.id,
      ),
    );
    expect(calc).toContain('neu');
    expect(await events(page)).toEqual(['subflowenter:calc', 'subflowleave:calc']);
    expect(consoleErrors).toEqual([]);
  });

  test(`run() mit local-Engine: Status, Badge, runmessage und runstatechange (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await page.locator('#run').click();
    await expect(page.locator('#state')).toHaveText('running');
    await expect(page.locator('#ed .flowit')).toHaveAttribute('aria-readonly', 'true');
    await expect(page.locator('#state')).toHaveText('idle');
    await expect(page.locator('#log')).toContainText('Ergebnis: 42');
    await expect(page.locator('#ed .flowit-node[data-id="c"]')).toHaveAttribute(
      'data-flowit-status',
      'done',
    );
    await expect(page.locator('#ed .flowit')).toHaveAttribute('aria-readonly', 'false');
    const ev = await events(page);
    expect(ev.filter((e) => e.startsWith('runstatechange'))).toEqual([
      'runstatechange:running',
      'runstatechange:idle',
    ]);
    expect(ev).toContain('runmessage:run.start');
    expect(ev).toContain('runmessage:node.status b done');
    expect(ev.slice(-2)).toEqual(['runmessage:run.end', 'runstatechange:idle']);
    expect(await page.evaluate(() => (document.getElementById('ed') as Ed).runState)).toBe('idle');
    expect(consoleErrors).toEqual([]);
  });

  test(`resolve: true per data-plugin-options: runOutputs und outputsAt([subflowNodeId]) am Element (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    const sf = page.locator('#sf');
    await sf.scrollIntoViewIfNeeded();
    await expect(sf.locator('.flowit-node')).toHaveCount(3);
    // Pins des Subflow-Nodes (data.pins, wie sie das Plugin beim Verlassen zwischenspeichert).
    await expect(sf.locator('.flowit-node[data-id="s"] .flowit-handle')).toHaveCount(2);
    await page.locator('#sf-run').click();
    await expect(page.locator('#sf-root')).toHaveText('c = 21');
    await expect(page.locator('#sf-inner')).toHaveText('mul = 21');
    const out = await page.evaluate(() => {
      const el = document.getElementById('sf') as unknown as {
        runOutputs: Record<string, Record<string, unknown>>;
        outputsAt(p?: string[]): Record<string, Record<string, unknown>>;
      };
      return { root: el.runOutputs, inner: el.outputsAt(['s']), none: el.outputsAt(['x']) };
    });
    expect(out.root).toEqual({ a: { out: 7 }, s: { y: 21 }, c: { out: 21 } });
    expect(out.inner.mul).toEqual({ out: 21 });
    expect(out.none).toEqual({});
    await expect(sf.locator('.flowit-node[data-id="s"]')).toHaveAttribute(
      'data-flowit-status',
      'done',
    );
    expect(consoleErrors).toEqual([]);
  });

  test(`Blueprint: reconnect-to-empty="palette" oeffnet die Palette aus data-plugin-options (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    await page.locator('#bp').scrollIntoViewIfNeeded();
    await page.evaluate(() =>
      (document.getElementById('bp') as Ed).flow?.setSelection({ edges: ['e1'] }),
    );
    const dot = page.locator('#bp .flowit-reconnect-grip[data-end="target"] .flowit-reconnect-dot');
    await expect(dot).toBeAttached();
    const from = await dot.evaluate((d) => {
      const r = d.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const to = await page.locator('#bp .flowit').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * 0.5, y: r.bottom - 40 };
    });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
    const menu = page.locator('.flowit-palette');
    await expect(menu).toBeVisible();
    const titles = await menu.locator('.flowit-palette-title').allTextContents();
    expect(titles).toEqual(expect.arrayContaining(['Addieren', 'Negieren']));
    await menu.locator('input').fill('negieren');
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(page.locator('#bp .flowit-node')).toHaveCount(3);
    expect(consoleErrors).toEqual([]);
  });
}

test('Core-Datei laedt subflows, runner, status und engine nach', async ({
  page,
  consoleErrors,
}) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  await page.route('**/wc-core-runner-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/dist/flowit.css"><script defer src="/dist/flowit.core.iife.js"></script></head><body>
<flowit-editor plugins="subflows runner">
<script type="application/json">{"version":1,"viewport":{"x":0,"y":0,"zoom":1},"nodes":[
  {"id":"a","type":"default","position":{"x":0,"y":0},"data":{"label":"A","op":"one"}},
  {"id":"s","type":"subflow","position":{"x":0,"y":120},"data":{"flowId":"x","label":"X"}}],"edges":[]}</script>
</flowit-editor>
<script>
  const ed = document.querySelector('flowit-editor');
  ed.engineNodeTypes = { one: () => 1, subflow: () => ({}) };
  ed.subflowResolver = { resolve: () => ({ version: 1, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }) };
</script></body></html>`,
    }),
  );
  await page.goto('/wc-core-runner-test');
  await page.waitForFunction(() => !!document.querySelector('.flowit-node[data-id="s"]'));
  const res = await page.evaluate(() => (document.querySelector('flowit-editor') as Ed).run());
  expect(res.ok).toBe(true);
  expect(res.outputs.a).toEqual({ out: 1 });
  expect(
    await page.evaluate(() => (document.querySelector('flowit-editor') as Ed).enterSubflow('x')),
  ).toBe(true);
  expect(requested.filter((p) => p.startsWith('/dist/plugins/')).sort()).toEqual([
    '/dist/plugins/engine.iife.js',
    '/dist/plugins/runner.iife.js',
    '/dist/plugins/status.iife.js',
    '/dist/plugins/subflows.iife.js',
  ]);
  expect(consoleErrors).toEqual([]);
});
