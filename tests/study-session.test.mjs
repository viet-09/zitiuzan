import test from 'node:test';
import assert from 'node:assert/strict';
import { addResult, buildStudySession, createSessionStore, dueLeftToday, dueTomorrow, localDay, SESSION_STORAGE_KEY } from '../js/study-session.js';
import { pickPlacementQuestions, placementStartWeeks } from '../js/placement.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const NOW = new Date(2026, 11, 14, 9, 0);
const lessons = {
  categories: [
    { id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1', day: 1, title: '漢1' }] }, { week: 3, lessons: [{ id: 'k3d1', day: 1, title: '漢3' }] }] },
    { id: 'grammar', weeks: [{ week: 1, lessons: [{ id: 'g1d1', day: 1, title: '文1' }] }] },
  ],
};
const due = new Date(2026, 11, 14, 7, 0).toISOString();
const later = new Date(2026, 11, 20).toISOString();
const question = (key, lastResult, dueAt = due, extra = {}) => ({
  key, lessonId: key.split(':')[0], categoryId: 'grammar', source: 'lesson-book', prompt: `Q ${key}`,
  options: ['a', 'b'], correctIndex: 1, correctAnswer: 'b', attempts: 2, correctAttempts: lastResult === 'correct' ? 2 : 1,
  lapses: lastResult === 'correct' ? 0 : 1, lastResult, intervalDays: 1, dueAt, lastReviewedAt: '2026-12-13T09:00:00.000Z', ...extra,
});

test('a new learner gets the next lessons and a summary, nothing padded', () => {
  const session = buildStudySession({ lessons, now: NOW });
  assert.equal(session.day, localDay(NOW));
  assert.deepEqual(session.steps.map((step) => `${step.kind}:${step.lessonId || ''}`), ['lesson:k1d1', 'lesson:g1d1', 'summary:']);
});

test('due reviews become a warm-up of known items and a review that puts mistakes first', () => {
  const reviews = [
    question('g1d1:q0', 'correct'), question('g1d1:q1', 'correct'), question('g1d1:q2', 'correct'), question('g1d1:q3', 'correct'),
    question('g1d2:q0', 'wrong'),
    question('g1d2:q1', 'correct', later),
    { key: 'k1d1:f:kanji:x', lessonId: 'k1d1', categoryId: 'kanji', source: 'flashcard', prompt: '漢', correctAnswer: 'かん', lastResult: 'correct', attempts: 1, correctAttempts: 1, dueAt: due },
    question('r1d1:q0', 'wrong', due, { categoryId: 'reading' }),
    question('g1d3:q0', 'wrong', due, { source: 'retired' }),
  ];
  const steps = buildStudySession({ lessons, reviews, now: NOW, minutes: 30 }).steps;
  const byPhase = Object.fromEntries(steps.map((step) => [step.phase, step]));
  assert.deepEqual(byPhase.warmup.items.map((item) => item.reviewKey), ['g1d1:q0', 'g1d1:q1', 'g1d1:q2']);
  assert.deepEqual(byPhase.review.items.map((item) => item.reviewKey), ['g1d2:q0', 'g1d1:q3']);
  assert.deepEqual(byPhase.recall.items.map((item) => item.reviewKey), ['k1d1:f:kanji:x']);
  assert.equal(byPhase.context.lessonId, 'r1d1');
  assert.ok(!JSON.stringify(steps).includes('g1d3:q0'), 'a retired record is never asked again');
  assert.ok(!JSON.stringify(steps).includes('g1d2:q1'), 'an item due next week waits');
});

test('ordering, choose-all and written questions are asked in the review step, not left to the lesson', () => {
  const form = (key, categoryId, lastResult) => question(key, lastResult, due, { categoryId, options: ['x', 'y', 'z'], correctIndex: -1, correctAnswer: 'x → y → z' });
  const reviews = [
    question('g1d1:q0', 'correct'),
    form('g1d4:q5', 'grammar', 'correct'),
    form('r1d1:q0', 'reading', 'wrong'),
    form('l1d1:q2', 'listening', 'correct'),
    question('r1d2:q1', 'wrong', due, { categoryId: 'reading' }),
  ];
  const steps = buildStudySession({ lessons, reviews, now: NOW, minutes: 30 }).steps;
  const byPhase = Object.fromEntries(steps.map((step) => [step.phase, step]));
  assert.deepEqual(byPhase.warmup.items.map((item) => item.reviewKey), ['g1d1:q0'], 'the warm-up keeps to quick single choices');
  assert.deepEqual(byPhase.review.items.map((item) => [item.reviewKey, Boolean(item.isForm)]), [['r1d1:q0', true], ['g1d4:q5', true], ['l1d1:q2', true]]);
  assert.equal(byPhase.review.items[0].correctAnswer, 'x → y → z');
  // A single-choice reading question still needs its passage, so its lesson is opened.
  assert.deepEqual(steps.filter((step) => step.phase === 'context').map((step) => step.lessonId), ['r1d2']);
});

test('a placement start week moves where a category plan begins', () => {
  const steps = buildStudySession({ lessons, now: NOW, startWeeks: { kanji: 3 } }).steps;
  assert.deepEqual(steps.filter((step) => step.kind === 'lesson').map((step) => step.lessonId), ['k3d1', 'g1d1']);
});

test('the session store keeps today\'s session only until it is finished', () => {
  const storage = createFakeStorage();
  const store = createSessionStore(storage);
  assert.equal(store.active(NOW), null);
  store.start(buildStudySession({ lessons, now: NOW }), NOW);
  assert.equal(store.active(NOW).stepIndex, 0);
  assert.equal(store.update({ stepIndex: 1 }).stepIndex, 1);
  assert.equal(store.active(new Date(2026, 11, 15, 9, 0)), null, 'yesterday\'s session does not carry over');
  store.finish(NOW);
  assert.equal(store.active(NOW), null);
  assert.ok(store.last().finishedAt);
  storage.setItem(SESSION_STORAGE_KEY, '{broken');
  assert.equal(store.active(NOW), null);
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(SESSION_STORAGE_KEY), 'another account never sees this session');
});

test('results fold in without mutating, and only wrong answers are listed', () => {
  const start = addResult(undefined, { kind: 'question', correct: true });
  const after = addResult(start, { kind: 'question', correct: false, prompt: 'P', correctAnswer: 'A', lessonId: 'g1d1' });
  const card = addResult(after, { kind: 'card', correct: true });
  assert.deepEqual(start.mistakes, []);
  assert.deepEqual(card, { answered: 2, correct: 1, cards: 1, remembered: 1, mistakes: [{ prompt: 'P', correctAnswer: 'A', lessonId: 'g1d1' }], lessons: [], answers: [{ prompt: 'P', correctAnswer: 'A', correct: false }] });
});

test('tomorrow counts only items not already due today', () => {
  const tomorrow = new Date(2026, 11, 15, 18, 0).toISOString();
  assert.equal(dueTomorrow([question('a:q0', 'correct'), question('a:q1', 'correct', tomorrow), question('a:q2', 'correct', later)], NOW), 1);
});

test('placement samples one printed-key question per sampled week and suggests a start', () => {
  const content = (lessonId) => ({
    practice: [
      { prompt: 'AI', options: ['x', 'y'], answerIndex: 0, answerSource: 'ai-solved' },
      { prompt: 'order', type: 'order', options: ['x', 'y'], answerOrder: [1, 0], answerIndex: -1, answerSource: 'book-key' },
      { prompt: `${lessonId} book`, options: ['x', 'y'], answerIndex: 1, answerSource: 'book-key' },
    ],
  });
  const questions = pickPlacementQuestions(content);
  assert.equal(questions.length, 12);
  assert.deepEqual(questions[0], { reviewKey: 'k2d1:q2', lessonId: 'k2d1', categoryId: 'kanji', week: 2, prompt: 'k2d1 book', options: ['x', 'y'], correctIndex: 1, correctAnswer: 'y' });
  const answers = Object.fromEntries(questions.map((item) => [item.reviewKey, true]));
  answers['k6d1:q2'] = false;
  answers['v2d1:q2'] = false;
  assert.deepEqual(placementStartWeeks(questions, answers), { kanji: 5, vocabulary: 1, grammar: 8 });
  assert.deepEqual(pickPlacementQuestions(() => null), []);
});

test('after the session, what today\'s plan still holds is counted, never what it moved to later days', () => {
  const today = [question('a:q0', 'correct'), question('a:q1', 'wrong'), question('a:q2', 'correct', later)];
  assert.equal(dueLeftToday(today, { now: NOW }), 2);
  assert.equal(dueLeftToday([], { now: NOW }), 0);
  // A 60-item backlog under a cap of 30: only the 30 the plan holds today are counted.
  const backlog = Array.from({ length: 60 }, (_, i) => question(`b:q${i}`, 'correct', new Date(2026, 11, 1).toISOString()));
  assert.equal(dueLeftToday(backlog, { now: NOW, scheduler: { reviewsPerDay: 30, spreadBacklog: false } }), 30);
});

test('v58: of the lessons to reopen for their passage, one holding a mistake goes first', () => {
  const older = new Date(2026, 11, 10, 7, 0).toISOString();
  const reviews = [
    question('r1d1:q0', 'correct', older, { categoryId: 'reading' }),
    question('r1d2:q0', 'correct', older, { categoryId: 'reading' }),
    question('r1d3:q0', 'wrong', due, { categoryId: 'reading' }),
  ];
  const steps = buildStudySession({ lessons, reviews, now: NOW, minutes: 30 }).steps;
  const context = steps.filter((step) => step.phase === 'context').map((step) => step.lessonId);
  assert.equal(context[0], 'r1d3', 'the lesson with a mistake first, though its question fell due later');
  assert.equal(context.length, 2);
});
