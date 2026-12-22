// v53: a learner's day on two devices (a phone and a laptop as two browser contexts) against
// one fixture server: the study state, every device's activity (user_activity_days), lessons
// completed (set_lesson_completion / learning_progress). Thống kê adds up both devices without
// counting anything twice, "Đồng bộ ngay" brings the other device's lessons too, and a phone
// picked up again after ten minutes fetches what the laptop did. Since v85 also the sentences
// saved on either (user_study_items). Real app and Supabase SDK.
import { test, expect, devices } from './support/test.mjs';

test.use({ serviceWorkers: 'block' });

const SUPABASE = 'https://fixture.supabase.co';
const user = { id: 'learner-v53', aud: 'authenticated', role: 'authenticated', email: 'v53@example.com', user_metadata: {}, app_metadata: {} };

function createServer() {
  const server = { doc: {}, activity: new Map(), lessons: new Set(), activityMissing: false };
  const newer = (a, b) => !a || b.t > a.t || (b.t === a.t && JSON.stringify(b.v ?? null) > JSON.stringify(a.v ?? null));
  server.merge = (changes) => {
    const now = Date.now();
    for (const [key, entry] of Object.entries(changes || {})) {
      const t = Math.min(entry.t, now);
      if (entry.s) {
        const items = { ...(server.doc[key]?.s || {}) };
        for (const [id, item] of Object.entries(entry.s)) {
          const next = { t: Math.min(item.t, now), v: item.v ?? null };
          if (newer(items[id], next)) items[id] = next;
        }
        server.doc[key] = { t: Math.max(t, server.doc[key]?.t || 0), s: items };
      } else if (newer(server.doc[key], { t, v: entry.v ?? null })) {
        server.doc[key] = { t, v: entry.v ?? null };
      }
    }
    return { doc: server.doc, now };
  };
  // merge_study_items (v85): a row an item; a device gets what changed after its cursor.
  server.items = new Map();
  server.mergeItems = ({ p_changes: changes = {}, p_since: since = 0 }) => {
    const stamp = Math.max(Date.now(), (server.stamp || 0) + 1);
    for (const [kind, { s }] of Object.entries(changes)) {
      for (const [item, { t, v = null }] of Object.entries(s)) {
        if (!newer(server.items.get(item), { t, v })) continue;
        server.items.set(item, { kind, item, t, v, stamp });
        server.stamp = stamp;
      }
    }
    const doc = {};
    for (const row of server.items.values()) {
      if (row.stamp > since && row.stamp !== stamp) (doc[row.kind] ||= { t: row.t, s: {} }).s[row.item] = { t: row.t, v: row.v };
    }
    return { doc, now: Date.now(), cursor: server.stamp || 0 };
  };
  server.rows = () => [...server.activity.values()];
  server.merges = 0;
  return server;
}

async function signedIn(page, server) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/auth/v1/user') return route.fulfill({ json: user });
    if (path.startsWith('/functions/v1/')) return route.fulfill({ json: { exams: [] } });
    if (path === '/rest/v1/rpc/merge_study_state') {
      server.merges += 1;
      return route.fulfill({ json: server.merge(request.postDataJSON()?.p_changes) });
    }
    if (path === '/rest/v1/rpc/merge_study_items') return route.fulfill({ json: server.mergeItems(request.postDataJSON()) });
    if (path === '/rest/v1/rpc/merge_activity_days') {
      if (server.activityMissing) return route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Could not find the function public.merge_activity_days' } });
      const { p_log: log, p_days: days } = request.postDataJSON();
      for (const [day, { t, v }] of Object.entries(days)) {
        const key = `${log}|${day}`;
        if (!server.activity.has(key) || server.activity.get(key).t < t) server.activity.set(key, { log_id: log, day, t, data: v });
      }
      return route.fulfill({ json: { now: Date.now(), written: Object.keys(days).length } });
    }
    if (path === '/rest/v1/rpc/set_lesson_completion') {
      const body = request.postDataJSON();
      if (body.p_done) server.lessons.add(body.p_lesson_id);
      else server.lessons.delete(body.p_lesson_id);
      return route.fulfill({ json: [{ streak: 1, last_date: new Date().toISOString().slice(0, 10) }] });
    }
    if (path.startsWith('/rest/v1/rpc/')) return route.fulfill({ json: [] });
    const table = path.split('/').pop();
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    if (table === 'user_activity_days') {
      if (server.activityMissing) return route.fulfill({ status: 404, json: { code: '42P01', message: 'relation "public.user_activity_days" does not exist' } });
      return route.fulfill({ json: server.rows().map(({ log_id, day, data }) => ({ log_id, day, data })) });
    }
    if (table === 'learning_progress') return route.fulfill({ json: [...server.lessons].map((lesson_id) => ({ lesson_id })) });
    if (table === 'user_profiles') return route.fulfill({ json: [{ display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 0 }] });
    return route.fulfill({ json: [] });
  });
  await page.addInitScript((stored) => {
    if (localStorage.getItem('n2_sb_session')) return;
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_sb_session', JSON.stringify(stored));
  }, { access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 7200, user });
  return errors;
}

/**
 * Study time added to the stored log as a device that kept its log from before v53 has it (no
 * log id yet; a tick of real minutes is too slow for a test).
 */
const studied = (page, seconds) => page.evaluate((extra) => {
  const log = JSON.parse(localStorage.getItem('n2_activity_log_v1') || 'null') || { v: 1, days: {}, meta: {} };
  const d = new Date();
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = log.days[key] || { s: 0, l: [], a: 0, c: 0, n: {}, w: {} };
  log.days[key] = { ...day, s: day.s + extra };
  log.since ||= key;
  localStorage.setItem('n2_activity_log_v1', JSON.stringify(log));
  window.dispatchEvent(new CustomEvent('n2:activity-changed', { detail: { kind: 'time' } }));
}, seconds);
const hide = (page) => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});
const show = (page) => page.evaluate(() => {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});
const heatmapSummary = (page) => page.locator('#stats-heatmap-summary');

test('a day on a phone and a laptop: Thống kê adds both up once, and "Đồng bộ ngay" brings the laptop\'s lesson', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = createServer();
  const phoneContext = await browser.newContext({ ...devices['iPhone 13'] });
  const laptopContext = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  try {
    // Morning, on the phone: twenty minutes on k1d1.
    const phone = await phoneContext.newPage();
    const phoneErrors = await signedIn(phone, server);
    await phone.goto('/#/lesson/k1d1');
    await expect(phone.locator('[data-action="bookmark"]')).toBeVisible();
    await expect.poll(() => server.merges).toBeGreaterThan(0); // signed in and synced once
    await studied(phone, 1200);
    await hide(phone); // into the pocket: the page-close keepalive carries today's minutes
    // (The app's own time tracker adds a few real seconds on top.)
    await expect.poll(() => server.rows().map((row) => Math.floor(row.data.s / 60)), { timeout: 15_000 }).toEqual([20]);
    const phoneLog = server.rows()[0].log_id;

    // Lunch, on the laptop: the phone's minutes are on Thống kê, said to be every device's.
    const laptop = await laptopContext.newPage();
    const laptopErrors = await signedIn(laptop, server);
    await laptop.goto('/#/stats');
    await expect(laptop.locator('.stats-page__lede')).toHaveText('16 tuần gần nhất, trên mọi thiết bị bạn đăng nhập.');
    await expect(heatmapSummary(laptop)).toContainText('tổng 20 phút, 0 bài');
    // Ten minutes and a lesson on the laptop.
    await laptop.evaluate(() => { location.hash = '#/lesson/k1d2'; });
    await studied(laptop, 600);
    const complete = laptop.locator('[data-action="toggle-complete"], [data-action="complete"]').first();
    await complete.click({ timeout: 10_000 });
    await expect.poll(() => [...server.lessons], { timeout: 15_000 }).toEqual(['k1d2']);
    await hide(laptop);
    await expect.poll(() => server.rows().filter((row) => row.log_id !== phoneLog).map((row) => [Math.floor(row.data.s / 60), row.data.l]), { timeout: 15_000 })
      .toEqual([[10, ['k1d2']]]);
    await show(laptop);
    await laptop.evaluate(() => { location.hash = '#/stats'; });
    await expect(heatmapSummary(laptop)).toContainText('tổng 30 phút, 1 bài');

    // Evening, the phone again: "Đồng bộ ngay" brings the laptop's lesson and minutes.
    await show(phone);
    await phone.evaluate(() => { location.hash = '#/'; });
    await phone.locator('#btn-settings').click({ timeout: 10_000 });
    await phone.locator('[data-sync-panel] summary').click({ timeout: 10_000 });
    await phone.locator('[data-sync-now]').click({ timeout: 10_000 });
    await expect(phone.locator('[data-sync-result]')).toHaveText('Đã đồng bộ.');
    // The button keeps the focus while it works, so Escape still closes Cài đặt.
    await expect(phone.locator('[data-sync-now]')).toBeFocused();
    await phone.keyboard.press('Escape');
    await expect(phone.locator('.modal-overlay.app-settings')).toHaveCount(0);
    await phone.evaluate(() => { location.hash = '#/stats'; });
    await expect(heatmapSummary(phone)).toContainText('tổng 30 phút, 1 bài');
    expect(JSON.parse(await phone.evaluate(() => localStorage.getItem('n2_progress_v2') || '{}'))).toMatchObject({ k1d2: expect.anything() });
    // Syncing again counts nothing twice.
    await phone.evaluate(() => { location.hash = '#/'; });
    await phone.locator('#btn-settings').click({ timeout: 10_000 });
    await phone.locator('[data-sync-panel] summary').click({ timeout: 10_000 });
    await phone.locator('[data-sync-now]').click({ timeout: 10_000 });
    await expect(phone.locator('[data-sync-result]')).toHaveText('Đã đồng bộ.');
    await phone.keyboard.press('Escape');
    await phone.evaluate(() => { location.hash = '#/stats'; });
    await expect(heatmapSummary(phone)).toContainText('tổng 30 phút, 1 bài');
    expect(server.rows()).toHaveLength(2);
    expect(phoneErrors).toEqual([]);
    expect(laptopErrors).toEqual([]);
  } finally {
    await phoneContext.close();
    await laptopContext.close();
  }
});

test('a sentence saved on the phone is reviewed on the laptop, and each open list follows the other device', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = createServer();
  const phoneContext = await browser.newContext({ ...devices['iPhone 13'] });
  const laptopContext = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const syncNow = (page) => page.evaluate(() => import('/js/study-state-sync.js').then((sync) => sync.syncStudyState()));
  try {
    const phone = await phoneContext.newPage();
    const phoneErrors = await signedIn(phone, server);
    await phone.goto('/#/lesson/r1d1');
    const save = phone.locator('[data-mine-save]').first();
    await expect.poll(() => server.merges).toBeGreaterThan(0);
    await save.click();
    await expect(save).toHaveText('Đã lưu ✓');
    await hide(phone); // into the pocket at once: the page-close request carries it
    await expect.poll(() => server.items.size, { timeout: 15_000 }).toBe(1);
    const [{ v: card }] = server.items.values();

    const laptop = await laptopContext.newPage();
    const laptopErrors = await signedIn(laptop, server);
    await laptop.goto('/#/mistakes');
    const onLaptop = laptop.locator('[data-mined-panel]');
    await expect(onLaptop).toContainText('1 thẻ · 1 đến hạn ôn');
    await onLaptop.locator('[data-mined-start]').click();
    await onLaptop.locator('[data-mined-reveal]').click();
    await onLaptop.locator('[data-mined-rate="1"]').click();
    await syncNow(laptop);
    await expect(onLaptop.locator('[data-mined-done]')).toBeVisible(); // still in the review, not drawn over
    await onLaptop.locator('[data-mined-exit]').click();

    // The phone's open list shows the review without a reload, then removes the card for both.
    await show(phone);
    await phone.evaluate(() => { location.hash = '#/mistakes'; });
    const onPhone = phone.locator('[data-mined-panel]');
    await expect(onPhone).toContainText('1 thẻ');
    await syncNow(phone);
    await expect(onPhone).toContainText('1 thẻ · 0 đến hạn ôn');
    await onPhone.locator('[data-mined-delete]').click();
    await syncNow(phone);
    expect([...server.items.values()].map(({ v }) => v)).toEqual([null]);
    await laptop.locator('[data-route-heading]').click();
    await syncNow(laptop);
    await expect(onLaptop).toContainText('Bấm “Lưu câu”');
    expect(card.text.length).toBeGreaterThan(9);
    expect(phoneErrors).toEqual([]);
    expect(laptopErrors).toEqual([]);
  } finally {
    await phoneContext.close();
    await laptopContext.close();
  }
});

test('picked up again after ten minutes, the phone shows what the laptop did meanwhile', async ({ browser }) => {
  test.setTimeout(90_000);
  const server = createServer();
  const phoneContext = await browser.newContext({ ...devices['iPhone 13'] });
  const laptopContext = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  try {
    const phone = await phoneContext.newPage();
    await phone.clock.install();
    const errors = await signedIn(phone, server);
    await phone.goto('/#/curriculum');
    await expect(phone.locator('[data-route-heading], h1').first()).toBeVisible();
    await hide(phone);

    const laptop = await laptopContext.newPage();
    await signedIn(laptop, server);
    await laptop.goto('/#/lesson/k1d2');
    await laptop.locator('[data-action="toggle-complete"], [data-action="complete"]').first().click({ timeout: 10_000 });
    await expect.poll(() => [...server.lessons], { timeout: 15_000 }).toEqual(['k1d2']);

    await phone.clock.fastForward('11:00');
    await show(phone);
    await expect.poll(() => phone.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('n2_progress_v2') || '{}'))), { timeout: 15_000 })
      .toContain('k1d2');
    expect(errors).toEqual([]);
  } finally {
    await phoneContext.close();
    await laptopContext.close();
  }
});

test('a database without the v53 table: each device shows its own activity and Thống kê says so', async ({ page }) => {
  const server = createServer();
  server.activityMissing = true;
  const errors = await signedIn(page, server);
  await page.goto('/');
  await studied(page, 300);
  await page.evaluate(() => { location.hash = '#/stats'; });
  await expect(page.locator('.stats-page__lede')).toHaveText('16 tuần gần nhất, chỉ gồm việc học trên thiết bị này.');
  await expect(heatmapSummary(page)).toContainText('tổng 5 phút');
  await expect(page.locator('.stats-note')).toContainText('Số liệu ghi trên thiết bị này từ');
  expect(errors).toEqual([]);
});
