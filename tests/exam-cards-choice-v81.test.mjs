// v81: a wrong exam answer comes back as the question it was, with its options, wherever the app asks again.
// The stored card does not change, so another device on an older version still reads it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { buildExamReviewItems, examCardQuestion } from '../js/exam-review-items.js';
import { buildMiniTest, formatWeaknessContext, buildWeaknessProfile, isRecallCard, reviewRequiresLesson } from '../js/learning-engine.js';
import { buildStudySession } from '../js/study-session.js';
import { buildNotebook, drillKind } from '../js/mistake-notebook.js';
import { createLearningState, REVIEW_STORAGE_KEY } from '../js/learning-state.js';

const content = { sections: [
  { id: 'vocab_grammar', parts: [
    { part: '問題1', questions: [{ number: 2, prompt: '新しい《規則》を覚える。\nよく読むこと。', options: ['きそく', 'きぞく', 'ぎそく', 'ぎぞく'] }] },
    { part: '問題9', questions: [{ number: 50, prompt: '（50）に入るもの', options: ['だから', 'しかし', 'また', 'つまり'] }] },
  ] },
  { id: 'reading', parts: [{ part: '問題10', questions: [{ number: 55, prompt: '筆者の考えはどれか。', options: ['一', '二', '三', '四'] }] }] },
] };
const wrong = (id, correct, chosen, extra = {}) => ({ question_id: id, is_correct: false, answered: true, user_answer: chosen, correct_answer: correct, ...extra });
const cards = buildExamReviewItems({ content, level: 'N2', sitting: '2012-12', review: { detailed_review: [
  wrong('vocab_grammar:問題1:2', 'きそく', 'ぎそく', { explanation: 'Đọc là きそく.', remediation_rule: 'Nhớ 規 = き.' }),
  wrong('vocab_grammar:問題9:50', 'しかし', 'また'),
  wrong('reading:問題10:55', '二', '三'),
] } }).items;
const [kanji, text, reading] = cards;
const old = new Date('2026-12-20T09:00:00');
const now = new Date('2026-12-22T09:00:00');

test('a card reads back as its question: the text alone, four options, the right one, and why', () => {
  const question = examCardQuestion(kanji);
  assert.equal(question.prompt, '新しい《規則》を覚える。\nよく読むこと。');
  assert.deepEqual(question.options, ['きそく', 'きぞく', 'ぎそく', 'ぎぞく']);
  assert.deepEqual([question.correctIndex, question.correctAnswer], [0, 'きそく']);
  assert.equal(question.explanation, 'Đọc là きそく.\n📌 Nhớ 規 = き.');
  assert.equal(examCardQuestion(buildExamReviewItems({ content, level: 'N2', sitting: '2012-12', review: { detailed_review: [wrong('vocab_grammar:問題1:2', 'きぞく', 'ぎそく')] } }).items[0]).explanation, '');
});

test('what cannot be asked away from the paper stays a card', () => {
  assert.equal(examCardQuestion(reading), null, 'no passage');
  assert.equal(examCardQuestion(text), null, 'no text to fill in');
  assert.equal(examCardQuestion({ ...kanji, prompt: kanji.prompt.slice(0, -30) }), null, 'cut short');
  assert.equal(examCardQuestion({ ...kanji, correctAnswer: '(3) きそく' }), null, 'front and back disagree');
  assert.equal(examCardQuestion({ key: 'k1d1:f:word:1', lessonId: 'k1d1', prompt: '規則', correctAnswer: 'きそく', source: 'flashcard' }), null);
  assert.equal(examCardQuestion(null), null);
});

/** A learner who answered the three questions wrong two days ago. */
function learner() {
  const storage = createFakeStorage();
  const state = createLearningState(storage, { scheduler: () => ({ fsrs: true, retention: 0.9 }) });
  for (const card of cards) state.recordReview({ ...card, now: old });
  return { state, stored: () => JSON.parse(storage.getItem(REVIEW_STORAGE_KEY)) };
}

test('Ôn tập, the study session and Sổ lỗi sai ask it with its options; the others are still cards', () => {
  const { state } = learner();
  const reviews = state.getReviews();
  const asked = reviews.find((review) => review.key === kanji.key);
  assert.deepEqual([reviewRequiresLesson(asked), isRecallCard(asked), drillKind(asked)], [false, false, 'choice']);
  const card = reviews.find((review) => review.key === reading.key);
  assert.deepEqual([isRecallCard(card), drillKind(card)], [true, 'card']);
  const [question, ...rest] = buildMiniTest(reviews, { now, includeRetention: true });
  assert.deepEqual([question.reviewKey, question.options.length, question.correctIndex, rest.length], [kanji.key, 4, 0, 0]);
  const steps = buildStudySession({ lessons: { categories: [] }, reviews, minutes: 30, now }).steps;
  const keysOf = (kind) => steps.filter((step) => step.kind === kind).flatMap((step) => step.items.map((item) => item.reviewKey)).sort();
  assert.deepEqual(keysOf('cards'), [reading.key, text.key].sort());
  assert.ok(steps.some((step) => step.kind !== 'cards' && step.items?.some((item) => item.reviewKey === kanji.key)));
  assert.equal(buildNotebook(reviews).find((entry) => entry.key === kanji.key).drill, 'choice');
  assert.doesNotMatch(formatWeaknessContext(buildWeaknessProfile([asked], { now })), /Thẻ tự đánh giá/);
});

test('answering it moves its schedule and leaves the stored card as every version knows it', () => {
  const { state, stored } = learner();
  const before = stored().find((review) => review.key === kanji.key);
  const [question] = buildMiniTest(state.getReviews(), { now, includeRetention: true });
  const recorded = state.recordReview({ key: question.reviewKey, lessonId: question.lessonId, categoryId: question.categoryId, prompt: question.prompt, options: question.options,
    correctIndex: question.correctIndex, correctAnswer: question.correctAnswer, explanation: question.explanation, selectedAnswer: 'きそく', correct: true, source: 'mini-test', now });
  const after = stored().find((review) => review.key === kanji.key);
  for (const field of ['prompt', 'correctAnswer', 'options', 'correctIndex', 'explanation', 'source']) assert.deepEqual(after[field], before[field], field);
  assert.deepEqual([after.attempts, after.lapses, after.lastResult, after.selectedAnswer], [2, 1, 'correct', 'きそく']);
  assert.ok(Date.parse(after.dueAt) > now.getTime());
  assert.equal(recorded.prompt, before.prompt, 'what the sync sends is the card');
  assert.equal(examCardQuestion(after).correctIndex, 0, 'and it can be asked again');
});

test('a card made again from the exam replaces its text: an answer key corrected on the server reaches it', () => {
  const { state, stored } = learner();
  const [corrected] = buildExamReviewItems({ content, level: 'N2', sitting: '2012-12', review: { detailed_review: [wrong('vocab_grammar:問題1:2', 'きぞく', 'きそく')] } }).items;
  state.recordReview({ ...corrected, now });
  assert.equal(stored().find((review) => review.key === kanji.key).correctAnswer.split('\n')[0], '(2) きぞく');
  // A right answer in Luyện theo dạng names only the card (js/exam-drill.js).
  state.recordReview({ key: kanji.key, source: 'flashcard', correct: true, selectedAnswer: 'きぞく', now });
  assert.equal(examCardQuestion(stored().find((review) => review.key === kanji.key)).correctAnswer, 'きぞく');
});
