// v57 results screen pieces: the review cards made from wrong answers (only answered-wrong,
// only after grading), the progress chart series, and the results HTML (estimate source,
// blanks without a key, escaping).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExamReviewItems, examLessonId, examLessonTitle, examReviewKey, isExamLessonId } from '../js/exam-review-items.js';
import { attemptDayLabel, chartSeries, chartSummary, renderExamProgress } from '../js/exam-chart.js';
import { formatMinutes, languageRecall, renderResults, reviewEstimate } from '../js/exam-results.js';
import { scaledEstimate } from '../js/exam-score.js';
import { MAX_EXPLAINED_QUESTIONS } from '../supabase/functions/_shared/exam-rules.js';

const content = {
  level: 'N2', sitting: '2019-12',
  sections: [
    { id: 'vocab_grammar', parts: [{ part: '問題1', questions: [
      { number: 1, prompt: '《拡張》', options: ['かくちょう', 'かくちょ', 'こうちょう', 'こうちょ'] },
      { number: 2, prompt: '《規則》', options: ['きそく', 'きぞく', 'ぎそく', 'ぎぞく'] },
      { number: 3, prompt: '《湿気》', options: ['しっけ', 'しつけ'] },
    ] }] },
    { id: 'reading', parts: [{ part: '問題10', passages: [{ id: 'p', text: '本文' }], questions: [{ number: 55, prompt: '筆者の意見は？', options: ['A', 'B'] }] }] },
    { id: 'listening', parts: [{ part: '問題1', questions: [{ number: 1, prompt: '', options: ['1', '2'], audioOnly: true }] }] },
  ],
};
const row = (question_id, extra) => ({ question_id, explanation: '', remediation_rule: '', ...extra });
const review = {
  score: { total: 1, max: 6, percentage: '16.7%', bySection: { vocab_grammar: { correct: 1, total: 3 }, reading: { correct: 0, total: 1 }, listening: { correct: 0, total: 1 } } },
  detailed_review: [
    row('vocab_grammar:問題1:1', { is_correct: true, answered: true, user_answer: 'かくちょう', correct_answer: '' }),
    row('vocab_grammar:問題1:2', { is_correct: false, answered: true, user_answer: 'ぎそく', correct_answer: 'きそく', explanation: 'き is voiceless', remediation_rule: '規 = き' }),
    row('vocab_grammar:問題1:3', { is_correct: false, answered: false, user_answer: '(không trả lời)', correct_answer: '' }),
    row('reading:問題10:55', { is_correct: false, answered: true, user_answer: 'B', correct_answer: 'A' }),
    row('listening:問題1:1', { is_correct: false, answered: true, user_answer: '2', correct_answer: '1' }),
  ],
};

test('wrong answers become flashcards in the review path; correct, blank and audio-only ones do not', () => {
  const { items, skipped } = buildExamReviewItems({ review, content, level: 'N2', sitting: '2019-12' });
  assert.deepEqual(items.map((item) => item.key), ['exam:N2-2019-12:vocab_grammar:問題1:2', 'exam:N2-2019-12:reading:問題10:55']);
  assert.equal(skipped.audio, 1);
  const [vocab, reading] = items;
  assert.equal(vocab.source, 'flashcard');
  assert.equal(vocab.correct, false);
  assert.equal(vocab.categoryId, 'kanji');
  assert.equal(vocab.lessonId, 'exam:N2-2019-12');
  assert.match(vocab.prompt, /^《規則》\n\(1\) きそく　\(2\) きぞく/);
  assert.match(vocab.correctAnswer, /^\(1\) きそく\nき is voiceless\n📌 規 = き\nĐề N2 2019-12 · 問題1 漢字読み$/);
  assert.equal(vocab.selectedAnswer, 'ぎそく');
  assert.equal(reading.categoryId, 'reading');
  assert.match(reading.correctAnswer, /đoạn văn ở trong đề/);
  // A blank question never becomes a card, even if a key were somehow present.
  const leaky = { detailed_review: [row('vocab_grammar:問題1:3', { is_correct: false, answered: false, user_answer: '(không trả lời)', correct_answer: 'しっけ' })] };
  assert.equal(buildExamReviewItems({ review: leaky, content, level: 'N2', sitting: '2019-12' }).items.length, 0);
});

test('cards already made are not made twice, and a round is capped', () => {
  const existingKeys = new Set([examReviewKey('N2', '2019-12', 'vocab_grammar:問題1:2')]);
  const again = buildExamReviewItems({ review, content, level: 'N2', sitting: '2019-12', existingKeys });
  assert.equal(again.items.length, 1);
  assert.equal(again.skipped.existing, 1);
  const capped = buildExamReviewItems({ review, content, level: 'N2', sitting: '2019-12', limit: 1 });
  assert.equal(capped.items.length, 1);
  assert.equal(capped.skipped.over, 1);
  const noContent = buildExamReviewItems({ review, content: null, level: 'N2', sitting: '2019-12' });
  assert.equal(noContent.items.length, 0);
  assert.equal(noContent.skipped.missing, 3);
});

test('the notebook group of a sitting has a readable title and fits the sync column', () => {
  assert.equal(examLessonId('N2', '2019-12'), 'exam:N2-2019-12');
  assert.ok(examLessonId('N2', 'x'.repeat(60)).length <= 32);
  assert.equal(isExamLessonId('exam:N2-2019-12'), true);
  assert.equal(isExamLessonId('k1d1'), false);
  assert.equal(examLessonTitle('exam:N2-2019-12'), 'Đề thi thử N2 2019-12');
});

const attempt = (id, day, l, r, s, extra = {}) => ({
  id, jlpt_level: 'N2', source_file: '2019-12', created_at: `2026-12-${String(day).padStart(2, '0')}T03:00:00Z`,
  score: { bySection: { vocab_grammar: { correct: l, total: 60 }, reading: { correct: r, total: 60 }, listening: { correct: s, total: 60 } } },
  ...extra,
});

test('the chart series is oldest first, complete attempts only, with practice marked', () => {
  const series = chartSeries([
    attempt('b', 10, 40, 40, 40, { mode: 'practice' }),
    attempt('a', 1, 20, 20, 20),
    { id: 'c', jlpt_level: 'N2', created_at: '2026-12-05T00:00:00Z', score: { bySection: { reading: { correct: 1, total: 2 } } } },
    attempt('n3', 3, 60, 60, 60, { jlpt_level: 'N3' }),
  ]);
  assert.deepEqual(series.map((p) => p.id), ['a', 'b']);
  assert.deepEqual(series.map((p) => p.total), [60, 120]);
  assert.equal(series[1].mode, 'practice');
  assert.equal(series[1].pass, true);
  assert.match(chartSummary(series), /tăng 60 điểm/);
  assert.match(chartSummary([]), /Chưa có lần thi/);
});

test('day labels are the days of the learner\'s own clock, like the rest of the history', (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = 'Asia/Ho_Chi_Minh'; // 23:30 there is 01:30 the next day in Tokyo
  assert.equal(attemptDayLabel('2026-12-18T16:30:00Z'), '18/12');
  assert.equal(attemptDayLabel('nope'), '');
});

test('the progress block is SVG with a text summary and a table, and escapes what it shows', () => {
  const html = renderExamProgress([attempt('a', 1, 20, 20, 20, { source_file: '<img src=x>' }), attempt('b', 9, 30, 30, 30)]);
  assert.match(html, /<svg class="exam-chart exam-chart--total"[^>]*role="img"[^>]*aria-label="Tổng điểm ước tính/);
  assert.match(html, /exam-chart__pass/);
  assert.match(html, /<table>/);
  assert.doesNotMatch(html, /<img/);
  assert.match(renderExamProgress([]), /Làm một đề thi thử đủ ba phần/);
});

test('v58: the three sections differ by marker shape too, not by colour alone (also with one attempt)', () => {
  const html = renderExamProgress([attempt('a', 1, 20, 30, 40)]);
  const series = (id) => html.match(new RegExp(`exam-chart__series--${id}">([\\s\\S]*?)</g>`))[1];
  assert.match(series('language'), /<circle /);
  assert.match(series('reading'), /<rect /);
  assert.match(series('listening'), /<polygon /);
  // The legend shows the same shapes.
  assert.match(html, /exam-chart__key--language"><span class="exam-chart__mark" aria-hidden="true">●<\/span>/);
  assert.match(html, /exam-chart__key--reading"><span class="exam-chart__mark" aria-hidden="true">■<\/span>/);
  assert.match(html, /exam-chart__key--listening"><span class="exam-chart__mark" aria-hidden="true">▲<\/span>/);
});

test('the results show the server estimate, or one computed from the score for an older server', () => {
  const stored = scaledEstimate(review.score.bySection);
  assert.equal(reviewEstimate({ ...review, estimate: stored }).source, 'server');
  assert.equal(reviewEstimate(review).source, 'device');
  assert.equal(reviewEstimate({}).source, 'none');
  const html = renderResults({ review, content, meta: { level: 'N2', sitting: '2019-12' } });
  assert.match(html, /Máy chủ chưa gửi ước tính/);
  assert.match(html, /ước tính/);
  assert.match(html, /Kết quả: 1\/6 câu đúng/);
  const fromServer = renderResults({ review: { ...review, estimate: stored }, content, meta: { level: 'N2', sitting: '2019-12' } });
  assert.doesNotMatch(fromServer, /Máy chủ chưa gửi ước tính/);
});

test('a blank question is listed without any key; a wrong one shows both answers', () => {
  const html = renderResults({ review, content, meta: { level: 'N2', sitting: '2019-12' } });
  const blank = html.slice(html.indexOf('class="exam-blank"'), html.indexOf('</details>', html.indexOf('class="exam-blank"')));
  assert.match(blank, /問題1 · 3/);
  assert.doesNotMatch(blank, /しっけ/);
  assert.match(html, /class="is-correct" lang="ja"><span class="exam-answer-options__mark" aria-label="đáp án đúng">✓<\/span>きそく/);
  assert.match(html, /class="is-incorrect" lang="ja"><span class="exam-answer-options__mark" aria-label="bạn chọn">✗<\/span>ぎそく/);
  assert.match(html, /Ôn lại các câu sai \(3\)/);
  assert.match(html, /href="#\/exam\/drill\/kanji-reading"/, 'the weak 漢字読み type links to its drill on past exams');
});

test('the AI button stays while a wrong answer the server would explain is waiting', () => {
  const wrong = (count, state = () => ({})) => Array.from({ length: count }, (_, i) => row(`v:問題1:${i + 1}`, { is_correct: false, answered: true, user_answer: 'a', correct_answer: 'b', ...state(i) }));
  const offers = (rows) => /data-action="exam-view-detail"[^>]*>Nhờ AI giải thích/.test(renderResults({ review: { score: review.score, detailed_review: rows }, meta: { level: 'N2', sitting: '2019-12' } }));
  const done = { explanation: 'vì…' };
  assert.equal(offers(wrong(3)), true);
  assert.equal(offers(wrong(3, (i) => (i < 2 ? done : {}))), true, 'the first request did not fit them all');
  assert.equal(offers(wrong(3, (i) => (i < 2 ? done : { explain_attempted: true }))), false, 'asked once, the model skipped it');
  // The server explains only so many per attempt: past them the button would do nothing.
  assert.equal(offers(wrong(MAX_EXPLAINED_QUESTIONS + 5, (i) => (i < MAX_EXPLAINED_QUESTIONS ? done : {}))), false);
  assert.equal(offers(wrong(MAX_EXPLAINED_QUESTIONS + 5, (i) => (i < MAX_EXPLAINED_QUESTIONS - 1 ? done : {}))), true);
  assert.equal(offers([row('v:問題1:1', { is_correct: true, answered: true })]), false, 'nothing wrong to explain');
});

test('what the server or the learner wrote stays text', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = renderResults({
    review: { score: { total: evil, max: 1, bySection: { [evil]: { correct: evil, total: 1 } } }, weakness_tags: [evil],
      detailed_review: [{ question_id: evil, user_answer: evil, correct_answer: evil, is_correct: false, answered: true, explanation: evil, remediation_rule: evil }] },
    meta: { level: evil, sitting: evil },
  });
  assert.doesNotMatch(html, /<img/);
});

test('time and FSRS recall helpers', () => {
  assert.equal(formatMinutes(20_000), 'dưới 1 phút');
  assert.equal(formatMinutes(38 * 60_000), '38 phút');
  assert.equal(formatMinutes(65 * 60_000), '1 giờ 5 phút');
  assert.deepEqual(languageRecall([]), { recall: null, items: 0 });
  const now = new Date('2026-12-19T00:00:00Z');
  const card = { key: 'k1d1:q0', source: 'lesson-book', categoryId: 'kanji', attempts: 1, lastResult: 'correct', lastReviewedAt: '2026-12-18T00:00:00Z', dueAt: '2026-12-25T00:00:00Z', intervalDays: 7 };
  const result = languageRecall([card, { ...card, key: 'r1d1:q0', categoryId: 'reading' }], now);
  assert.equal(result.items, 1);
  assert.ok(result.recall > 0.5 && result.recall <= 1);
});
