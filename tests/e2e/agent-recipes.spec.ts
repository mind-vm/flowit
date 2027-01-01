import { docShot, expect, test } from './fixtures';

/** Die Rezepte aus skills/flowit/reference/recipes.md laufen als Seite ohne Konsolenfehler, jeder Graph ist sichtbar. */
test.describe('agent-recipes', () => {
  test('alle Rezepte bauen auf, ohne Konsolenfehler', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('.flowit')).toHaveCount(18);
    for (const id of [
      '#a-form',
      '#r-b',
      '#r-c',
      '#r-d',
      '#r-e',
      '#r-f',
      '#r-g',
      '#r-h',
      '#r-i',
      '#r-j',
      '#r-k',
      '#r-l',
      '#r-n',
      '#r-o',
      '#r-p',
      '#r-q',
      '#r-s',
    ]) {
      await expect(page.locator(`${id} .flowit-node`).first()).toBeVisible();
    }
    expect(consoleErrors).toEqual([]);
  });

  test('a: change schreibt das Formularfeld, Submit validiert', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#a-form .flowit-node')).toHaveCount(2);
    await page.evaluate(() => {
      const w = window as unknown as { recipes: { a: { flow: { addNodes(n: unknown): void } } } };
      w.recipes.a.flow.addNodes({
        id: 'c',
        type: 'default',
        position: { x: 120, y: 160 },
        data: { label: 'New' },
      });
    });
    await expect(page.locator('#a-state')).toHaveText('3 nodes, unsaved');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#a-state')).toHaveText('saved');
    expect(consoleErrors).toEqual([]);
  });

  test('b: Blueprint hat Pins und Edge', async ({ page }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-b .flowit-node')).toHaveCount(2);
    await expect(page.locator('#r-b .flowit-edge').first()).toBeAttached();
  });

  test('c: Builder-Graph wird angeordnet, Button ordnet neu an', async ({ page }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-c .flowit-node')).toHaveCount(4);
    await page.evaluate(() => {
      const w = window as unknown as {
        recipes: { c: { updateNode(id: string, p: unknown): void } };
      };
      w.recipes.c.updateNode('notify', { position: { x: 0, y: 0 } });
    });
    const before = await page.evaluate(
      () =>
        (
          window as unknown as {
            recipes: { c: { getNode(i: string): { position: { x: number } } } };
          }
        ).recipes.c.getNode('notify').position.x,
    );
    await page.locator('#c-layout').click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                recipes: { c: { getNode(i: string): { position: { x: number } } } };
              }
            ).recipes.c.getNode('notify').position.x,
        ),
      )
      .not.toBe(before);
  });

  test('d: Replay setzt Status, e: Eingabe landet in data, f: Plugin zeigt Zähler', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/examples/agent-recipes/');
    await page.getByRole('button', { name: 'Replay run' }).click();
    await expect(page.locator('#r-d [data-flowit-status="error"]')).toHaveCount(1);
    await expect(page.locator('#r-d [data-flowit-status="done"]')).toHaveCount(1);

    const input = page.locator('#r-e .flowit-node input').first();
    await input.fill('Write the spec');
    const title = await page.evaluate(
      () =>
        (
          window as unknown as {
            recipes: { e: { getNode(i: string): { data: { title: string } } } };
          }
        ).recipes.e.getNode('t1').data.title,
    );
    expect(title).toBe('Write the spec');
    await expect(input).toHaveValue('Write the spec');

    await expect(page.locator('#r-f .recipe-counter')).toHaveText('2 nodes');
    expect(consoleErrors).toEqual([]);
  });

  test('i: Download liefert eine PNG-Datei', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-i .flowit-node')).toHaveCount(2);
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PNG' }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe('flow.png');
    await expect(page.locator('#i-log')).toHaveText(/^flow\.png, \d+ bytes$/);
    expect(consoleErrors).toEqual([]);
  });

  test('j: Subflow oeffnen per Doppelklick, Breadcrumb fuehrt zurueck, save speichert', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/examples/agent-recipes/');
    const sub = page.locator('#r-j .flowit-node[data-id="chk"]');
    await expect(sub.locator('.flowit-handle[data-handle="in"]')).toBeAttached();
    await expect(page.locator('#r-j .flowit-edge-path[d]')).toHaveCount(1);
    await sub.locator('.flowit-bp-title').dblclick();
    await expect(page.locator('#j-log')).toHaveText('root / check');
    await expect(page.locator('#r-j .flowit-node[data-id="test"]')).toBeVisible();
    await page.locator('#r-j nav.flowit-subflows button').click();
    await expect(page.locator('#j-log')).toHaveText('root');
    const saved = await page.evaluate(() =>
      Object.keys((window as unknown as { recipes: { j: { docs: object } } }).recipes.j.docs),
    );
    expect(saved).toEqual(['check', 'root']);
    expect(consoleErrors).toEqual([]);
  });

  test('k: Runner fuehrt den Flow aus, Status und Ergebnis', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-k .flowit-node')).toHaveCount(3);
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.locator('#k-log')).toHaveText('sum = 8');
    await expect(page.locator('#r-k .flowit-node[data-id="sum"]')).toHaveAttribute(
      'data-flowit-status',
      'done',
    );
    await expect(page.locator('#r-k .flowit-node[data-id="sum"] .flowit-status-badge')).toHaveText(
      '8',
    );
    await expect(page.locator('#r-k .flowit-edge[data-id="x-sum"]')).toHaveClass(/is-status-done/);
    expect(consoleErrors).toEqual([]);
  });

  test('l: Web Component mit subflows und runner', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-l .flowit-node')).toHaveCount(3);
    await page.getByRole('button', { name: 'Run order' }).click();
    await expect(page.locator('#l-log')).toHaveText('total = 28.5');
    await expect(page.locator('#r-l .flowit-node[data-id="total"]')).toHaveAttribute(
      'data-flowit-status',
      'done',
    );
    await page.locator('#l-open').click();
    await expect(page.locator('#l-log')).toHaveText('root / shipping');
    const field = await page.locator('#r-l input[name="flow"]').inputValue();
    expect(JSON.parse(field).nodes).toHaveLength(3);
    expect(consoleErrors).toEqual([]);
  });

  test('Screenshot Desktop light', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => localStorage.setItem('flowit-theme', 'light'));
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-f .flowit-node').first()).toBeVisible();
    await docShot(page, 'docs/screenshots/p32/agent-recipes-desktop-light.png');
  });

  test('h: Griff umhaengen, ID bleibt, gesperrte Edge ohne Griffe', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-h .flowit-node')).toHaveCount(3);
    type G = {
      recipes: {
        h: {
          setSelection(s: { edges: string[] }): void;
          getEdge(id: string): { target: string; data?: unknown } | undefined;
        };
      };
    };
    await page.evaluate(() =>
      (window as unknown as G).recipes.h.setSelection({ edges: ['fixed'] }),
    );
    await expect(page.locator('#r-h .flowit-reconnect')).toBeHidden();
    await page.evaluate(() => (window as unknown as G).recipes.h.setSelection({ edges: ['e1'] }));
    const box = async (sel: string) => {
      const b = (await page.locator(sel).boundingBox()) as {
        x: number;
        y: number;
        width: number;
        height: number;
      };
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    await page.locator('#r-h').scrollIntoViewIfNeeded();
    const from = await box('#r-h .flowit-reconnect-grip[data-end="target"] .flowit-reconnect-dot');
    const to = await box('#r-h .flowit-node[data-id="b"] .flowit-handle[data-handle="in"]');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    expect(
      await page.evaluate(() => (window as unknown as G).recipes.h.getEdge('e1')),
    ).toMatchObject({
      target: 'b',
      data: { weight: 2 },
    });
    await expect(page.locator('#h-log')).toHaveText('e1: reconnected -> b');
    expect(consoleErrors).toEqual([]);
  });

  test('n: Nur-Lese-Ansicht, Struktur gesperrt, Wert änderbar, gesperrtes Feld mit Grund', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/examples/agent-recipes/');
    const limit = page.locator('#r-n .flowit-node[data-id="limit"] .flowit-bp-field input');
    const ttl = page.locator('#r-n .flowit-node[data-id="approve"] .flowit-bp-field input');
    await expect(limit).toBeEnabled();
    await expect(ttl).toBeDisabled();
    await expect(
      page.locator('#r-n .flowit-node[data-id="approve"] .flowit-bp-field'),
    ).toHaveAttribute('title', /Not editable/);
    // Das Layout aus Code hat die Nodes (alle an 0/0) trotz readonly auseinandergezogen.
    const at = await page.evaluate(() =>
      (
        window as unknown as {
          recipes: { n: { flow: { getNodes(): { position: { x: number; y: number } }[] } } };
        }
      ).recipes.n.flow
        .getNodes()
        .map((n) => `${n.position.x},${n.position.y}`),
    );
    expect(new Set(at).size).toBe(at.length);
    // Rahmen per parentId (FL-95): untereinander (frameFlow TB), jedes Mitglied ganz in seinem Rahmen.
    const bb = async (id: string) => {
      const b = await page.locator(`#r-n .flowit-node[data-id="${id}"]`).boundingBox();
      if (!b) throw new Error(id);
      return b;
    };
    const check = await bb('f-check');
    const approval = await bb('f-approve');
    expect(approval.y).toBeGreaterThanOrEqual(check.y + check.height);
    for (const [id, f] of [
      ['start', check],
      ['limit', check],
      ['approve', approval],
    ] as const) {
      const b = await bb(id);
      expect(b.x, id).toBeGreaterThanOrEqual(f.x - 1);
      expect(b.y, id).toBeGreaterThanOrEqual(f.y - 1);
      expect(b.x + b.width, id).toBeLessThanOrEqual(f.x + f.width + 1);
      expect(b.y + b.height, id).toBeLessThanOrEqual(f.y + f.height + 1);
    }
    await limit.fill('15000');
    await expect(page.locator('#n-log')).toHaveText('LIMIT: 10000 -> 15000');
    await limit.fill('10000');
    await expect(page.locator('#n-log')).toHaveText('none');
    expect(consoleErrors).toEqual([]);
  });
  test('q: Rahmen eingeklappt, toggleStage klappt auf', async ({ page }) => {
    await page.goto('/examples/agent-recipes/');
    const check = page.locator('#r-q .flowit-node[data-id="check"]');
    await expect(page.locator('#r-q .flowit-node[data-id="stage"]')).toHaveClass(/is-collapsed/);
    await expect(check).toBeHidden();
    await page.evaluate(() =>
      (window as unknown as { recipes: { q: { toggleStage(): void } } }).recipes.q.toggleStage(),
    );
    await expect(check).toBeVisible();
  });
  test('r: Netzwerk mit Floating Edges, force-Layout, neue Nachricht', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/examples/agent-recipes/');
    type R = {
      r: {
        flow: { getNodes(): { id: string; position: { x: number } }[] };
        receive(...a: string[]): void;
      };
    };
    await page.waitForFunction(() =>
      (window as unknown as { recipes: R }).recipes.r.flow
        .getNodes()
        .some((n) => n.position.x !== 0),
    );
    const path = page.locator('#r-r .flowit-edge[data-id="m1"] .flowit-edge-path');
    await expect(path).toHaveAttribute('d', / Q /);
    await page.evaluate(() =>
      (window as unknown as { recipes: R }).recipes.r.receive('m5', 'ben', 'ben-coder', 'go'),
    );
    await expect(page.locator('#r-r .flowit-edge[data-id="m5"] .flowit-edge-path')).toHaveAttribute(
      'd',
      /^M /,
    );
    expect(consoleErrors).toEqual([]);
  });
  test('s: Verkehr auf Kanten, Strichstaerke, einzelner Impuls', async ({
    page,
    consoleErrors,
  }) => {
    await page.goto('/examples/agent-recipes/');
    type R = { s: { measured(r: Record<string, number>): void; event(id: string): boolean } };
    const dots = (id: string) => page.locator(`#r-s [data-id="${id}"] > .flowit-edge-traffic`);
    await expect(dots('web-api')).toHaveCount(1);
    await expect(dots('batch-api')).toHaveCount(0);
    await expect(page.locator('#r-s .flowit-edge[data-id="web-api"]')).toHaveCSS(
      '--flowit-edge-width',
      '4.5px',
    );
    await page.evaluate(() => {
      const { s } = (window as unknown as { recipes: R }).recipes;
      s.measured({});
      s.event('batch-api');
    });
    await expect(dots('web-api')).toHaveCount(0);
    await expect(dots('batch-api')).toHaveCount(1);
    expect(consoleErrors).toEqual([]);
  });
});
