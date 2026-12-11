import { docShot, expect, test } from './fixtures';

/** Die Rezepte aus skills/flowit/reference/recipes.md laufen als Seite ohne Konsolenfehler, jeder Graph ist sichtbar. */
test.describe('agent-recipes', () => {
  test('alle Rezepte bauen auf, ohne Konsolenfehler', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('.flowit')).toHaveCount(7);
    for (const id of ['#a-form', '#r-b', '#r-c', '#r-d', '#r-e', '#r-f', '#r-g']) {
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

  test('g: Download liefert eine PNG-Datei', async ({ page, consoleErrors }) => {
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-g .flowit-node')).toHaveCount(2);
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PNG' }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe('flow.png');
    expect(consoleErrors).toEqual([]);
  });

  test('Screenshot Desktop light', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => localStorage.setItem('flowit-theme', 'light'));
    await page.goto('/examples/agent-recipes/');
    await expect(page.locator('#r-f .flowit-node').first()).toBeVisible();
    await docShot(page, 'docs/screenshots/p32/agent-recipes-desktop-light.png');
  });
});
