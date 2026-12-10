import { expect, test } from './fixtures';

/** Jede Demo der Übersicht öffnet ohne Konsolenfehler, in Light und Dark. */
test('Übersicht listet alle Demos', async ({ page }) => {
  await page.goto('/examples/');
  await expect(page.locator('[data-demo]')).toHaveCount(19);
});

test('alle Demos der Übersicht laufen in Light und Dark ohne Konsolenfehler', async ({
  page,
  consoleErrors,
}) => {
  test.setTimeout(120_000);
  await page.goto('/examples/');
  const hrefs = await page
    .locator('[data-demo]')
    .evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).getAttribute('href') as string));
  expect(hrefs.length).toBeGreaterThan(10);
  for (const theme of ['light', 'dark']) {
    await page.addInitScript((t) => localStorage.setItem('flowit-theme', t), theme);
    for (const href of hrefs) {
      await page.goto(href);
      await expect(page.locator('html')).toHaveAttribute('data-bs-theme', theme);
      // Jede Demo baut mindestens einen Editor auf (Web Component: ebenfalls .flowit im Light DOM).
      await expect(page.locator('.flowit').first(), `${href} (${theme})`).toBeVisible();
      await page.waitForTimeout(100);
    }
  }
  expect(consoleErrors).toEqual([]);
});
