import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type W = {
  flow: {
    setViewport(v: { x: number; y: number; zoom: number }): void;
    getNode(id: string): { position: { x: number; y: number } };
    toJSON(): unknown;
    on(name: string, cb: () => void): void;
  };
  traffic: {
    setRates(r: Record<string, number>, o?: { replace?: boolean }): void;
    setRate(id: string, rate: number): void;
    pulse(id: string): boolean;
  };
  width: { setWidth(id: string, px: number | null): void };
  changes: number;
};

/** Oeffnet die Demo; `quiet` schaltet die simulierten Messwerte ab, der Test setzt dann selbst Raten. */
const open = async (page: Page, { theme = 'light', quiet = true } = {}) => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/examples/traffic/');
  await expect(page.locator('.flowit-edge-path').first()).toHaveAttribute('d', /M/);
  if (quiet) await page.locator('#live').uncheck();
};
const dot = (id: string) => `.flowit-edge[data-id="${id}"] > .flowit-edge-traffic`;
const offset = (page: Page, id: string) =>
  page.locator(dot(id)).evaluate((e) => -Number(e.getAttribute('stroke-dashoffset')));
const setRate = (page: Page, id: string, rate: number) =>
  page.evaluate(([i, r]) => (window as unknown as W).traffic.setRate(i, r), [id, rate] as const);
const pulse = (page: Page, id: string) =>
  page.evaluate((i) => (window as unknown as W).traffic.pulse(i), id);

for (const theme of ['light', 'dark'] as const) {
  test(`Demo: Punkte nur auf Kanten mit Verkehr, Breite nach Menge, shadcn-Farben (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, { theme, quiet: false });
    await expect(page.locator(dot('web-balancer'))).toHaveCount(1);
    await expect(page.locator('#info')).toHaveText('678 events per minute on 8 of 9 edges');
    await page.waitForTimeout(1000);
    await expect(page.locator(dot('batch-balancer'))).toHaveCount(0);
    const w = (id: string) =>
      page
        .locator(`.flowit-edge[data-id="${id}"] .flowit-edge-path`)
        .evaluate((e) => Number.parseFloat(getComputedStyle(e).strokeWidth));
    await expect.poll(() => w('web-balancer')).toBeCloseTo(4.5, 1);
    await expect.poll(() => w('batch-balancer')).toBe(1.5);
    // Farben aus den shadcn-Variablen der Seite, ohne Zutun der App.
    const colors = await page.evaluate(() => {
      const probe = document.createElement('i');
      document.body.append(probe);
      const of = (v: string) => {
        probe.style.color = `var(${v})`;
        return getComputedStyle(probe).color;
      };
      const css = (s: string) => getComputedStyle(document.querySelector(s) as Element);
      return {
        primary: of('--primary'),
        card: of('--card'),
        muted: of('--muted-foreground'),
        dot: css('.flowit-edge-traffic').stroke,
        node: css('.flowit-node').backgroundColor,
        edge: css('.flowit-edge-path').stroke,
        page: of('--tblr-primary'),
        scheme: css('.flowit').colorScheme,
      };
    });
    expect(colors.dot).toBe(colors.primary);
    expect(colors.node).toBe(colors.card);
    expect(colors.edge).toBe(colors.muted);
    // Das Thema gilt nur im Editor: Tabler-Farben der Seite bleiben.
    expect(colors.page).not.toBe(colors.primary);
    if (theme === 'dark') expect(colors.scheme).toBe('dark');
    await docShot(page, `docs/screenshots/p80/traffic-${theme}.png`);
    expect(consoleErrors).toEqual([]);
  });
}

test('Rate 0 heisst Stillstand, eine neue Rate laeuft wieder an', async ({ page }) => {
  await open(page);
  await expect(page.locator('.flowit-edge-traffic')).toHaveCount(0);
  await setRate(page, 'web-balancer', 4);
  await expect(page.locator(dot('web-balancer'))).toHaveCount(1);
  await setRate(page, 'web-balancer', 0);
  await expect(page.locator('.flowit-edge-traffic')).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(page.locator('.flowit-edge-traffic')).toHaveCount(0);
});

test('Impuls laeuft einmal ueber die Kante und verschwindet', async ({ page }) => {
  await open(page);
  await page.locator('#pulse').click();
  await expect(page.locator(dot('batch-balancer'))).toHaveCount(1);
  const a = await offset(page, 'batch-balancer');
  await expect.poll(() => offset(page, 'batch-balancer')).toBeGreaterThan(a);
  await expect(page.locator(dot('batch-balancer'))).toHaveCount(0, { timeout: 15_000 });
});

test('Punkte liegen auf dem Kantenpfad: Node verschieben, Pan, Zoom', async ({ page }) => {
  await open(page);
  await setRate(page, 'web-balancer', 3);
  await expect(page.locator(dot('web-balancer'))).toHaveCount(1);
  const same = () =>
    page.evaluate((sel) => {
      const el = document.querySelector(sel) as SVGPathElement | null;
      const edge = el?.parentElement?.querySelector('.flowit-edge-path') as SVGPathElement | null;
      if (!el || !edge) return 'fehlt';
      const a = el.getScreenCTM() as DOMMatrix;
      const b = edge.getScreenCTM() as DOMMatrix;
      const eq = ['a', 'd', 'e', 'f'].every(
        (k) => Math.abs((a as never)[k] - (b as never)[k]) < 0.01,
      );
      return eq && el.getAttribute('d') === edge.getAttribute('d') ? edge.getAttribute('d') : 'weg';
    }, dot('web-balancer'));
  const before = await same();
  expect(before).toMatch(/^M/);

  const box = await page.locator('.flowit-node[data-id="web"]').boundingBox();
  if (!box) throw new Error('kein Node');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y - 40, { steps: 5 });
  await expect.poll(same).toMatch(/^M/);
  expect(await same()).not.toBe(before);
  await page.mouse.up();

  await page.evaluate(() =>
    (window as unknown as W).flow.setViewport({ x: -40, y: 60, zoom: 1.7 }),
  );
  await expect.poll(same).toMatch(/^M/);
});

test('reduzierte Bewegung: kein Punkt, die Strichstaerke bleibt', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, { quiet: false });
  await page.waitForTimeout(1000);
  await expect(page.locator('.flowit-edge-traffic')).toHaveCount(0);
  expect(await pulse(page, 'web-balancer')).toBe(false);
  await expect(page.locator('.flowit-edge.flowit-has-width')).toHaveCount(8);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator(dot('web-balancer'))).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.flowit-edge-traffic')).toHaveCount(0);
});

test('verborgener Tab: die Schleife steht und laeuft danach weiter', async ({ page }) => {
  await open(page);
  await setRate(page, 'web-balancer', 1);
  await expect(page.locator(dot('web-balancer'))).toHaveCount(1);
  const hide = (v: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, v);
  const state = () =>
    page.locator(dot('web-balancer')).evaluate((e) => e.getAttribute('stroke-dashoffset'));
  await hide(true);
  const a = await state();
  await page.waitForTimeout(500);
  expect(await state()).toBe(a);
  await hide(false);
  await expect.poll(state).not.toBe(a);
});

test('Raten und Breiten aendern das Dokument nicht', async ({ page, consoleErrors }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const w = window as unknown as W;
    const before = JSON.stringify(w.flow.toJSON());
    let changes = 0;
    w.flow.on('changes', () => changes++);
    w.traffic.setRates({ 'web-balancer': 5, 'orders-database': 2 });
    w.width.setWidth('web-balancer', 9);
    w.traffic.pulse('batch-balancer');
    await new Promise((res) => setTimeout(res, 500));
    return { changes, same: JSON.stringify(w.flow.toJSON()) === before };
  });
  expect(r).toEqual({ changes: 0, same: true });
  expect(consoleErrors).toEqual([]);
});
