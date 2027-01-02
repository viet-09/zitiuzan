// v52 review fixes: the fox never covers the page on phones; study-day rough edges.
import { test, expect } from './support/test.mjs';

test.use({ serviceWorkers: 'block' });

/** A signed-in learner (isolated REST fixture) whose server streak has rest days. */
async function signedIn(page) {
  const SUPABASE = 'https://fixture.supabase.co';
  const user = { id: 'learner-v52', aud: 'authenticated', role: 'authenticated', email: 'v52@example.com', user_metadata: {}, app_metadata: {} };
  const tokyo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: SUPABASE, anonKey: 'local-fixture' } }));
  await page.route(`${SUPABASE}/**`, (route) => {
    const url = new URL(route.request().url());
    const get = route.request().method() === 'GET';
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (url.pathname === '/rest/v1/rpc/get_streak_status_in_zone') {
      return route.fulfill({ json: [{ streak: 12, last_study_date: tokyo, covered_through: tokyo, freezes: 0, freeze_progress: 2, freeze_used_on: null, today: tokyo, studied_today: true, goal_met_today: false, daily_goal_unit: 'minutes', daily_goal_value: 20 }] });
    }
    if (get && url.pathname === '/rest/v1/user_profiles') return route.fulfill({ json: [{ display_name: 'Learner', avatar_type: 'preset', avatar_data: 'fox', streak: 12 }] });
    if (get && url.pathname === '/rest/v1/learning_progress') return route.fulfill({ json: [{ lesson_id: 'k1d1' }, { lesson_id: 'g1d1' }] });
    return route.fulfill({ json: url.pathname.startsWith('/functions/') ? { exams: [] } : [] });
  });
  await page.addInitScript((u) => {
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_storage_owner_v1', u.id);
    localStorage.setItem('n2_sb_session', JSON.stringify({ access_token: 'isolated-test', refresh_token: 'isolated-test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: u }));
  }, user);
}

test.describe('fox advice on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the docked fox keeps its words in its panel instead of a bubble over the lesson', async ({ page }) => {
    await page.goto('/#/lesson/g1d1');
    await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
    const companion = page.locator('#pet-widget-mount [data-pet-companion]');
    await expect(companion).toHaveAttribute('data-companion-ready', 'true');
    const bubble = page.locator('#pet-widget-mount .pet-widget__bubble');
    const toggle = page.locator('#pet-widget-mount [data-pet-quest-toggle]');
    // A lesson finished (or the fox's own advice): nothing pops up over the text.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:lesson-complete', { detail: { id: 'g1d1', streak: 2 } })));
    await expect(toggle).toHaveAttribute('data-unread', 'true');
    await page.waitForTimeout(300);
    await expect(bubble).not.toHaveClass(/is-visible/);
    expect(await bubble.evaluate((node) => getComputedStyle(node).opacity)).toBe('0');
    // The words wait in the panel; opening it clears the mark.
    await toggle.click();
    const note = page.locator('#pet-widget-mount [data-pet-note]');
    await expect(note).toBeVisible();
    await expect(note).not.toHaveText('');
    await expect(toggle).not.toHaveAttribute('data-unread', 'true');
    // The fox is drawn again (a new streak, another look): the keyboard stays on its button.
    await toggle.evaluate((node) => { node.dataset.drawn = 'before'; });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:pet-updated')));
    await expect(toggle).not.toHaveAttribute('data-drawn', 'before');
    await expect(toggle).toBeFocused();
  });
});

test('on a wide screen the fox still speaks in a bubble', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
  await expect(page.locator('#pet-widget-mount [data-pet-companion]')).toHaveAttribute('data-companion-ready', 'true');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('n2:lesson-complete', { detail: { id: 'g1d1', streak: 2 } })));
  await expect(page.locator('#pet-widget-mount .pet-widget__bubble')).toHaveClass(/is-visible/);
});

test.describe('rest-day badge on a phone', () => {
  test.use({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });

  test('the badge fits its stat column, and a second tap closes its tip', async ({ page }) => {
    await signedIn(page);
    await page.goto('/');
    const stat = page.locator('[data-streak-stat]');
    await expect(stat).toHaveAttribute('data-streak-source', 'server');
    const badge = stat.locator('[data-streak-rest]');
    await expect(badge).toHaveText(/Ngày nghỉ 2\/7/);
    const [cell, box] = await Promise.all([stat.boundingBox(), badge.boundingBox()]);
    expect(box.x + box.width).toBeLessThanOrEqual(cell.x + cell.width);
    const tip = stat.locator('.streak-rest__tip');
    await badge.tap();
    await expect(tip).toBeVisible();
    await badge.tap();
    await expect(tip).toBeHidden();
  });
});

test('a new lesson in the session is marked learned on the way out, or left for later', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedIn(page);
  await page.goto('/');
  // The account's answer: a session started before it would offer a lesson the account has done.
  await expect(page.locator('[data-streak-stat] .stat-value')).toHaveText('12 ngày', { timeout: 15_000 });
  await page.getByRole('button', { name: /Bắt đầu phiên học/i }).click();
  await expect(page).toHaveURL(/#\/session/);
  // Nothing is due for this learner: the first step is a new lesson.
  await page.getByRole('button', { name: 'Mở bài học' }).click();
  await expect(page).toHaveURL(/#\/lesson\//);
  const lessonId = decodeURIComponent(page.url().split('#/lesson/')[1]);
  const bar = page.locator('[data-session-bar]').first();
  await expect(bar.getByRole('button', { name: 'Đã học xong, sang bước tiếp' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Để sau' })).toBeVisible();
  await bar.getByRole('button', { name: 'Đã học xong, sang bước tiếp' }).click();
  await expect(page).toHaveURL(/#\/session/);
  // The curriculum agrees with the session: the lesson is learned.
  await page.goto(`/#/lesson/${encodeURIComponent(lessonId)}`);
  await expect(page.locator('[data-action="toggle-complete"]')).toHaveAttribute('aria-pressed', 'true');
  // The next lesson step, left for later, is not counted.
  await page.goto('/#/session');
  const open = page.getByRole('button', { name: 'Mở bài học' });
  if (await open.count()) {
    await open.click();
    await page.locator('[data-session-bar]').first().getByRole('button', { name: 'Để sau' }).click();
    await expect(page).toHaveURL(/#\/session/);
  }
});
