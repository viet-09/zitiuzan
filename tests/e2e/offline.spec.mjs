// An installed app opened without a connection: the signed-in learner keeps
// their app (no sign-in gate), a lesson completed offline waits in the queue,
// and it reaches the server once the connection is back. Real application,
// real Supabase SDK and real service worker; the Supabase project is a
// fixture on a *.supabase.co host the CSP allows, so nothing leaves the test.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

const SUPABASE = 'https://fixture.supabase.co';
const user = { id: 'learner-offline', aud: 'authenticated', role: 'authenticated', user_metadata: {}, app_metadata: {} };

async function fixtureProject(page) {
  const state = { offline: false, onServer: new Set(['k1d1']), completions: [] };
  const session = (expiresIn = 3600) => ({
    access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer',
    expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn, user,
  });
  await page.route('**/config.json', (route) => (state.offline
    ? route.abort('internetdisconnected')
    : route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } })));
  await page.route(`${SUPABASE}/**`, (route) => {
    if (state.offline) return route.abort('internetdisconnected');
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (url.pathname === '/auth/v1/token') return route.fulfill({ json: session() });
    if (url.pathname === '/rest/v1/rpc/set_lesson_completion') {
      const body = request.postDataJSON();
      state.completions.push(body);
      if (body.p_done) state.onServer.add(body.p_lesson_id); else state.onServer.delete(body.p_lesson_id);
      return route.fulfill({ json: [{ done: body.p_done, streak: 1, last_date: '2026-12-18' }] });
    }
    if (url.pathname.startsWith('/functions/v1/')) return route.fulfill({ json: { exams: [] } });
    const table = url.pathname.split('/').pop();
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    if (table === 'learning_progress') return route.fulfill({ json: [...state.onServer].map((lesson_id) => ({ lesson_id })) });
    if (table === 'user_profiles') return route.fulfill({ json: [{ display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 1 }] });
    return route.fulfill({ json: [] });
  });
  await page.addInitScript((stored) => {
    if (localStorage.getItem('n2_sb_session')) return;
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_sb_session', JSON.stringify(stored));
  }, session());
  return state;
}

async function goOffline(page, state) {
  state.offline = true;
  await page.context().setOffline(true);
}

async function goOnline(page, state) {
  state.offline = false;
  await page.context().setOffline(false);
}

test('a signed-in learner opens the installed app offline, completes a lesson, and it syncs when back online', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const state = await fixtureProject(page);

  // First visit online: the service worker installs, one controlled reload
  // caches the dynamically imported modules, and the lesson data is read once.
  await page.goto('/');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
  await page.reload();
  await expect(page.locator('.auth-modal')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#/lesson/k1d2'; });
  await expect(page.locator('[data-action="toggle-complete"]')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => localStorage.getItem('n2_supabase_config_v1'))).toContain('fixture.supabase.co');

  // The access token expires while the app is closed; the phone is offline.
  await page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('n2_sb_session'));
    stored.expires_at = Math.floor(Date.now() / 1000) - 600;
    localStorage.setItem('n2_sb_session', JSON.stringify(stored));
  });
  await goOffline(page, state);
  try {
    await page.goto('/#/');
    await expect(page.locator('.masthead-title')).toContainText('N2');
    // Still this learner's app: no sign-in gate, and nothing of theirs wiped.
    await page.waitForTimeout(1500);
    await expect(page.locator('.auth-modal')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('n2_sb_session'))).toContain('learner-offline');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_v2') || '{}'))).toMatchObject({ k1d1: true });

    await page.evaluate(() => { location.hash = '#/lesson/k1d2'; });
    const toggle = page.locator('[data-action="toggle-complete"]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.auth-modal')).toHaveCount(0);
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_completion_queue_v1') || '[]'));
    expect(queued).toEqual([expect.objectContaining({ userId: 'learner-offline', lessonId: 'k1d2', categoryId: 'kanji', done: true })]);
    expect(state.completions).toEqual([]);
  } finally {
    await goOnline(page, state);
  }

  // Back online: the queued completion is sent and the queue empties; the
  // pull that follows keeps the lesson done.
  await expect.poll(() => state.completions.map((call) => [call.p_lesson_id, call.p_done]), { timeout: 20_000 })
    .toEqual([['k1d2', true]]);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_completion_queue_v1') || '[]').length)).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_v2') || '{}'))).toMatchObject({ k1d1: true, k1d2: true });
  await expect(page.locator('.auth-modal')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a session revoked elsewhere clears the screen but keeps the unsynced queue for its owner', async ({ page }) => {
  const state = await fixtureProject(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('n2_completion_queue_v1')) return;
    localStorage.setItem('n2_completion_queue_v1', JSON.stringify([
      { userId: 'learner-offline', lessonId: 'k1d3', categoryId: 'kanji', done: true, queuedAt: '2026-12-18T00:00:00Z' },
    ]));
  });
  // The completion RPC is down, so the queued item is still pending when the
  // session ends; then the refresh token is revoked (signed out everywhere).
  await page.route(`${SUPABASE}/rest/v1/rpc/set_lesson_completion`, (route) => route.fulfill({ status: 500, json: { message: 'down' } }));
  await page.goto('/');
  await expect(page.locator('.auth-modal')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('n2_storage_owner_v1'))).toBe('learner-offline');
  await page.route(`${SUPABASE}/auth/v1/token**`, (route) => route.fulfill({
    status: 400, json: { code: 'refresh_token_not_found', error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' },
  }));
  await page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('n2_sb_session'));
    stored.expires_at = Math.floor(Date.now() / 1000) - 600;
    localStorage.setItem('n2_sb_session', JSON.stringify(stored));
    // Browsers fire visibilitychange with bubbles: true, and supabase-js listens on window.
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); // the tab comes back to the front
  });
  await expect(page.locator('.auth-modal')).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => localStorage.getItem('n2_sb_session'))).toBeNull();
  const queue = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_completion_queue_v1') || '[]'));
  expect(queue).toEqual([expect.objectContaining({ userId: 'learner-offline', lessonId: 'k1d3' })]);
  expect(state.completions).toEqual([]);
});

test('the offline page does not claim a connection it does not have', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
  // The only way to reach offline.html: the cached app page itself is gone.
  await page.evaluate(async () => { for (const name of await caches.keys()) await (await caches.open(name)).delete('./index.html'); });
  await page.context().setOffline(true);
  await page.goto('/offline.html');
  await page.locator('[data-offline-retry]').click();
  await expect(page.locator('[data-offline-status]')).toHaveText('Vẫn chưa có mạng. Hãy thử lại sau.');
});

test.describe('v113: the page that could not open recovers by itself', () => {
  // A worker would fetch the modules past page.route.
  test.use({ serviceWorkers: 'block' });
  const flap = async (page) => { await page.context().setOffline(true); await page.context().setOffline(false); };

  /** Opens a route whose module cannot be fetched, then counts the page loads from there. */
  async function broken(page, { as = 'account', module = 'leaderboard', route = '/#/leaderboard' } = {}) {
    await setUp(page, as);
    await page.route(`**/js/${module}.js*`, (request) => request.abort('internetdisconnected'));
    await page.goto(route);
    await expect(page.locator('.route-error')).toBeVisible();
    const loads = { count: 0 };
    page.on('domcontentloaded', () => { loads.count += 1; });
    return loads;
  }

  test('it opens by itself once the connection returns', async ({ page }) => {
    const loads = await broken(page);
    await page.unroute('**/js/leaderboard.js*');
    await flap(page);
    await expect(page.locator('.route-error')).toHaveCount(0);
    await expect(page.locator('#app [data-route-heading]')).toBeVisible();
    expect(loads.count).toBe(1);
  });

  test('a connection that comes and goes reloads it once, not every time', async ({ page }) => {
    const loads = await broken(page);
    await flap(page);
    await expect.poll(() => loads.count).toBe(1);
    await expect(page.locator('.route-error')).toBeVisible();
    await flap(page);
    await flap(page);
    await page.waitForTimeout(1500);
    expect(loads.count).toBe(1);
  });

  test('it never reloads under an open dialog, or once the learner is on another page', async ({ page }) => {
    const loads = await broken(page);
    await page.locator('#btn-settings').click();
    await expect(page.getByRole('dialog', { name: 'Cài đặt' })).toBeVisible();
    await flap(page);
    await page.waitForTimeout(1000);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { location.hash = '#/curriculum'; });
    await expect(page.locator('.lesson-item').first()).toBeVisible();
    await flap(page);
    await page.waitForTimeout(1000);
    expect(loads.count).toBe(0);
  });

  test('a preview keeps the answers it holds only in this tab: no reload there', async ({ page }) => {
    const loads = await broken(page, { as: 'preview', module: 'kanji-drills', route: '/#/kanji' });
    await flap(page);
    await page.waitForTimeout(1000);
    expect(loads.count).toBe(0);
    await expect(page.locator('.route-error')).toBeVisible();
  });
});
