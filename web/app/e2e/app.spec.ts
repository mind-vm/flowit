import { expect, type Page, test } from '@playwright/test';

const open = async (page: Page, name: string) => {
  await page.goto('/flows');
  await page.getByRole('link', { name: `${name} öffnen` }).click();
  await expect(page.locator('.flowit-node').first()).toBeVisible();
};

test.describe('App', () => {
  test.skip(({ isMobile }) => isMobile, 'Desktop');

  test('Liste zeigt die Beispiel-Flows', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/flows$/);
    await expect(page.getByRole('link', { name: 'Rechnen auf dem Server öffnen' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Antragsprüfung öffnen' })).toBeVisible();
  });

  test('Blueprint läuft auf der Go-Engine (Connect-Stream)', async ({ page }) => {
    await open(page, 'Rechnen auf dem Server');
    await page.getByRole('tab', { name: 'Ausführen' }).click();
    await page.getByRole('button', { name: 'Ausführen' }).click();
    await expect(page.getByTestId('run-result')).toHaveText('show.out = 84', { timeout: 15_000 });
    await expect(page.getByTestId('run-log')).toContainText('run.end');
    await expect(page.locator('.flowit-node[data-id="show"]')).toHaveAttribute(
      'data-flowit-status',
      'done',
    );
  });

  test('Einzelschritt und Stopp', async ({ page }) => {
    await open(page, 'Rechnen auf dem Server');
    await page.getByRole('tab', { name: 'Ausführen' }).click();
    await page.getByRole('button', { name: 'Einzelschritt' }).click();
    await expect(page.getByTestId('run-state')).toHaveText(/pausiert|läuft/);
    await page.getByRole('button', { name: 'Stopp' }).click();
    await expect(page.getByTestId('run-result')).toHaveText('Fehler: stopped');
    await expect(page.getByTestId('run-state')).toHaveText('bereit');
  });

  test('Änderungen werden automatisch gespeichert', async ({ page }) => {
    await open(page, 'Rechnen auf dem Server');
    await page.locator('.flowit-node[data-id="a"] .flowit-bp-header').click();
    await page.getByLabel('Titel', { exact: true }).fill('Zahl A neu');
    await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved');
    await page.reload();
    await expect(page.locator('.flowit-node[data-id="a"]')).toContainText('Zahl A neu');
  });

  test('Ablauf: React-Nodes, Palette per Klick und Drag, Undo', async ({ page }) => {
    await open(page, 'Antragsprüfung');
    await expect(page.locator('.flowit-react-node')).toHaveCount(6);
    await page.locator('[data-palette="decision"]').click();
    await expect(page.locator('.flowit-node')).toHaveCount(7);
    await page
      .locator('[data-palette="task"]')
      .dragTo(page.getByTestId('canvas'), { targetPosition: { x: 300, y: 400 } });
    await expect(page.locator('.flowit-node')).toHaveCount(8);
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await expect(page.locator('.flowit-node')).toHaveCount(7);
  });

  test('Neuen Flow anlegen, umbenennen, löschen', async ({ page }) => {
    await page.goto('/flows');
    await page.getByRole('button', { name: 'Neuer Flow' }).click();
    await page.getByLabel('Name').fill('E2E-Flow');
    await page.getByRole('button', { name: 'Anlegen' }).click();
    await expect(page).toHaveURL(/\/flows\/flow-/);
    await expect(page.getByRole('heading', { name: 'E2E-Flow' })).toBeVisible();

    await page.getByRole('link', { name: 'Zur Übersicht' }).click();
    await page.getByRole('button', { name: 'Aktionen für E2E-Flow' }).click();
    await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
    await page.getByLabel('Name').fill('E2E umbenannt');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('link', { name: 'E2E umbenannt öffnen' })).toBeVisible();

    await page.getByRole('button', { name: 'Aktionen für E2E umbenannt' }).click();
    await page.getByRole('menuitem', { name: 'Löschen' }).click();
    await page.getByRole('button', { name: 'Löschen' }).click();
    await expect(page.getByRole('link', { name: 'E2E umbenannt öffnen' })).toHaveCount(0);
  });

  test('Dark Mode setzt shadcn- und Flowit-Schema zusammen', async ({ page }) => {
    await open(page, 'Antragsprüfung');
    await page.getByRole('button', { name: 'Farbschema wechseln' }).click();
    const html = page.locator('html');
    const dark = await html.evaluate((el) => el.classList.contains('dark'));
    await expect(html).toHaveAttribute('data-bs-theme', dark ? 'dark' : 'light');
    // Flowit-Flaeche folgt dem App-Theme (Bruecke ueber --tblr-*).
    const bg = await page
      .locator('.flowit')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('--flowit-node-bg'));
    expect(bg).not.toContain('#');
  });
});
