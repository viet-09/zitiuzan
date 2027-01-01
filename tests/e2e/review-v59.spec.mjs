// v59 review: "Hỏi gia sư về lỗi này" on a vocabulary drill's wrong answer (as the kanji and
// grammar drills have since v58), and "Phát tiếp" kept in view on a phone when a real-mode
// listening part is interrupted (the audio panel sits above the questions and scrolls away).
import { test, expect } from './support/test.mjs';
import { readFileSync } from 'node:fs';
import { setUp } from './support/fixture-account.mjs';
import { routeExam } from './support/exam-fixture.mjs';
import { buildVocabIndex } from '../../js/vocab-study.js';

test.use({ serviceWorkers: 'block' });

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const book = read('data/book/vocabulary.json');
const vi = read('data/book/vocabulary.vietnamese.json');
const index = buildVocabIndex({ lessons: read('data/lessons.json'), getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const word = (jp) => index.words.find((entry) => entry.jp === jp);
const grammar = read('data/book/grammar.json');

/** A v58+ gemini-proxy that records every body. */
async function stubProxy(page) {
  const calls = [];
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    calls.push(body);
    if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 2, limit: 240, remaining: 238 } } });
    return route.fulfill({ json: { protocol: 2, text: 'Gợi ý: {手入|ていれ}れ là chăm sóc. Bạn thử đoán nghĩa xem?', budget: { used: 3, limit: 240, remaining: 237 } } });
  });
  return calls;
}

for (const viewport of [{ name: 'phone', width: 390, height: 844 }, { name: 'small phone', width: 360, height: 740 }]) {
  test.describe(`v59 on a ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('a vocabulary drill\'s wrong answer opens the tutor over the drill, in hint mode, on that word', async ({ page }) => {
      await setUp(page, 'account');
      const calls = await stubProxy(page);
      const target = word('手入れ');
      expect(target, 'the word is drillable').toBeTruthy();
      await page.goto(`/#/vocab/meaning/${target.id}`);
      const options = page.locator('[data-vq-option]');
      await options.first().waitFor();
      // Pick a wrong meaning on purpose.
      const prompt = await page.locator('.vq-prompt .vq-word').textContent();
      await options.first().click();
      const feedback = page.locator('[data-vq-feedback]');
      await expect(feedback).toBeVisible();
      // An option that happened to be right: the next item is answered with another one.
      for (let attempt = 1; attempt < 6 && await feedback.evaluate((el) => el.classList.contains('is-right')); attempt += 1) {
        await page.locator('[data-vq-next]').click();
        await page.locator('[data-vq-option]').nth(attempt % 4).click();
        await expect(feedback).toBeVisible();
      }
      const ask = page.locator('[data-vq-feedback].is-wrong').getByRole('button', { name: 'Hỏi gia sư về lỗi này' });
      await expect(ask).toBeVisible();
      const box = await ask.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      await ask.click();
      const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
      await expect(sheet.locator('.chat-msg.model').first()).toBeVisible();
      await expect(sheet.getByRole('checkbox', { name: 'Gợi ý thay vì đáp án' })).toBeChecked();
      const opening = calls.find((call) => call.mode === 'tutor.explain' && call.context.socratic);
      expect(opening.context.socratic).toBe(true);
      expect(opening.context.focus.kind).toBe('vocab-meaning');
      expect(opening.context.focus.options).toHaveLength(4);
      expect(opening.context.focus.answer).toBeTruthy();
      expect(opening.context.focus.chosen).toBeTruthy();
      expect(opening.context.focus.chosen).not.toBe(opening.context.focus.answer);
      expect(opening.context.focus.key).toMatch(/^v\dd\d:f:word:/);
      expect(prompt).toBeTruthy();
      // The drill is still there behind the sheet.
      await sheet.getByRole('button', { name: 'Đóng gia sư AI' }).click();
      await expect(page.locator('[data-vq-feedback]')).toBeVisible();
      expect(await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test('the tutor sheet leaves the screen to the conversation: slim header, one row of preferences, full-width answers, new practice in view', async ({ page }) => {
      await setUp(page, 'account');
      const question = grammar.g1d1.practice[0];
      await page.addInitScript((row) => {
        if (sessionStorage.getItem('seeded-v59-sheet')) return;
        sessionStorage.setItem('seeded-v59-sheet', '1');
        localStorage.setItem('n2_reviews_v1', JSON.stringify([row]));
      }, {
        key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book', prompt: question.prompt, options: question.options,
        correctIndex: question.answerIndex, correctAnswer: question.options[question.answerIndex],
        selectedAnswer: question.options[(question.answerIndex + 1) % question.options.length],
        attempts: 2, correctAttempts: 1, lapses: 2, intervalDays: 0, lastResult: 'wrong', lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-10T00:00:00Z',
      });
      await page.route('**/functions/v1/gemini-proxy', async (route) => {
        const body = route.request().postDataJSON() || {};
        if (body.mode === 'status') return route.fulfill({ json: { protocol: 2, budget: { used: 2, limit: 240, remaining: 238 } } });
        if (body.mode === 'tutor.practice') {
          const item = (n) => ({ prompt: `{彼|かれ}は{疲|つか}れ（　）だ。${n}`, options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' });
          return route.fulfill({ json: { protocol: 2, text: JSON.stringify({ items: [item(1), item(2), item(3)] }) } });
        }
        return route.fulfill({ json: { protocol: 2, text: 'Đáp án đúng là {水|みず}っぽくて: 〜っぽい nói khuynh hướng, cảm giác giống như. Ví dụ: この{牛乳|ぎゅうにゅう}は{水|みず}っぽくて、おいしくない。Bạn thử nói: {子供|こども}っぽい nghĩa là gì?' } });
      });
      await page.goto('/#/mistakes');
      await page.getByRole('button', { name: 'Hỏi gia sư về lỗi này' }).first().click();
      const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
      const bubble = sheet.locator('.chat-msg.model .chat-msg-bubble').first();
      await expect(bubble).toBeVisible();
      const header = await sheet.locator('.modal-header').boundingBox();
      const prefs = await sheet.locator('[data-tutor-prefs]').boundingBox();
      const messages = await sheet.locator('#tutor-messages').boundingBox();
      expect(header.height).toBeLessThanOrEqual(56);
      expect(prefs.height, 'language and hint mode on one row').toBeLessThanOrEqual(56);
      expect(messages.height, 'the conversation gets most of the screen').toBeGreaterThanOrEqual(viewport.height * 0.45);
      expect((await bubble.boundingBox()).width, 'the answer uses the width; its 🔊 sits under it').toBeGreaterThanOrEqual(messages.width * 0.85);
      for (const target of [sheet.getByRole('checkbox', { name: 'Gợi ý thay vì đáp án' }).locator('xpath=..'), sheet.locator('[data-tutor-lang]'), sheet.locator('.chat-msg.model .tts-btn').first()]) {
        expect((await target.boundingBox()).height).toBeGreaterThanOrEqual(40);
      }
      // New practice questions start at the top of the conversation's view.
      await sheet.getByRole('button', { name: 'Tạo 3 câu luyện tương tự' }).click();
      const panel = sheet.locator('[data-tutor-practice]');
      await expect(panel.locator('.tutor-practice__item')).toHaveCount(3);
      const top = (await panel.boundingBox()).y;
      const view = await sheet.locator('#tutor-messages').boundingBox();
      expect(top).toBeGreaterThanOrEqual(view.y - 1);
      expect(top).toBeLessThanOrEqual(view.y + 40);
      await expect(panel.getByRole('heading', { name: /3 câu luyện tương tự/ })).toBeFocused();
      expect(await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test('an interrupted real-mode listening part keeps "Phát tiếp" in view while the questions scroll', async ({ page }) => {
      await setUp(page, 'account');
      await routeExam(page);
      const rate = 8000;
      const seconds = 30;
      const wav = Buffer.alloc(44 + rate * seconds, 128);
      wav.write('RIFF', 0); wav.writeUInt32LE(36 + rate * seconds, 4); wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
      wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(rate * seconds, 40);
      await page.route('https://github.com/**', (route) => route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: wav }));
      // As on a phone: no sound before the learner presses the start button.
      await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        document.addEventListener('click', (event) => { if (event.target.closest?.('[data-action="exam-audio-start"]')) window.__pressedPlay = true; }, true);
        HTMLMediaElement.prototype.play = function playAfterPress() {
          return window.__pressedPlay ? play.call(this) : Promise.reject(new DOMException('autoplay', 'NotAllowedError'));
        };
      });
      await page.addInitScript(() => {
        if (sessionStorage.getItem('seeded-v59')) return;
        sessionStorage.setItem('seeded-v59', '1');
        localStorage.setItem('n2_exam_session_v1', JSON.stringify({ userId: 'learner-a11y', level: 'N2', sitting: '2010-07', phaseIndex: 1,
          phaseDeadline: Date.now() + 40 * 60_000, activeSectionId: 'listening', answers: [['listening:問題1:1', 0]], audioPartIndex: 0 }));
        sessionStorage.setItem('n2_exam_session_live_v1', ['learner-a11y', 'N2', '2010-07'].join('|'));
      });
      await page.goto('/#/exam');
      await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
      await page.locator('[data-exam-audio-start]').click();
      await page.waitForFunction(() => document.querySelector('audio[data-exam-audio]')?.currentTime > 0);
      // A call: the OS pauses the recording and playing on by itself is refused.
      await page.evaluate(() => {
        const el = document.querySelector('audio[data-exam-audio]');
        el.play = () => Promise.reject(new DOMException('interrupted', 'NotAllowedError'));
        el.pause();
      });
      const top = page.locator('.exam-timer-bar [data-exam-audio-resume]');
      await expect(top).toBeVisible();
      // Scrolled down to the last question, the button is still on screen.
      await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
      await expect(page.locator('[data-exam-audio-start]')).not.toBeInViewport();
      await expect(top).toBeInViewport();
      expect((await top.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await expect(top).toHaveAccessibleName(/Phát tiếp — âm thanh phần nghe bị dừng/);
      expect(await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      // Pressing it plays on, and both buttons go.
      await page.evaluate(() => { delete document.querySelector('audio[data-exam-audio]').play; });
      await top.click();
      await expect(page.locator('[data-action="exam-audio-start"]')).toHaveCount(0);
    });
  });
}

test('"Tạo 3 câu khác" asks for a new set instead of the cached first one, also after a platform error without a protocol', async ({ page }) => {
  await setUp(page, 'account');
  const question = grammar.g1d1.practice[0];
  await page.addInitScript((row) => {
    if (sessionStorage.getItem('seeded-v59-tutor')) return;
    sessionStorage.setItem('seeded-v59-tutor', '1');
    localStorage.setItem('n2_reviews_v1', JSON.stringify([row]));
  }, {
    key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book', prompt: question.prompt, options: question.options,
    correctIndex: question.answerIndex, correctAnswer: question.options[question.answerIndex],
    selectedAnswer: question.options[(question.answerIndex + 1) % question.options.length],
    attempts: 2, correctAttempts: 1, lapses: 2, intervalDays: 0, lastResult: 'wrong', lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-10T00:00:00Z',
  });
  const calls = [];
  const sets = [
    { items: [{ prompt: '{彼|かれ}は{疲|つか}れ（　）だ。', options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' }] },
    { items: [{ prompt: '{風邪|かぜ}（　）で{休|やす}む。', options: ['ぎみ', 'がち', 'っぽい', 'げ'], answerIndex: 0, explanationVi: '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt; がち là thói quen hay xảy ra nên không hợp ở đây.' }] },
  ];
  await page.route('**/functions/v1/gemini-proxy', async (route) => {
    const body = route.request().postDataJSON() || {};
    calls.push(body);
    // The platform in front of the function answers the first status call (no protocol).
    if (body.mode === 'status') return route.fulfill({ status: 503, json: { code: 'WORKER_LIMIT', message: 'cold start' } });
    if (body.mode === 'tutor.practice') return route.fulfill({ json: { protocol: 2, text: JSON.stringify(sets[body.context?.round ? 1 : 0]) } });
    return route.fulfill({ json: { protocol: 2, text: 'Gợi ý: hãy nghĩ về 〜ぎみ.' } });
  });
  await page.goto('/#/mistakes');
  await page.getByRole('button', { name: 'Hỏi gia sư về lỗi này' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Hỏi gia sư AI' });
  await expect(sheet.locator('.chat-msg.model').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Tạo 3 câu luyện tương tự' }).click();
  const panel = sheet.locator('[data-tutor-practice]');
  await expect(panel.locator('.tutor-practice__prompt')).toContainText('疲');
  await sheet.getByRole('button', { name: 'Tạo 3 câu khác' }).click();
  await expect(panel.locator('.tutor-practice__prompt')).toContainText('風邪');
  const rounds = calls.filter((call) => call.mode === 'tutor.practice').map((call) => call.context.round);
  expect(rounds).toEqual([0, 1]);
});
