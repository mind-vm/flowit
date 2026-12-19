import { expect, test } from '@playwright/test';

test('Handy: Bausteine und Eigenschaften als Sheet', async ({ page }) => {
  await page.goto('/flows');
  await page.getByRole('link', { name: 'Rechnen auf dem Server öffnen' }).click();
  await expect(page.locator('.flowit-node').first()).toBeVisible();
  await page.getByRole('button', { name: 'Bausteine' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Multiplizieren/ })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.flowit-node')).toHaveCount(8);
  await page.getByRole('button', { name: 'Eigenschaften' }).click();
  await expect(page.getByRole('dialog').getByLabel('Titel', { exact: true })).toHaveValue(
    'Multiplizieren',
  );
});
