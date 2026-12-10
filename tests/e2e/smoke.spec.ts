import { expect, test } from './fixtures';

test('Basic-Demo lädt ohne Konsolenfehler und exportiert Flowit.version', async ({
  page,
  consoleErrors,
}) => {
  await page.goto('/examples/basic/');
  const version = await page.evaluate(
    () => (window as unknown as { Flowit: { version: string } }).Flowit.version,
  );
  expect(version).toMatch(/^\d+\.\d+\.\d+/);
  await expect(page.locator('#version')).toHaveText(version);
  expect(consoleErrors).toEqual([]);
});
