// v79: the masthead bell. A dot until the newest release note is seen; the dialog with the
// notes, the feedback form and the learner's own items; the error toast's way into the form.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const bell = (page) => page.locator('#btn-notices');
const dialog = (page) => page.getByRole('dialog', { name: 'Thông báo' });
const box = (page) => dialog(page).getByRole('textbox', { name: /Bạn gặp lỗi gì/ });
const send = (page) => dialog(page).getByRole('button', { name: 'Gửi', exact: true });

/** The feedback table: what was sent, and the rows its reads answer with. `fail` refuses the next inserts, `slow` holds them. */
async function feedbackTable(page, rows = []) {
  const table = { sent: [], rows, fail: 0, slow: null };
  await page.route('**/rest/v1/app_feedback**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: table.rows });
    await table.slow;
    if (table.fail > 0) {
      table.fail -= 1;
      return route.fulfill({ status: 503, json: { message: 'upstream' } });
    }
    const body = route.request().postDataJSON();
    table.sent.push(body);
    table.rows = [{ id: 100 + table.sent.length, message: body.message, status: 'new', reply: null, created_at: new Date().toISOString() }, ...table.rows];
    return route.fulfill({ status: 201, body: '' });
  });
  return table;
}

/** The header is in the HTML; its buttons work once the page below it is drawn. */
const started = (page) => expect(page.locator('#learning-hub, .lesson-page').first()).toBeVisible();

async function open(page, mode, path = '/', rows = []) {
  await setUp(page, mode);
  const table = await feedbackTable(page, rows);
  await page.goto(path);
  await started(page);
  return table;
}

test('the bell tells of a new release until it is opened', async ({ page }) => {
  await open(page, 'account');
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý, có bản mới');
  await bell(page).click();
  await expect(dialog(page).getByRole('heading', { name: /^Bản v\d+/ }).first()).toBeVisible();
  await expect(dialog(page).locator('.release-note').first().getByRole('listitem').first()).toBeVisible();
  // Earlier releases are one tap away, not a wall of text.
  await expect(dialog(page).locator('.release-note').nth(1)).toBeHidden();
  await dialog(page).getByText('Các bản trước').click();
  await expect(dialog(page).locator('.release-note').nth(1)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý');
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý');
});

test('a tap during sign-in opens it: the address turning from nothing into #/ is the same page', async ({ page }) => {
  let load;
  const held = new Promise((resolve) => { load = resolve; });
  await page.route('**/js/notices.js*', async (route) => { await held; await route.continue(); });
  await open(page, 'account', '/#/');
  await page.evaluate(() => history.replaceState(null, '', location.pathname));
  await bell(page).click();
  await page.evaluate(() => { location.hash = '#/'; });
  load();
  await expect(dialog(page)).toBeVisible();
});

test('feedback is sent with what helps to find the fault, and shows up in the list', async ({ page }) => {
  const table = await open(page, 'account', '/#/lesson/k1d1');
  await bell(page).click();
  await expect(dialog(page).locator('#notices-mine')).toBeHidden(); // nothing sent yet
  // Nothing written: nothing goes out.
  await send(page).click();
  await box(page).fill('   ');
  await send(page).click();
  expect(table.sent).toEqual([]);

  await box(page).fill('Nút nghe không kêu <img src=x onerror=alert(1)>');
  await send(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('Đã gửi');
  await expect(box(page)).toHaveValue('');
  expect(table.sent).toHaveLength(1);
  const [{ message, context, ...rest }] = table.sent;
  expect(rest).toEqual({}); // who sent it and when is the server's word
  expect(message).toBe('Nút nghe không kêu <img src=x onerror=alert(1)>');
  expect(context).toMatchObject({ v: expect.stringMatching(/^\d+$/), page: '#/lesson/k1d1', screen: '1280×720', theme: 'light', installed: false, ua: expect.stringContaining('Mozilla') });
  expect(JSON.stringify(context)).not.toContain('a11y@example.com');

  const item = dialog(page).locator('.feedback-item').first();
  await expect(item).toContainText('Nút nghe không kêu <img src=x onerror=alert(1)>');
  await expect(item).toContainText('Đã nhận');
  await expect(dialog(page).locator('.feedback-item img')).toHaveCount(0);
});

test('a failed send keeps the text, also after closing the dialog', async ({ page }) => {
  const table = await open(page, 'account');
  table.fail = 1;
  await bell(page).click();
  await box(page).fill('Trang ôn tập trắng');
  await send(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('Chưa gửi được');
  await expect(box(page)).toHaveValue('Trang ôn tập trắng');
  await dialog(page).getByRole('button', { name: 'Đóng thông báo' }).click();
  await bell(page).click();
  await expect(box(page)).toHaveValue('Trang ôn tập trắng');
  await send(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('Đã gửi');
  expect(table.sent.map((row) => row.message)).toEqual(['Trang ôn tập trắng']);
});

test('closing the dialog while a message is on its way neither sends it twice nor loses it', async ({ page }) => {
  const table = await open(page, 'account');
  let answer;
  table.slow = new Promise((resolve) => { answer = resolve; });
  await bell(page).click();
  await box(page).fill('Mạng chậm');
  await send(page).click();
  await dialog(page).getByRole('button', { name: 'Đóng thông báo' }).click();
  await bell(page).click();
  await expect(box(page)).toHaveValue('Mạng chậm');
  await expect(dialog(page).getByRole('status')).toContainText('Đang gửi');
  await send(page).click();
  answer();
  await expect(dialog(page).getByRole('status')).toContainText('Đã gửi');
  await expect(box(page)).toHaveValue('');
  await expect(dialog(page).locator('.feedback-item')).toHaveCount(1);
  expect(table.sent.map((row) => row.message)).toEqual(['Mạng chậm']);
});

test('text not sent yet is still there after a reload', async ({ page }) => {
  await open(page, 'account');
  await bell(page).click();
  await box(page).fill('Đang gõ dở');
  await page.reload();
  await started(page);
  await bell(page).click();
  await expect(box(page)).toHaveValue('Đang gõ dở');
});

test('answers are shown as text under each item', async ({ page }) => {
  await open(page, 'account', '/', [
    { id: 3, message: 'Chữ bị che', status: 'fixed', reply: 'Đã sửa ở v80 <b>nhé</b>', created_at: '2026-12-22T05:00:00Z' },
    { id: 2, message: 'Thêm bài N1', status: 'wontfix', reply: 'App chỉ dạy N2', created_at: '2026-12-21T05:00:00Z' },
  ]);
  await bell(page).click();
  const items = dialog(page).locator('.feedback-item');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('Đã sửa');
  await expect(items.nth(0)).toContainText('Đã sửa ở v80 <b>nhé</b>');
  await expect(items.nth(1)).toContainText('Không sửa');
  await expect(items.nth(1)).toContainText('App chỉ dạy N2');
});

test('"Báo lỗi" on the error toast opens the form and sends where the error came from', async ({ page }) => {
  const table = await open(page, 'account', '/#/lesson/k1d1');
  await page.evaluate(() => { setTimeout(function broken() { throw new TypeError('boom for learner@example.com'); }); });
  const toast = page.locator('.app-health__toast[data-kind="error"]');
  await toast.getByRole('button', { name: 'Báo lỗi' }).click();
  await expect(toast).toHaveCount(0);
  await expect(box(page)).toBeFocused();
  await expect(box(page)).not.toHaveValue(''); // one tap sends it as it is
  await expect(dialog(page)).toContainText('boom for <email>');
  await send(page).click();
  await expect(dialog(page).getByRole('status')).toContainText('Đã gửi');
  expect(table.sent[0].context.error).toMatch(/^#\/lesson\/k1d1 TypeError: boom for <email> @ .*broken.*:\d+:\d+/);
});

test('a visitor reads the notes and is asked to sign in to write', async ({ page }) => {
  await open(page, 'preview');
  await bell(page).click();
  await expect(dialog(page).getByRole('heading', { name: /^Bản v\d+/ }).first()).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Đăng nhập để gửi góp ý' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.signin-nudge')).toContainText('Đăng nhập để gửi góp ý');
});

for (const [width, height] of [[360, 740], [390, 844], [768, 1024], [1440, 900]]) {
  test(`the bell and its dialog fit at ${width} px, on every kind of page`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, 'account');
    for (const path of ['#/', '#/tutor', '#/lesson/k1d1']) {
      await page.evaluate((hash) => { location.hash = hash; }, path);
      await expect(bell(page)).toBeVisible();
      const [mine, avatar, brand] = await Promise.all(['#btn-notices', '#btn-account', '.masthead-brand'].map((selector) => page.locator(selector).boundingBox()));
      expect(mine.width).toBeGreaterThanOrEqual(44);
      expect(mine.height).toBeGreaterThanOrEqual(44);
      expect(mine.x + mine.width, `beside the avatar on ${path}`).toBeLessThanOrEqual(avatar.x + 0.5);
      expect(brand.x + brand.width, `clear of the brand on ${path}`).toBeLessThanOrEqual(mine.x);
      await expect.poll(async () => (await page.locator('.masthead-brand').boundingBox()).height, { message: `the brand stays on one line on ${path}` }).toBeLessThan(26);
    }
    await bell(page).click();
    await expect(box(page)).toBeVisible();
    expect(await box(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), 'an iPhone zooms in on a smaller field').toBeGreaterThanOrEqual(16);
    expect(await dialog(page).evaluate((el) => el.querySelector('.modal-body').scrollWidth - el.querySelector('.modal-body').clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    for (const button of await dialog(page).getByRole('button').all()) {
      if (await button.isVisible()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
  });
}
