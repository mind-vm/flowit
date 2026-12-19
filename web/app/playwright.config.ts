import { defineConfig, devices } from '@playwright/test';

// E2E der App (Etappe 7): Go-Server (nur im Speicher, Beispiel-Flows) und Vite-Dev-Server mit Proxy.
// Playwright kommt aus dem Wurzel-Repo (`npm ci` dort); Chromium ist vorinstalliert.
const api = Number(process.env.FLOWIT_E2E_API_PORT ?? 18790);
const app = Number(process.env.FLOWIT_E2E_APP_PORT ?? 15320);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${app}`, trace: 'off' },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      testIgnore: /mobile\.spec\.ts/,
    },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: [
    {
      command: `go run ./go/server/cmd/flowit-server -addr 127.0.0.1:${api} -data - -slow 40ms`,
      cwd: '../..',
      url: `http://127.0.0.1:${api}/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npx vite --port ${app} --strictPort`,
      env: { FLOWIT_SERVER: `http://127.0.0.1:${api}` },
      url: `http://127.0.0.1:${app}/`,
      reuseExistingServer: false,
    },
  ],
});
