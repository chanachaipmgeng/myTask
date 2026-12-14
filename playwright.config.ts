import { defineConfig, devices } from '@playwright/test';

/**
 * UI smoke tests (e2e/*.spec.ts). Starts the built API on a reset test database and
 * `ng serve` with a proxy to it. Needs TEST_DATABASE_URL (database name must contain
 * "test" or "e2e") and a server build (`npm --prefix server run build`).
 *
 *   TEST_DATABASE_URL=postgres://... npx playwright test
 */
const WEB = 'http://127.0.0.1:4310';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: 'node e2e/start-api.mjs',
      url: 'http://127.0.0.1:3198/api/health',
      timeout: 120_000,
      reuseExistingServer: false,
      // Keep the API log in CI output: without it a failing run cannot say why the API stopped answering.
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command:
        'node scripts/write-license.mjs && node scripts/build-sf-themes.mjs && npx ng serve --host 127.0.0.1 --port 4310 --proxy-config e2e/proxy.e2e.json',
      url: WEB,
      timeout: 240_000,
      reuseExistingServer: !process.env['CI'],
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
