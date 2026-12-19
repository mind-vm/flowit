import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type N = { id: string; data: { values?: Record<string, unknown> } };
type W = {
  flow: {
    getEdges(): { id: string; source: string; sourceHandle: string }[];
    getNode(id: string): N;
  };
};

const open = async (page: Page, theme: 'light' | 'dark' = 'light') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/examples/workflow-blueprint/');
  await page.waitForSelector('body[data-ready="1"]');
};
const node = (page: Page, id: string) => page.locator(`.flowit-node[data-id="${id}"]`);
const field = (page: Page, id: string, pin: string) =>
  node(page, id).locator(`.flowit-bp-pin[data-pin="${pin}"] .flowit-bp-field`);
const control = (page: Page, id: string, pin: string) =>
  field(page, id, pin).locator('input, select');

// Was die Fixture literal festlegt (plan-etappe6 §4, Fixture): die vier Felder der Rechnungsfreigabe.
const FIELDS: [string, string, string][] = [
  ['#const:LIMIT', 'v', '10000'],
  ['prüfung/approval:finance', 'a:ttl', '2d'],
  ['rechnung/fork:1', 'a:timeout', '10m'],
  ['#zahlung/wait:signal zahlungseingang#timeout', 'a:1', '30d'],
];

test('die vier Felder zeigen ihren Ausgangswert und gelten als unverändert', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await expect(page.locator('.flowit-node')).toHaveCount(27); // 26 aus der Fixture, dazu „Gesperrt“
  for (const [id, pin, v] of FIELDS) {
    await expect(control(page, id, pin)).toHaveValue(v);
    await expect(field(page, id, pin)).not.toHaveClass(/is-changed/);
  }
  await expect(page.locator('[data-flowit-changed]')).toHaveCount(0);
  await expect(page.locator('#count')).toHaveText('0');
  expect(consoleErrors).toEqual([]);
});

test('LIMIT 10000 → 15000 markiert Feld und Node, zurück auf 10000 nimmt beides weg', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const c = control(page, '#const:LIMIT', 'v');
  await c.fill('15000');
  await expect(field(page, '#const:LIMIT', 'v')).toHaveClass(/is-changed/);
  await expect(node(page, '#const:LIMIT')).toHaveAttribute('data-flowit-changed', '1');
  await expect(page.locator('#changes li')).toHaveText(['LIMIT: 10000 → 15000']);
  const v = await page.evaluate(
    () => (window as never as W).flow.getNode('#const:LIMIT').data.values?.v,
  );
  expect(v).toBe(15000);
  await c.fill('10000');
  await expect(field(page, '#const:LIMIT', 'v')).not.toHaveClass(/is-changed/);
  await expect(node(page, '#const:LIMIT')).not.toHaveAttribute('data-flowit-changed');
  await expect(page.locator('#count')).toHaveText('0');
  expect(consoleErrors).toEqual([]);
});

test('ein Feld mit readonly ist nicht editierbar, der Wrapper trägt den Grund', async ({
  page,
}) => {
  await open(page);
  const c = control(page, 'demo:gesperrt', 'v');
  await expect(c).toBeDisabled();
  await expect(field(page, 'demo:gesperrt', 'v')).toHaveAttribute(
    'title',
    /Nicht änderbar: Die Konstante wird an zwei Stellen verwendet/,
  );
  await expect(c).toHaveAttribute('aria-description', /Nicht änderbar/);
  await expect(c).toHaveValue('500');
});

test('Pin-Beschreibung aus der Fixture ist Tooltip am Handle und an der Pin-Zeile', async ({
  page,
}) => {
  await open(page);
  const pin = node(page, 'prüfung/approval:finance').locator('.flowit-bp-pin[data-pin="a:ttl"]');
  const desc = await pin.locator('.flowit-handle').getAttribute('aria-description');
  expect(desc).toBeTruthy();
  await expect(pin).toHaveAttribute('title', desc as string);
  await expect(pin.locator('.flowit-handle')).toHaveAttribute('title', desc as string);
});

test('alle Kanten der Fork aus der Fixture sind im DOM', async ({ page }) => {
  await open(page);
  // Die Fork der Rechnungsfreigabe hat einen Zweig mit Anker-Aufruf (anschreiben) und
  // `maxConnections` = 1 am Ausgang; was die Fixture hat, steht vollständig im DOM (M1).
  const ids = await page.evaluate(() =>
    (window as never as W).flow
      .getEdges()
      .filter((e) => e.source === 'rechnung/fork:1' && e.sourceHandle === 'out')
      .map((e) => e.id),
  );
  expect(ids.length).toBeGreaterThan(0);
  for (const id of ids) await expect(page.locator(`g.flowit-edge[data-id="${id}"]`)).toHaveCount(1);
});

test('M2 an der Fork der Fixture: ein weiterer Zweig ersetzt den einen (maxConnections 1)', async ({
  page,
}) => {
  await open(page);
  const targets = () =>
    page.evaluate(() =>
      (
        window as never as {
          flow: { getEdges(): { source: string; sourceHandle: string; target: string }[] };
        }
      ).flow
        .getEdges()
        .filter((e) => e.source === 'rechnung/fork:1' && e.sourceHandle === 'out')
        .map((e) => e.target),
    );
  expect(await targets()).toEqual(['rechnung/agent:anschreiben']);
  const box = async (sel: string) =>
    (await page.locator(sel).boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
  const from = await box(
    '.flowit-node[data-id="rechnung/fork:1"] .flowit-handle[data-handle="out"]',
  );
  const to = await box(
    '.flowit-node[data-id="/agent:klassifizieren"] .flowit-handle[data-handle="in"]',
  );
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  // Ersetzt, nicht abgelehnt: deshalb sperrt die Workflow-Oberflaeche die Struktur (P57), statt sich auf
  // maxConnections zu verlassen.
  expect(await targets()).toEqual(['/agent:klassifizieren']);
});

test('Token --flowit-bp-changed lässt sich an .flowit überschreiben, nicht nur am Node', async ({
  page,
}) => {
  await open(page);
  // Wie jedes Token sitzt der Default an `.flowit` (dem Editor-Element im Container); dort ueberschreibt ein Host es.
  await page.locator('#canvas > .flowit').evaluate((el) => {
    (el as HTMLElement).style.setProperty('--flowit-bp-changed', 'rgb(1, 2, 3)');
  });
  await control(page, '#const:LIMIT', 'v').fill('15000');
  // Fokus weg: das fokussierte Feld zeigt den Fokusrand der Seite, nicht die Marke.
  await control(page, '#const:LIMIT', 'v').blur();
  // Tabler animiert border-color (--tblr-control-transition): auf den Endwert warten.
  const styles = () =>
    page.evaluate(() => {
      const n = document.querySelector('.flowit-node[data-id="#const:LIMIT"]') as HTMLElement;
      const i = n.querySelector('.flowit-bp-field input') as HTMLElement;
      return [getComputedStyle(i).borderTopColor, getComputedStyle(n, '::after').backgroundColor];
    });
  await expect.poll(styles).toEqual(['rgb(1, 2, 3)', 'rgb(1, 2, 3)']);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Markierung sichtbar und Screenshot ${theme}`, async ({ page, consoleErrors }) => {
    await open(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    await control(page, 'prüfung/approval:finance', 'a:ttl').fill('3d');
    const f = field(page, 'prüfung/approval:finance', 'a:ttl');
    await expect(f).toHaveClass(/is-changed/);
    const border = await f.locator('input').evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(border).not.toBe('rgba(0, 0, 0, 0)');
    await docShot(page, `docs/screenshots/p56/workflow-blueprint-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}
