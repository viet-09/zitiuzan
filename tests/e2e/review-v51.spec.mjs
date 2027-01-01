// v51 review fixes: quick-search headwords, preview reload, onboarding gating for a
// returning learner, exam open in two tabs.
import { test, expect } from './support/test.mjs';

test.use({ serviceWorkers: 'block' });

const user = { id: 'learner-v51', email: 'v51@example.com', user_metadata: {}, app_metadata: {} };

/** A signed-in learner whose server rows are `rows` (table → array), served after `delay` ms. */
async function account(page, baseURL, { rows = {}, delay = 0 } = {}) {
  await page.route('**/config.json', (route) => route.fulfill({ json: { url: baseURL, anonKey: 'local-fixture' } }));
  await page.addInitScript((u) => {
    localStorage.setItem('n2_migrated_v1', '1');
    localStorage.setItem('n2_sb_session', JSON.stringify({
      access_token: 'isolated-test', refresh_token: 'isolated-test', expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
    }));
  }, user);
  await page.route('**/functions/v1/**', (route) => route.fulfill({ json: { exams: [] } }));
  await page.route('**/auth/v1/user', (route) => route.fulfill({ json: user }));
  await page.route('**/rest/v1/**', async (route) => {
    const request = route.request();
    const table = new URL(request.url()).pathname.split('/').pop();
    if (request.method() !== 'GET') return route.fulfill({ json: [] });
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    return route.fulfill({ json: rows[table] || [] }).catch(() => {});
  });
}

test.describe('preview reload', () => {
  test('a reload in a preview tab renders the preview state first, never the device\'s stored learner', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
    await expect(page.getByRole('complementary', { name: 'Chế độ xem thử' })).toBeVisible();
    // A previous learner's data sits in the real storage (an expired account), and the
    // first paint of #app is recorded with whether preview was already on.
    await page.addInitScript(() => {
      localStorage.setItem('n2_progress_v2', JSON.stringify({ g1d1: true, g1d2: true, k1d1: true }));
      window.__firstPaintPreview = null;
      new MutationObserver((_, observer) => {
        const app = document.getElementById('app');
        if (app && app.children.length) {
          window.__firstPaintPreview = document.documentElement.dataset.preview || 'no';
          observer.disconnect();
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    expect(await page.evaluate(() => window.__firstPaintPreview)).toBe('true');
    await expect(page.getByRole('complementary', { name: 'Chế độ xem thử' })).toBeVisible();
    // No extra "sign in to save" prompt on a plain reload.
    await expect(page.locator('.signin-nudge')).toHaveCount(0);
  });
});

test.describe('quick search headwords', () => {
  test('a word printed with alternatives shows the first as the headword and the rest below', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Xem thử không đăng nhập' }).click();
    await page.locator('.masthead [data-learn-search]').click();
    const input = page.getByRole('combobox', { name: 'Tìm kanji, từ vựng hoặc ngữ pháp' });
    await input.fill('douryou');
    const first = page.locator('.learn-result').first();
    await expect(first.locator('.learn-result__jp')).toHaveText('同僚');
    await expect(first.locator('.learn-result__alt')).toHaveText('Cũng ghi: 仕事仲間');
    await expect(first.locator('.learn-result__kana')).toHaveText('どうりょう');
    await input.fill('gakusha');
    await expect(page.locator('.learn-result').first().locator('.learn-result__jp')).toHaveText('学者');
    await expect(page.locator('.learn-result').first().locator('.learn-result__alt')).toHaveText('Cũng ghi: 言語学者');
  });
});

test.describe('first-run card and a returning learner', () => {
  async function watchOnboarding(page) {
    await page.addInitScript(() => {
      window.__onboardingShown = false;
      new MutationObserver(() => {
        const card = document.getElementById('onboarding');
        if (card && !card.hidden && card.children.length) window.__onboardingShown = true;
      }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
  }

  test('a returning learner on a new device never sees the first-run card while progress loads', async ({ page, baseURL }) => {
    await account(page, baseURL, {
      delay: 1200,
      rows: { learning_progress: [{ lesson_id: 'k1d1' }], user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 2 }] },
    });
    await watchOnboarding(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_progress_v2') || '{}').k1d1 === true)).toBe(true);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__onboardingShown)).toBe(false);
  });

  test('a new learner gets the card once the first pull confirms nothing is recorded', async ({ page, baseURL }) => {
    await account(page, baseURL, { delay: 600, rows: { user_profiles: [{ display_name: '', avatar_type: 'fox', streak: 0 }] } });
    await page.goto('/#/nowhere');
    await expect(page.locator('#onboarding').getByRole('heading', { name: 'Bạn định thi JLPT N2 kỳ nào?' })).toBeVisible();
  });
});

test.describe('tutor error advice', () => {
  test('an empty AI reply does not tell a signed-in learner to sign in', async ({ page, baseURL }) => {
    await account(page, baseURL, { rows: { user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 1 }] } });
    await page.goto('/#/tutor');
    await page.locator('#tutor-input').fill('こんにちは');
    await page.locator('#tutor-input').press('Enter');
    const error = page.locator('.chat-error');
    await expect(error).toBeVisible();
    await expect(error).toContainText('nội dung trống');
    await expect(error).not.toContainText('Nếu chưa đăng nhập');
    await expect(error).toContainText('hỏi lại theo cách khác');
  });
});

test.describe('mock exam: handing in, and two tabs', () => {
  const sitting = { level: 'N2', sitting: '2010-07', sections: ['vocab_grammar', 'reading', 'listening'].map((id) => ({
    id, parts: [{ part: '問題1', questions: Array.from({ length: 6 }, (_, i) => ({ number: i + 1, prompt: '選んでください。', options: ['一', '二', '三', '四'] })) }],
  })) };

  async function examAccount(page, baseURL) {
    await account(page, baseURL, { rows: { learning_progress: [{ lesson_id: 'k1d1' }], user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 1 }] } });
    await page.route('**/functions/v1/exam-fetch', (route) => {
      const body = route.request().postDataJSON() || {};
      return route.fulfill({ json: body.sitting ? sitting : { exams: [{ level: 'N2', sitting: '2010-07' }] } });
    });
  }

  test('handing in a part with open questions takes a second press; the top button is quiet', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await examAccount(page, baseURL);
    await page.goto('/#/exam');
    await page.locator('[data-action="pick-exam"]').first().click();
    const top = page.locator('.exam-advance-top');
    await expect(top).toHaveClass(/study-btn/);
    await top.click();
    await expect(top).toContainText('Còn 12 câu chưa làm · 0 câu đã đánh dấu · bấm lần nữa để nộp phần này');
    await expect(top).toBeFocused();
    await expect(page.locator('.exam-timer-phase')).toContainText('言語知識');
    // Answering in between asks again next time.
    await page.locator('.quiz-option').first().click();
    await expect(top).not.toContainText('bấm lần nữa');
    await top.click();
    await expect(top).toContainText('Còn 11 câu');
    await top.click();
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
  });

  test('the older tab pauses when the sitting is resumed in another, and can take it back', async ({ page, context, baseURL }) => {
    await examAccount(page, baseURL);
    await page.goto('/#/exam');
    await page.locator('[data-action="pick-exam"]').first().click();
    await page.locator('.quiz-option').first().click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1') || 'null')?.answers?.length)).toBe(1);

    const second = await context.newPage();
    await examAccount(second, baseURL);
    await second.goto('/#/exam');
    await second.getByRole('button', { name: 'Tiếp tục bài thi đang làm' }).click();
    await expect(second.locator('[data-timer]')).toBeVisible();

    // The first tab stops writing and says why.
    const notice = page.getByRole('heading', { name: 'Bài thi đang mở ở tab khác' });
    await expect(notice).toBeVisible();
    await expect(page.locator('[data-timer]')).toHaveCount(0);

    // An answer in the second tab is the saved one; the first tab picks it up when taken back.
    await second.locator('.quiz-question').nth(1).locator('.quiz-option').nth(2).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1') || 'null')?.answers?.length)).toBe(2);
    await page.getByRole('button', { name: 'Làm tiếp ở tab này' }).click();
    await expect(page.locator('[data-timer]')).toBeVisible();
    await expect(page.locator('.quiz-question').nth(1).locator('.quiz-option').nth(2)).toHaveClass(/selected/);
    await expect(second.getByRole('heading', { name: 'Bài thi đang mở ở tab khác' })).toBeVisible();
  });
});

test.describe('starting the day\'s session', () => {
  test('Bắt đầu phiên học on the hub opens step 1 at once, not a second overview', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await account(page, baseURL, { rows: { learning_progress: [{ lesson_id: 'k1d1' }], user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 1 }] } });
    await page.goto('/');
    const start = page.locator('#learning-hub').getByRole('button', { name: 'Bắt đầu phiên học' });
    await expect(start).toBeVisible();
    await start.click();
    await expect(page).toHaveURL(/#\/session$/);
    await expect(page.locator('[data-session-start]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Học theo kế hoạch' })).toHaveCount(0);
    expect(await page.evaluate(() => Boolean(JSON.parse(localStorage.getItem('n2_study_session_v1') || 'null')))).toBe(true);
    // Back on the hub the same button continues it.
    await page.goto('/');
    await expect(page.locator('#learning-hub').getByRole('button', { name: 'Tiếp tục phiên học' })).toBeVisible();
  });
});

test.describe('tutor chat', () => {
  test('Xóa hội thoại asks once more before wiping what the learner wrote', async ({ page, baseURL }) => {
    await account(page, baseURL, { rows: { user_profiles: [{ display_name: 'Learner', avatar_type: 'fox', streak: 1 }] } });
    await page.route('**/functions/v1/gemini-proxy', (route) => route.fulfill({ json: { text: 'はい、どうぞ。' } }));
    await page.goto('/#/tutor');
    await page.locator('#tutor-input').fill('わけにはいかない の意味は？');
    await page.locator('#tutor-input').press('Enter');
    await expect(page.locator('.chat-msg.user')).toHaveCount(1);
    const clear = page.locator('#tutor-clear-btn');
    await clear.click();
    await expect(clear).toHaveText('Bấm lần nữa để xóa 1 câu đã hỏi');
    await expect(page.locator('.chat-msg.user')).toHaveCount(1);
    await clear.click();
    await expect(page.locator('.chat-msg.user')).toHaveCount(0);
    await expect(clear).toContainText('Xóa hội thoại');
  });
});
