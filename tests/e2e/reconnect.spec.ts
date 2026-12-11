import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** Reconnect (P39, FL-62): Griffe an der ausgewaehlten Edge, Ziehen, Tastatur, Touch, Culling, Blueprint. */

type P = { x: number; y: number };
type E = {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  data?: unknown;
};
type W = {
  flow: {
    getEdges(): E[];
    getEdge(id: string): E | undefined;
    getNodes(): { id: string }[];
    setSelection(s: { edges?: string[]; nodes?: string[] }): void;
    setViewport(v: { x: number; y: number; zoom: number }): void;
    addNodes(n: unknown): void;
    on(n: string, cb: (p: never) => void): void;
  };
  hist: { undo(): boolean };
  ev: { name: string; p: { result?: string; changes?: { type: string }[] } }[];
};

const open = async (page: Page, query = '') => {
  await page.goto(`/examples/reconnect/${query}`);
  await page.waitForFunction(
    () => document.querySelectorAll('.flowit-node').length >= 6 && !!(window as never as W).flow,
  );
  await page.waitForTimeout(100);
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

const grip = (page: Page, end: 'source' | 'target'): Promise<P> =>
  page.evaluate((e) => {
    const r = document
      .querySelector(`.flowit-reconnect-grip[data-end="${e}"] .flowit-reconnect-dot`)
      ?.getBoundingClientRect() as DOMRect;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, end);

const select = (page: Page, id: string) =>
  page.evaluate((i) => (window as never as W).flow.setSelection({ edges: [i] }), id);

const edges = (page: Page) =>
  page.evaluate(() =>
    (window as never as W).flow
      .getEdges()
      .map((e) => `${e.id}:${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}`)
      .sort(),
  );

/** Namen der Events seit dem Laden (Demo sammelt sie in `window.ev`), `reconnectend` mit Ergebnis. */
const events = (page: Page) =>
  page.evaluate(() =>
    (window as never as W).ev.map((e) =>
      e.name === 'reconnectend'
        ? `reconnectend:${e.p.result}`
        : e.name === 'changes'
          ? `changes:${(e.p.changes ?? []).map((c) => c.type).join('+')}`
          : e.name,
    ),
  );

async function drag(page: Page, from: P, to: P, hold = false) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  if (!hold) await page.mouse.up();
}

/** Endpunkt des sichtbaren Edge-Pfads in Bildschirmkoordinaten. */
const pathEnd = (page: Page, id: string, at: 'start' | 'end') =>
  page.evaluate(
    ([i, a]) => {
      const p = document.querySelector<SVGPathElement>(
        `.flowit-edge[data-id="${i}"] .flowit-edge-path`,
      ) as SVGPathElement;
      const pt = p.getPointAtLength(a === 'end' ? p.getTotalLength() : 0);
      const m = p.getScreenCTM() as DOMMatrix;
      return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f };
    },
    [id, at],
  );

const near = (a: P, b: P, d = 2) => Math.hypot(a.x - b.x, a.y - b.y) <= d;

for (const theme of ['light', 'dark'] as const) {
  test(`Ziel-Ende umhaengen: ein ChangeSet, ID und Daten bleiben, Pfad endet am neuen Handle (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page);
    if (theme === 'dark')
      await page.evaluate(() => document.documentElement.setAttribute('data-bs-theme', 'dark'));
    // Klick auf die Edge waehlt sie aus: Griffe an beiden Enden.
    await page.locator('.flowit-edge[data-id="e1"] .flowit-edge-hit').click();
    await expect(page.locator('.flowit-reconnect')).toBeVisible();
    expect(near(await grip(page, 'source'), await handle(page, 'src', 'out'))).toBe(true);
    expect(near(await grip(page, 'target'), await handle(page, 'a', 'in'))).toBe(true);
    // Griff-Punkt nutzt die Tokens: Fuellung wie der Node-Hintergrund des Themes, Rand in Akzentfarbe.
    const colors = await page.evaluate(() => {
      const dot = document.querySelector(
        '.flowit-reconnect-grip[data-end="target"] .flowit-reconnect-dot',
      ) as Element;
      const node = document.querySelector('.flowit-node') as Element;
      return { fill: getComputedStyle(dot).fill, bg: getComputedStyle(node).backgroundColor };
    });
    expect(colors.fill).toBe(colors.bg);

    const to = await handle(page, 'b', 'in');
    await drag(page, await grip(page, 'target'), to, true);
    await expect(page.locator('.flowit-connection-line')).toBeVisible();
    await expect(page.locator('.flowit-edge[data-id="e1"]')).toHaveClass(/is-reconnecting/);
    await expect(page.locator('.flowit-reconnect')).toBeHidden();
    await expect(
      page.locator('.flowit-node[data-id="b"] .flowit-handle[data-handle="in"]'),
    ).toHaveClass(/is-valid/);
    await page.mouse.up();

    expect(await edges(page)).toEqual([
      'e1:src.out>b.in',
      'e2:src2.out>b.in',
      'fix:src2.out>log.in',
    ]);
    expect(await events(page)).toEqual([
      'reconnectstart',
      'reconnect',
      'changes:edge.update',
      'reconnectend:reconnected',
    ]);
    expect(await page.evaluate(() => (window as never as W).flow.getEdge('e1')?.data)).toEqual({
      note: 'bleibt',
    });
    await expect(page.locator('.flowit-connection-line')).toBeHidden();
    await expect(page.locator('.is-reconnecting, .is-valid, .is-invalid')).toHaveCount(0);
    // Auswahl bleibt, Griffe sitzen am neuen Ende; der Pfad endet am neuen Handle.
    await expect(page.locator('.flowit-reconnect')).toBeVisible();
    expect(near(await grip(page, 'target'), to)).toBe(true);
    expect(near(await pathEnd(page, 'e1', 'end'), to)).toBe(true);
    await expect(page.locator('#result')).toHaveText('reconnected (e1, target)');
    // Undo in einem Schritt
    await page.evaluate(() => (window as never as W).hist.undo());
    expect((await edges(page))[0]).toBe('e1:src.out>a.in');
    expect(consoleErrors).toEqual([]);
  });
}

test('Quell-Ende umhaengen', async ({ page }) => {
  await open(page);
  await select(page, 'e2');
  await drag(page, await grip(page, 'source'), await handle(page, 'src', 'out'));
  expect(await edges(page)).toContain('e2:src.out>b.in');
  expect(near(await pathEnd(page, 'e2', 'start'), await handle(page, 'src', 'out'))).toBe(true);
});

for (const gap of [20, 10, 4]) {
  test(`Kurze Edge (${gap} px): beide Enden greifbar, Trefferkreise ueberlappen nicht`, async ({
    page,
  }) => {
    await open(page);
    // Ziel B so verschieben, dass sein Eingang `gap` px rechts vom Ausgang von Quelle 2 liegt (Zoom 1).
    const from = await handle(page, 'src2', 'out');
    const to = await handle(page, 'b', 'in');
    await page.evaluate(
      ([dx, dy]) => {
        const f = (window as never as W).flow as never as {
          getNode(id: string): { position: P };
          updateNode(id: string, p: object): void;
        };
        const p = f.getNode('b').position;
        f.updateNode('b', { position: { x: p.x + dx, y: p.y + dy } });
      },
      [from.x + gap - to.x, from.y - to.y] as const,
    );
    await select(page, 'e2');
    await page.waitForTimeout(50);
    const s = await grip(page, 'source');
    const t = await grip(page, 'target');
    expect(Math.hypot(s.x - t.x, s.y - t.y)).toBeCloseTo(gap, 0);
    const radii = await page.$$eval('.flowit-reconnect-hit', (l) =>
      l.map((c) => c.getAttribute('r')),
    );
    expect(radii).toEqual([String(Math.max(5, gap / 2)), String(Math.max(5, gap / 2))]);
    for (const [at, end] of [
      [s, 'source'],
      [t, 'target'],
    ] as const) {
      await page.evaluate(() => {
        (window as never as W).ev.length = 0;
      });
      // etwas aussen am Griff anfassen (vom anderen Griff weg) und ins Leere ziehen
      const out = { x: at.x + (end === 'source' ? -2 : 2), y: at.y };
      await drag(page, out, { x: out.x, y: out.y + 80 });
      const start = await page.evaluate(
        () =>
          (window as never as W).ev.find((e) => e.name === 'reconnectstart')?.p as {
            end?: string;
          },
      );
      expect(start?.end).toBe(end);
      expect(await edges(page)).toContain('e2:src2.out>b.in');
    }
  });
}

test('Ungueltiges Ziel: connectreject, Edge unveraendert', async ({ page }) => {
  await open(page);
  await select(page, 'e1');
  const before = await edges(page);
  // „Gesperrt“ ist nicht verbindbar
  await drag(page, await grip(page, 'target'), await handle(page, 'lock', 'in'), true);
  await expect(
    page.locator('.flowit-node[data-id="lock"] .flowit-handle[data-handle="in"]'),
  ).toHaveClass(/is-invalid/);
  await expect(page.locator('.flowit-connection-line.is-invalid')).toBeVisible();
  await page.mouse.up();
  // „Quelle“ darf nicht zum „Logger“ (isValidConnection)
  await drag(page, await grip(page, 'target'), await handle(page, 'log', 'in'));
  expect(await edges(page)).toEqual(before);
  expect(await events(page)).toEqual([
    'reconnectstart',
    'connectreject',
    'reconnectend:cancelled',
    'reconnectstart',
    'connectreject',
    'reconnectend:cancelled',
  ]);
});

test('replaceOnMax: belegtes Ziel ersetzt die alte Edge im selben ChangeSet, Undo stellt beide her', async ({
  page,
}) => {
  await open(page);
  await select(page, 'e2');
  await drag(page, await grip(page, 'target'), await handle(page, 'a', 'in'));
  expect(await edges(page)).toEqual(['e2:src2.out>a.in', 'fix:src2.out>log.in']);
  expect(await events(page)).toContain('changes:edge.remove+edge.update');
  await page.evaluate(() => (window as never as W).hist.undo());
  expect(await edges(page)).toEqual(['e1:src.out>a.in', 'e2:src2.out>b.in', 'fix:src2.out>log.in']);
});

test('reconnectable: false zeigt keine Griffe', async ({ page }) => {
  await open(page);
  await select(page, 'fix');
  await expect(page.locator('.flowit-reconnect')).toBeHidden();
  await select(page, 'e1');
  await expect(page.locator('.flowit-reconnect')).toBeVisible();
});

test('Loslassen im Leeren: cancel laesst die Edge, Klick auf den Griff behaelt die Auswahl', async ({
  page,
}) => {
  await open(page);
  await select(page, 'e1');
  await page.evaluate(() => {
    const w = window as never as W & { sel: number };
    w.sel = 0;
    w.flow.on('selectionchange', () => w.sel++);
  });
  const g = await grip(page, 'target');
  await page.mouse.click(g.x, g.y);
  await expect(page.locator('.flowit-reconnect')).toBeVisible();
  // Kein Leeren und Neuwaehlen: der Klick auf den Griff aendert die Auswahl nicht.
  expect(await page.evaluate(() => (window as never as { sel: number }).sel)).toBe(0);
  await drag(page, g, { x: g.x + 40, y: g.y + 260 });
  expect(await edges(page)).toContain('e1:src.out>a.in');
  expect((await events(page)).at(-1)).toBe('reconnectend:cancelled');
});

test('Loslassen im Leeren mit reconnectToEmpty delete loescht die Edge', async ({ page }) => {
  await open(page, '?empty=delete');
  await select(page, 'e1');
  const g = await grip(page, 'target');
  await drag(page, g, { x: g.x + 40, y: g.y + 260 });
  expect(await edges(page)).toEqual(['e2:src2.out>b.in', 'fix:src2.out>log.in']);
  expect((await events(page)).slice(-2)).toEqual(['changes:edge.remove', 'reconnectend:deleted']);
  await page.evaluate(() => (window as never as W).hist.undo());
  expect(await edges(page)).toContain('e1:src.out>a.in');
});

test('Escape bricht das Ziehen ab', async ({ page }) => {
  await open(page);
  await select(page, 'e1');
  await drag(page, await grip(page, 'target'), await handle(page, 'b', 'in'), true);
  await page.keyboard.press('Escape');
  await expect(page.locator('.flowit-connection-line')).toBeHidden();
  await page.mouse.up();
  expect(await edges(page)).toContain('e1:src.out>a.in');
  expect((await events(page)).at(-1)).toBe('reconnectend:cancelled');
  // Escape gehoerte dem Reconnect, die Auswahl bleibt
  await expect(page.locator('.flowit-reconnect')).toBeVisible();
});

test('Culling: Ziel war ausserhalb des Bilds, nach dem Pan umhaengen', async ({ page }) => {
  await open(page);
  await expect(page.locator('.flowit-node[data-id="far"]')).toHaveCount(0);
  await select(page, 'e2');
  await page.evaluate(() => (window as never as W).flow.setViewport({ x: 20, y: 40, zoom: 0.5 }));
  await expect(page.locator('.flowit-node[data-id="far"]')).toBeVisible();
  await page.waitForTimeout(100);
  const to = await handle(page, 'far', 'in');
  await drag(page, await grip(page, 'target'), to);
  expect(await edges(page)).toContain('e2:src2.out>far.in');
  expect(near(await pathEnd(page, 'e2', 'end'), to)).toBe(true);
  // Wieder zurueck: die Edge bleibt umgehaengt, die Griffe folgen dem Viewport.
  await page.evaluate(() => (window as never as W).flow.setViewport({ x: 60, y: 40, zoom: 1 }));
  expect(near(await grip(page, 'source'), await handle(page, 'src2', 'out'))).toBe(true);
  expect(await edges(page)).toContain('e2:src2.out>far.in');
});

test('Tastatur: R greift das Ziel-Ende, Pfeil waehlt, Enter bestaetigt, Ansage in der Live-Region', async ({
  page,
}) => {
  await open(page);
  await page.locator('.flowit-edge[data-id="e1"] .flowit-edge-hit').click();
  await page.keyboard.press('r');
  await expect(page.locator('.flowit-connection-line')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.flowit-live')).toContainText('Ziel B, in');
  await expect(
    page.locator('.flowit-node[data-id="b"] .flowit-handle[data-handle="in"]'),
  ).toHaveClass(/is-valid/);
  await page.keyboard.press('Enter');
  expect(await edges(page)).toContain('e1:src.out>b.in');
  await expect(page.locator('.flowit-live')).toContainText('Quelle mit Ziel B');
  // Shift+R am Quell-Ende, Escape bricht ab
  await page.keyboard.press('Shift+R');
  await expect(page.locator('.flowit-connection-line')).toBeVisible();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await expect(page.locator('.flowit-connection-line')).toBeHidden();
  expect(await edges(page)).toContain('e1:src.out>b.in');
});

test('Tastatur: nie gemounteter Node ausserhalb des Bilds ist Kandidat, Umhaengen funktioniert', async ({
  page,
}) => {
  await open(page);
  // `far` lag nie im Bild: kein Element, keine gemessenen Handles.
  await expect(page.locator('.flowit-node[data-id="far"]')).toHaveCount(0);
  await page.locator('.flowit-edge[data-id="e1"] .flowit-edge-hit').click();
  await page.keyboard.press('r');
  await expect(page.locator('.flowit-connection-line')).toBeVisible();
  const live = page.locator('.flowit-live');
  const seen: string[] = [];
  for (let k = 0; k < 10 && !seen.at(-1)?.includes('Fern'); k++) {
    await page.keyboard.press('ArrowRight');
    seen.push((await live.textContent()) ?? '');
  }
  // Nach Abstand sortiert: der ferne Node kommt zuletzt.
  expect(seen.at(-1)).toContain('Fern, in');
  expect(seen.slice(0, -1).join('|')).not.toContain('Fern');
  // ensureVisible hat ihn gemountet; die Markierung folgt nach dem Mounten.
  await expect(page.locator('.flowit-node[data-id="far"]')).toBeVisible();
  await expect(
    page.locator('.flowit-node[data-id="far"] .flowit-handle[data-handle="in"]'),
  ).toHaveClass(/is-valid/);
  await page.keyboard.press('Enter');
  expect(await edges(page)).toContain('e1:src.out>far.in');
  await page.waitForTimeout(100);
  expect(near(await pathEnd(page, 'e1', 'end'), await handle(page, 'far', 'in'))).toBe(true);
});

test.describe('Touch', () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 1000 } });
  test('Griff per Touch ziehen', async ({ page }) => {
    await open(page);
    await select(page, 'e1');
    // Trefferflaeche: 8 px neben dem sichtbaren Punkt trifft noch.
    const g0 = await grip(page, 'target');
    const a = { x: g0.x - 8, y: g0.y + 8 };
    const b = await handle(page, 'b', 'in');
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p: P) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: p.x, y: p.y, id: 1 }],
      });
    await touch('touchStart', a);
    for (let i = 1; i <= 8; i++)
      await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 });
    await expect(page.locator('.flowit-connection-line')).toBeVisible();
    await touch('touchEnd', b);
    expect(await edges(page)).toContain('e1:src.out>b.in');
  });
});

test.describe('Blueprint', () => {
  const openBp = async (page: Page) => {
    await page.goto('/examples/blueprint-comfort/');
    await page.waitForFunction(
      () => document.querySelectorAll('.flowit-node').length === 5 && !!(window as never as W).flow,
    );
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const w = window as never as W & { ev: string[] };
      w.ev = [];
      for (const n of ['reconnectend', 'connectreject', 'changes'])
        w.flow.on(n, (p: never) =>
          w.ev.push(
            n === 'reconnectend'
              ? `${n}:${(p as { result: string }).result}`
              : n === 'changes'
                ? `changes:${(p as { changes: { type: string }[] }).changes.map((c) => c.type).join('+')}`
                : n,
          ),
        );
    });
  };
  const log = (page: Page) => page.evaluate(() => (window as never as { ev: string[] }).ev);
  const edge = (page: Page, id: string) =>
    page.evaluate((i) => {
      const e = (window as never as W).flow.getEdge(i);
      return e && `${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}`;
    }, id);

  test('Exec-Pin nur auf Exec-Pin, Daten-Pin auf passenden Typ', async ({ page }) => {
    await openBp(page);
    await select(page, 'e5'); // branch.true (exec) > print.exec
    await drag(page, await grip(page, 'target'), await handle(page, 'cmp', 'b'));
    expect(await edge(page, 'e5')).toBe('branch.true>print.exec');
    expect(await log(page)).toEqual(['connectreject', 'reconnectend:cancelled']);
    await select(page, 'e3'); // length.result (number) > cmp.a
    await drag(page, await grip(page, 'target'), await handle(page, 'cmp', 'b'));
    expect(await edge(page, 'e3')).toBe('length.result>cmp.b');
  });

  test('Reroute-Knoten als Ziel', async ({ page }) => {
    await openBp(page);
    await page.evaluate(() =>
      (window as never as W).flow.addNodes({
        id: 'rr',
        type: 'bp-reroute',
        position: { x: 420, y: 420 },
        data: {
          title: '',
          pins: [
            { id: 'in', kind: 'target', side: 'left', dataType: 'number' },
            { id: 'out', kind: 'source', side: 'right', dataType: 'number' },
          ],
        },
      }),
    );
    await expect(page.locator('.flowit-node[data-id="rr"]')).toBeVisible();
    await page.waitForTimeout(100);
    await select(page, 'e3');
    await drag(page, await grip(page, 'target'), await handle(page, 'rr', 'in'));
    expect(await edge(page, 'e3')).toBe('length.result>rr.in');
  });

  test('Loslassen im Leeren oeffnet die Palette, Auswahl haengt das Ende an den neuen Node', async ({
    page,
  }) => {
    await openBp(page);
    await select(page, 'e3');
    const g = await grip(page, 'target');
    const to = await page.evaluate(() => {
      const r = (document.querySelector('.flowit') as HTMLElement).getBoundingClientRect();
      return { x: r.left + r.width * 0.45, y: r.bottom - 160 };
    });
    await drag(page, g, to);
    const menu = page.locator('.flowit-palette');
    await expect(menu).toBeVisible();
    await expect(menu.locator('input')).toBeFocused();
    const titles = await menu.locator('.flowit-palette-title').allTextContents();
    expect(titles).toContain('Addieren');
    expect(titles).not.toContain('Sequenz');
    await menu.locator('input').fill('addieren');
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    const e3 = await edge(page, 'e3');
    expect(e3).toMatch(/^length\.result>.+\.a$/);
    expect(e3).not.toBe('length.result>cmp.a');
    expect(await log(page)).toEqual(['reconnectend:palette', 'changes:node.add+edge.update']);
  });
});
