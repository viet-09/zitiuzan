// Every e2e spec imports `test` from here (tests/e2e-isolation.test.mjs checks it), so no test
// can reach the real backend that config.json names:
//   · config.json is answered, for every context, with an isolated fixture backend on a
//     *.supabase.co host the CSP allows (a spec's own page.route for it still wins);
//   · that fixture host answers nothing unless the spec routes it (requests are aborted as a
//     dropped connection, which the app already handles);
//   · a request or socket to the real backend's host fails the test.
// Contexts a test opens itself with browser.newContext() or browser.newPage() get the same routes.
import { test as base, expect, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';

export { expect, devices };

export const FIXTURE_BACKEND = 'https://fixture.supabase.co';
const realConfig = JSON.parse(readFileSync(new URL('../../../config.json', import.meta.url), 'utf8'));
/** The deployed backend's origin, which no test may reach. */
export const REAL_BACKEND = new URL(realConfig.url).origin;

/** Puts the routes above on a browser context; `hits` collects what tried the real backend. */
export async function isolateBackend(context, hits = []) {
  const realHost = new URL(REAL_BACKEND).host.replace(/[.]/g, '\\.');
  await context.route(new RegExp(`^https?://${realHost}(?:[:/]|$)`), (route) => {
    hits.push(route.request().url());
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(new RegExp(`^wss?://${realHost}(?:[:/]|$)`), (socket) => {
    hits.push(socket.url());
    return socket.close();
  });
  await context.route(`${FIXTURE_BACKEND}/**`, (route) => route.abort('internetdisconnected'));
  await context.route('**/config.json', (route) => route.fulfill({ json: { url: FIXTURE_BACKEND, anonKey: 'local-fixture' } }));
  return hits;
}

export const test = base.extend({
  backendIsolation: [async ({ context, browser }, use) => {
    const hits = [];
    await isolateBackend(context, hits);
    const newContext = browser.newContext;
    const newPage = browser.newPage;
    browser.newContext = async (...args) => {
      const opened = await newContext.apply(browser, args);
      await isolateBackend(opened, hits);
      return opened;
    };
    // browser.newPage() opens a context of its own, which the wrapper above never sees (v56).
    browser.newPage = async (...args) => {
      const opened = await newPage.apply(browser, args);
      await isolateBackend(opened.context(), hits);
      return opened;
    };
    try {
      await use(hits);
    } finally {
      browser.newContext = newContext;
      browser.newPage = newPage;
    }
    expect(hits, 'requests to the real backend').toEqual([]);
  }, { auto: true }],
});
