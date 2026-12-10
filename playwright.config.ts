import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.FLOWIT_E2E_PORT ?? process.env.FLOWIT_PORT ?? 5317);
const desktop = { ...devices['Desktop Chrome'] };

/**
 * Lastmessungen (Long Tasks, Hover-Zeiten bei 2.000 bis 10.000 Nodes) sind unter Parallellast flaky. Sie laufen in
 * eigenen Projekten, seriell (`--workers=1`, siehe `npm run e2e`):
 * - `chromium`: alles Uebrige, parallel.
 * - `perf`: `tests/e2e/perf*.spec.ts`.
 * - `perf-10k`: die mit `@perf` im Titel markierten Lasttests in lod, status und culling; laeuft nach `perf`.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}` },
  projects: [
    { name: 'chromium', use: desktop, testIgnore: /perf.*\.spec\.ts/, grepInvert: /@perf/ },
    { name: 'perf', use: desktop, testMatch: /perf.*\.spec\.ts/, fullyParallel: false },
    {
      name: 'perf-10k',
      use: desktop,
      testMatch: /(lod|status|culling)\.spec\.ts/,
      grep: /@perf/,
      fullyParallel: false,
      dependencies: ['perf'],
    },
  ],
  webServer: {
    command: `npx vite --host 0.0.0.0 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/examples/basic/`,
    reuseExistingServer: !process.env.CI,
  },
});
