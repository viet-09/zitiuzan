// The Today page beside the guided session: what its button starts, and coming back in the middle of one.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block' });

/** A session of today under way, holding every kind of drill step. */
async function seedSession(page, stepIndex = 0) {
  await page.addInitScript((index) => {
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
    const drill = (kind, title, extra) => ({ kind, phase: kind, title, minutes: 3, ...extra });
    localStorage.setItem('n2_study_session_v1', JSON.stringify({
      day, minutes: 60, stepIndex: index, itemIndex: 0, startedAt: now.toISOString(),
      results: { answered: 0, correct: 0, cards: 0, remembered: 0, mistakes: [], lessons: [] },
      steps: [
        drill('vocab', 'Từ vựng', { keys: ['a', 'b', 'c'] }), drill('kanji', 'Hán tự', { keys: ['a', 'b', 'c'] }),
        drill('grammar', 'Ngữ pháp', { keys: ['a', 'b'] }), { kind: 'lesson', phase: 'new', title: 'Kiến thức mới', lessonId: 'k1d1', minutes: 10 },
        drill('dictation', 'Nghe chép', { lessonId: 'l1d1' }), { kind: 'summary', phase: 'summary', title: 'Tổng kết', minutes: 2 },
      ],
    }));
  }, stepIndex);
}

test('coming back to Hôm nay in the middle of a session with drill steps', async ({ page }) => {
  await setUp(page, 'account');
  await seedSession(page, 1);
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: 'Hôm nay học gì?' })).toBeVisible();
  const steps = page.locator('#learning-hub .session-preview li');
  await expect(steps).toHaveCount(5);
  await expect(steps.nth(0)).toContainText('Từ vựng');
  await expect(steps.nth(4)).toContainText('Nghe chép');
  await page.getByRole('button', { name: 'Tiếp tục phiên học' }).click();
  await expect(page.locator('.review-session__head')).toContainText('Bước 2/6 · Hán tự');
});
