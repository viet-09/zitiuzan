// v52: the study state follows the learner. Two browser contexts are two devices of one
// learner against one shared fixture server (support/study-server.mjs). Also: a database
// without the migration, and offline then online. Real app and Supabase SDK; nothing leaves
// the test.
import { test, expect } from './support/test.mjs';
import { createStudyServer } from './support/study-server.mjs';

test.use({ serviceWorkers: 'block' });

const SUPABASE = 'https://fixture.supabase.co';
const user = { id: 'learner-v52', aud: 'authenticated', role: 'authenticated', email: 'v52@example.com', user_metadata: {}, app_metadata: {} };

const createRemote = () => Object.assign(createStudyServer(), { missing: false, offline: false, requests: 0 });

async function signedIn(page, remote) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/config.json', (route) => (remote.offline
    ? route.abort('internetdisconnected')
    : route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } })));
  await page.route(`${SUPABASE}/**`, async (route) => {
    if (remote.offline) return route.abort('internetdisconnected');
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (url.pathname.startsWith('/functions/v1/')) return route.fulfill({ json: { exams: [] } });
    if (url.pathname === '/rest/v1/rpc/merge_study_state') {
      remote.requests += 1;
      if (remote.missing) {
        return route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Could not find the function public.merge_study_state(p_changes) in the schema cache' } });
      }
      return route.fulfill({ json: remote.merge(request.postDataJSON()?.p_changes) });
    }
    if (url.pathname === '/rest/v1/rpc/merge_study_items' && !remote.missing) return route.fulfill({ json: remote.mergeItems(request.postDataJSON()) });
    if (url.pathname.startsWith('/rest/v1/rpc/')) return route.fulfill({ json: [] });
    const table = url.pathname.split('/').pop();
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    if (table === 'user_profiles') return route.fulfill({ json: [{ display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 0 }] });
    return route.fulfill({ json: [] });
  });
  await page.addInitScript((stored) => {
    if (localStorage.getItem('n2_sb_session')) return;
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_sb_session', JSON.stringify(stored));
  }, { access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user });
  return errors;
}

const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem(name) || 'null'), key);

test('a bookmark, Sổ lỗi sai progress and the resume point made on one device appear on the other', async ({ browser }) => {
  test.setTimeout(90_000);
  const remote = createRemote();
  const phone = await browser.newContext();
  const laptop = await browser.newContext();
  try {
    const a = await phone.newPage();
    const errorsA = await signedIn(a, remote);
    await a.goto('/#/lesson/k1d1');
    const bookmark = a.locator('[data-action="bookmark"]');
    await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
    await bookmark.click();
    await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
    // An item moved to "Đã thuộc" on this device (the notebook's own store, as a drill leaves it).
    const learnedAt = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000).toISOString();
    await a.evaluate((at) => {
      localStorage.setItem('n2_mistake_notebook_v1', JSON.stringify({ v: 1, items: { 'k1d1:q0': { s: 3, w: 2, t: at, c: at } } }));
      window.dispatchEvent(new CustomEvent('n2:notebook-changed', { detail: { key: 'k1d1:q0', cleared: true } }));
    }, learnedAt);
    await a.mouse.wheel(0, 900);
    await expect.poll(() => remote.doc.bookmarks?.s?.k1d1?.v, { timeout: 20_000 }).toBe(1);
    await expect.poll(() => remote.item('notebook', 'k1d1:q0')?.v[2], { timeout: 20_000 }).toBe(Date.parse(learnedAt) / 1000);
    await expect.poll(() => remote.doc.resume?.v?.lessonId, { timeout: 20_000 }).toBe('k1d1');
    expect(errorsA).toEqual([]);

    const b = await laptop.newPage();
    const errorsB = await signedIn(b, remote);
    await b.goto('/');
    await expect(b.locator('.resume-card')).toContainText('trên máy tính khác');
    await expect.poll(() => stored(b, 'n2_bookmarks_v1')).toEqual(['k1d1']);
    await expect.poll(async () => (await stored(b, 'n2_mistake_notebook_v1'))?.items['k1d1:q0']?.c).toBe(learnedAt);
    await b.evaluate(() => { location.hash = '#/lesson/k1d1'; });
    await expect(b.locator('[data-action="bookmark"]')).toHaveAttribute('aria-pressed', 'true');
    // Removed on the laptop: the phone hears of it when it comes back to the tab.
    await b.locator('[data-action="bookmark"]').click();
    await expect.poll(() => remote.doc.bookmarks.s.k1d1.v, { timeout: 20_000 }).toBe(null);
    expect(errorsB).toEqual([]);
    await a.evaluate(() => { location.hash = '#/'; });
    await a.locator('#btn-settings').click();
    await a.locator('[data-sync-panel] summary').click();
    await a.locator('[data-sync-now]').click();
    await expect(a.locator('[data-sync-result]')).toHaveText('Đã đồng bộ.');
    await expect(a.locator('[data-sync-status]')).toHaveText(/^Đã đồng bộ · /);
    expect(await stored(a, 'n2_bookmarks_v1')).toEqual([]);
  } finally {
    await phone.close();
    await laptop.close();
  }
});

test('against a database without the study state migration everything stays on the device, without an error', async ({ page }) => {
  const remote = createRemote();
  remote.missing = true;
  const errors = await signedIn(page, remote);
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error' && /study|sync/i.test(message.text())) consoleErrors.push(message.text()); });
  await page.goto('/#/lesson/k1d1');
  await page.locator('[data-action="bookmark"]').click();
  await expect.poll(() => remote.requests).toBeGreaterThan(0);
  await page.evaluate(() => { location.hash = '#/'; });
  await page.locator('#btn-settings').click();
  await page.locator('[data-sync-panel] summary').click();
  await expect(page.locator('[data-sync-hint]')).toContainText('hiện được lưu trên máy này');
  await expect(page.locator('[data-sync-status]')).not.toContainText('Chưa đồng bộ được');
  await page.locator('[data-sync-now]').click();
  await expect(page.locator('[data-sync-result]')).toHaveText('Đã đồng bộ.');
  expect(await stored(page, 'n2_bookmarks_v1')).toEqual(['k1d1']);
  await expect(page.locator('.app-health-toast, [data-health-toast]')).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test('offline: the change waits on the device, Cài đặt says so plainly, and it syncs once back online', async ({ page, context }) => {
  test.setTimeout(60_000);
  const remote = createRemote();
  const errors = await signedIn(page, remote);
  await page.goto('/#/lesson/k1d1');
  await expect(page.locator('[data-action="bookmark"]')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => remote.requests).toBeGreaterThan(0); // the sign-in pull
  remote.offline = true;
  await context.setOffline(true);
  await page.locator('[data-action="bookmark"]').click();
  await page.locator('#btn-settings').click();
  await expect(page.locator('[data-sync-status]')).toContainText(/^Ngoại tuyến/);
  await page.locator('[data-sync-panel] summary').click();
  await page.locator('[data-sync-now]').click();
  await expect(page.locator('[data-sync-result]')).toHaveText('Không có mạng. Thay đổi vẫn được giữ trên máy này và sẽ tự đồng bộ khi có mạng.');
  expect(remote.doc.bookmarks).toBeUndefined();
  remote.offline = false;
  await context.setOffline(false);
  await expect.poll(() => remote.doc.bookmarks?.s?.k1d1?.v, { timeout: 20_000 }).toBe(1);
  await expect(page.locator('[data-sync-status]')).toHaveText(/^Đã đồng bộ · /, { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test('preview syncs nothing and shows no sync panel', async ({ page }) => {
  const remote = createRemote();
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => {
    if (route.request().url().includes('merge_study_state')) remote.requests += 1;
    return route.fulfill({ status: 401, json: { message: 'no session' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Xem thử/ }).click();
  await page.evaluate(() => { location.hash = '#/lesson/k1d1'; });
  await page.locator('[data-action="bookmark"]').click();
  await page.waitForTimeout(5500);
  await page.locator('#btn-settings').click();
  await expect(page.locator('[data-sync-panel]')).toHaveCount(0);
  expect(remote.requests).toBe(0);
});
