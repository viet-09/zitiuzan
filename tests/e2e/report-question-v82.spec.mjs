// v82: "Báo câu này" under a wrong answer opens the feedback form with the question's id in the text, and the
// bell tells when one of the learner's messages has been answered.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const bell = (page) => page.locator('#btn-notices');
const dialog = (page) => page.getByRole('dialog', { name: 'Thông báo' });
const box = (page) => dialog(page).getByRole('textbox', { name: /Bạn gặp lỗi gì/ });
const report = (page) => page.getByRole('button', { name: 'Báo câu này' });

/** The feedback table: how often it was read, what was sent, and the rows a read answers with. */
async function open(page, path, { storage = {}, rows = [] } = {}) {
  await setUp(page, 'account');
  const table = { reads: 0, sent: [], rows };
  await page.route('**/rest/v1/app_feedback**', (route) => {
    if (route.request().method() === 'GET') { table.reads += 1; return route.fulfill({ json: table.rows }); }
    const { message } = route.request().postDataJSON();
    table.sent.push(message);
    table.rows = [{ id: 100 + table.sent.length, message, status: 'new', reply: null, created_at: new Date().toISOString() }, ...table.rows];
    return route.fulfill({ status: 201, body: '' });
  });
  await page.addInitScript((items) => {
    localStorage.setItem('n2_storage_owner_v1', 'learner-a11y');
    for (const [key, value] of Object.entries(items)) if (localStorage.getItem(key) == null) localStorage.setItem(key, value);
  }, { n2_release_seen_v1: '999', ...storage });
  await page.goto(path);
  return table;
}

/** Answers the first question of a lesson, right or wrong. */
async function answerFirst(page, right) {
  const question = page.locator('.quiz-question[data-correct-idx]:not([data-correct-idx="-1"])').first();
  const correct = Number(await question.getAttribute('data-correct-idx'));
  await question.locator('.quiz-option').nth(right ? correct : correct ? 0 : 1).click();
  return question;
}

test('a wrong answer in a lesson is reported with its id, straight away or with more words', async ({ page }) => {
  const table = await open(page, '/#/lesson/k1d1');
  const question = await answerFirst(page, false);
  const key = await question.getAttribute('data-review-key');
  expect(key).toMatch(/^k1d1:q\d+$/);
  await question.getByRole('button', { name: 'Báo câu này' }).click();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveValue(`Câu ${key}: đề hoặc đáp án có vẻ sai.`);
  await page.keyboard.type(' Phải là câu 2.');
  await dialog(page).getByRole('button', { name: 'Gửi', exact: true }).click();
  await expect(dialog(page).getByRole('status')).toContainText('Đã gửi');
  expect(table.sent).toEqual([`Câu ${key}: đề hoặc đáp án có vẻ sai. Phải là câu 2.`]);
  await page.keyboard.press('Escape');
  await expect(question.getByRole('button', { name: 'Báo câu này' })).toBeFocused();
});

test('a right answer has nothing to report', async ({ page }) => {
  await open(page, '/#/lesson/k1d1');
  const question = await answerFirst(page, true);
  await expect(question.locator('.is-correct')).toHaveCount(1);
  await expect(report(page)).toHaveCount(0);
});

test('an exam question keeps the sitting in its id, and text written earlier stays', async ({ page }) => {
  const card = {
    key: 'exam:N2-2012-12:vocab_grammar:問題1:2', lessonId: 'exam:N2-2012-12', categoryId: 'kanji',
    prompt: '新しい《規則》を覚える。\n(1) きそく　(2) きぞく　(3) ぎそく　(4) ぎぞく', correctAnswer: '(1) きそく\nĐề N2 2012-12 · 問題1 漢字読み',
    options: [], correctIndex: -1, selectedAnswer: 'ぎそく', source: 'flashcard', attempts: 1, correctAttempts: 0, lapses: 1, intervalDays: 0,
    lastResult: 'wrong', dueAt: '2026-01-01T00:00:00.000Z', lastReviewedAt: '2025-12-31T00:00:00.000Z',
  };
  await open(page, '/#/review', { storage: { n2_reviews_v1: JSON.stringify([card]), n2_feedback_draft_v1: 'Chữ hơi nhỏ' } });
  await page.locator('[data-review-option]').nth(1).click();
  await report(page).click();
  await expect(box(page)).toHaveValue(`Chữ hơi nhỏ\nCâu ${card.key}: đề hoặc đáp án có vẻ sai.`);
});

test('the bell lights up when a message has been answered, until it is opened', async ({ page }) => {
  const rows = [{ id: 7, message: 'Câu k1d1:q0 sai', status: 'fixed', reply: 'Đã sửa ở v82', created_at: '2026-12-22T05:00:00Z' }];
  await open(page, '/', { storage: { n2_feedback_waiting_v1: '1' }, rows });
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý, có trả lời mới');
  await expect(bell(page)).toHaveAttribute('data-unseen', '');
  await bell(page).click();
  await expect(dialog(page).locator('.feedback-item')).toContainText('Đã sửa ở v82');
  await page.keyboard.press('Escape');
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý');
  await page.reload();
  await expect(page.locator('#learning-hub')).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý');
});

test('the app asks for answers only while a message waits, and says nothing until one comes', async ({ page }) => {
  const table = await open(page, '/');
  await expect(page.locator('#learning-hub')).toBeVisible();
  await bell(page).click();
  await box(page).fill('Nút nghe không kêu');
  await dialog(page).getByRole('button', { name: 'Gửi', exact: true }).click();
  await expect(dialog(page).locator('.feedback-item')).toContainText('Đã nhận');
  expect(await page.evaluate(() => localStorage.getItem('n2_feedback_waiting_v1'))).toBe('1');
  const before = table.reads;
  await page.reload();
  await expect.poll(() => table.reads).toBe(before + 1);
  await expect(bell(page)).toHaveAccessibleName('Thông báo và góp ý');
  await page.evaluate(() => localStorage.setItem('n2_feedback_waiting_v1', '0'));
  const reads = table.reads;
  await page.reload();
  await expect(page.locator('#learning-hub')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(table.reads).toBe(reads);
});
