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
