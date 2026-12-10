import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type P = { x: number; y: number };
type W = {
  flow: {
    getNodes(): { id: string; data: { title: string } }[];
    getEdges(): {
      id: string;
      source: string;
      sourceHandle: string;
      target: string;
      targetHandle: string;
    }[];
  };
};

const open = async (page: Page, query = '') => {
  await page.goto(`/examples/blueprint-comfort/${query}`);
  await page.waitForFunction(
    () => document.querySelectorAll('.flowit-node').length === 5 && !!(window as never as W).flow,
  );
  await page.waitForTimeout(300);
};

const handle = (page: Page, node: string, h: string): Promise<P> =>
  page.evaluate(
    ([n, hh]) => {
      const r = document
        .querySelector(`.flowit-node[data-id="${n}"] .flowit-handle[data-handle="${hh}"]`)
        ?.getBoundingClientRect() as DOMRect;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    [node, h],
  );

/** Freier Punkt der Flaeche: weder Node noch Bedienelement, mit Platz fuer das Menue nach rechts unten. */
const emptySpot = (page: Page): Promise<P> =>
  page.evaluate(() => {
    const root = document.querySelector('.flowit') as HTMLElement;
    const r = root.getBoundingClientRect();
    const free = (x: number, y: number) => {
      const e = document.elementFromPoint(x, y);
      return !!e && root.contains(e) && !e.closest('.flowit-node, .flowit-edge, .flowit-ui *');
    };
    for (let y = r.top + r.height * 0.55; y < r.bottom - 100; y += 20)
      for (let x = r.left + r.width * 0.2; x < r.right - 60; x += 20) {
        let ok = true;
        for (const [dx, dy] of [
          [0, 0],
          [40, 0],
          [0, 40],
          [40, 40],
          [-30, 0],
          [0, -30],
        ])
          ok = ok && free(x + (dx ?? 0), y + (dy ?? 0));
        if (ok) return { x, y };
      }
    throw new Error('kein freier Punkt');
  });

async function dragTo(page: Page, from: P, to: P) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

const menu = (page: Page) => page.locator('.flowit-palette');
const options = (page: Page) => menu(page).locator('[role=option]');
const titles = (page: Page) => options(page).locator('.flowit-palette-title').allTextContents();
const counts = (page: Page) =>
  page.evaluate(() => {
    const f = (window as never as W).flow;
    return { nodes: f.getNodes().length, edges: f.getEdges().length };
  });

test('Ziehen ins Leere oeffnet das Menue am Drop-Punkt, nur kompatible Eintraege, Suchfeld fokussiert', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const from = await handle(page, 'print', 'then');
  const to = await emptySpot(page);
  await dragTo(page, from, to);
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).locator('input')).toBeFocused();
  const m = (await menu(page).boundingBox()) as { x: number; y: number };
  expect(Math.abs(m.x - to.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(m.y - to.y)).toBeLessThanOrEqual(2);
  // Exec-Ausgang: nur Vorlagen mit Exec-Eingang
  const all = await titles(page);
  expect(all.sort()).toEqual(
    [
      'Ausgeben',
      'Datei lesen',
      'HTTP-Request',
      'LLM-Aufruf',
      'Sequenz',
      'Umleitung',
      'Verzweigung',
      'Verzögerung',
    ].sort(),
  );
  await expect(menu(page).locator('.dropdown-header').first()).toBeVisible();
  // Tippen filtert (Umlaute normalisiert)
  await menu(page).locator('input').fill('verzog');
  expect(await titles(page)).toEqual(['Verzögerung']);
  await menu(page).locator('input').fill('xyz');
  await expect(menu(page).locator('.flowit-palette-empty')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('Datenpin: Konvertierung wird markiert, Exec-Eintraege fehlen', async ({ page }) => {
  await open(page);
  // cmp.result (boolean) ist belegt, aber frei ziehbar; Ziel: Eingaenge, die boolean akzeptieren
  await dragTo(page, await handle(page, 'cmp', 'result'), await emptySpot(page));
  await expect(menu(page)).toBeVisible();
  const t = await titles(page);
  expect(t).toContain('Nicht'); // boolean direkt
  expect(t).toContain('Addieren'); // number akzeptiert boolean (Konvertierung)
  expect(t).toContain('Text verbinden'); // string akzeptiert boolean
  expect(t).toContain('Verzweigung'); // Pin „Bedingung“ (boolean), direkt
  expect(t).not.toContain('Sequenz'); // nur Exec-Pins
  await expect(menu(page).locator('.flowit-palette-note').first()).toBeVisible();
});

test('Enter legt Node und Edge an, Pin sitzt am Drop-Punkt, ein Undo entfernt beides', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const before = await counts(page);
  const from = await handle(page, 'print', 'then');
  const to = await emptySpot(page);
  await dragTo(page, from, to);
  await menu(page).locator('input').fill('sequenz');
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  const after = await counts(page);
  expect(after).toEqual({ nodes: before.nodes + 1, edges: before.edges + 1 });
  const info = await page.evaluate(() => {
    const f = (window as never as W).flow;
    const e = f.getEdges().at(-1);
    return { e, title: f.getNodes().find((n) => n.id === e?.target)?.data.title };
  });
  expect(info.title).toBe('Sequenz');
  expect(info.e?.source).toBe('print');
  expect(info.e?.sourceHandle).toBe('then');
  expect(info.e?.targetHandle).toBe('exec');
  await page.waitForTimeout(200); // Messung abwarten
  const pin = await handle(page, info.e?.target as string, 'exec');
  expect(Math.abs(pin.x - to.x)).toBeLessThanOrEqual(4);
  expect(Math.abs(pin.y - to.y)).toBeLessThanOrEqual(4);
  await expect(page.locator('.flowit-live')).toContainText('Sequenz');
  // Fokus zurueck auf der Flaeche, Undo ueber die Tastatur
  await page.locator('.flowit').focus();
  await page.keyboard.press('Control+z');
  expect(await counts(page)).toEqual(before);
  expect(consoleErrors).toEqual([]);
});

test('Ausgangs-Pin des neuen Nodes sitzt am Drop-Punkt (Ziehen von einem Eingang)', async ({
  page,
}) => {
  await open(page);
  const to = await emptySpot(page);
  await dragTo(page, await handle(page, 'cmp', 'a'), to);
  await menu(page).locator('input').fill('addieren');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const e = await page.evaluate(() => (window as never as W).flow.getEdges().at(-1));
  expect(e?.target).toBe('cmp');
  expect(e?.targetHandle).toBe('a');
  const pin = await handle(page, e?.source as string, 'result');
  expect(Math.abs(pin.x - to.x)).toBeLessThanOrEqual(4);
  expect(Math.abs(pin.y - to.y)).toBeLessThanOrEqual(4);
});

test('Pfeiltasten bewegen die Markierung, Enter waehlt die markierte', async ({ page }) => {
  await open(page);
  await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
  const sel = menu(page).locator('[aria-selected=true]');
  const first = await sel.locator('.flowit-palette-title').textContent();
  await page.keyboard.press('ArrowDown');
  const second = await sel.locator('.flowit-palette-title').textContent();
  expect(second).not.toBe(first);
  await page.keyboard.press('ArrowUp');
  expect(await sel.locator('.flowit-palette-title').textContent()).toBe(first);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const title = await page.evaluate(() => {
    const f = (window as never as W).flow;
    const e = f.getEdges().at(-1);
    return f.getNodes().find((n) => n.id === e?.target)?.data.title;
  });
  expect(title).toBe(second);
});

test('Escape legt nichts an, Klick ausserhalb schliesst', async ({ page }) => {
  await open(page);
  const before = await counts(page);
  await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  expect(await counts(page)).toEqual(before);
  await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
  await expect(menu(page)).toBeVisible();
  const box = (await page.locator('.flowit').boundingBox()) as { x: number; y: number };
  await page.mouse.click(box.x + 8, box.y + 8);
  await expect(menu(page)).toHaveCount(0);
  expect(await counts(page)).toEqual(before);
});

test('Loslassen auf einem Node oeffnet kein Menue', async ({ page }) => {
  await open(page);
  const n = await page.locator('.flowit-node[data-id="length"] .flowit-bp-title').boundingBox();
  await dragTo(page, await handle(page, 'print', 'then'), {
    x: (n?.x ?? 0) + 5,
    y: (n?.y ?? 0) + 5,
  });
  await expect(menu(page)).toHaveCount(0);
});

test('Leertaste auf der Flaeche oeffnet ungefiltert, in einem Inline-Feld nicht', async ({
  page,
}) => {
  await open(page);
  const spot = await emptySpot(page);
  await page.mouse.move(spot.x, spot.y);
  await page.locator('.flowit').focus();
  await page.keyboard.press(' ');
  await expect(menu(page)).toBeVisible();
  const total = await page.evaluate(
    () => (window as never as { palette: unknown[] }).palette.length,
  );
  expect((await titles(page)).length).toBe(total);
  const m = (await menu(page).boundingBox()) as { x: number; y: number };
  expect(Math.abs(m.x - spot.x)).toBeLessThanOrEqual(2);
  // Node ohne Verbindung anlegen: Ecke am Zeiger
  await menu(page).locator('input').fill('warten');
  await page.keyboard.press('Enter');
  const n = await page.evaluate(() => (window as never as W).flow.getNodes().length);
  expect(n).toBe(6);
  expect((await counts(page)).edges).toBe(5);
  // Inline-Feld: Leertaste tippt nur
  const field = page.locator('.flowit-node[data-id="cmp"] input[type=number]');
  await field.focus();
  await page.keyboard.press(' ');
  await expect(menu(page)).toHaveCount(0);
});

test('Texte englisch mit ?lang=en', async ({ page }) => {
  await open(page, '?lang=en');
  await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
  await expect(menu(page).locator('input')).toHaveAttribute('placeholder', 'Search nodes…');
  expect(await titles(page)).toContain('Branch');
  await menu(page).locator('input').fill('zzz');
  await expect(menu(page).locator('.flowit-palette-empty')).toHaveText('No matching nodes');
  await menu(page).locator('input').fill('delay');
  await page.keyboard.press('Enter');
  await expect(page.locator('.flowit-live')).toHaveText(/Node “Delay” added and connected/);
});

test('Texte deutsch', async ({ page }) => {
  await open(page);
  await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
  await expect(menu(page).locator('input')).toHaveAttribute('placeholder', 'Nodes suchen…');
  await menu(page).locator('input').fill('zzz');
  await expect(menu(page).locator('.flowit-palette-empty')).toHaveText('Keine passenden Nodes');
  await menu(page).locator('input').fill('sequenz');
  await page.keyboard.press('Enter');
  await expect(page.locator('.flowit-live')).toHaveText(/Node „Sequenz“ angelegt und verbunden/);
});

// Doku-Screenshots (nur mit FLOWIT_DOC_SHOTS=1)
for (const theme of ['light', 'dark'] as const) {
  for (const tabler of [true, false]) {
    test(`Doku-Screenshot Palette ${theme}${tabler ? '' : ' ohne Tabler'}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
      await open(page, tabler ? '' : '?tabler=0');
      await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
      await expect(menu(page)).toBeVisible();
      await page.waitForTimeout(150);
      await docShot(
        page,
        `docs/screenshots/p27/palette-desktop-${theme}${tabler ? '' : '-no-tabler'}.png`,
      );
    });
  }
}

test('Doku-Screenshot Palette Handy', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await dragTo(page, await handle(page, 'print', 'then'), await emptySpot(page));
  await expect(menu(page)).toBeVisible();
  await menu(page).locator('input').fill('ver');
  await docShot(page, 'docs/screenshots/p27/palette-mobile-light.png');
});

test('Reroute ist Eintrag der Palette: Pin-Typ vom Quell-Pin, Mitte am Drop-Punkt, ein Undo', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  const before = await counts(page);
  const from = await handle(page, 'cmp', 'result'); // boolean
  const to = await emptySpot(page);
  await dragTo(page, from, to);
  await expect(menu(page)).toBeVisible();
  await menu(page).locator('input').fill('umleit');
  expect(await titles(page)).toEqual(['Umleitung']);
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  const after = await page.evaluate(() => {
    const f = (window as never as W).flow as unknown as {
      getNodes(): { id: string; type: string; data: { pins: { dataType: string }[] } }[];
      getEdges(): { source: string; target: string }[];
    };
    const rr = f.getNodes().find((n) => n.type === 'bp-reroute');
    return {
      nodes: f.getNodes().length,
      edges: f.getEdges().length,
      types: rr?.data.pins.map((p) => p.dataType),
      id: rr?.id,
      linked: f.getEdges().some((e) => e.source === 'cmp' && e.target === rr?.id),
    };
  });
  expect(after.nodes).toBe(before.nodes + 1);
  expect(after.edges).toBe(before.edges + 1);
  expect(after.types).toEqual(['boolean', 'boolean']);
  expect(after.linked).toBe(true);
  const box = (await page.locator(`.flowit-node[data-id="${after.id}"]`).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  expect(Math.abs(box.x + box.width / 2 - to.x)).toBeLessThanOrEqual(4);
  expect(Math.abs(box.y + box.height / 2 - to.y)).toBeLessThanOrEqual(4);
  await page.locator('.flowit').focus();
  await page.keyboard.press('Control+z');
  expect(await counts(page)).toEqual(before);
  expect(consoleErrors).toEqual([]);
});
