// v55 grammar drills: the hub (#/grammar) with its so-sánh cards, the three drills — the
// pattern for a blank (文の文法1), 並べ替え ★ (which chunk is on ★, or the whole order, by
// tap or number keys) and 接続 — and their records on each pattern's recall card, the daily
// session's "Ngữ pháp" step, the entry points (Ôn tập, a grammar lesson's end card, the quick
// search) — at phone and desktop widths, in preview (nothing kept) and offline.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { readFileSync } from 'node:fs';
import { buildGrammarIndex } from '../../js/grammar-study.js';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const book = read('data/book/grammar.json');
const vi = read('data/book/grammar.vietnamese.json');
const index = buildGrammarIndex({ lessons: read('data/lessons.json'), getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const pattern = (key) => index.byKey.get(key);
/** Every sentence an ordering can come from: the book's own questions and the examples. */
const sentences = index.patterns.flatMap((entry) => [
  ...entry.bookOrders.map((puzzle) => puzzle.prefixPlain + puzzle.chunks.map((chunk) => chunk.plain).join('') + puzzle.suffixPlain),
  ...entry.examples.map((example) => example.plain),
]);

test.use({ serviceWorkers: 'block' });

async function dismissGate(page) {
  await page.locator('.auth-modal').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    document.querySelector('.auth-modal').remove();
    document.body.classList.remove('modal-open');
    document.querySelectorAll('[inert]').forEach((el) => { el.inert = false; el.removeAttribute('aria-hidden'); });
  });
}

async function open(page, hash) {
  // The sign-in gate takes focus while it is up; the drill under test is opened after it, as
  // a learner reaches it, so its own first focus is not lost to the gate.
  await page.goto('/');
  await dismissGate(page);
  await page.evaluate((target) => new Promise((resolve) => {
    window.addEventListener('n2:route-changed', () => resolve(), { once: true });
    location.hash = target;
  }), hash);
  await page.locator('#app [data-route-heading]').first().waitFor();
}

async function expectAccessible(page, include = 'body') {
  await page.evaluate(axeCore.source);
  const violations = await page.evaluate(async (selector) => (await axe.run(selector, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
  })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`), include);
  expect(violations).toEqual([]);
}

const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]'));
/** Visible Japanese text without its furigana. */
const textOf = (locator) => locator.evaluate((element) => {
  const copy = element.cloneNode(true);
  copy.querySelectorAll('rt, .gq-chunk__num, .gq-option__num, .gq-star').forEach((node) => node.remove());
  return copy.textContent.replace(/\s+/g, '');
});

const dueRecord = (key, extra = {}) => {
  const entry = pattern(key);
  return {
    key: entry.recall.key, lessonId: entry.lessonId, categoryId: 'grammar', source: 'flashcard', prompt: entry.recall.prompt, correctAnswer: entry.recall.correctAnswer,
    attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'correct', intervalDays: 2,
    lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-12T00:00:00Z', ...extra,
  };
};

for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]) {
  test.describe(`grammar drills on ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('a blank: the book’s lesson-mates as options, number keys answer, the record lands on the pattern’s card', async ({ page }) => {
      await open(page, '#/grammar/cloze/g1d1:1');
      const options = page.locator('[data-gq-option]');
      await expect(options).toHaveCount(4);
      await expect(options.first()).toBeFocused();
      const texts = await options.allTextContents();
      // げ beside がち; っぽい and 気味 read as well in some of its sentences (忘れがち /
      // 忘れっぽい, 疲れがち / 疲れ気味), so they stay out (v56 review).
      const shown = texts.map((text) => text.replace(/^\d/, ''));
      expect(shown).toEqual(expect.arrayContaining(['がち', 'げ']));
      expect(shown.some((text) => ['っぽい', '気味'].includes(text))).toBe(false);
      await expect(page.locator('.gq-sentence .gq-blank')).toBeVisible();
      await expect(page.locator('.gq-gloss [lang="en"]')).not.toBeEmpty();
      await expectAccessible(page, '#app');
      await noOverflow(page);
      // A wrong pick with its number key.
      const wrong = texts.findIndex((text) => !text.endsWith('がち'));
      await page.keyboard.press(String(wrong + 1));
      const feedback = page.locator('.gq-feedback');
      await expect(feedback).toContainText('Chưa đúng. Đáp án: がち');
      await expect(feedback).toContainText('Bạn chọn');
      await expect(page.locator('[data-gq-live]')).toContainText('Chưa đúng');
      await expect(page.locator('.gq-blank.is-wrong')).toHaveText('がち');
      const [record] = await stored(page);
      expect(record).toMatchObject({ key: pattern('g1d1:1').recall.key, categoryId: 'grammar', source: 'flashcard', lastResult: 'wrong' });
      // The so-sánh card sets the answer beside the pattern picked.
      const compare = page.locator('[data-gq-compare]');
      await expect(compare).toHaveAttribute('aria-expanded', 'false');
      await compare.click();
      await expect(compare).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('.gq-compare__side')).toHaveCount(2);
      await expect(page.locator('.gq-compare__side').first()).toContainText('〜がち');
      await expect(page.locator('.gq-compare mark').first()).toBeVisible();
      await expectAccessible(page, '#app');
      await noOverflow(page);
      // Enter goes on once the answer is shown.
      await page.locator('[data-gq-next]').focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.gq-head')).toContainText('Câu 2/');
      await expect(page.locator('[data-gq-option]').first()).toBeFocused();
    });

    test('並べ替え: the chunk on ★ by key, then a whole order placed, taken back and checked', async ({ page }) => {
      await open(page, '#/grammar/order/g1d1:1');
      // The book's own question: 彼は両親を ＿ ＿ ＿ ＿ だ。
      const right = ['亡くしてから', '悲しげで', '仕事も', '休みがち'];
      await expect(page.locator('.gq-frame')).toBeVisible();
      expect(await textOf(page.locator('.gq-frame'))).toBe('彼は両親をだ。');
      const slots = page.locator('.gq-frame .gq-slot');
      await expect(slots).toHaveCount(4);
      const star = await slots.evaluateAll((list) => list.findIndex((slot) => slot.classList.contains('is-star')));
      expect(star).toBeGreaterThanOrEqual(1);
      const chunks = page.locator('[data-gq-chunk]');
      const shown = [];
      for (let i = 0; i < 4; i += 1) shown.push(await textOf(chunks.nth(i)));
      expect([...shown].sort()).toEqual([...right].sort());
      expect(shown).not.toEqual(right);
      await expectAccessible(page, '#app');
      await noOverflow(page);
      await page.keyboard.press(String(shown.indexOf(right[star]) + 1));
      await expect(page.locator('.gq-feedback')).toContainText('Đúng.');
      await expect(page.locator('.gq-slot.is-star.is-right')).toBeVisible();
      expect((await stored(page))[0]).toMatchObject({ key: pattern('g1d1:1').recall.key, lastResult: 'correct' });

      // The second item asks the whole order.
      await page.locator('[data-gq-next]').click();
      await expect(page.locator('.gq-item')).toHaveAttribute('data-gq-ask', 'full');
      const order = [];
      for (let i = 0; i < 4; i += 1) order.push(await textOf(page.locator('[data-gq-chunk]').nth(i)));
      const prefix = await textOf(page.locator('.gq-frame > span[lang="ja"]').first());
      const sentence = sentences.find((candidate) => candidate.startsWith(prefix) && order.every((chunk) => candidate.slice(prefix.length).includes(chunk)));
      expect(sentence, 'the ordering comes from the book').toBeTruthy();
      const rest = sentence.slice(prefix.length);
      const correct = [...order].sort((a, b) => rest.indexOf(a) - rest.indexOf(b));
      const check = page.locator('[data-gq-check]');
      await expect(check).toBeDisabled();
      // Place two, take the last back with Backspace and a placed one by tapping its slot.
      await page.keyboard.press(String(order.indexOf(correct[0]) + 1));
      await page.keyboard.press(String(order.indexOf(correct[2]) + 1));
      await expect(page.locator('button.gq-slot')).toHaveCount(2);
      await page.keyboard.press('Backspace');
      await expect(page.locator('button.gq-slot')).toHaveCount(1);
      await page.locator('[data-gq-chunk]').nth(order.indexOf(correct[1])).click();
      await page.locator('button.gq-slot').first().click();
      await expect(page.locator('button.gq-slot')).toHaveCount(1);
      await expect(page.locator('button.gq-slot')).toContainText(correct[1].slice(-1));
      await page.locator('button.gq-slot').first().click();
      for (const chunk of correct) await page.locator('[data-gq-chunk]').nth(order.indexOf(chunk)).click();
      await expect(check).toBeEnabled();
      await expect(check).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('.gq-feedback')).toContainText('Đúng cả câu.');
      await expect(page.locator('.gq-slot.is-right')).toHaveCount(4);
      expect(await stored(page)).toHaveLength(2);
      await expectAccessible(page, '#app');
      await noOverflow(page);
    });

    test('接続: one form the book allows; the book’s connection note and an example after the answer', async ({ page }) => {
      await open(page, '#/grammar/connect/g1d1:1');
      await expect(page.locator('.gq-connect__tail')).toHaveText('がち');
      const options = page.locator('[data-gq-option]');
      await expect(options).toHaveCount(4);
      const labels = await options.locator('.gq-tag [lang="ja"]').allTextContents();
      const answer = labels.findIndex((label) => ['N', 'Vます → bỏ ます'].includes(label));
      expect(answer).toBeGreaterThanOrEqual(0);
      expect(labels.filter((label) => ['N', 'Vます → bỏ ます'].includes(label))).toHaveLength(1);
      await options.nth(answer).click();
      await expect(page.locator('.gq-feedback')).toContainText('Đúng.');
      await expect(page.locator('.gq-rule')).toContainText('Nối được với');
      await expect(page.locator('.gq-rule')).toContainText('Nがち');
      await expect(page.locator('.gq-feedback .gq-example mark')).toHaveText('がち');
      await expectAccessible(page, '#app');
      await noOverflow(page);
    });
  });
}

test('the hub: three drills, today’s due patterns, the pairs the learner mixed up; a round ends with its result', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const records = [dueRecord('g5d4:2', { lastResult: 'wrong', selectedAnswer: 'ばかりか' }), dueRecord('g3d2:0'), dueRecord('g1d1:1')];
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, records);
  await open(page, '#/review');
  await expect(page.locator('.grammar-card')).toContainText('3 mẫu ngữ pháp đến hạn');
  await page.locator('.grammar-card').getByRole('link', { name: 'Mở' }).click();
  await expect(page).toHaveURL(/#\/grammar$/);
  await expect(page.locator('.gq-mode')).toHaveCount(3);
  await expect(page.locator('[data-gq-due]')).toContainText('3');
  await expect(page.locator('#gq-pairs-title')).toHaveText('Mẫu bạn từng nhầm');
  // ばかりに, answered wrong with ばかりか, is set beside its lesson-mate first.
  const pair = page.locator('.gq-pair--mine', { hasText: 'ばかりに' }).first();
  await expect(pair).toContainText('ばかりか');
  await pair.click();
  await expect(pair).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#gq-pair-panel .gq-compare__side')).toHaveCount(2);
  await expectAccessible(page, '#app');
  await noOverflow(page);
  await pair.click();
  await expect(page.locator('#gq-pair-panel')).toBeHidden();
  // The pattern last answered wrong is the first thing a round asks.
  await page.locator('[data-gq-mode-start="cloze"]').click();
  await expect(page).toHaveURL(/#\/grammar\/cloze$/);
  await expect(page.locator('.gq-item .gq-sentence')).toBeVisible();
  await expect(page.locator('[data-gq-option]', { hasText: 'ばかりに' })).toHaveCount(1);
  // Answer the whole round (first option each time) to reach the result.
  for (let i = 0; i < 10; i += 1) {
    const next = page.locator('[data-gq-next]');
    if (!(await page.locator('[data-gq-option]:not(:disabled)').count())) break;
    await page.keyboard.press('1');
    await expect(next).toBeVisible();
    await next.click();
  }
  await expect(page.locator('[data-route-heading]')).toContainText('câu đúng');
  await expect(page.locator('[data-route-heading]')).toBeFocused();
  await expectAccessible(page, '#app');
  await page.locator('[data-gq-hub]').click();
  await expect(page).toHaveURL(/#\/grammar$/);
});

test('the daily session asks due grammar patterns in a 3-minute "Ngữ pháp" step', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const keys = ['g1d1:1', 'g3d2:0', 'g5d4:2'];
  await page.addInitScript((rows) => { if (!localStorage.getItem('n2_reviews_v1')) localStorage.setItem('n2_reviews_v1', JSON.stringify(rows)); }, keys.map((key) => dueRecord(key)));
  await open(page, '#/session');
  await expect(page.locator('.session-steps')).toContainText('Ngữ pháp');
  await expect(page.locator('.session-steps')).toContainText('3 mẫu · điền chỗ trống, sắp xếp câu');
  await page.locator('[data-session-start]').click();
  await expect(page.getByRole('heading', { name: 'Mẫu ngữ pháp đến hạn' })).toBeVisible();
  for (let item = 0; item < 3; item += 1) {
    await expect(page.locator('.gq-item:not(.is-answered)')).toBeVisible();
    if (await page.locator('[data-gq-option]').count()) await page.locator('[data-gq-option]').first().click();
    else await page.locator('[data-gq-chunk]').first().click();
    await expect(page.locator('.gq-feedback')).toBeVisible();
    await page.locator('[data-gq-next]').click();
  }
  await expect(page.locator('.gq-step-done')).toContainText('/3');
  await expect(page.locator('[data-session-skip]')).toBeFocused();
  await expectAccessible(page, '#app');
  const results = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_study_session_v1')).results);
  expect(results.answered).toBe(3);
  await page.locator('[data-session-skip]').click();
  await expect(page.getByRole('heading', { name: 'Mẫu ngữ pháp đến hạn' })).toHaveCount(0);
});

test('a grammar lesson ends with its drills, and the quick search drills a pattern', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '#/lesson/g3d2');
  const links = page.locator('.lesson-finish__drills');
  await expect(links).toContainText('Luyện mẫu của bài');
  await links.getByRole('link', { name: 'Sắp xếp câu ★' }).click();
  await expect(page).toHaveURL(/#\/grammar\/order\/g3d2$/);
  await expect(page.locator('.gq-item')).toBeVisible();
  await expect(page.locator('.eyebrow').first()).toContainText('Tuần 3 · Ngày 2');

  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: /Tra cứu nhanh/ });
  await search.getByRole('combobox').fill('わけにはいかない');
  const drill = search.locator('[data-learn-drill]');
  await expect(drill).toBeVisible();
  await expect(drill).toContainText('Luyện mẫu');
  await drill.click();
  await expect(search).toHaveCount(0);
  await expect(page).toHaveURL(/#\/grammar\/cloze\/g3d2%3A3$/);
  await expect(page.locator('.gq-sentence')).toContainText('（');
  await expect(page.locator('[data-gq-option]', { hasText: 'わけにはいかない' })).toHaveCount(1);
});

test('preview: the drills work for the visit and keep nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
  await page.goto('/#/grammar/cloze');
  await expect(page.locator('.preview-bar')).toBeVisible();
  await page.locator('[data-gq-option]').first().click();
  await expect(page.locator('.gq-feedback')).toBeVisible();
  // Graded for the visit (the preview's in-memory records)…
  expect((await stored(page)).length).toBe(1);
  // …and nothing reaches the real storage.
  const real = await page.evaluate(() => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i));
    return keys;
  });
  expect(real.filter((key) => /reviews|notebook|session/.test(key))).toEqual([]);
  await page.goto('/#/grammar');
  await expect(page.locator('.gq-mode')).toHaveCount(3);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });

  test('after one visit the drills open without a connection', async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => sessionStorage.setItem('n2_preview_v1', '1'));
    await page.goto('/');
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15_000 });
    await page.reload();
    // Online once: the grammar book is fetched.
    await page.evaluate(() => { location.hash = '#/grammar/cloze'; });
    await expect(page.locator('[data-gq-option]').first()).toBeVisible();

    await page.context().setOffline(true);
    try {
      await page.goto('/#/grammar/order/g4d1');
      await expect(page.locator('[data-gq-chunk]').first()).toBeVisible();
      await page.keyboard.press('1');
      await expect(page.locator('.gq-feedback')).toBeVisible();
      await page.goto('/#/grammar');
      await expect(page.locator('.gq-mode')).toHaveCount(3);
    } finally {
      await page.context().setOffline(false);
    }
  });
});
