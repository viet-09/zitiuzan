// v58 AI tutor: the server builds the prompt from a mode and structured context, so every
// test here stubs gemini-proxy and reads what the app sent. Chat with a lesson's context,
// "Hỏi gia sư về lỗi này" from Sổ lỗi sai, a mock exam's results and a drill (hint mode),
// the "Gia sư đang xem" chip and removing a part of it, "Giải thích thêm", generated
// practice (checked again in the browser, kept in the notebook as AI-made), the day's
// remaining AI uses, and a server not updated yet.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { readFileSync } from 'node:fs';
import { setUp } from './support/fixture-account.mjs';
import { routeExam, takeToResults } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block' });

const grammar = JSON.parse(readFileSync('data/book/grammar.json', 'utf8'));
const kanji = JSON.parse(readFileSync('data/book/kanji.json', 'utf8'));

const wrong = { attempts: 2, correctAttempts: 1, lapses: 2, intervalDays: 0, lastResult: 'wrong', lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-10T00:00:00Z' };
const choice = (lessonId, categoryId, question, index) => ({
  key: `${lessonId}:q${index}`, lessonId, categoryId, source: 'lesson-book', prompt: question.prompt, options: question.options,
  correctIndex: question.answerIndex, correctAnswer: question.options[question.answerIndex],
  selectedAnswer: question.options[(question.answerIndex + 1) % question.options.length], ...wrong,
});

const GOOD = { prompt: '{彼|かれ}は{少|すこ}し{疲|つか}れ（　）だ。', options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' };
const PRACTICE = { items: [
  GOOD,
  { prompt: '{雨|あめ}が{降|ふ}り（　）な{季節|きせつ}。', options: ['がち', 'ぎみ', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜がち gắn sau thân động từ để nói hay, dễ xảy ra theo thói quen; ぎみ chỉ là hơi có vẻ nhất thời.' },
  // Two options are the same once the furigana goes: never shown.
  { prompt: 'この{色|いろ}は{白|しろ}（　）。', options: ['っぽい', '{っぽい|っぽい}', 'がち', 'ぎみ'], answerIndex: 0, explanationVi: '' },
  // An answer outside the options: never shown.
  { prompt: '{寂|さび}し（　）な{顔|かお}。', options: ['げ', 'がち', 'ぎみ'], answerIndex: 5, explanationVi: '' },
] };

/**
 * A v58 gemini-proxy: answers by mode, reports the budget, and records every body.
 * `old: true` plays a v57 server: no protocol, no budget, and it needs `system`.
 */
async function stubProxy(page, { old = false, remaining = 18 } = {}) {
  const calls = [];
  let left = remaining;
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    calls.push(body);
    if (old) {
      if (!body.user && !body.audio) return route.fulfill({ status: 400, json: { error: 'Provide at least `user` text or `audio`' } });
      return route.fulfill({ json: { text: body.system ? 'Xin chào (máy chủ cũ).' : 'thiếu system' } });
    }
    if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 240 - left, limit: 240, remaining: left } } });
    left -= 1;
    const budget = { used: 240 - left, limit: 240, remaining: left };
    const texts = {
      'tutor.explain': 'Đáp án đúng là {っぽくて|っぽくて}: 〜っぽい nói khuynh hướng. Bạn thử nói: {水|みず}っぽい nghĩa là gì?',
      'tutor.chat': body.context?.detail === 'long' ? 'Giải thích kỹ hơn: 〜っぽい gắn sau danh từ…' : 'Đúng rồi! Câu tiếp theo: {禁止|きんし} nghĩa là gì?',
      'tutor.practice': JSON.stringify(PRACTICE),
    };
    return route.fulfill({ json: { protocol: 2, text: texts[body.mode] || 'OK', budget } });
  });
  return calls;
}

async function seedReviews(page, reviews) {
  await page.addInitScript((rows) => {
    if (!sessionStorage.getItem('seeded-v58')) {
      sessionStorage.setItem('seeded-v58', '1');
      localStorage.setItem('n2_reviews_v1', JSON.stringify(rows));
    }
  }, reviews);
}

async function seriousViolations(page, selector = 'body') {
  await page.evaluate(axeCore.source);
  return page.evaluate(async (scope) => (await window.axe.run(scope)).violations
    .filter((v) => ['critical', 'serious'].includes(v.impact))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`), selector);
}

for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 860 }]) {
  test.describe(`AI tutor on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('"Hỏi gia sư về lỗi này" in Sổ lỗi sai opens the tutor on that item, shows what it sees, and lets the learner remove it', async ({ page }) => {
      await setUp(page, 'account');
      const question = grammar.g1d1.practice[0];
      await seedReviews(page, [choice('g1d1', 'grammar', question, 0), choice('g1d1', 'grammar', grammar.g1d1.practice[1], 1), choice('k1d1', 'kanji', kanji.k1d1.practice[0], 0)]);
      const calls = await stubProxy(page);
      await page.goto('/#/mistakes');
      const item = page.locator('.nb-item').filter({ hasText: '牛乳' }).first();
      await item.getByRole('button', { name: 'Hỏi gia sư về lỗi này' }).click();
      const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('.chat-msg.model').first()).toContainText('Đáp án đúng là');
      // The furigana markup is rendered, not shown raw.
      await expect(sheet.locator('.chat-msg.model ruby').first()).toBeVisible();
      await expect(sheet.locator('.chat-msg.model').first()).not.toContainText('{');

      // What the app sent: a mode and the item, never a prompt it wrote.
      const opening = calls.find((call) => call.mode === 'tutor.explain');
      expect(opening.context.focus).toMatchObject({ key: 'g1d1:q0', answer: question.options[question.answerIndex], source: 'book' });
      expect(opening.context.focus.chosen).toBe(question.options[(question.answerIndex + 1) % question.options.length]);
      expect(opening.context.lessonId).toBe('g1d1');
      expect(opening.context.lang).toBe('vi');
      // An explanation that may be shared carries the item alone: no memory, no other mistakes.
      expect(opening.context.mistakes).toBeUndefined();
      expect(opening.context.memory).toBeUndefined();

      // The chip says what the tutor is looking at.
      const chip = sheet.locator('[data-tutor-context]');
      await expect(chip).toContainText('Gia sư đang xem:');
      await expect(chip).toContainText('Câu bạn hỏi');
      await chip.locator('summary').click();
      await expect(chip.getByRole('button', { name: /Bỏ câu bạn hỏi/ })).toBeVisible();
      await expect(chip).toContainText('Bài học');
      await expect(chip).toContainText('Lỗi gần đây');
      // The remaining uses, calmly.
      await expect(sheet.locator('[data-tutor-budget]')).toHaveText(/Còn 1[67] lượt hỏi AI hôm nay/);

      // Remove the item: the next turn no longer carries it.
      await chip.getByRole('button', { name: /Bỏ câu bạn hỏi/ }).click();
      await expect(sheet.locator('[data-tutor-context]')).not.toContainText('Câu bạn hỏi');
      await sheet.locator('#tutor-input').fill('Vì sao vậy?');
      await sheet.locator('#tutor-input').press('Enter');
      await expect(sheet.locator('.chat-msg.model')).toHaveCount(2);
      const turn = calls.filter((call) => call.mode === 'tutor.chat').at(-1);
      expect(turn.user).toBe('Vì sao vậy?');
      expect(turn.context.focus).toBeUndefined();
      expect(turn.context.mistakes.map((m) => m.key)).toContain('g1d1:q1');
      expect(turn.context.lessonId).toBe('g1d1');
      expect(turn.system).toBeUndefined();
      expect(turn.history.length).toBe(1);
      await expect(sheet.locator('[data-tutor-budget]')).toHaveText('Còn 16 lượt hỏi AI hôm nay');
      expect(await seriousViolations(page, '.tutor-modal-card')).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

      // Closing the sheet leaves the notebook where it was; leaving the page closes it too.
      await sheet.getByRole('button', { name: 'Đóng gia sư AI' }).click();
      await expect(sheet).toHaveCount(0);
      await expect(page.locator('h1').filter({ hasText: 'Sổ lỗi sai' })).toBeVisible();
      await page.locator('.nb-item').first().getByRole('button', { name: 'Hỏi gia sư về lỗi này' }).click();
      await expect(sheet).toBeVisible();
      await page.evaluate(() => { location.hash = '#/review'; });
      await expect(sheet).toHaveCount(0);
      expect(await page.evaluate(() => document.body.classList.contains('modal-open'))).toBe(false);
    });
  });
}

test('chat from a lesson sends its id, "Giải thích thêm" asks for a longer answer, and the prompt is never the browser\'s once the server is known', async ({ page }) => {
  await setUp(page, 'account');
  const calls = await stubProxy(page);
  await page.goto('/#/lesson/g1d1');
  await page.locator('.tutor-lesson-btn').first().click();
  const modal = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
  await expect(modal.locator('.chat-msg.model').first()).toContainText('Câu tiếp theo');
  const opening = calls.find((call) => call.mode === 'tutor.chat');
  expect(opening.context.lessonId).toBe('g1d1');
  expect(opening.context.focus).toBeUndefined();
  await expect(modal.locator('[data-tutor-context] summary')).toContainText('Bài học');
  await modal.getByRole('button', { name: 'Giải thích thêm' }).click();
  await expect(modal.locator('.chat-msg.model')).toHaveCount(2);
  await expect(modal.locator('.chat-msg.model').last()).toContainText('Giải thích kỹ hơn');
  const more = calls.filter((call) => call.mode === 'tutor.chat').at(-1);
  expect(more.context.detail).toBe('long');
  expect(more.user).toBe('Giải thích thêm');
  expect(more.system).toBeUndefined();
  // Once the longer answer is there, the button is not offered again for it.
  await expect(modal.getByRole('button', { name: 'Giải thích thêm' })).toHaveCount(0);
  // The language preference rides along.
  await modal.locator('[data-tutor-lang]').selectOption('ja');
  await modal.locator('#tutor-input').fill('もう一度');
  await modal.locator('#tutor-input').press('Enter');
  await expect(modal.locator('.chat-msg.model')).toHaveCount(3);
  expect(calls.filter((call) => call.mode === 'tutor.chat').at(-1).context.lang).toBe('ja');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_tutor_prefs_v1')).lang)).toBe('ja');
});

test('"Tạo 3 câu luyện tương tự" shows only well-formed questions, answers them in place, and keeps one in the notebook as AI-made', async ({ page }) => {
  await setUp(page, 'account');
  await seedReviews(page, [choice('g1d1', 'grammar', grammar.g1d1.practice[0], 0)]);
  const calls = await stubProxy(page);
  await page.goto('/#/mistakes');
  await page.getByRole('button', { name: 'Hỏi gia sư về lỗi này' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
  await sheet.getByRole('button', { name: 'Tạo 3 câu luyện tương tự' }).click();
  const panel = sheet.locator('[data-tutor-practice]');
  await expect(panel).toContainText('3 câu luyện tương tự');
  await expect(panel).toContainText('AI tạo');
  // The stub sent 4; two break the rules and never show.
  await expect(panel.locator('.tutor-practice__item')).toHaveCount(2);
  await expect(panel).not.toContainText('白');
  await expect(panel).not.toContainText('寂');
  const request = calls.find((call) => call.mode === 'tutor.practice');
  expect(request.context.focus.key).toBe('g1d1:q0');
  expect(request.context.focus.chosen, 'shared practice is written without the learner\'s own answer').toBe('');
  const first = panel.locator('.tutor-practice__item').first();
  await first.locator('.quiz-option').nth(1).click();
  await expect(first.locator('.tutor-practice__feedback')).toContainText('Chưa đúng');
  await expect(first.locator('.quiz-option.is-correct')).toContainText('ぎみ');
  await first.getByRole('button', { name: 'Thêm vào Sổ lỗi sai' }).click();
  await expect(first).toContainText('Đã thêm vào Sổ lỗi sai');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_ai_practice_v1')));
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatchObject({ source: 'ai', answerIndex: 0, lessonId: 'g1d1' });

  await sheet.getByRole('button', { name: 'Đóng gia sư AI' }).click();
  await page.reload();
  const section = page.locator('[data-aip-section]');
  await expect(section).toContainText('Câu luyện do AI tạo');
  await expect(section).toContainText('đồng bộ theo tài khoản');
  await section.locator('.quiz-option').first().click();
  await expect(section).toContainText('Đúng.');
  await section.getByRole('button', { name: 'Xóa câu này' }).click();
  await expect(page.locator('[data-aip-section]')).toHaveCount(0);
});

test('a mock exam\'s wrong answer opens the tutor on it, with the learner\'s answer and the right one', async ({ page }) => {
  await setUp(page, 'account');
  await routeExam(page);
  const calls = await stubProxy(page);
  await page.goto('/#/exam');
  await takeToResults(page, 'real');
  const wrongItem = page.locator('.exam-review-item').first();
  await expect(wrongItem).toContainText('新しい規則を覚える');
  // v111: no authored explanation in the fixture, so nothing calls AI until
  // the learner taps the manual ask button.
  expect(calls.filter((call) => call.mode === 'tutor.explain')).toHaveLength(0);
  await wrongItem.getByRole('button', { name: 'Hỏi gia sư về lỗi này' }).click();
  const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
  await expect(sheet.locator('.chat-msg.model:not(.chat-loading)').first()).toBeVisible();
  const opening = calls.find((call) => call.mode === 'tutor.explain');
  expect(opening.context.focus.prompt).toContain('規則');
  expect(opening.context.focus.options).toHaveLength(4);
  expect(opening.context.focus.source).toBe('exam');
  expect(opening.context.focus.answer).toMatch(/きそく/);
  expect(opening.context.focus.chosen).toMatch(/ぎそく/);
  await expect(sheet.locator('[data-tutor-context] summary')).toContainText('問題1');
  await sheet.getByRole('button', { name: 'Đóng gia sư AI' }).click();
  await expect(page.getByRole('heading', { name: /Kết quả: 1\/13 câu đúng/ })).toBeVisible();
});

test('a drill opens the tutor in hint mode: "Gợi ý thay vì đáp án" is on and sent', async ({ page }) => {
  await setUp(page, 'account');
  const calls = await stubProxy(page);
  await page.addInitScript(() => { localStorage.setItem('n2_progress_v2', JSON.stringify({ k1d1: true, k1d2: true })); });
  await page.goto('/#/kanji/meaning');
  const option = page.locator('[data-kq-option]').first();
  await option.waitFor();
  // Answer wrong on purpose: pick an option that is not the right one.
  const options = page.locator('[data-kq-option]');
  const count = await options.count();
  let clicked = false;
  for (let i = 0; i < count && !clicked; i += 1) {
    await options.nth(i).click();
    clicked = true;
  }
  const feedback = page.locator('[data-kq-feedback]');
  await expect(feedback).toBeVisible();
  // An option that happened to be right: the next question is answered with another one
  // (v59: as many times as it takes, so a lucky round never leaves the test without a mistake).
  for (let attempt = 1; attempt < 6 && await feedback.evaluate((el) => el.classList.contains('is-right')); attempt += 1) {
    await page.locator('[data-kq-next]').click();
    await page.locator('[data-kq-option]').nth(attempt % 4).click();
    await expect(feedback).toBeVisible();
  }
  const ask = page.locator('[data-kq-feedback].is-wrong').getByRole('button', { name: 'Hỏi gia sư về lỗi này' });
  await ask.click();
  const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
  await expect(sheet.locator('.chat-msg.model:not(.chat-loading)').first()).toBeVisible();
  await expect(sheet.getByRole('checkbox', { name: 'Gợi ý thay vì đáp án' })).toBeChecked();
  const opening = calls.find((call) => call.mode === 'tutor.explain' && call.context.socratic);
  expect(opening.context.socratic).toBe(true);
  expect(opening.context.focus.kind).toMatch(/^kanji-/);
  // The drill is still there behind the sheet.
  await sheet.getByRole('button', { name: 'Đóng gia sư AI' }).click();
  await expect(page.locator('[data-kq-feedback]')).toBeVisible();
});

test('a server not updated yet still answers: the app sends its fallback prompt, and practice says it needs the new server', async ({ page }) => {
  await setUp(page, 'account');
  const calls = await stubProxy(page, { old: true });
  await page.goto('/#/lesson/g1d1');
  await page.locator('.tutor-lesson-btn').first().click();
  const modal = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
  await expect(modal.locator('.chat-msg.model').first()).toContainText('Xin chào (máy chủ cũ).');
  const opening = calls.find((call) => call.mode === 'tutor.chat');
  expect(opening.system).toContain('Act as my expert Japanese language teacher');
  expect(opening.user).toBeTruthy();
  // No remaining-uses line from a server that does not report it.
  await expect(modal.locator('[data-tutor-budget]')).toBeHidden();
  await modal.locator('#tutor-input').fill('こんにちは');
  await modal.locator('#tutor-input').press('Enter');
  await expect(modal.locator('.chat-msg.model')).toHaveCount(2);
  expect(calls.filter((call) => call.mode === 'tutor.chat').at(-1).system).toContain('Act as my expert');
  await modal.getByRole('button', { name: 'Tạo 3 câu luyện tương tự' }).click();
  await expect(modal.locator('[data-tutor-practice]')).toContainText('Máy chủ AI chưa được cập nhật');
  expect(calls.some((call) => call.mode === 'tutor.practice')).toBe(false);
});

test('the remaining uses come from the server before the first question, and a spent budget says so calmly', async ({ page }) => {
  await setUp(page, 'account');
  await page.route('**/functions/v1/gemini-proxy', (route) => {
    const body = route.request().postDataJSON() || {};
    if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 222, limit: 240, remaining: 18 } } });
    return route.fulfill({ status: 429, json: { protocol: 2, reason: 'user', error: 'Bạn đã dùng hết lượt AI hôm nay. Hãy thử lại vào ngày mai.', budget: { used: 240, limit: 240, remaining: 0 } } });
  });
  await page.goto('/#/tutor');
  const line = page.locator('[data-tutor-budget]');
  // v108: opening the tutor calls nothing; the spent budget shows on the ask tap.
  await expect(page.locator('.chat-error')).toHaveCount(0);
  await page.locator('[data-tutor-ask-first]').click();
  await expect(page.locator('.chat-error')).toContainText('Bạn đã dùng hết lượt AI hôm nay');
  await expect(line).toHaveText('Hôm nay đã dùng hết lượt hỏi AI — ngày mai dùng tiếp được.');
  await expect(page.locator('.chat-error')).toContainText('Bạn vẫn có thể học bài và ôn lỗi sai bình thường');
});

test('an answer that comes after the learner left the tutor is still in the conversation', async ({ page }) => {
  await setUp(page, 'account');
  await stubProxy(page);
  let release;
  let held = new Promise((resolve) => { release = resolve; });
  const isQuestion = (request) => String(request.postDataJSON()?.user).startsWith('Câu thứ');
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    if (isQuestion(route.request())) await held;
    return route.fallback();
  });
  const go = (hash) => page.evaluate((to) => { location.hash = to; }, hash);
  const ask = async (text) => {
    await page.locator('#tutor-input').fill(text);
    await page.locator('#tutor-input').press('Enter');
    await expect(page.locator('.chat-msg.user').last()).toContainText(text);
  };
  const answers = page.locator('.chat-msg.model:not(.chat-loading)');
  await page.goto('/#/tutor');
  // v108: no opening call until the learner asks.
  await expect(answers).toHaveCount(0);
  await page.locator('[data-tutor-ask-first]').click();
  await expect(answers).toHaveCount(1);

  // Back before the answer: it shows up when it comes.
  await ask('Câu thứ nhất?');
  await go('#/stats');
  await expect(page.locator('#tutor-input')).toHaveCount(0);
  await go('#/tutor');
  await expect(page.locator('.chat-msg.user')).toHaveCount(1);
  release();
  await expect(answers).toHaveCount(2);

  // Still away when it comes: there on return.
  held = new Promise((resolve) => { release = resolve; });
  await ask('Câu thứ hai?');
  await go('#/stats');
  await expect(page.locator('#tutor-input')).toHaveCount(0);
  const reply = page.waitForResponse((res) => res.url().includes('gemini-proxy') && isQuestion(res.request()));
  release();
  await reply;
  await go('#/tutor');
  await expect(page.locator('.chat-msg.user')).toHaveCount(2);
  await expect(answers).toHaveCount(3);

  // The conversation cleared before it comes: the answer to a question that is gone stays out.
  held = new Promise((resolve) => { release = resolve; });
  await ask('Câu thứ ba?');
  await go('#/stats');
  await expect(page.locator('#tutor-input')).toHaveCount(0);
  await go('#/tutor');
  await page.locator('#tutor-clear-btn').click();
  await page.locator('#tutor-clear-btn').click();
  await expect(page.locator('.chat-msg.user')).toHaveCount(0);
  await expect(answers).toHaveCount(0); // v108: clearing calls nothing either
  const dropped = page.waitForResponse((res) => res.url().includes('gemini-proxy') && isQuestion(res.request()));
  release();
  await dropped;
  await page.waitForTimeout(150);
  await expect(answers).toHaveCount(0);
});
