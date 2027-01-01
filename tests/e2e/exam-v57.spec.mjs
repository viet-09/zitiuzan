// v57 mock exam: real and practice modes, section timers, results that teach (estimate,
// sections, 問題 breakdown, wrong answers, drills), "Ôn lại các câu sai" into the review
// path, progress over attempts with the pass estimate (exam page and Thống kê), past
// attempts, an older server, offline autosave, and no key on screen before it is earned.
import { test, expect } from './support/test.mjs';
import axeCore from 'axe-core';
import { setUp } from './support/fixture-account.mjs';
import { EXAM_SITTING, HISTORY, routeExam, startSitting, answerSome, handIn, takeToResults } from './support/exam-fixture.mjs';

test.use({ serviceWorkers: 'block' });

async function seriousViolations(page) {
  await page.evaluate(axeCore.source);
  return page.evaluate(async () => (await window.axe.run(document)).violations
    .filter((v) => ['critical', 'serious'].includes(v.impact))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`));
}

async function sideways(page) {
  return page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
}

/** A sitting saved by this very tab (so the exam route resumes it at once). */
async function seedSitting(page, extra = {}) {
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('seeded-v57')) return;
    sessionStorage.setItem('seeded-v57', '1');
    const value = { userId: 'learner-a11y', level: 'N2', sitting: '2010-07', phaseIndex: 0, activeSectionId: 'vocab_grammar',
      answers: [['vocab_grammar:問題1:1', 0]], audioPartIndex: 0, ...saved };
    localStorage.setItem('n2_exam_session_v1', JSON.stringify(value));
    sessionStorage.setItem('n2_exam_session_live_v1', ['learner-a11y', 'N2', '2010-07'].join('|'));
  }, extra);
}

const snapshot = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('n2_exam_session_v1') || 'null'));
const clockSeconds = async (page) => {
  const text = (await page.locator('[data-timer]').textContent()).replace('+', '');
  const [m, s] = text.split(':').map(Number);
  return m * 60 + s;
};

test.describe('real mode', () => {
  test('the clock never stops, a part handed in stays closed, listening plays once, nothing is revealed before grading', async ({ page }) => {
    await setUp(page, 'account');
    const log = {};
    await routeExam(page, { log });
    await page.goto('/#/exam');
    await expect(page.locator('[data-exam-mode][value="real"]')).toBeChecked();
    await startSitting(page, 'real');
    await expect(page.locator('.exam-mode-badge')).toHaveText('Thi thật');
    await expect(page.locator('.exam-timer-phase')).toContainText('言語知識・読解');
    expect(await clockSeconds(page)).toBeGreaterThan(104 * 60);
    expect(await clockSeconds(page)).toBeLessThanOrEqual(105 * 60);
    await expect(page.locator('[data-action="exam-pause"]')).toHaveCount(0);
    await answerSome(page);
    // No check, no key, nothing marked right or wrong while the sitting runs.
    await expect(page.locator('[data-action="exam-check"]')).toHaveCount(0);
    await expect(page.locator('.is-correct, .is-incorrect')).toHaveCount(0);
    expect(log.checks).toEqual([]);
    expect((await snapshot(page)).sectionMs).toBeTruthy();

    // Hand in 言語知識・読解: two presses with questions open, then 聴解 (50 minutes).
    await page.locator('footer [data-action="exam-advance"]').click();
    await expect(page.locator('footer [data-action="exam-advance"]')).toContainText('bấm lần nữa để nộp phần này');
    await page.locator('footer [data-action="exam-advance"]').click();
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
    expect(await clockSeconds(page)).toBeGreaterThan(49 * 60);
    expect(await clockSeconds(page)).toBeLessThanOrEqual(50 * 60);
    await expect(page.locator('[data-action="exam-back-phase"]')).toHaveCount(0);
    await expect(page.locator('[data-action="exam-section-tab"][data-id="reading"]')).toHaveCount(0);
    // One playthrough: no native controls to pause or rewind; start, progress and volume only.
    const audio = page.locator('audio[data-exam-audio]');
    await expect(audio).toHaveCount(1);
    expect(await audio.getAttribute('controls')).toBeNull();
    await expect(page.locator('[data-action="exam-audio-start"]')).toBeVisible();
    await expect(page.locator('[role="progressbar"][data-exam-audio-progress]')).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Âm lượng phần nghe' })).toBeVisible();
    await expect(page.locator('[data-action="exam-audio-back"]')).toHaveCount(0);

    await handIn(page);
    expect(log.reviews).toHaveLength(1);
    const body = log.reviews[0];
    expect(body.mode).toBe('real');
    expect(body.answers).toHaveLength(4);
    expect(Object.keys(body.section_ms)).toEqual(expect.arrayContaining(['vocab_grammar']));
    expect(await snapshot(page)).toBeNull();
  });

  test('v58: listening plays once across a reload, and an interrupted recording can go on from where it stopped', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    // A 30-second silent recording in place of the release's mp3.
    const rate = 8000;
    const seconds = 30;
    const wav = Buffer.alloc(44 + rate * seconds, 128);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + rate * seconds, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(rate * seconds, 40);
    // Served with byte ranges, as the release host does, so the recording is seekable.
    await page.route('https://github.com/**', (route) => {
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
      if (!range) return route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: wav });
      const from = Number(range[1]);
      const to = range[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
      return route.fulfill({ status: 206, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${wav.length}` }, body: wav.subarray(from, to + 1) });
    });
    // As on a phone: no sound before the learner presses the start button.
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      document.addEventListener('click', (event) => { if (event.target.closest?.('[data-action="exam-audio-start"]')) window.__pressedPlay = true; }, true);
      HTMLMediaElement.prototype.play = function playAfterPress() {
        return window.__pressedPlay ? play.call(this) : Promise.reject(new DOMException('autoplay', 'NotAllowedError'));
      };
    });
    // A sitting this tab was taking, in 聴解, the recording heard up to 12 s.
    await seedSitting(page, { phaseIndex: 1, phaseDeadline: Date.now() + 40 * 60_000, activeSectionId: 'listening', answers: [['listening:問題1:1', 0]], audioTime: 12 });
    await page.goto('/#/exam');
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
    const start = page.locator('[data-action="exam-audio-start"]');
    await expect(start).toHaveText('▶ Nghe tiếp');
    await expect(page.locator('[data-exam-audio-status]')).toContainText('không nghe lại đoạn đã qua');
    await start.click();
    await expect(start).toHaveCount(0);
    // It goes on from 12 s, never from the start.
    await page.waitForFunction(() => document.querySelector('audio[data-exam-audio]')?.currentTime >= 12);
    expect(await page.evaluate(() => document.querySelector('audio[data-exam-audio]').currentTime)).toBeGreaterThanOrEqual(12);
    // Interrupted (a call): playing on by itself is refused, so a button says how to go on.
    await page.evaluate(() => {
      const el = document.querySelector('audio[data-exam-audio]');
      el.play = () => Promise.reject(new DOMException('interrupted', 'NotAllowedError'));
      el.pause();
    });
    await expect(page.locator('[data-exam-audio-start]')).toHaveText('▶ Phát tiếp');
    await expect(page.locator('[data-exam-audio-status]')).toContainText('Âm thanh bị dừng ngoài ý muốn');
    // v59: the same button sits in the timer bar, which stays in view on a phone.
    await expect(page.locator('.exam-timer-bar [data-exam-audio-resume]')).toBeVisible();
    // The button survives a repaint (an answer) and plays on from the same place.
    await page.locator('.quiz-question[data-key="listening:問題1:2"] [data-action="quiz-option"][data-idx="1"]').click();
    await expect(page.locator('[data-exam-audio-start]')).toHaveText('▶ Phát tiếp');
    const resume = page.locator('.exam-timer-bar [data-exam-audio-resume]');
    await expect(resume).toContainText('▶ Phát tiếp');
    await resume.click();
    await expect(page.locator('[data-action="exam-audio-start"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector('audio[data-exam-audio]').currentTime)).toBeGreaterThanOrEqual(12);
    // The snapshot keeps the high-water mark for the next reload.
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    expect((await snapshot(page)).audioTime).toBeGreaterThanOrEqual(12);
    // Another page and back: the recording stopped with the page, so the button is there again.
    // v107: leaving a real sitting asks first; confirming really leaves.
    await page.evaluate(() => { location.hash = '#/stats'; });
    await expect(page.getByRole('alertdialog')).toContainText('đồng hồ vẫn chạy');
    await page.getByRole('button', { name: 'Rời bài thi' }).click();
    await expect(page.locator('.exam-timer-bar')).toHaveCount(0);
    await page.evaluate(() => { location.hash = '#/exam'; });
    await expect(page.locator('[data-action="exam-audio-start"]').first()).toHaveText('▶ Nghe tiếp');
  });

  test('an unfinished sitting survives a look at an old result, and a new exam asks before taking its place', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page, { history: HISTORY });
    await seedSitting(page, { phaseDeadline: Date.now() + 40 * 60_000 });
    // Left in another tab: this one starts at the picker.
    await page.addInitScript(() => sessionStorage.removeItem('n2_exam_session_live_v1'));
    await page.goto('/#/exam');
    await page.locator('.exam-history-item').first().locator('[data-action="exam-open-attempt"]').click();
    await page.locator('[data-action="exam-exit"]').click();
    await expect(page.locator('[data-action="exam-discard"]')).toBeVisible();
    expect((await snapshot(page)).answers).toHaveLength(1);

    const pick = page.locator(`[data-action="pick-exam"][data-sitting="${EXAM_SITTING}"]`);
    await pick.click();
    await expect(page.getByRole('alert')).toContainText('Bạn còn một bài làm dở');
    await expect(pick).toBeFocused();
    expect((await snapshot(page)).answers).toHaveLength(1);
    // Leaving the page takes the question back: it is asked again, not left on screen unarmed.
    await page.evaluate(() => { location.hash = '#/stats'; });
    await expect(pick).toHaveCount(0);
    await page.evaluate(() => { location.hash = '#/exam'; });
    await expect(pick).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await pick.click();
    await expect(page.getByRole('alert')).toContainText('Bạn còn một bài làm dở');
    await pick.click();
    await expect(page.locator('.exam-tracker')).toBeVisible();
    await expect(page.locator('.quiz-question .quiz-option.selected')).toHaveCount(0);
  });

  test('when the language clock runs out the part is handed in by itself', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    // A sitting this tab was taking, with a minute left on 言語知識・読解.
    await page.clock.install();
    await seedSitting(page, { phaseDeadline: Date.now() + 60_000 });
    await page.goto('/#/exam');
    await expect(page.locator('.exam-timer-phase')).toContainText('言語知識・読解');
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .is-selected')).toHaveCount(1);
    await page.clock.runFor(61_000);
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
    await expect(page.locator('[data-action="exam-section-tab"]')).toHaveCount(0);
  });
});

test.describe('practice mode', () => {
  test('answers show one question at a time, after answering, and stay fixed once shown', async ({ page }) => {
    await setUp(page, 'account');
    const log = {};
    await routeExam(page, { log });
    await page.goto('/#/exam');
    await startSitting(page, 'practice');
    await expect(page.locator('.exam-mode-badge')).toHaveText('Luyện');
    // Not answered: nothing to check, nothing revealed.
    await expect(page.locator('[data-action="exam-check"]')).toHaveCount(0);
    const card = page.locator('.quiz-question[data-key="vocab_grammar:問題1:2"]');
    await card.locator('[data-idx="2"]').click();
    await expect(card.locator('[data-action="exam-check"]')).toBeVisible();
    await expect(page.locator('.is-correct')).toHaveCount(0);
    await card.locator('[data-action="exam-check"]').click();
    await expect(card.locator('.exam-check-result')).toContainText('Chưa đúng — đáp án đúng là (1)');
    await expect(card.locator('.quiz-option.is-correct')).toHaveText('きそく');
    await expect(card.locator('.quiz-option.is-incorrect')).toHaveText('ぎそく');
    await expect(card.locator('.quiz-option').first()).toBeDisabled();
    expect(log.checks).toEqual([{ level: 'N2', sitting: EXAM_SITTING, section: 'vocab_grammar', part: '問題1', number: 2, selectedIndex: 2 }]);
    // Only the checked question: its neighbour stays unmarked.
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:3"] .is-correct')).toHaveCount(0);
    const saved = await snapshot(page);
    expect(saved.mode).toBe('practice');
    expect(saved.checks).toEqual([['vocab_grammar:問題1:2', { c: false, i: 0 }]]);
  });

  test('pause stops the clock and hides the questions; listening replays; going back keeps each clock; a reload comes back paused', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    await page.goto('/#/exam');
    await startSitting(page, 'practice');
    await page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] [data-idx="0"]').click();
    await page.locator('[data-action="exam-pause"]').click();
    await expect(page.getByRole('heading', { name: 'Đã tạm dừng' })).toBeFocused();
    await expect(page.locator('.exam-questions')).toHaveCount(0);
    const paused = await page.locator('[data-timer]').textContent();
    await page.waitForTimeout(2200);
    await expect(page.locator('[data-timer]')).toHaveText(paused);
    await page.locator('.exam-paused [data-action="exam-resume-sitting"]').click();
    await expect(page.locator('.exam-questions')).toBeVisible();

    // To listening without the "press again" step: it can be reopened.
    await page.locator('footer [data-action="exam-advance"]').click();
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
    expect(await clockSeconds(page)).toBeGreaterThan(49 * 60);
    const audio = page.locator('audio[data-exam-audio]');
    expect(await audio.getAttribute('controls')).not.toBeNull();
    await expect(page.locator('[data-action="exam-audio-back"]')).toBeVisible();
    await page.locator('[data-action="exam-back-phase"]').click();
    await expect(page.locator('.exam-timer-phase')).toContainText('言語知識・読解');
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .quiz-option.is-selected')).toHaveCount(1);
    const kept = await snapshot(page);
    expect(kept.phaseRemaining[0]).toBeLessThan(105 * 60_000);
    expect(kept.phaseRemaining[1]).toBeGreaterThan(49 * 60_000);

    // The app closes and opens again: the practice clock stopped meanwhile.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Đã tạm dừng' })).toBeVisible();
    await expect(page.locator('.exam-mode-badge')).toHaveText('Luyện');
    await page.locator('.exam-paused [data-action="exam-resume-sitting"]').click();
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .quiz-option.is-selected')).toHaveCount(1);
  });

  test('past the suggested time practice goes on, counting overtime', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    // A practice sitting with 2 seconds of its suggested time left: it comes back paused.
    await seedSitting(page, { mode: 'practice', phaseDeadline: 0, phaseRemaining: [2_000, 50 * 60_000], checks: [] });
    await page.goto('/#/exam');
    await page.locator('.exam-paused [data-action="exam-resume-sitting"]').click();
    await expect(page.locator('[data-timer]')).toHaveText(/^\+0:0\d$/, { timeout: 8_000 });
    await expect(page.locator('[data-exam-overtime]')).toBeVisible();
    await expect(page.locator('.exam-timer-phase')).toContainText('言語知識・読解');
    await page.locator('.quiz-question[data-key="vocab_grammar:問題1:3"] [data-idx="1"]').click();
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:3"] .is-selected')).toHaveCount(1);
  });

  test('without the check function (an older server) the sitting goes on and answers wait for the hand-in', async ({ page }) => {
    await setUp(page, 'account');
    const log = {};
    await routeExam(page, { log, checks: 'missing' });
    await page.goto('/#/exam');
    await startSitting(page, 'practice');
    const card = page.locator('.quiz-question[data-key="vocab_grammar:問題1:2"]');
    await card.locator('[data-idx="2"]').click();
    await card.locator('[data-action="exam-check"]').click();
    await expect(page.locator('.exam-check-unavailable')).toContainText('đáp án sẽ hiện khi nộp bài');
    await expect(page.locator('[data-action="exam-check"]')).toHaveCount(0);
    await expect(page.locator('.is-correct')).toHaveCount(0);
    await card.locator('[data-idx="1"]').click();
    await expect(card.locator('.quiz-option.is-selected')).toHaveText('きぞく');
    await handIn(page);
    await expect(page.locator('.exam-results .eyebrow')).toContainText('Chế độ luyện');
    expect(log.reviews[0].mode).toBe('practice');
  });
});

test.describe('results', () => {
  test('the estimate, sections with time, 問題 types with drills, and the wrong answers against the right ones', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    await page.goto('/#/exam');
    await takeToResults(page, 'real');
    await expect(page.getByRole('heading', { name: /Kết quả: 1\/13 câu đúng/ })).toBeVisible();
    const verdict = page.locator('.exam-verdict');
    await expect(verdict).toHaveAttribute('data-verdict', 'fail');
    await expect(verdict).toContainText('/180');
    await expect(verdict).toContainText('ước tính');
    await expect(page.locator('.exam-estimate-note')).toContainText('JLPT thật dùng điểm quy đổi không công bố');
    await expect(page.locator('.exam-estimate-note')).not.toContainText('Máy chủ chưa gửi');
    const cards = page.locator('.exam-section-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText('9/60');
    await expect(cards.first()).toContainText('dưới mức tối thiểu 19');
    await expect(cards.first().locator('.exam-section-card__time')).toBeVisible();
    // 問題 breakdown.
    const rows = page.locator('.exam-mondai__table tbody tr');
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(0)).toContainText('漢字読み');
    await expect(rows.nth(0)).toContainText('1/3');
    await expect(rows.nth(1).locator('a.exam-mondai__drill')).toHaveAttribute('href', '#/exam/drill/grammar-form');
    await expect(page.locator('.exam-weak__link').first()).toHaveAttribute('href', /^#\/(exam\/drill|curriculum)\//);
    // Wrong answers: the question, the learner's choice and the right one.
    const wrong = page.locator('.exam-review-item');
    await expect(wrong).toHaveCount(3);
    await expect(wrong.first()).toContainText('新しい規則を覚える');
    await expect(wrong.first().locator('li.is-correct')).toContainText('きそく');
    await expect(wrong.first().locator('li.is-incorrect')).toContainText('ぎそく');
    await expect(wrong.first().getByRole('button', { name: 'Báo câu này' })).toHaveAttribute('data-report', /^exam:N2-\d{4}-\d\d:vocab_grammar:問題1:\d+$/);
    // Blanks: listed, never with a key.
    const blank = page.locator('.exam-blank');
    await blank.locator('summary').click();
    await expect(blank).toContainText('Câu bỏ trống (9)');
    await expect(blank).toContainText('không hiện đáp án');
    await expect(blank.locator('.is-correct')).toHaveCount(0);
    // The drill link opens the drill.
    await rows.nth(1).locator('a.exam-mondai__drill').click();
    await expect(page).toHaveURL(/#\/exam\/drill\/grammar-form$/);
    await expect(page.locator('[data-route-heading]')).toHaveText('Chọn mẫu ngữ pháp');
  });

  test('"Ôn lại các câu sai" files the wrong answers as review cards in Sổ lỗi sai, once', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    await page.goto('/#/exam');
    await takeToResults(page, 'real');
    // Nothing of the sitting is stored before this press.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]').filter((r) => r.key.startsWith('exam:')).length)).toBe(0);
    await page.getByRole('button', { name: 'Ôn lại các câu sai (3)' }).click();
    await expect(page.locator('.exam-review-added')).toContainText('Đã thêm 3 câu vào Ôn tập');
    const cards = await page.evaluate(() => JSON.parse(localStorage.getItem('n2_reviews_v1') || '[]').filter((r) => r.key.startsWith('exam:')));
    expect(cards.map((card) => card.key).sort()).toEqual([
      `exam:N2-${EXAM_SITTING}:reading:問題10:55`, `exam:N2-${EXAM_SITTING}:vocab_grammar:問題1:2`, `exam:N2-${EXAM_SITTING}:vocab_grammar:問題7:30`,
    ]);
    for (const card of cards) {
      expect(card.source).toBe('flashcard');
      expect(card.lastResult).toBe('wrong');
      expect(Date.parse(card.dueAt)).toBeLessThan(Date.now() + 86_400_000);
    }
    expect(cards.find((card) => card.key.endsWith('問題1:2')).correctAnswer).toMatch(/^\(1\) きそく/);
    // v58: filed, not answered today — no study answers or mistakes in today's activity.
    const today = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('n2_activity_log_v1') || '{"days":{}}').days));
    expect(today.reduce((sum, day) => sum + (day.a || 0), 0)).toBe(0);
    // Sổ lỗi sai groups them under the sitting.
    await page.getByRole('link', { name: 'Mở Sổ lỗi sai' }).click();
    await expect(page.locator('.notebook')).toBeVisible();
    await expect(page.locator('.nb-lesson__title', { hasText: `Đề thi thử N2 ${EXAM_SITTING}` })).toBeVisible();
    await expect(page.locator('.nb-lesson', { hasText: `Đề thi thử N2 ${EXAM_SITTING}` }).locator('a[href="#/exam"]')).toBeVisible();
  });

  test('an AI explanation or an old result that comes late never takes over the exam being taken', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page, { history: HISTORY });
    const held = [];
    const hold = (route) => new Promise((release) => { held.push(release); }).then(() => route.fallback());
    /** Lets the held answer through, and the page time to act on it. */
    const arrive = async (url) => {
      const answer = page.waitForResponse(url);
      held.shift()();
      await answer;
      await page.waitForTimeout(150);
    };
    await page.route('**/functions/v1/exam-review-explain', hold);
    await page.goto('/#/exam');
    await takeToResults(page, 'real');
    await page.locator('[data-action="exam-view-detail"]').click();
    await expect.poll(() => held.length).toBe(1);
    await page.locator('[data-action="exam-exit"]').click();
    await startSitting(page, 'practice');
    await arrive('**/functions/v1/exam-review-explain');
    await expect(page.locator('.exam-timer-bar')).toBeVisible();
    await expect(page.locator('.exam-results')).toHaveCount(0);

    await page.reload();
    await page.evaluate(() => { localStorage.removeItem('n2_exam_session_v1'); sessionStorage.removeItem('n2_exam_session_live_v1'); });
    await page.goto('about:blank');
    await page.goto('/#/exam');
    await expect(page.locator('.exam-history-item').first()).toBeVisible();
    await page.route('**/rest/v1/exam_attempts**', hold);
    await page.locator('.exam-history-item').first().locator('[data-action="exam-open-attempt"]').click();
    await expect.poll(() => held.length).toBe(1);
    await startSitting(page, 'practice');
    await arrive('**/rest/v1/exam_attempts**');
    await expect(page.locator('.exam-timer-bar')).toBeVisible();
    await expect(page.locator('.exam-results')).toHaveCount(0);
  });

  test('the AI explanation keeps the estimate and adds the reasons; a retest that did not come can be asked for', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    await page.goto('/#/exam');
    await takeToResults(page, 'real');
    const total = await page.locator('.exam-verdict__score strong').textContent();
    await page.locator('[data-action="exam-view-detail"]').click();
    await expect(page.locator('.answer-explanation').first()).toContainText('Giải thích');
    await expect(page.locator('.exam-weakness-tags')).toContainText('Đọc kanji');
    await expect(page.locator('.exam-verdict__score strong')).toHaveText(total);
    await page.getByRole('button', { name: 'Nhờ AI soạn bài luyện tập củng cố' }).click();
    await page.getByRole('button', { name: 'Làm bài luyện tập củng cố (1 câu)' }).click();
    await expect(page.locator('[data-retest]')).toContainText('新しい問題');
  });
});

test.describe('progress over attempts', () => {
  test('the exam page charts every attempt against the pass line, estimates the pass chance with its basis, and opens a past attempt', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page, { history: HISTORY });
    await page.goto('/#/exam');
    const progress = page.locator('.exam-progress');
    await expect(progress.locator('svg.exam-chart--total')).toBeVisible();
    await expect(progress.locator('.exam-chart--total .exam-chart__dot')).toHaveCount(3);
    await expect(progress.locator('.exam-chart--total .exam-chart__dot[data-practice]')).toHaveCount(1);
    await expect(progress.locator('.exam-chart__pass')).toHaveCount(1);
    await expect(progress.locator('.exam-chart--sections .exam-chart__series')).toHaveCount(3);
    await expect(progress.locator('[data-exam-progress-summary]')).toContainText('112/180');
    // The oldest attempt has no stored estimate: computed from its score.
    await progress.locator('.exam-progress__table summary').click();
    await expect(progress.locator('tbody tr')).toHaveCount(3);
    const likelihood = page.locator('.exam-likelihood');
    await expect(likelihood).toContainText('Dự đoán đỗ');
    await expect(likelihood.locator('.exam-likelihood__value')).toHaveText(/khoảng \d{1,2}%/);
    await expect(likelihood).toContainText('không phải lời hứa');
    await likelihood.locator('summary').click();
    await expect(likelihood).toContainText('3 lần thi gần nhất');
    await expect(likelihood).toContainText('chế độ luyện chỉ tính một nửa');
    // v58: the cap that the evidence allows is said, not a blanket 5–95 %.
    await expect(likelihood).toContainText(/dự đoán không vượt quá \d+%/);

    await page.locator('.exam-history-item').first().locator('[data-action="exam-open-attempt"]').click();
    await expect(page.getByRole('heading', { name: /Kết quả: 94\/150 câu đúng/ })).toBeVisible();
    await expect(page.locator('.exam-verdict')).toHaveAttribute('data-verdict', 'pass');
    await expect(page.locator('.exam-section-card').first()).toContainText('40 phút');
    await page.locator('[data-action="exam-exit"]').click();
    await expect(page.locator('.exam-picker-head')).toBeVisible();
  });

  test('Thống kê shows the same chart and estimate', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page, { history: HISTORY });
    await page.goto('/#/exam');
    await expect(page.locator('.exam-history-item')).toHaveCount(3);
    await page.evaluate(() => { location.hash = '#/stats'; });
    const section = page.locator('.stats-exam');
    await expect(section.locator('svg.exam-chart--total')).toBeVisible();
    await expect(section.locator('.exam-likelihood')).toBeVisible();
    await expect(section.getByRole('link', { name: 'Làm thêm một đề' })).toHaveAttribute('href', '#/exam');
  });
});

test.describe('v58 on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the clock stays in view while scrolling, the listening sheet says its rule once per 問題, and many wrong answers come grouped', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    await page.goto('/#/exam');
    await startSitting(page, 'real');
    // Scrolled to the last question of the part: the time left is still on screen.
    await page.locator('footer [data-action="exam-advance"]').scrollIntoViewIfNeeded();
    const clock = await page.locator('[data-timer]').boundingBox();
    expect(clock.y).toBeGreaterThanOrEqual(0);
    expect(clock.y + clock.height).toBeLessThanOrEqual(844);
    // Every answer wrong (the fixture's key is the first option).
    const answerAll = async (prefix) => {
      const cards = page.locator(`.quiz-question[data-key^="${prefix}"]`);
      for (let i = 0; i < await cards.count(); i += 1) await cards.nth(i).locator('[data-action="quiz-option"][data-idx="1"]').click();
    };
    await answerAll('vocab_grammar:');
    await page.locator('[data-action="exam-section-tab"][data-id="reading"]').click();
    await answerAll('reading:');
    await page.locator('footer [data-action="exam-advance"]').click();
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
    // The listening rule once per 問題, not under every question.
    await expect(page.locator('.exam-audio-part-hint')).toHaveCount(2);
    await expect(page.locator('.exam-audio-part-hint').first()).toContainText('không in trên đề');
    await expect(page.locator('.quiz-question[data-key^="listening:"] .quiz-q-text').first()).toHaveText('Câu 1');
    await expect(page.locator('.quiz-question[data-key^="listening:"]').first().getByRole('group', { name: 'Câu 1' })).toBeVisible();
    await answerAll('listening:');
    await handIn(page);
    // 13 wrong answers: grouped by section, the first open, the others one tap away.
    const groups = page.locator('.exam-review-group');
    await expect(groups).toHaveCount(3);
    await expect(groups.nth(0)).toHaveAttribute('open', '');
    await expect(groups.nth(1)).not.toHaveAttribute('open', '');
    await expect(groups.nth(0).locator('summary')).toContainText('7 câu sai');
    await expect(groups.nth(1).locator('.exam-review-item')).toHaveCount(2);
    await expect(page.locator('.exam-review-item')).toHaveCount(13);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('an older server', () => {
  test('without the v57 columns and estimate, history still loads and results compute the estimate on the device', async ({ page }) => {
    await setUp(page, 'account');
    const log = {};
    await routeExam(page, { log, oldServer: true, history: HISTORY });
    await page.goto('/#/exam');
    await expect(page.locator('.exam-history-item')).toHaveCount(3);
    expect(log.selects.some((select) => /estimate/.test(select))).toBe(true);
    expect(log.selects.some((select) => !/estimate/.test(select))).toBe(true);
    await expect(page.locator('.exam-chart--total .exam-chart__dot')).toHaveCount(3);
    await takeToResults(page, 'real');
    await expect(page.locator('.exam-verdict__score strong')).toHaveText('9');
    await expect(page.locator('.exam-estimate-note')).toContainText('Máy chủ chưa gửi ước tính');
    await expect(page.locator('.exam-section-card__time').first()).toBeVisible();
  });
});

test.describe('offline', () => {
  test('a submission that fails offline keeps the answers, mode and times, and goes through once back', async ({ page }) => {
    await setUp(page, 'account');
    const log = {};
    await routeExam(page, { log });
    let offline = false;
    await page.route('https://fixture.supabase.co/functions/v1/exam-review', (route) => {
      if (offline) return route.abort('internetdisconnected');
      return route.fallback();
    });
    await page.goto('/#/exam');
    await startSitting(page, 'practice');
    await answerSome(page);
    offline = true;
    const advance = page.locator('footer [data-action="exam-advance"]');
    await advance.click(); // to listening (practice: no second press)
    await advance.click(); // open questions: press again
    await advance.click(); // hand in
    await expect(page.locator('[role="alert"]', { hasText: 'vẫn được giữ' })).toBeVisible();
    const saved = await snapshot(page);
    expect(saved.submitPending).toBe(true);
    expect(saved.mode).toBe('practice');
    expect(saved.answers).toHaveLength(4);
    expect(saved.sectionMs.vocab_grammar).toBeGreaterThan(0);
    offline = false;
    await page.locator('footer [data-action="exam-advance"]:not([disabled])').click();
    await expect(page.locator('.exam-results')).toBeVisible();
    expect(log.reviews.at(-1).mode).toBe('practice');
    expect(await snapshot(page)).toBeNull();
  });
});

test.describe('accessibility and layout', () => {
  for (const theme of ['light', 'dark']) {
    test(`axe on the picker with progress, a practice sitting, the pause and the results (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width: 390, height: 844 });
      await setUp(page, 'account');
      await routeExam(page, { history: HISTORY });
      await page.goto('/#/exam');
      await expect(page.locator('.exam-likelihood')).toBeVisible();
      const problems = [];
      problems.push(...(await seriousViolations(page)).map((v) => `picker: ${v}`));
      await startSitting(page, 'practice');
      const card = page.locator('.quiz-question[data-key="vocab_grammar:問題8:42"]');
      await card.locator('[data-idx="2"]').click();
      await card.locator('[data-action="exam-check"]').click();
      await expect(card.locator('.exam-check-result')).toBeVisible();
      problems.push(...(await seriousViolations(page)).map((v) => `practice: ${v}`));
      await page.locator('[data-action="exam-pause"]').click();
      problems.push(...(await seriousViolations(page)).map((v) => `paused: ${v}`));
      await page.locator('.exam-paused [data-action="exam-resume-sitting"]').click();
      await answerSome(page);
      await handIn(page);
      await page.locator('.exam-blank summary').click();
      problems.push(...(await seriousViolations(page)).map((v) => `results: ${v}`));
      expect(problems).toEqual([]);
    });
  }

  test('the picker, a sitting and the results never scroll sideways from 360 to 1440 px', async ({ page }) => {
    test.setTimeout(90_000);
    await setUp(page, 'account');
    await routeExam(page, { history: HISTORY });
    const failures = [];
    for (const width of [360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      await page.goto('about:blank');
      await page.goto('/#/exam');
      await expect(page.locator('.exam-likelihood')).toBeVisible();
      if (await sideways(page) > 0) failures.push(`picker ${width}`);
      await startSitting(page, 'practice');
      if (await sideways(page) > 0) failures.push(`practice ${width}`);
      await answerSome(page);
      await handIn(page);
      if (await sideways(page) > 0) failures.push(`results ${width}`);
      await page.evaluate(() => localStorage.removeItem('n2_exam_session_v1'));
    }
    expect(failures).toEqual([]);
  });

  test('the practice controls work from the keyboard', async ({ page }) => {
    await setUp(page, 'account');
    await routeExam(page);
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route('**/functions/v1/exam-fetch', (route) => held.then(() => route.fallback()));
    await page.goto('/#/exam');
    // Every repaint replaces the controls (here: the list of exams arrives); the keyboard stays.
    await page.locator('[data-exam-mode][value="real"]').focus();
    release();
    await expect(page.locator('[data-action="pick-exam"]').first()).toBeVisible();
    await expect(page.locator('[data-exam-mode][value="real"]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-exam-mode][value="practice"]')).toBeChecked();
    expect(await page.evaluate(() => localStorage.getItem('n2_exam_mode_v1'))).toBe('practice');
    await page.locator(`[data-action="pick-exam"][data-sitting="${EXAM_SITTING}"]`).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.exam-mode-badge')).toHaveText('Luyện');
    const option = page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] [data-idx="0"]');
    await option.focus();
    await page.keyboard.press('Enter');
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(option).toBeFocused();
    const check = page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] [data-action="exam-check"]');
    await check.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] .exam-check-result')).toContainText('Đúng');
    // Its button is gone: Tab goes on from this question, not from the top of the page.
    await page.keyboard.press('Tab');
    await expect(page.locator('.quiz-question[data-key="vocab_grammar:問題1:1"] [data-action="exam-flag"]')).toBeFocused();
    // Handing in never leaves the keyboard on the next part's hand-in button.
    await page.locator('footer [data-action="exam-advance"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.exam-timer-phase')).toContainText('聴解');
    await expect(page.locator('[data-action="exam-advance"]:focus')).toHaveCount(0);
    await page.locator('[data-action="exam-pause"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Đã tạm dừng' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.exam-paused [data-action="exam-resume-sitting"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.exam-questions')).toBeVisible();
  });
});
