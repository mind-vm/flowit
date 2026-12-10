import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';

const tablerDist = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../node_modules/@tabler/core/dist',
);

const types: Record<string, string> = {
  css: 'text/css',
  js: 'text/javascript',
  map: 'application/json',
};

/**
 * Test-Fixture für alle E2E-Specs (FL-25): leitet CDN-Anfragen für Tabler
 * (jsDelivr/unpkg) auf das lokale devDependency `@tabler/core` um (offline,
 * deterministisch) und sammelt Konsolenfehler in `consoleErrors`.
 */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console: ${m.text()}`);
    });
    await use(errors);
  },
  page: async ({ page }, use) => {
    // "ResizeObserver loop completed with undelivered notifications" ist nur ein window-`error`-Event und fehlt
    // in `pageerror`/`console`; als Konsolenfehler melden, damit `consoleErrors` es sieht (Messung in rAF, P30).
    await page.addInitScript(() => {
      window.addEventListener('error', (e) => {
        if (/ResizeObserver loop/.test(e.message)) console.error(`window error: ${e.message}`);
      });
    });
    await page.route(
      /^https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/npm\/@tabler\/core[^/]*\/dist\//,
      async (route) => {
        const url = new URL(route.request().url());
        const file = url.pathname.replace(/^.*\/dist\//, '');
        try {
          const body = await readFile(join(tablerDist, file));
          const ext = file.split('.').pop() ?? '';
          await route.fulfill({ body, contentType: types[ext] ?? 'application/octet-stream' });
        } catch {
          await route.fulfill({ status: 404, body: '' });
        }
      },
    );
    await use(page);
  },
});

/**
 * Screenshot fuer die Doku (`docs/screenshots/...`). Schreibt nur bei `FLOWIT_DOC_SHOTS=1`;
 * sonst passiert nichts, damit ein normaler E2E-Lauf das Repo nicht veraendert
 * (Schreibzugriffe ausserhalb von `test-results/` sind verboten).
 */
export async function docShot(page: Page, path: string): Promise<void> {
  if (process.env.FLOWIT_DOC_SHOTS) await page.screenshot({ path });
}

export { expect };
