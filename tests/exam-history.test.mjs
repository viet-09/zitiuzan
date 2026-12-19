import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createExamHistoryStore, EXAM_HISTORY_STORAGE_KEY } from '../js/exam-history.js';

// The score shape an exam_attempts row actually arrives in: exam-review
// writes percentage as a string with a percent sign (index.ts:190).
const attempt = (id, percentage, created_at) => ({ id, score: { percentage }, created_at });

test('exam evidence cache is bounded, deduplicated and survives reloads', () => {
  const storage = createFakeStorage();
  const first = createExamHistoryStore(storage);
  first.replace([
    attempt('a', '70%', '2026-08-17T00:00:00Z'),
    attempt('b', '80%', '2026-08-18T00:00:00Z'),
  ]);
  first.add(attempt('b', '85%', '2026-08-18T00:00:00Z'));

  const second = createExamHistoryStore(storage);
  assert.equal(second.get().length, 2);
  assert.equal(second.get()[0].score.percentage, '85%');
  assert.match(storage.getItem(EXAM_HISTORY_STORAGE_KEY), /"percentage":"85%"/);
});

test('malformed exam cache safely falls back to an empty list', () => {
  const storage = createFakeStorage({ [EXAM_HISTORY_STORAGE_KEY]: '{broken' });
  assert.deepEqual(createExamHistoryStore(storage).get(), []);
});

test('a hand-written cache entry cannot inflate readiness', () => {
  // The cache lives in localStorage, so the learner can edit it. An entry
  // without a server-assigned id must not reach calculateReadiness.
  const storage = createFakeStorage();
  storage.setItem(EXAM_HISTORY_STORAGE_KEY, JSON.stringify([
    { score: { percentage: '100%' }, created_at: new Date().toISOString() },
  ]));
  assert.deepEqual(createExamHistoryStore(storage).get(), []);
});

test('an edited grader entry with an impossible score is dropped', () => {
  // A real attempt id with a tampered score. The score format is the only
  // check that runs client-side, so anything outside 0-99% is discarded.
  const storage = createFakeStorage();
  storage.setItem(EXAM_HISTORY_STORAGE_KEY, JSON.stringify([
    attempt('real-uuid', '250%', '2026-08-18T00:00:00Z'),
    attempt('real-uuid2', 'not-a-score', '2026-08-18T00:00:00Z'),
  ]));
  assert.deepEqual(createExamHistoryStore(storage).get(), []);
});

test('entries without a timestamp are dropped', () => {
  const storage = createFakeStorage();
  storage.setItem(EXAM_HISTORY_STORAGE_KEY, JSON.stringify([
    { id: 'a', score: { percentage: '100%' }, created_at: 'garbage' },
  ]));
  assert.deepEqual(createExamHistoryStore(storage).get(), []);
});

// ── v57 ───────────────────────────────────────────────────────────────────────

test('history keeps a well-formed estimate, mode and times, and drops forged ones', async () => {
  const { scaledEstimate } = await import('../js/exam-score.js');
  const storage = createFakeStorage();
  const store = createExamHistoryStore(storage);
  const estimate = scaledEstimate({ vocab_grammar: { correct: 1, total: 2 }, reading: { correct: 1, total: 2 }, listening: { correct: 1, total: 2 } });
  const [good, forged] = store.replace([
    { ...attempt('a', '50%', '2026-12-18T00:00:00Z'), estimate, mode: 'practice', section_ms: { reading: 1000 } },
    { ...attempt('b', '50%', '2026-12-17T00:00:00Z'), estimate: { total: 180, sections: { language: { scaled: 99 } } }, mode: 'cheat', section_ms: [1] },
  ]);
  assert.deepEqual(good.estimate, estimate);
  assert.equal(good.mode, 'practice');
  assert.deepEqual(good.section_ms, { reading: 1000 });
  assert.equal('estimate' in forged || 'mode' in forged || 'section_ms' in forged, false);
});

test('history is read with the v57 columns, and again without them from an older database', async () => {
  const { fetchExamHistory, fetchExamAttempt, isMissingColumnError } = await import('../js/exam-history.js');
  const selects = [];
  const fakeSb = (missing) => ({
    from: () => {
      const query = {
        select(columns) { selects.push(columns); query.columns = columns; return query; },
        eq() { return query; }, order() { return query; },
        limit() { return query.result(); }, maybeSingle() { return query.result(); },
        result() {
          if (missing && /estimate/.test(query.columns)) return Promise.resolve({ data: null, error: { code: '42703', message: 'column exam_attempts.estimate does not exist' } });
          return Promise.resolve({ data: query.columns.includes('weakness_tags') ? { id: 'x' } : [{ id: 'x', score: { percentage: '1%' }, created_at: '2026-12-18T00:00:00Z' }], error: null });
        },
      };
      return query;
    },
  });
  assert.equal((await fetchExamHistory(fakeSb(false), 'u')).length, 1);
  assert.equal(selects.length, 1);
  assert.match(selects[0], /estimate,mode,section_ms/);
  selects.length = 0;
  assert.equal((await fetchExamHistory(fakeSb(true), 'u')).length, 1);
  assert.equal(selects.length, 2);
  assert.doesNotMatch(selects[1], /estimate/);
  selects.length = 0;
  assert.deepEqual(await fetchExamAttempt(fakeSb(true), 'u', 'x'), { id: 'x' });
  assert.match(selects[0], /detailed_review/);
  assert.equal(isMissingColumnError({ code: 'PGRST204' }), true);
  assert.equal(isMissingColumnError({ code: '42501', message: 'permission denied' }), false);
});
