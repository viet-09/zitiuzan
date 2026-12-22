// v80 "Luyện theo dạng": the list of question types, a set marked answer by answer, what is recorded,
// the next set, a lost connection, the day's limit, and leaving in the middle.
import { test, expect } from './support/test.mjs';
import { setUp } from './support/fixture-account.mjs';
import { SUPABASE } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

const q = (number, prompt, options, extra = {}) => ({ number, prompt, options, ...extra });

/** What exam-fetch serves for a sitting: its year is in every question, no key anywhere. */
const content = (sitting) => ({
  level: 'N2', sitting,
  sections: [
    { id: 'vocab_grammar', nameJa: '言語知識', parts: [
      { part: '問題1', instructionJa: '＿＿の言葉の読み方として最もよいものを選びなさい。', questions: [
        q(1, `${sitting} {拡張|かくちょう}工事が始まった。`, ['かくちょう', 'かくちょ', 'こうちょう', 'こうちょ']),
        q(2, `${sitting} 新しい《規則》を覚える。`, ['きそく', 'きぞく', 'ぎそく', 'ぎぞく']),
        q(3, `${sitting} 《湿気》が多い。`, ['しっけ', 'しつけ', 'しっき', 'しつき']),
      ] },
    ] },
    { id: 'reading', nameJa: '読解', parts: [
      { part: '問題10', instructionJa: '次の文章を読んで、後の問いに答えなさい。',
        passages: [{ id: 'p1', text: '本文A。日本の夏は暑い。' }, { id: 'p2', text: '本文B。冬は寒い。' }],
        questions: [
          q(55, '本文Aで言いたいことは何か。', ['夏は暑い', '春がいい', '秋がいい', '冬がいい'], { passageId: 'p1' }),
          q(56, '本文Bで言いたいことは何か。', ['冬は寒い', '夏がいい', '春がいい', '秋がいい'], { passageId: 'p2' }),
        ] },
    ] },
  ],
});

/** The exam functions: the key is always the first option. `state.fail` is the status of the next refusals. */
async function routeDrill(page, sittings = ['2010-07', '2018-07', '2012-12', '2014-07']) {
  const state = { checks: [], fetched: [], fail: [] };
  await page.route(`${SUPABASE}/functions/v1/exam-fetch`, (route) => {
    const { sitting } = route.request().postDataJSON() || {};
    if (sitting) state.fetched.push(sitting);
    return route.fulfill({ json: sitting ? content(sitting) : { exams: sittings.map((name) => ({ level: 'N2', sitting: name })) } });
  });
  await page.route(`${SUPABASE}/functions/v1/exam-check`, (route) => {
    const body = route.request().postDataJSON();
    const status = state.fail.shift();
    if (status === 0) return route.abort('internetdisconnected');
    if (status) return route.fulfill({ status, json: { error: 'refused' } });
    state.checks.push(body);
    return route.fulfill({ json: { check: { gradable: true, is_correct: body.selectedIndex === 0, correct_index: 0, remaining: 299 } } });
  });
  return state;
}

const option = (page, number, index) => page.locator('.quiz-question').filter({ hasText: `(${number})` }).locator('[data-action="quiz-option"]').nth(index);
const verdicts = (page) => page.locator('.exam-check-result');
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem(name) || 'null'), key);

test('from the exam page to a set: marked at once, recorded once, then the next sitting', async ({ page }) => {
  await setUp(page, 'account');
  const state = await routeDrill(page);
  await page.goto('/#/exam');
  await page.getByRole('link', { name: /Luyện theo dạng/ }).click();
  await expect(page.locator('[data-route-heading]')).toHaveText('Luyện theo dạng');
  await expect(page.locator('.exam-weak__link')).toHaveCount(14);
  await page.locator('a[href="#/exam/drill/kanji-reading"]').click();

  // The oldest sitting that is not held back.
  await expect(page.locator('[data-drill-about]')).toContainText('Đề 2012-12 · 3 câu · nên làm trong 45 giây');
  expect(state.fetched).toEqual(['2012-12']);
  await option(page, 1, 0).click();
  await expect(verdicts(page)).toHaveText('✓ Đúng.');
  await expect(page.locator('.quiz-question').first()).toBeFocused();
  await option(page, 2, 2).click();
  await expect(verdicts(page).nth(1)).toContainText('Chưa đúng — đáp án đúng là (1) きそく');
  await expect(option(page, 2, 2)).toHaveClass(/is-incorrect/);
  await expect(option(page, 2, 0)).toHaveClass(/is-correct/);
  await expect(option(page, 2, 1)).toBeDisabled();
  await expect(page.locator('.quiz-question').nth(1).getByRole('button', { name: /Hỏi gia sư/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Báo câu này' })).toHaveAttribute('data-report', 'exam:N2-2012-12:vocab_grammar:問題1:2');
  await expect(page.locator('[data-drill-end]')).toBeEmpty();
  await option(page, 3, 0).click();
  await expect(page.locator('[data-drill-end]')).toContainText('Hết bộ · đúng 2/3 câu');
  await expect(page.locator('[data-drill-end]')).toContainText('khoảng 45 giây');
  expect(state.checks.map((check) => [check.sitting, check.section, check.part, check.number, check.selectedIndex]))
    .toEqual([['2012-12', 'vocab_grammar', '問題1', 1, 0], ['2012-12', 'vocab_grammar', '問題1', 2, 2], ['2012-12', 'vocab_grammar', '問題1', 3, 0]]);

  // One card for the wrong answer, three answers in the day's log.
  const cards = (await stored(page, 'n2_reviews_v1')).filter((review) => review.key.includes('2012-12'));
  expect(cards).toHaveLength(1);
  expect(cards[0].prompt).toContain('規則');
  expect(cards[0].correctAnswer).toContain('きそく');
  const days = Object.values((await stored(page, 'n2_activity_log_v1')).days);
  expect([days.reduce((sum, day) => sum + (day.a || 0), 0), days.reduce((sum, day) => sum + (day.c || 0), 0)]).toEqual([3, 2]);
  expect((await stored(page, 'n2_exam_drill_v1'))['kanji-reading|2012-12'].v).toEqual([2, 3]);

  await page.getByRole('button', { name: 'Bộ tiếp theo' }).click();
  await expect(page.locator('[data-drill-about]')).toContainText('Đề 2014-07');
  await expect(verdicts(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Các dạng' }).click();
  await expect(page.locator('a[href="#/exam/drill/kanji-reading"]')).toContainText('1 bộ · đúng 67%');
  await expect(page.locator('a[href="#/exam/drill/orthography"]')).toContainText('Chưa làm');
});

test('a reading set: each passage above its own question; nothing of it becomes a card', async ({ page }) => {
  await setUp(page, 'account');
  await routeDrill(page);
  await page.goto('/#/exam/drill/reading-short');
  await expect(page.locator('.quiz-question')).toHaveCount(2);
  const order = await page.locator('.passage-block, .quiz-question').evaluateAll((nodes) => nodes.map((node) => (node.matches('.passage-block') ? node.textContent.trim().slice(0, 3) : node.dataset.key.split(':').pop())));
  expect(order).toEqual(['本文A', '55', '本文B', '56']);
  await option(page, 55, 3).click();
  await option(page, 56, 0).click();
  await expect(page.locator('[data-drill-end]')).toContainText('đúng 1/2 câu');
  expect(((await stored(page, 'n2_reviews_v1')) || []).filter((review) => review.key.includes('2012-12'))).toEqual([]);
});

test('a lost connection keeps the set: the learner taps again; the day\'s limit says so', async ({ page }) => {
  await setUp(page, 'account');
  const state = await routeDrill(page);
  await page.goto('/#/exam/drill/kanji-reading');
  state.fail = [0, 429];
  await option(page, 1, 0).click();
  await expect(page.locator('.quiz-question').first()).toContainText('Chưa chấm được câu này. Kiểm tra mạng rồi chạm lại đáp án.');
  await option(page, 1, 0).click();
  await expect(page.locator('.quiz-question').first()).toContainText('Hôm nay bạn đã chấm đủ 300 câu đề thi.');
  await option(page, 1, 0).click();
  await expect(verdicts(page)).toHaveText('✓ Đúng.');
  expect(state.checks).toHaveLength(1);
});

test('leaving in the middle and coming back finds the same set, half done; the sitting being taken is never drilled', async ({ page }) => {
  await setUp(page, 'account');
  const state = await routeDrill(page);
  await page.addInitScript(() => localStorage.setItem('n2_exam_session_v1', JSON.stringify({
    userId: 'learner-a11y', level: 'N2', sitting: '2012-12', phaseIndex: 0, phaseDeadline: Date.now() + 3_600_000, answers: [['vocab_grammar:問題1:1', 1]], flags: [],
  })));
  await page.goto('/#/exam/drill/kanji-reading');
  await expect(page.locator('[data-drill-about]')).toContainText('Đề 2014-07');
  await option(page, 1, 1).click();
  await expect(verdicts(page)).toHaveCount(1);
  await page.evaluate(() => { location.hash = '#/exam/drill'; });
  await page.locator('a[href="#/exam/drill/kanji-reading"]').click();
  await expect(page.locator('[data-drill-about]')).toContainText('Đề 2014-07');
  await expect(verdicts(page)).toHaveCount(1);
  expect(state.fetched).toEqual(['2014-07']);
});

test('a due exam card that needs its passage is offered on Hôm nay and Ôn tập, and never opens a lesson that does not exist', async ({ page }) => {
  await setUp(page, 'account');
  await page.addInitScript(() => localStorage.setItem('n2_reviews_v1', JSON.stringify([{
    key: 'exam:N2-2012-12:reading:問題10:55', lessonId: 'exam:N2-2012-12', categoryId: 'reading', prompt: '筆者の考えはどれか。\n(1) 一　(2) 二', correctAnswer: '(1) 一',
    source: 'flashcard', attempts: 1, lapses: 1, lastResult: 'wrong', dueAt: '2026-01-01T00:00:00.000Z', lastReviewedAt: '2025-12-31T00:00:00.000Z',
  }])));
  await page.goto('/');
  await page.getByText('Hoặc chọn từng bài trong kế hoạch').click();
  // Another session length draws the page again, and so does data arriving from the account; what was opened stays open.
  await page.locator('.session-settings summary').click();
  await page.locator('[data-study-minutes]').selectOption('15');
  await page.locator('[data-study-minutes]').blur();
  await page.evaluate(() => import('/js/study-state-sync.js').then(({ redrawIfIdle }) => redrawIfIdle()));
  await page.locator('.plan-item', { hasText: 'Ôn đến hạn' }).getByRole('button').click();
  await expect(page).toHaveURL(/#\/review$/);
  await expect(page.locator('[data-route-heading]')).toHaveText('Có câu cần ôn lại');
  const due = page.locator('.context-review-list', { hasText: 'Câu sai trong đề thi' });
  await expect(due).toContainText('1 câu đến hạn ôn');
  await expect(page.locator('[data-review-lesson]')).toHaveCount(0);
  await expect(page.locator('.exam-card a[href="#/exam/drill"]')).toBeVisible();
  await due.getByRole('button').click();
  await expect(page.locator('.notebook-drill')).toContainText('筆者の考え');
});

for (const width of [360, 390, 768, 1440]) {
  test(`the list and a finished set fit ${width} px, with targets a thumb can hit`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await setUp(page, 'account');
    await routeDrill(page);
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      const small = await page.locator('.exam-drill a:visible, .exam-drill button:visible').evaluateAll((nodes) => nodes
        .map((node) => [node.textContent.trim().slice(0, 30), Math.round(node.getBoundingClientRect().height)]).filter(([, height]) => height < 44));
      expect(small).toEqual([]);
    };
    await page.goto('/#/exam/drill');
    await expect(page.locator('.exam-weak__link')).toHaveCount(14);
    await fits();
    await page.goto('/#/exam/drill/reading-short');
    await option(page, 55, 3).click();
    await option(page, 56, 0).click();
    await expect(page.getByRole('button', { name: 'Bộ tiếp theo' })).toBeVisible();
    await fits();
  });
}

// --- v84: a set as a step of the daily session ---

/** A learner with twelve finished lessons: real exam questions join the plan. */
async function setUpLearner(page) {
  await setUp(page, 'account');
  const done = Array.from({ length: 12 }, (_, i) => ({ lesson_id: `${i < 6 ? 'k' : 'v'}1d${(i % 6) + 1}` }));
  await page.route(`${SUPABASE}/rest/v1/learning_progress*`, (route) => route.fulfill({ json: route.request().method() === 'GET' ? done : [] }));
}
const stepNames = (page, list) => page.locator(`${list} li strong`).allTextContents();

test('v84: the Today button starts the plan it shows, real exam questions included; a set counts in the session', async ({ page }) => {
  await setUpLearner(page);
  const state = await routeDrill(page);
  await page.goto('/#/');
  const preview = page.locator('#learning-hub .session-preview');
  await expect(preview).toContainText('Đọc Hán tự · câu của đề N2 các năm');
  const shown = await stepNames(page, '#learning-hub .session-preview');
  await page.getByRole('button', { name: 'Bắt đầu phiên học' }).click();
  await expect(page.locator('.review-session__head')).toContainText('Đề thật');
  const listed = await stepNames(page, '.session-steps');
  expect(listed.length).toBe(shown.length + 1); // and the summary
  await expect(page.locator('[data-route-heading]')).toHaveText('Đọc Hán tự');
  await expect(page.locator('.study-session .eyebrow').first()).toHaveText('Đề thật · khoảng 3 phút');
  await expect(page.locator('.quiz-question').first()).toBeFocused();

  await option(page, 1, 0).click();
  await option(page, 2, 2).click();
  await expect(page.getByRole('button', { name: 'Bỏ qua bước này' })).toBeVisible();
  await option(page, 3, 0).click();
  await expect(page.locator('[data-drill-end]')).toContainText('Hết bộ · đúng 2/3 câu');
  await expect(page.getByRole('button', { name: 'Bộ tiếp theo' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Xong, sang bước tiếp' })).toBeFocused();
  const { results } = await stored(page, 'n2_study_session_v1');
  expect([results.answered, results.correct]).toEqual([3, 2]);
  expect(results.mistakes).toEqual([{ prompt: '2012-12 新しい《規則》を覚える。', correctAnswer: 'きそく', lessonId: 'exam:N2-2012-12' }]);

  // After a reload the finished set is not asked again, and nothing is counted twice.
  await page.reload();
  await expect(page.locator('.study-session')).toContainText('Bạn đã làm xong bước này: đúng 2/3 câu.');
  await page.getByRole('button', { name: 'Xong, sang bước tiếp' }).click();
  await expect(page.locator('.review-session__head')).toContainText('Bước 2/');
  expect(state.checks).toHaveLength(3);
  expect((await stored(page, 'n2_study_session_v1')).results.answered).toBe(3);
});

test('v84: the step when the questions will not load, when it is skipped, and offline', async ({ page, context }) => {
  await setUpLearner(page);
  await routeDrill(page);
  let refuse = true;
  await page.route(`${SUPABASE}/functions/v1/exam-fetch`, (route) => (refuse ? route.fulfill({ status: 500, json: {} }) : route.fallback()));
  await page.goto('/#/session');
  await page.getByRole('button', { name: 'Bắt đầu phiên học' }).click();
  await expect(page.locator('.study-session')).toContainText('Chưa tải được câu hỏi. Kiểm tra mạng rồi thử lại.');
  refuse = false;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.locator('.quiz-question')).toHaveCount(3);
  await page.getByRole('button', { name: 'Bỏ qua bước này' }).click();
  await expect(page.locator('.review-session__head')).toContainText('Bước 2/');
  expect(await stored(page, 'n2_exam_drill_v1')).toBeNull();

  // The questions come from the server, so a plan made without a connection has no such step.
  await page.evaluate(() => { localStorage.removeItem('n2_study_session_v1'); location.hash = '#/'; });
  await expect(page.locator('#learning-hub .session-preview')).toContainText('Đề thật');
  await context.setOffline(true);
  await page.evaluate(() => { location.hash = '#/session'; });
  await expect(page.locator('.session-steps')).toBeVisible();
  await expect(page.locator('.session-steps')).not.toContainText('Đề thật');
});
