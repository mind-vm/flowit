import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.FLOWIT_E2E_PORT ?? process.env.FLOWIT_PORT ?? 5317);

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npx vite --host 0.0.0.0 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/examples/basic/`,
    reuseExistingServer: !process.env.CI,
  },
});
