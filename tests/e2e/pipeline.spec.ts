import type { Page } from '@playwright/test';
import { docShot, expect, test } from './fixtures';

type P = { x: number; y: number };
type W = {
  flow: {
    getStatus(id: string): { status: string; message?: string; badge?: string };
    getNodes(): { id: string; type?: string }[];
    getEdges(): {
      id: string;
      source: string;
      sourceHandle: string;
      target: string;
      targetHandle: string;
    }[];
    setSelection(s: { nodes?: string[]; edges?: string[] }): void;
    toJSON(): { nodes: unknown[] };
  };
  runner: {
    state: string;
    outputs: Record<string, Record<string, unknown>>;
    outputsAt(path: string[]): Record<string, Record<string, unknown>>;
  };
  sf: { path(): string[]; enter(id: string): Promise<boolean> };
  hist: { undo(): boolean };
  docs: Record<string, { nodes: { id: string }[]; edges: { id: string }[] }>;
  lastSVG?: string;
};

// `out` und die Edge `x1` gibt es auf beiden Ebenen (P53: der Runner trennt sie ueber `path`).
const ROOT_NODES = ['start', 'source', 'filter', 'prep', 'aggr', 'out'];
const SUB_NODES = ['in', 'norm', 'enrich', 'out'];

const open = async (page: Page, theme = 'light', query = '?fast') => {
  await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
  await page.goto(`/examples/pipeline/${query}`);
  await page.waitForFunction(() => document.querySelectorAll('#canvas .flowit-node').length === 6);
  // Routing rechnet im Leerlauf: warten, bis alle Kanten einen Pfad haben.
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#canvas .flowit-edge-path')].every((p) => p.getAttribute('d')),
  );
};
const node = (page: Page, id: string) => page.locator(`#canvas .flowit-node[data-id="${id}"]`);
const edge = (page: Page, id: string) => page.locator(`#canvas .flowit-edge[data-id="${id}"]`);
const status = (page: Page, id: string) => node(page, id);

for (const theme of ['light', 'dark'] as const) {
  test(`Lauf bis zum Ende: Status, laufende Kanten, Ergebnis (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme, '');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    // Kanten orthogonal (routing): nur waagrechte und senkrechte Segmente
    const d = await edge(page, 'd3').locator('.flowit-edge-path').getAttribute('d');
    expect(d).toMatch(/^M[^C]*$/);
    await page.click('#run');
    await expect(page.locator('#state')).toHaveText('running');
    await expect(page.locator('#canvas .flowit')).toHaveAttribute('aria-readonly', 'true');
    await expect(status(page, 'source')).toHaveAttribute('data-flowit-status', 'running');
    await expect(edge(page, 'x1')).toHaveClass(/is-status-done/);
    await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'running', {
      timeout: 10_000,
    });
    await docShot(page, `docs/screenshots/p44/pipeline-${theme}-desktop.png`);
    await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 15_000 });
    await expect(page.locator('#state')).toHaveText('idle');
    for (const id of ROOT_NODES)
      await expect(status(page, id)).toHaveAttribute('data-flowit-status', 'done');
    await expect(status(page, 'prep').locator('.flowit-status-badge')).toHaveText('5 Zeilen');
    await expect(status(page, 'out').locator('.flowit-status-badge')).toHaveText('566,49 €');
    await expect(edge(page, 'x5')).toHaveClass(/is-status-done/);
    await expect(page.locator('#totals-body tr')).toHaveCount(4);
    await expect(page.locator('#totals-body')).toContainText('Nord');
    await expect(page.locator('#canvas .flowit')).toHaveAttribute('aria-readonly', 'false');
    expect(consoleErrors).toEqual([]);
  });
}

test('Fehler-Schalter: error am Node, nachgelagert skipped', async ({ page, consoleErrors }) => {
  await open(page);
  await page.check('#fail');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('Fehler: failed: aggr', { timeout: 10_000 });
  await expect(status(page, 'aggr')).toHaveAttribute('data-flowit-status', 'error');
  await expect(status(page, 'aggr').locator('.flowit-status-msg')).toContainText(
    'Region ohne Zuordnung',
  );
  await expect(status(page, 'out')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'done');
  await expect(edge(page, 'x5')).not.toHaveClass(/is-status-done/);
  await docShot(page, 'docs/screenshots/p44/pipeline-error-light-desktop.png');
  expect(consoleErrors).toEqual([]);
});

test('Fehler im Unter-Flow: Subflow-Node error, Rest skipped, Status im Unter-Flow', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.check('#fail-sub');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('Fehler: failed: prep', { timeout: 10_000 });
  await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'error');
  await expect(status(page, 'prep').locator('.flowit-status-msg')).toContainText('subflow: enrich');
  for (const id of ['aggr', 'out'])
    await expect(status(page, id)).toHaveAttribute('data-flowit-status', 'skipped');
  // Im Unter-Flow: Status der inneren Ebene (path ["prep"])
  await node(page, 'prep').dblclick();
  await expect(node(page, 'enrich')).toBeVisible();
  await expect(status(page, 'enrich')).toHaveAttribute('data-flowit-status', 'error');
  await expect(status(page, 'enrich').locator('.flowit-status-msg')).toContainText(
    'Steuersatz fehlt',
  );
  await expect(status(page, 'out')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(status(page, 'norm')).toHaveAttribute('data-flowit-status', 'done');
  await expect(page.locator('#run')).toBeDisabled();
  // Zurück (Alt+Pfeil hoch): Status des Hauptablaufs kommt wieder
  await page.keyboard.press('Alt+ArrowUp');
  await expect(page.locator('#canvas .flowit-node')).toHaveCount(6);
  await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'error');
  await expect(status(page, 'out')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(page.locator('#run')).toBeEnabled();
  expect(consoleErrors).toEqual([]);
});

test('Einzelschritt: ein Node je Klick, Ausführen läuft frei weiter', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.click('#step');
  await expect(status(page, 'start')).toHaveAttribute('data-flowit-status', 'done');
  await expect(page.locator('#state')).toHaveText('paused');
  await expect(status(page, 'source')).toHaveAttribute('data-flowit-status', 'queued');
  await page.click('#step');
  await expect(status(page, 'source')).toHaveAttribute('data-flowit-status', 'done');
  await expect(page.locator('#state')).toHaveText('paused');
  await expect(status(page, 'filter')).toHaveAttribute('data-flowit-status', 'queued');
  await expect(status(page, 'prep')).not.toHaveAttribute('data-flowit-status', 'done');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 10_000 });
  expect(consoleErrors).toEqual([]);
});

test('Stopp bricht auch im Unter-Flow ab', async ({ page, consoleErrors }) => {
  await open(page, 'dark', '');
  await page.click('#run');
  await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'running', {
    timeout: 10_000,
  });
  await page.click('#stop');
  await expect(page.locator('#result')).toHaveText('Fehler: stopped');
  await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(status(page, 'out')).toHaveAttribute('data-flowit-status', 'skipped');
  await expect(page.locator('#state')).toHaveText('idle');
  expect(consoleErrors).toEqual([]);
});

test('Unter-Flow öffnen, ändern, zurück über den Breadcrumb; Änderung wirkt im nächsten Lauf', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await node(page, 'prep').dblclick();
  await expect(page.locator('#canvas .flowit-node')).toHaveCount(4);
  for (const id of SUB_NODES) await expect(node(page, id)).toBeVisible();
  const crumb = page.locator('#canvas nav.flowit-subflow-nav, #canvas nav[aria-label]').first();
  await expect(crumb).toContainText('Datenpipeline');
  await expect(crumb).toContainText('Aufbereiten');
  await expect(page.locator('#path')).toHaveText('prepare');
  await expect(page.locator('#run')).toBeDisabled();
  await docShot(page, 'docs/screenshots/p44/pipeline-subflow-light-desktop.png');
  // Anreichern entfernen und Normalisieren direkt an den Ausgang hängen: Lauf liefert dann kein Netto.
  await page.evaluate(() => {
    const f = (window as unknown as { flow: any }).flow;
    f.removeEdges(['s5']);
    f.addEdges([
      { id: 's6', source: 'norm', sourceHandle: 'out', target: 'out', targetHandle: 'out' },
    ]);
  });
  await crumb.getByRole('button', { name: 'Datenpipeline' }).click();
  await expect(page.locator('#canvas .flowit-node')).toHaveCount(6);
  await expect(page.locator('#path')).toHaveText('Hauptablauf');
  await expect(page.locator('#run')).toBeEnabled();
  // gespeichert (save beim Verlassen): s5 ersetzt durch s6
  const saved = await page.evaluate(() =>
    (window as unknown as W).docs.prepare?.edges.map((x) => x.id),
  );
  expect(saved).toContain('s6');
  expect(saved).not.toContain('s5');
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 10_000 });
  await expect(page.locator('#totals-body')).toContainText('0,00 €');
  expect(consoleErrors).toEqual([]);
});

const center = (page: Page, sel: string): Promise<P> =>
  page.evaluate((s) => {
    const r = document.querySelector(s)?.getBoundingClientRect() as DOMRect;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);

test('Kante umhängen: Quell-Ende auf einen anderen Pin, Undo', async ({ page, consoleErrors }) => {
  await open(page);
  // Quell-Ende von d3 (Aufbereiten.out → Aggregieren.rows) auf Filtern.rows: Aufbereiten wird übersprungen.
  await page.evaluate(() => (window as unknown as W).flow.setSelection({ edges: ['d3'] }));
  await expect(page.locator('.flowit-reconnect')).toBeVisible();
  const from = await center(
    page,
    '.flowit-reconnect-grip[data-end="source"] .flowit-reconnect-dot',
  );
  const to = await center(
    page,
    '#canvas .flowit-node[data-id="filter"] .flowit-handle[data-handle="rows"][data-kind="source"]',
  );
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  const d2 = () =>
    page.evaluate(() => {
      const e = (window as unknown as W).flow.getEdges().find((x) => x.id === 'd3');
      return e ? `${e.source}.${e.sourceHandle}>${e.target}.${e.targetHandle}` : null;
    });
  await expect.poll(d2).toBe('filter.rows>aggr.rows');
  await expect(page.locator('#undo')).toBeEnabled();
  await page.click('#undo');
  await expect.poll(d2).toBe('prep.out>aggr.rows');
  expect(consoleErrors).toEqual([]);
});

test('Export: SVG ohne foreignObject mit allen Nodes, auch nach einem Lauf mit Status', async ({
  page,
  consoleErrors,
}) => {
  await open(page);
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 10_000 });
  await page.click('#svg');
  await expect(page.locator('#export-card')).toBeVisible();
  const r = await page.evaluate(() => {
    const text = (window as unknown as W).lastSVG as string;
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    return {
      error: doc.querySelector('parsererror')?.textContent ?? null,
      foreign: doc.querySelectorAll('foreignObject').length,
      nodes: [...doc.querySelectorAll('[data-node]')]
        .map((g) => g.getAttribute('data-node'))
        .sort(),
      edges: doc.querySelectorAll('[data-edge]').length,
      texts: [...doc.querySelectorAll('text')].map((t) => t.textContent),
    };
  });
  expect(r.error).toBeNull();
  expect(r.foreign).toBe(0);
  expect(r.nodes).toEqual([...ROOT_NODES].sort());
  expect(r.edges).toBe(10);
  expect(r.texts).toEqual(expect.arrayContaining(['Quelle', 'Aufbereiten', 'Ausgabe']));
  await page.click('#png');
  await expect(page.locator('#export-info')).toContainText('PNG');
  expect(consoleErrors).toEqual([]);
});

test('Routing umschalten: Kanten zeichnen neu', async ({ page, consoleErrors }) => {
  await open(page);
  const d = () => edge(page, 'd3').locator('.flowit-edge-path').getAttribute('d');
  const before = await d();
  await page.uncheck('#routing');
  await expect.poll(d).not.toBe(before);
  await page.check('#routing');
  await expect.poll(d).toBe(before);
  expect(consoleErrors).toEqual([]);
});

test('Handy-Viewport: Demo bedienbar, Lauf mit Ergebnis', async ({ page, consoleErrors }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.locator('#canvas')).toBeVisible();
  const box = await page.locator('#canvas').boundingBox();
  expect(box?.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.click('#run');
  await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 10_000 });
  await docShot(page, 'docs/screenshots/p44/pipeline-light-mobile.png');
  expect(consoleErrors).toEqual([]);
});

test('Unter-Flow während des Laufs öffnen: Status der inneren Ebene live, zurück mit Endstand', async ({
  page,
  consoleErrors,
}) => {
  await open(page, 'light', '');
  await page.click('#run');
  await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'running', {
    timeout: 10_000,
  });
  await page.evaluate(() => (window as unknown as W).sf.enter('prepare'));
  await expect(node(page, 'enrich')).toHaveAttribute('data-flowit-status', 'running');
  await expect(node(page, 'norm')).toHaveAttribute('data-flowit-status', 'done');
  await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 15_000 });
  await expect(node(page, 'out')).toHaveAttribute('data-flowit-status', 'done');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(page.locator('#canvas .flowit-node')).toHaveCount(6);
  for (const id of ROOT_NODES)
    await expect(status(page, id)).toHaveAttribute('data-flowit-status', 'done');
  expect(consoleErrors).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Ebenen (P53): gleiche IDs innen färben die Wurzel nicht, outputs nur Wurzel (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme, '');
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 15_000 });
    await expect(status(page, 'out').locator('.flowit-status-badge')).toHaveText('566,49 €');
    const keys = await page.evaluate(() => {
      const r = (window as unknown as W).runner;
      return {
        root: Object.keys(r.outputs).sort(),
        inner: Object.keys(r.outputsAt(['prep'])).sort(),
      };
    });
    expect(keys.root).toEqual(['aggr', 'filter', 'out', 'prep', 'source']);
    expect(keys.inner).toEqual(['enrich', 'in', 'norm']);
    // Reinklicken: Status der inneren Ebene, Badge aus deren Ausgaben
    await node(page, 'prep').dblclick();
    await expect(page.locator('#canvas .flowit-node')).toHaveCount(4);
    for (const id of SUB_NODES)
      await expect(status(page, id)).toHaveAttribute('data-flowit-status', 'done');
    await expect(status(page, 'enrich').locator('.flowit-status-badge')).toHaveText('5 Zeilen');
    await expect(status(page, 'out').locator('.flowit-status-badge')).toHaveCount(0);
    await expect(edge(page, 'x1')).toHaveClass(/is-status-done/);
    await docShot(page, `docs/screenshots/p53/pipeline-subflow-status-${theme}-desktop.png`);
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page.locator('#canvas .flowit-node')).toHaveCount(6);
    await expect(status(page, 'out').locator('.flowit-status-badge')).toHaveText('566,49 €');
    expect(consoleErrors).toEqual([]);
  });

  test(`Einzelschritt über Ebenen: im Unter-Flow weiterschalten, hängt nicht (${theme})`, async ({
    page,
    consoleErrors,
  }) => {
    await open(page, theme);
    const state = page.locator('#state');
    // Schritte bis der Subflow-Node läuft und innen der Eingang wartet: Lauf ist paused, nicht running.
    for (let i = 0; i < 8; i++) {
      await page.click('#step');
      await expect(state).toHaveText('paused', { timeout: 5_000 });
      if ((await status(page, 'prep').getAttribute('data-flowit-status')) === 'running') break;
    }
    await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'running');
    await expect(state).toHaveText('paused');
    await node(page, 'prep').dblclick();
    await expect(page.locator('#canvas .flowit-node')).toHaveCount(4);
    await expect(status(page, 'in')).toHaveAttribute('data-flowit-status', 'queued');
    await expect(page.locator('#step')).toBeEnabled();
    // Innen: Eingang, Normalisieren, Anreichern, Ausgang je ein Schritt
    for (const id of ['in', 'norm', 'enrich', 'out']) {
      await page.click('#step');
      await expect(status(page, id)).toHaveAttribute('data-flowit-status', 'done', {
        timeout: 5_000,
      });
      await expect(state).toHaveText('paused');
    }
    await expect(status(page, 'out')).toHaveAttribute('data-flowit-status', 'done');
    await expect(edge(page, 'x1')).toHaveClass(/is-status-done/);
    // Zurück über den Breadcrumb (der Fokus liegt auf dem Knopf, nicht im Editor)
    await page
      .locator('#canvas nav[aria-label]')
      .getByRole('button', { name: 'Datenpipeline' })
      .click();
    await expect(page.locator('#canvas .flowit-node')).toHaveCount(6);
    await expect(status(page, 'prep')).toHaveAttribute('data-flowit-status', 'done');
    await expect(status(page, 'aggr')).toHaveAttribute('data-flowit-status', 'queued');
    // Gleiche IDs: inneres `out` (done) und innere Edge `x1` färben die Wurzel nicht
    await expect(status(page, 'out')).not.toHaveAttribute('data-flowit-status', /./);
    await expect(edge(page, 'x1')).toHaveClass(/is-status-done/);
    await expect(edge(page, 'x5')).not.toHaveClass(/is-status-/);
    await expect(state).toHaveText('paused');
    await page.click('#run');
    await expect(page.locator('#result')).toHaveText('566,49 €', { timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });
}
