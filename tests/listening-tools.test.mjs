import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const {
  MIN_LOOP_SECONDS, RATES, formatClock, loopEnded, nextLoop, normalizeRate, shadowGap, stepRate,
} = await import('../js/listening-tools.js');
const { LEARNING_PREFS_KEY, readLearningPrefs, updateLearningPrefs } = await import('../js/learning-prefs.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');
const { NOTEBOOK_STORAGE_KEY } = await import('../js/mistake-notebook.js');

test('speeds', () => {
  assert.deepEqual(RATES, [0.75, 1, 1.25]);
  assert.equal(normalizeRate('0.75'), 0.75);
  for (const bad of [0, 2, 'x', null, undefined, 1.1]) assert.equal(normalizeRate(bad), 1);
  assert.equal(stepRate(1, 1), 1.25);
  assert.equal(stepRate(1.25, 1), 1.25);
  assert.equal(stepRate(1, -1), 0.75);
  assert.equal(stepRate(0.75, -5), 0.75);
  assert.equal(stepRate('weird', 1), 1.25);
});

test('clock', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(5.9), '0:05');
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(3725), '1:02:05');
  assert.equal(formatClock(-3), '0:00');
  assert.equal(formatClock(NaN), '0:00');
});

test('A–B loop: set A, set B, clear; B before A swaps; too short is ignored', () => {
  const a = nextLoop(null, 3.2);
  assert.deepEqual(a, { a: 3.2, b: null });
  assert.equal(nextLoop(a, 3.2 + MIN_LOOP_SECONDS / 2), a);
  const loop = nextLoop(a, 6);
  assert.deepEqual(loop, { a: 3.2, b: 6 });
  assert.deepEqual(nextLoop(a, 1), { a: 1, b: 3.2 });
  assert.equal(nextLoop(loop, 9), null);
  assert.deepEqual(nextLoop(undefined, -4), { a: 0, b: null });
});

test('the loop ends at B; the pause to repeat lasts as long as the sentence, within 2–12 s', () => {
  const loop = { a: 1, b: 4 };
  assert.equal(loopEnded(loop, 3.9), false);
  assert.equal(loopEnded(loop, 3.98), true);
  assert.equal(loopEnded(loop, 10), true);
  assert.equal(loopEnded({ a: 1, b: null }, 10), false);
  assert.equal(loopEnded(null, 10), false);
  assert.equal(shadowGap(loop), 3);
  assert.equal(shadowGap({ a: 1, b: 1.8 }), 2);
  assert.equal(shadowGap({ a: 0, b: 40 }), 12);
  assert.equal(shadowGap({ a: 0, b: null }), 0);
  assert.equal(shadowGap(null), 0);
});

test('study preferences merge, survive bad data and are account-scoped', () => {
  const storage = createFakeStorage();
  assert.deepEqual(readLearningPrefs(storage), {});
  updateLearningPrefs({ listeningRate: 0.75 }, storage);
  updateLearningPrefs({ recentSearch: ['k1d1:kanji:0'] }, storage);
  assert.deepEqual(readLearningPrefs(storage), { listeningRate: 0.75, recentSearch: ['k1d1:kanji:0'] });
  storage.setItem(LEARNING_PREFS_KEY, '[1,2]');
  assert.deepEqual(readLearningPrefs(storage), {});
  storage.setItem(LEARNING_PREFS_KEY, '{');
  assert.deepEqual(readLearningPrefs(storage), {});
  assert.deepEqual(readLearningPrefs(null), {});
  assert.deepEqual(updateLearningPrefs({ a: 1 }, null), { a: 1 });
  // Preview shadows these keys and sign-out clears them (js/preview-mode.js, js/account-storage.js).
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(LEARNING_PREFS_KEY));
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(NOTEBOOK_STORAGE_KEY));
});
