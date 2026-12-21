import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // 383 tests, 98 of them in a11y-sweep alone: run serially on one CI worker the
  // suite outlived the job's 20-minute timeout (run 50756104606, cancelled).
  // Every test is isolated per browser context (tests/e2e/support/test.mjs) and
  // no spec shares state through beforeAll/serial mode, so tests may run in
  // parallel within a file too; two workers fit the 4-vCPU runner without
  // starving the dev server or the browser.
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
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
