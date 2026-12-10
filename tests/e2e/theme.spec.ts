import { expect, test } from './fixtures';

const url = (tabler: boolean) => `/examples/style/${tabler ? '' : '?tabler=0'}`;

const colors = (page: import('@playwright/test').Page) =>
  page
    .locator('.flowit-node')
    .first()
    .evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color, border: s.borderTopColor };
    });

for (const tabler of [true, false]) {
  test.describe(tabler ? 'mit Tabler' : 'ohne Tabler', () => {
    test('Umschalter setzt data-bs-theme und merkt sich die Wahl', async ({
      page,
      consoleErrors,
    }) => {
      await page.goto(url(tabler));
      const html = page.locator('html');
      await page.getByRole('button', { name: 'Dark' }).click();
      await expect(html).toHaveAttribute('data-bs-theme', 'dark');
      await page.reload();
      await expect(html).toHaveAttribute('data-bs-theme', 'dark');
      await page.getByRole('button', { name: 'Light' }).click();
      await expect(html).toHaveAttribute('data-bs-theme', 'light');
      expect(consoleErrors).toEqual([]);
    });

    test('Node-Farben unterscheiden sich in Light und Dark', async ({ page }) => {
      await page.goto(url(tabler));
      await page.getByRole('button', { name: 'Light' }).click();
      const light = await colors(page);
      await page.getByRole('button', { name: 'Dark' }).click();
      const dark = await colors(page);
      expect(dark.bg).not.toBe(light.bg);
      expect(dark.color).not.toBe(light.color);
    });

    for (const theme of ['Light', 'Dark']) {
      test(`Screenshot ${theme}`, async ({ page }) => {
        await page.goto(url(tabler));
        await page.getByRole('button', { name: theme }).click();
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('#style-flow')).toHaveScreenshot(
          `style-${tabler ? 'tabler' : 'plain'}-${theme.toLowerCase()}.png`,
        );
      });
    }
  });
}
