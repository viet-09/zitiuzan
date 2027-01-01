// v108 (prep): E phone/Today, F "Tôi chưa chắc" guess signal, G no AI until asked.
// Policy change (QUANG 2027-01-01): AI runs only when the learner taps to ask;
// this supersedes the feedback #2/#4 auto-analysis expectations in older tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recordReviewResult, buildTodayGuidance } from '../js/learning-engine.js';
import { applyAnswer, buildNotebook, emptyNotebook } from '../js/mistake-notebook.js';
import { priorityReviewSummary } from '../js/review-load.js';
import { renderAnswerExplanation, guessToggleMarkup } from '../js/answer-explanation.js';
import { renderQuizItem, handleQuizAction, reviewEntry, QUIZ_ACTIONS } from '../js/quiz-items.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DAY = 86_400_000;
const NOW = new Date('2027-01-31T03:00:00.000Z');
const base = { key: 'g1d1:q1', lessonId: 'g1d1', categoryId: 'grammar', prompt: 'p', correctAnswer: 'a', source: 'lesson-book' };

// A mature card: S=30, due today after a 30-day interval, run of 3.
const mature = {
  ...base, attempts: 6, correctAttempts: 5, lapses: 1, intervalDays: 30,
  lastResult: 'correct', lastReviewedAt: '2027-01-01T03:00:00.000Z',
  dueAt: '2027-01-31T03:00:00.000Z',
  fsrs: { s: 30, d: 5, reps: 6, lapses: 1, run: 3, state: 'review', at: '2027-01-01T03:00:00.000Z' },
};

test('v108 F: a guessed-correct first answer is Hard (1 day), not Good (3) and not Again', () => {
  const guessed = recordReviewResult(null, { ...base, correct: true, guessed: true, now: NOW });
  const sure = recordReviewResult(null, { ...base, correct: true, now: NOW });
  assert.equal(guessed.intervalDays, 1);
  assert.equal(sure.intervalDays, 3);
  assert.equal(guessed.lastResult, 'correct');
  assert.equal(guessed.lapses, 0, 'a guess is not a lapse');
  assert.equal(guessed.guessed, true);
  assert.equal(guessed.fsrs.run, 0, 'a guess does not build the learned streak');
});

test('v108 F: hard alone would stretch a mature card 30→44d; the no-stretch cap holds it at 30', () => {
  const hard = recordReviewResult(mature, { ...base, correct: true, grade: 'hard', now: NOW });
  const guessed = recordReviewResult(mature, { ...base, correct: true, guessed: true, now: NOW });
  const sure = recordReviewResult(mature, { ...base, correct: true, now: NOW });
  assert.ok(hard.intervalDays >= 44, `evidence: plain Hard still stretches a guessed item too far (${hard.intervalDays}d, fuzz included)`);
  assert.equal(guessed.intervalDays, 30, 'guessed: never beyond the interval just elapsed');
  assert.ok(sure.intervalDays > guessed.intervalDays);
  assert.equal(guessed.fsrs.run, 0);
  assert.equal(guessed.correctAttempts, mature.correctAttempts + 1, 'still counted correct');
});

test('v108 F: guessed overrides an easy/good grade; wrong stays Again with no guess flag', () => {
  const easy = recordReviewResult(null, { ...base, correct: true, grade: 'easy', guessed: true, now: NOW });
  assert.equal(easy.intervalDays, 1);
  const wrong = recordReviewResult(mature, { ...base, correct: false, guessed: true, now: NOW });
  assert.equal(wrong.intervalDays, 0);
  assert.equal(wrong.lastResult, 'wrong');
  assert.equal(wrong.guessed, undefined);
});

test('v108 F: an early guessed answer keeps the schedule (no stretch, no pull-forward)', () => {
  const early = { ...mature, dueAt: new Date(NOW.getTime() + 20 * DAY).toISOString() };
  const next = recordReviewResult(early, { ...base, correct: true, guessed: true, now: NOW });
  assert.equal(next.dueAt, early.dueAt);
  assert.equal(next.guessed, true);
});

test('v108 F: legacy scheduler — guessed keeps the old interval instead of ×2.2', () => {
  const legacy = { fsrs: false };
  const guessed = recordReviewResult(mature, { ...base, correct: true, guessed: true, scheduler: legacy, now: NOW });
  const sure = recordReviewResult(mature, { ...base, correct: true, scheduler: legacy, now: NOW });
  assert.equal(guessed.intervalDays, 30);
  assert.equal(sure.intervalDays, 60);
  const first = recordReviewResult(null, { ...base, correct: true, guessed: true, scheduler: legacy, now: NOW });
  assert.equal(first.intervalDays, 1);
});

test('v108 F: a later confident answer clears the guess flag; old records read as not guessed', () => {
  const guessed = recordReviewResult(null, { ...base, correct: true, guessed: true, now: NOW });
  const later = recordReviewResult(guessed, { ...base, correct: true, now: new Date(NOW.getTime() + DAY) });
  assert.equal(later.guessed, undefined);
  const legacyRecord = { ...mature };
  delete legacyRecord.guessed;
  assert.equal(recordReviewResult(legacyRecord, { ...base, correct: true, now: NOW }).guessed, undefined);
});

test('v108 F: guessed-correct files the item in the mistake notebook until 3 confident rights', () => {
  const guessed = recordReviewResult(null, { ...base, correct: true, guessed: true, now: NOW });
  let { notebook } = applyAnswer(emptyNotebook(), guessed, NOW);
  let entries = buildNotebook([guessed], notebook, NOW);
  assert.equal(entries.length, 1, 'filed as cần ôn lại even though the answer was right');
  assert.equal(entries[0].learned, false);
  assert.equal(entries[0].streak, 0);
  assert.equal(entries[0].wrongTimes, 0, 'not counted as a wrong answer');
  let record = guessed;
  for (let i = 1; i <= 3; i += 1) {
    record = recordReviewResult(record, { ...base, correct: true, now: new Date(NOW.getTime() + i * DAY) });
    ({ notebook } = applyAnswer(notebook, record, new Date(NOW.getTime() + i * DAY)));
  }
  entries = buildNotebook([record], notebook, new Date(NOW.getTime() + 3 * DAY));
  assert.equal(entries[0].learned, true, 'three confident rights clear it as usual');
});

test('v108 F: priority review counts a guessed item as still weak', () => {
  const due = { ...mature, guessed: true, correctAttempts: 9, intervalDays: 30, dueAt: NOW.toISOString() };
  const summary = priorityReviewSummary([due], { now: NOW });
  assert.equal(summary.priority, 1);
});

test('v108 F: the guess toggle is a pressed-state button and quiz items carry the flag', () => {
  assert.match(guessToggleMarkup(false), /aria-pressed="false"/);
  assert.match(guessToggleMarkup(true), /aria-pressed="true"/);
  assert.match(guessToggleMarkup(false), /Tôi chưa chắc/);
  const html = renderQuizItem(
    { prompt: 'p', options: ['a', 'b'], answerIndex: 0, answerSource: 'book' },
    { reviewKey: 'g1d1:q1', categoryId: 'grammar' },
  );
  assert.match(html, /data-action="quiz-guess"/);
  assert.ok(QUIZ_ACTIONS.has('quiz-guess'));
  // Cram (no schedule) can suppress it.
  const cram = renderQuizItem(
    { prompt: 'p', options: ['a', 'b'], answerIndex: 0, answerSource: 'book' },
    { reviewKey: 'g1d1:q1', categoryId: 'grammar', guess: false },
  );
  assert.doesNotMatch(cram, /quiz-guess/);
  assert.equal(typeof handleQuizAction, 'function');
  assert.equal(typeof reviewEntry, 'function');
});

test('v108 F: every FSRS multiple-choice surface wires the guess flag', () => {
  for (const file of ['js/session-page.js', 'js/review.js', 'js/notebook-page.js', 'js/exam-drill.js',
    'js/kanji-drills.js', 'js/grammar-drills.js', 'js/vocab-drills.js']) {
    assert.match(read(file), /guessed/, `${file} passes the guess flag`);
  }
  assert.match(read('js/lesson.js'), /reviewEntry/, 'lesson records through reviewEntry, which carries guessed');
});

test('v108 G: missing explanation shows an ask button, never an auto-loading AI region', () => {
  const html = renderAnswerExplanation({
    isCorrect: false, categoryId: 'kanji', lessonId: 'k1d5', questionId: 'k1d5:q7',
    prompt: '外国【為替】の窓口は2階です。', options: ['きがえ', 'ためせ', 'かわせ', 'りょうがえ'],
    correctAnswer: 'かわせ', chosenAnswer: 'りょうがえ',
  });
  assert.match(html, /data-answer-explanation-ask/);
  assert.match(html, /Hỏi gia sư/);
  assert.doesNotMatch(html, /Gia sư đang phân tích/, 'nothing loads until the learner asks');
  assert.match(html, /data-state="idle"/);
});

test('v108 G: ready explanation shows at once with no AI ask button; simple+correct stays compact', () => {
  const ready = renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'かわせ', chosenAnswer: 'りょうがえ',
    explanation: '為替 là hối đoái.', prompt: 'p', options: ['かわせ', 'りょうがえ'],
  });
  assert.match(ready, /hối đoái/);
  assert.doesNotMatch(ready, /data-answer-explanation-ask|data-answer-explanation-ai/);
  const simple = renderAnswerExplanation({
    isCorrect: true, categoryId: 'kanji', prompt: 'p', options: ['かわせ', 'りょうがえ'],
    correctAnswer: 'かわせ', chosenAnswer: 'かわせ',
  });
  assert.doesNotMatch(simple, /Gia sư|data-answer-explanation/);
});

test('v108 G: opening the tutor or clearing history never auto-sends', () => {
  const tutor = read('js/tutor.js');
  assert.match(tutor, /history\.length === 0 && storedContext\?\.askFirst/, 'only an explicit ask tap starts the opening turn');
  assert.match(tutor, /data-tutor-ask-first/, 'empty state offers an explicit ask button');
});

test('v108 E: forecast wording separates the review plan from the session', () => {
  const guidance = buildTodayGuidance({ dueCount: 40, forecast: [{ count: 40 }, { count: 31 }] });
  assert.match(guidance.forecastText, /Kế hoạch ôn: hôm nay 40 mục/);
  const dashboard = read('js/dashboard.js');
  assert.doesNotMatch(dashboard, /mục phiên sẽ giao/);
  assert.match(dashboard, /kế hoạch ôn hôm nay/);
  assert.match(dashboard, /phiên này giao/);
});

test('v108 E: finished-today state replaces the repeated ready heading', () => {
  const dashboard = read('js/dashboard.js');
  assert.match(dashboard, /Đã xong phiên hôm nay/);
  assert.match(dashboard, /Học thêm một phiên/);
  assert.match(dashboard, /finishedAt/);
});

test('v108 E: skip link, 44px legacy summary, sticky next bar above the tab bar', () => {
  assert.match(read('index.html'), /class="skip-link" href="#app"/);
  const css = read('css/styles.css') + read('css/ux.css') + read('css/learning.css');
  assert.match(css, /\.skip-link:focus/);
  assert.match(css, /\.context-review-list > summary\{[^}]*min-height:44px/);
  assert.match(css, /\.review-next\{[^}]*position:sticky/);
  assert.match(css, /safe-area-inset-bottom/);
});
