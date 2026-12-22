// The daily session's "Hán tự" step (addKanjiStep in js/study-session.js) and the writing
// pad's modes and summary line (js/kanji-writing.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KANJI_STEP_MAX, KANJI_STEP_MIN, addKanjiStep, buildStudySession } from '../js/study-session.js';
import { stepDetail } from '../js/session-plan.js';
import { WRITING_MODES, writingSummary } from '../js/kanji-writing.js';

const NOW = new Date(2026, 11, 14, 9, 0);
const due = new Date(2026, 11, 14, 7, 0).toISOString();
const later = new Date(2026, 11, 30).toISOString();
const lessons = { categories: [{ id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1', day: 1, title: '漢1' }] }] }] };
const card = (key, prompt, reading, extra = {}) => ({
  key, lessonId: key.split(':')[0], categoryId: 'kanji', source: 'flashcard', prompt, correctAnswer: `${reading} · gloss`,
  attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'correct', intervalDays: 2, dueAt: due, lastReviewedAt: '2026-12-12T09:00:00.000Z', ...extra,
});
const words = [
  card('k1d1:f:word:a', '禁止', 'きんし'),
  card('k1d1:f:word:b', '禁煙', 'きんえん', { lastResult: 'wrong' }),
  card('k1d1:f:word:c', '安静(な)', 'あんせい'),
  card('k1d1:f:word:d', '危険', 'きけん'),
];

test('due kanji words become a 3-minute "Hán tự" step and leave the recall cards', () => {
  const reviews = [...words, card('k1d1:f:kanji:z', '禁', 'キン'), card('k1d1:f:word:e', '〜化', 'か')];
  const plan = buildStudySession({ lessons, reviews, now: NOW, minutes: 30 });
  assert.deepEqual(plan.steps.find((step) => step.kind === 'cards').items.map((item) => item.reviewKey).sort(),
    ['k1d1:f:kanji:z', 'k1d1:f:word:a', 'k1d1:f:word:b', 'k1d1:f:word:c', 'k1d1:f:word:d', 'k1d1:f:word:e']);
  const withStep = addKanjiStep(plan, { reviews, now: NOW });
  const kinds = withStep.steps.map((step) => step.kind);
  const kanji = withStep.steps.find((step) => step.kind === 'kanji');
  assert.deepEqual({ ...kanji, keys: undefined }, { kind: 'kanji', phase: 'kanji', title: 'Hán tự', minutes: 3, keys: undefined });
  // Mistakes first; the affix-only word stays a plain recall card, as does the kanji's own card.
  assert.deepEqual(kanji.keys, ['k1d1:f:word:b', 'k1d1:f:word:a', 'k1d1:f:word:c', 'k1d1:f:word:d']);
  const cards = withStep.steps.find((step) => step.kind === 'cards');
  assert.deepEqual(cards.items.map((item) => item.reviewKey).sort(), ['k1d1:f:kanji:z', 'k1d1:f:word:e']);
  assert.equal(cards.minutes, 1);
  assert.ok(kinds.indexOf('kanji') > kinds.indexOf('cards'));
  assert.ok(kinds.indexOf('kanji') < kinds.indexOf('summary'));
  // Adding it twice changes nothing; the plan given is not modified.
  assert.equal(addKanjiStep(withStep, { reviews, now: NOW }), withStep);
  assert.equal(plan.steps.some((step) => step.kind === 'kanji'), false);
});

test('a recall step emptied by the kanji step goes, and too few due words add no step', () => {
  const plan = buildStudySession({ lessons, reviews: words.slice(0, 3), now: NOW, minutes: 30 });
  const withStep = addKanjiStep(plan, { reviews: words.slice(0, 3), now: NOW });
  assert.equal(withStep.steps.some((step) => step.kind === 'cards'), false);
  assert.equal(withStep.steps.find((step) => step.kind === 'kanji').keys.length, KANJI_STEP_MIN);
  const two = words.slice(0, KANJI_STEP_MIN - 1);
  const small = buildStudySession({ lessons, reviews: two, now: NOW });
  assert.equal(addKanjiStep(small, { reviews: two, now: NOW }), small);
  const notDue = words.map((review) => ({ ...review, dueAt: later }));
  const none = buildStudySession({ lessons, reviews: notDue, now: NOW });
  assert.equal(addKanjiStep(none, { reviews: notDue, now: NOW }), none);
  assert.equal(addKanjiStep(null, { reviews: words }), null);
});

test('the step asks at most KANJI_STEP_MAX words', () => {
  const many = Array.from({ length: 14 }, (_, i) => card(`k1d1:f:word:m${i}`, '禁止', 'きんし'));
  const plan = buildStudySession({ lessons, reviews: many, now: NOW, minutes: 60 });
  assert.equal(addKanjiStep(plan, { reviews: many, now: NOW }).steps.find((step) => step.kind === 'kanji').keys.length, KANJI_STEP_MAX);
});

test('the session page shows and mounts the step', () => {
  // v84: one table of drill steps, mounted in one place.
  const page = fs.readFileSync(new URL('../js/session-page.js', import.meta.url), 'utf8');
  assert.match(page, /import\('\.\/kanji-drills\.js'\)\)\.mountKanjiStep/);
  assert.match(page, /drill = mount\(host, step, \{/);
  assert.match(stepDetail({ kind: 'kanji', keys: ['a', 'b'] }), /^2 từ/);
});

test('the writing pad offers three modes and sums up how a character went', () => {
  assert.deepEqual(WRITING_MODES.map((mode) => mode.id), ['trace', 'guide', 'recall']);
  assert.ok(WRITING_MODES.every((mode) => mode.label && mode.hint));
  assert.equal(writingSummary({ total: 13 }), 'Xong cả 13 nét. Viết rất tốt!');
  assert.equal(writingSummary({ total: 13, mode: 'recall' }), 'Xong cả 13 nét, viết đúng từ trí nhớ!');
  assert.equal(writingSummary({ total: 5, misses: 2, hints: 1, mode: 'recall' }), 'Xong cả 5 nét · 2 lần viết lại nét · 1 lần gợi ý.');
  assert.equal(writingSummary({ total: 5, misses: 1 }), 'Xong cả 5 nét · 1 lần viết lại nét.');
  assert.equal(writingSummary({ total: 0 }), '');
  assert.equal(writingSummary(), '');
});

// v55: the step remembers the words it counted, so a reload never counts one twice.
test('the step ledger counts each word once per session and forgets other sessions', async () => {
  const { KANJI_STEP_STORAGE_KEY, noteStepAnswer, stepLedgerKeys } = await import('../js/kanji-study.js');
  const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');
  const { createFakeStorage } = await import('./helpers/fake-storage.mjs');
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(KANJI_STEP_STORAGE_KEY), 'cleared with the account');
  const storage = createFakeStorage();
  const since = '2026-12-14T00:00:00.000Z';
  assert.deepEqual([...stepLedgerKeys(storage, since)], []);
  assert.equal(noteStepAnswer(storage, since, 'k1d1:f:word:a'), true);
  assert.equal(noteStepAnswer(storage, since, 'k1d1:f:word:a'), false);
  assert.equal(noteStepAnswer(storage, since, 'k1d1:f:word:b'), true);
  assert.deepEqual([...stepLedgerKeys(storage, since)].sort(), ['k1d1:f:word:a', 'k1d1:f:word:b']);
  // Another session starts afresh.
  const next = '2026-12-15T00:00:00.000Z';
  assert.deepEqual([...stepLedgerKeys(storage, next)], []);
  assert.equal(noteStepAnswer(storage, next, 'k1d1:f:word:a'), true);
  assert.deepEqual([...stepLedgerKeys(storage, since)], []);
  // Unreadable or blocked storage: every answer counts (as before), nothing throws.
  storage.setItem(KANJI_STEP_STORAGE_KEY, '{not json');
  assert.deepEqual([...stepLedgerKeys(storage, next)], []);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(noteStepAnswer(blocked, next, 'x'), true);
  assert.deepEqual([...stepLedgerKeys(null, next)], []);
});

// v55: a character written from memory can be self-graded onto the kanji's own recall card.
test('writing from memory: the self-grade maps to an FSRS grade', async () => {
  const { writingGrade } = await import('../js/kanji-writing.js');
  assert.equal(writingGrade({ wrote: true }), 'good');
  assert.equal(writingGrade({ wrote: true, hints: 1 }), 'hard');
  assert.equal(writingGrade({ wrote: true, misses: 2 }), 'hard');
  assert.equal(writingGrade({ wrote: false }), 'again');
  assert.equal(writingGrade({ wrote: false, hints: 0, misses: 0 }), 'again');
});
