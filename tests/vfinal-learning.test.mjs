import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKnowledgeItems, selectKnowledgeQueue } from '../js/knowledge-items.js';
import { buildNextBestAction, buildMiniTest, calculateReadiness, getContextReviews, getLegacyReviews, recordReviewResult, reviewMastery } from '../js/learning-engine.js';
import { createExamHistoryStore } from '../js/exam-history.js';
import { buildPetCoachState } from '../js/pet.js';

const first = new Date('2026-12-10T00:00:00Z');
const base = { key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', prompt: '例', correctAnswer: '正', options: ['誤', '正'], correctIndex: 1, source: 'lesson-book' };
const lessons = { categories: [{ id: 'grammar', weeks: [{ week: 1, lessons: [{ id: 'g1d1' }] }] }, { id: 'reading', weeks: [{ week: 1, lessons: [{ id: 'r1d1' }] }] }] };

test('first correct schedules recall and early repetitions do not extend the interval', () => {
  const legacy = { scheduler: { fsrs: false } };
  const correct = recordReviewResult(null, { ...base, ...legacy, correct: true, now: first });
  assert.equal(correct.intervalDays, 1);
  const early = recordReviewResult(correct, { ...base, ...legacy, correct: true, now: new Date('2026-12-10T12:00Z') });
  assert.equal(early.intervalDays, 1);
  assert.equal(early.dueAt, correct.dueAt);
  const due = recordReviewResult(early, { ...base, ...legacy, correct: true, now: new Date('2026-12-11T12:00Z') });
  assert.equal(due.intervalDays, 3);
  // FSRS: a first right answer waits S0(Good) ≈ 3 days; a same-day repeat changes nothing.
  const fsrsFirst = recordReviewResult(null, { ...base, correct: true, now: first });
  assert.equal(fsrsFirst.intervalDays, 3);
  const fsrsRepeat = recordReviewResult(fsrsFirst, { ...base, correct: true, now: new Date('2026-12-10T12:00Z') });
  assert.equal(fsrsRepeat.dueAt, fsrsFirst.dueAt);
  assert.equal(fsrsRepeat.fsrs.s, fsrsFirst.fsrs.s);
});

test('legacy, generated and self-assessed rows cannot inflate readiness', () => {
  const rows = ['lesson', 'lesson-ai', 'lesson-revision', 'flashcard'].map((source, i) => recordReviewResult(null, { ...base, key: 'g1d1:q' + i, source, correct: true, now: first }));
  const result = calculateReadiness({ lessons, reviews: rows });
  assert.equal(result.measuredCategories, 0);
  assert.equal(result.evidence.reviewAttempts, 0);
  assert.equal(reviewMastery(rows[0], first), 'unassessed');
  assert.equal(getLegacyReviews(rows).length, 3);
  assert.equal(getContextReviews([rows[0]], new Date('2026-12-12')).length, 0);
  assert.equal(buildMiniTest(rows, { now: new Date('2026-12-12') }).length, 0);
  const canonical = recordReviewResult(rows[0], { ...base, correct: false, now: first });
  assert.equal(canonical.attempts, 1);
  assert.equal(calculateReadiness({ lessons, reviews: [canonical, ...rows] }).measuredCategories, 1);
});

test('context-dependent reading and flashcards return to the source lesson, including mascot', () => {
  const reading = recordReviewResult(null, { ...base, categoryId: 'reading', lessonId: 'r1d1', key: 'r1d1:q0', correct: false, now: first });
  assert.equal(getContextReviews([reading], first).length, 1);
  assert.equal(buildMiniTest([reading], { now: first }).length, 0);
  const plan = [{ type: 'review', requiresLesson: true, categoryId: 'reading', lessonId: 'r1d1', title: '読解' }];
  assert.equal(buildNextBestAction({ plan, miniTest: [{ reviewKey: base.key }] }).route, '#/lesson/r1d1');
  assert.equal(buildPetCoachState({ dailyPlan: plan }).quest.route, '#/lesson/r1d1');
});

test('recall keys are stable and the queue excludes scheduled cards', () => {
  const content = { patterns: [{ form: '～{限|かぎ}り', meaningEn: 'as long as', connection: 'V + 限り' }] };
  const items = buildKnowledgeItems('g1d1', 'grammar', content);
  assert.equal(items.length, 1);
  assert.equal(items[0].prompt, '～限り');
  assert.match(items[0].correctAnswer, /as long as/);
  assert.equal(buildKnowledgeItems('g1d1', 'grammar', content, () => 'chừng nào')[0].key, items[0].key);
  const review = recordReviewResult(null, { ...items[0], source: 'flashcard', correct: true, now: first });
  assert.equal(selectKnowledgeQueue(items, [review], first).length, 0);
  assert.equal(selectKnowledgeQueue(items, [review], new Date('2026-12-13')).length, 1);
});

test('exam cache accepts valid decimal percentages and rejects out-of-range values', () => {
  const values = new Map();
  const store = createExamHistoryStore({ getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) });
  store.replace([{ id: 'good', created_at: first.toISOString(), score: { percentage: '67.5%' } }, { id: 'bad', created_at: first.toISOString(), score: { percentage: '100.9%' } }]);
  assert.deepEqual(store.get().map((entry) => entry.id), ['good']);
});
