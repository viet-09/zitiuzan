import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  // A browser that dies mid-run on CI gets the test a fresh one. A test that fails every
  // time still fails, and a retried pass is listed as flaky.
  retries: process.env.CI ? 2 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  // On CI each failure also lands in the run's annotations, readable without the log.
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // CI runs the full Chromium in new headless mode, like local Chrome: the separate
    // headless shell crashed at launch on the runner (SEGV), taking tests down with it.
    channel: process.env.CI ? 'chromium' : 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'python scripts/dev-server.py 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
