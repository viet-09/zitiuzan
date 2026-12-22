// v69: cram source selection and the hard no-SRS-write contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cramPool, lessonWeek, pickCramItems } from '../js/cram.js';
import { parseHash } from '../js/router.js';

const review = (extra = {}) => ({
  key: 'g3d2:q0', lessonId: 'g3d2', categoryId: 'grammar', source: 'lesson-book',
  prompt: 'P', options: ['a', 'b'], correctIndex: 0, correctAnswer: 'a',
  attempts: 4, lapses: 3, lastResult: 'wrong', lastReviewedAt: '2026-12-20T00:00:00Z',
  dueAt: '2026-12-25T00:00:00Z', intervalDays: 5, ...extra,
});
const entry = (extra = {}) => ({
  key: 'g3d2:q0', lessonId: 'g3d2', categoryId: 'grammar', learned: false, drill: 'choice',
  wrongTimes: 5, streak: 0, lastAt: Date.parse('2026-12-20T00:00:00Z'), review: review(), ...extra,
});

test('v69: cram sources select deterministic drillable pools', () => {
  const entries = [
    entry(),
    entry({ key: 'g3d2:q1', wrongTimes: 2, review: review({ key: 'g3d2:q1', lapses: 2 }) }),
    entry({ key: 'r3d1:q0', lessonId: 'r3d1', categoryId: 'reading', drill: '', wrongTimes: 9 }),
  ];
  const reviews = [
    review(),
    review({ key: 'g3d2:q1', lapses: 2 }),
    review({ key: 'g3d4:q0', lessonId: 'g3d4', lapses: 0, lastResult: 'correct' }),
    review({ key: 'g4d1:q0', lessonId: 'g4d1', lapses: 1 }),
    review({ key: 'v3d1:q0', lessonId: 'v3d1', categoryId: 'vocabulary', lapses: 1 }),
    review({ key: 'r3d1:q0', lessonId: 'r3d1', categoryId: 'reading', options: [], correctIndex: -1 }),
  ];
  assert.equal(lessonWeek('g3d2'), 3);
  assert.equal(lessonWeek('exam:1'), 0);
  assert.deepEqual(pickCramItems({ entries, reviews, source: 'clinic', size: 10 }).map((i) => i.key), ['g3d2:q0']);
  assert.deepEqual(pickCramItems({ entries, reviews, source: 'notebook', size: 10 }).map((i) => i.key), ['g3d2:q0', 'g3d2:q1']);
  assert.deepEqual(pickCramItems({ entries, reviews, source: 'skill:grammar', size: 5 }).map((i) => i.key), ['g3d2:q0', 'g3d2:q1', 'g4d1:q0', 'g3d4:q0']);
  assert.deepEqual(pickCramItems({ entries, reviews, source: 'lesson:g3d4', size: 10 }).map((i) => i.key), ['g3d4:q0']);
  assert.deepEqual(pickCramItems({ entries, reviews, source: 'week:grammar:3', size: 10 }).map((i) => i.key), ['g3d2:q0', 'g3d2:q1', 'g3d4:q0']);
  assert.equal(cramPool({ entries, reviews, source: 'skill:reading' })[0].drill, 'form', 'reading crams as a form question from its lesson');
});

test('v69: cram branch never records a review; only diagnostics aggregate', () => {
  const page = fs.readFileSync(new URL('../js/notebook-page.js', import.meta.url), 'utf8');
  const record = page.slice(page.indexOf('const record ='), page.indexOf('const loadForm ='));
  assert.match(record, /drill\.mode === 'cram'/);
  const cramBranch = record.slice(record.indexOf("drill.mode === 'cram'"), record.indexOf('} else if (item.drill'));
  assert.doesNotMatch(cramBranch, /recordReview|recordPetMemory|activityLog/);
  assert.match(cramBranch, /recordCram/);
  assert.match(page, /không đổi lịch ôn/);
  assert.deepEqual(parseHash('#/mistakes/cram'), { name: 'mistakes', params: ['cram'] });
});

test('v69: wrong cram item returns at the end exactly once', async () => {
  const { requeueCramMistake } = await import('../js/cram.js');
  const queue = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const once = requeueCramMistake(queue, 0);
  assert.deepEqual(once.map((i) => i.key), ['a', 'b', 'c', 'a']);
  assert.equal(once[3].retry, true);
  assert.deepEqual(requeueCramMistake(once, 3).map((i) => i.key), ['a', 'b', 'c', 'a']);
});
