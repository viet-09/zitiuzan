// v88: how a learner does at each question type — the latest answers against the ones before,
// from the drills and the mock exams together (js/type-progress.js, js/exam-history.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { nextType, typeProgress, typeResults } from '../js/type-progress.js';
import { createExamHistoryStore, summarizeAttempt } from '../js/exam-history.js';
import { LANGUAGE_MONDAI } from '../js/exam-score.js';
import { examStep } from '../js/session-plan.js';

const NOW = Date.UTC(2026, 11, 23, 9);
const daysAgo = (days) => NOW - days * 86_400_000;
const set = (right, total, days) => ({ t: daysAgo(days), v: [right, total] });
const mock = (types, days) => ({ id: `mock-${days}`, created_at: new Date(daysAgo(days)).toISOString(), types });

test('the latest ten answers or so stand against the ten before, whichever way they were given', () => {
  const results = typeResults({
    drills: { 'usage|2012-07': set(1, 5, 20), 'usage|2012-12': set(2, 5, 15), 'usage|2014-07': set(4, 5, 2), 'context|2012-07': set(7, 7, 1) },
    history: [mock({ usage: [3, 5], 'listening-task': [2, 5] }, 8)],
  });
  assert.deepEqual(typeProgress(results, 'usage'), { recent: { right: 7, total: 10 }, before: { right: 3, total: 10 } });
  assert.deepEqual(typeProgress(results, 'context'), { recent: { right: 7, total: 7 }, before: { right: 0, total: 0 } });
  assert.deepEqual(typeProgress(results, 'listening-task').recent, { right: 2, total: 5 });
  assert.deepEqual(typeProgress(results, 'word-formation').recent, { right: 0, total: 0 });
  assert.deepEqual(typeResults(), []);
});

test('a type never done comes first, then the weakest lately; a mock exam counts', () => {
  const all = (history) => typeResults({ drills: Object.fromEntries(LANGUAGE_MONDAI.map(({ key }) => [`${key}|2012-07`, set(5, 5, 3)])), history });
  assert.equal(nextType([], LANGUAGE_MONDAI, NOW).key, 'kanji-reading');
  assert.equal(nextType(typeResults({ history: [mock({ 'kanji-reading': [0, 5] }, 1)] }), LANGUAGE_MONDAI, NOW).key, 'orthography');
  assert.equal(nextType(all([mock({ usage: [1, 5], context: [4, 7] }, 1)]), LANGUAGE_MONDAI, NOW).key, 'usage');
  // The daily session asks the same question.
  const drills = Object.fromEntries(LANGUAGE_MONDAI.slice(0, 8).map(({ key }) => [`${key}|2012-07`, set(5, 5, 3)]));
  const step = examStep({ drills, history: [mock({ usage: [1, 5] }, 1)], now: new Date(NOW) });
  assert.equal(step.type, 'usage');
  assert.equal(step.need, 0.25, 'the exam of yesterday is the last time real questions were done');
});

const row = (question_id, is_correct, user_answer = 'ア') => ({ question_id, is_correct, user_answer, correct_answer: 'ア' });

test('a graded exam keeps how many answers were right for each type, and nothing of the paper', () => {
  const details = [
    row('vocab_grammar:問題1:1', true), row('vocab_grammar:問題1:2', false), row('vocab_grammar:問題9:48', true),
    row('reading:問題9:50', false), row('reading:問題10:55', false, '(không trả lời)'), row('listening:問題4:1', true),
  ];
  const summary = summarizeAttempt({ id: 'a', created_at: '2026-12-20T00:00:00Z', score: { total: 3, max: 6, percentage: '50%' }, detailed_review: details });
  assert.deepEqual(summary.types, { 'kanji-reading': [1, 2], 'text-grammar': [1, 2], 'listening-quick': [1, 1] });
  assert.doesNotMatch(JSON.stringify(summary), /ア|問題/);
});

test('a cache edited by hand cannot break the pages that read it', () => {
  const entry = { id: 'a', created_at: '2026-12-20T00:00:00Z', score: { percentage: '50%' } };
  for (const types of [{ usage: 5 }, { usage: [9, 5] }, { usage: ['1', 5] }, [1], 'x', null, { usage: [1, 5, 9] }]) {
    const [kept] = createExamHistoryStore(createFakeStorage()).replace([{ ...entry, types }]);
    assert.equal('types' in kept, false, JSON.stringify(types));
  }
  const [good] = createExamHistoryStore(createFakeStorage()).replace([{ ...entry, types: { usage: [1, 5] } }]);
  assert.deepEqual(good.types, { usage: [1, 5] });
});
