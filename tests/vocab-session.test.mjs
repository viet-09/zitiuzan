// v56: the daily session's "Từ vựng" step (addVocabStep) and the optional 3-minute steps
// chosen together (withOptionalSteps in js/study-session.js): a cap by the session's length,
// the most needed first, a turn of the day between steps needed alike, the lessons' time
// kept, and nothing due lost when a step waits for another day.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DICTATION_NEED, KANJI_STEP_MAX, VOCAB_STEP_MAX, VOCAB_STEP_MIN, addKanjiStep, addVocabStep, buildStudySession, optionalStepCap,
  stepScore, withOptionalSteps,
} from '../js/study-session.js';
import { heldNoteText } from '../js/session-page.js';

const NOW = new Date(2026, 11, 14, 9, 0);
const due = new Date(2026, 11, 14, 7, 0).toISOString();
const lessons = {
  categories: [
    { id: 'vocabulary', weeks: [{ week: 1, lessons: [{ id: 'v1d1', day: 1, title: '語1' }] }] },
    { id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1', day: 1, title: '漢1' }] }] },
  ],
};
const card = (key, categoryId, extra = {}) => ({
  key, lessonId: key.split(':')[0], categoryId, source: 'flashcard', prompt: key, correctAnswer: 'x · y',
  attempts: 2, correctAttempts: 1, lapses: 0, lastResult: 'correct', intervalDays: 2, dueAt: due, lastReviewedAt: '2026-12-12T09:00:00.000Z', ...extra,
});
const vocab = (n, extra) => Array.from({ length: n }, (_, i) => card(`v1d1:f:word:w${i}`, 'vocabulary', extra));
// A kanji word card names a word of the book (the step only asks words it can read).
const kanji = (n, extra) => Array.from({ length: n }, (_, i) => card(`k1d1:f:word:k${i}`, 'kanji', { prompt: '禁止', correctAnswer: 'きんし · cấm', ...extra }));
const grammar = (n, extra) => Array.from({ length: n }, (_, i) => card(`g1d1:f:grammar:g${i}`, 'grammar', extra));
const dictation = { kind: 'dictation', phase: 'dictation', title: 'Nghe chép', minutes: 3, lessonId: 'l1d1' };
const plan = (reviews, minutes = 30) => buildStudySession({ lessons, reviews, now: NOW, minutes });
const kinds = (session) => session.steps.map((step) => step.kind);

test('due vocabulary words become a 3-minute "Từ vựng" step and leave the recall cards', () => {
  const reviews = [...vocab(4), card('v1d1:f:word:extra', 'kanji')];
  const base = plan(reviews);
  const withStep = addVocabStep(base, { reviews, now: NOW });
  const step = withStep.steps.find((entry) => entry.kind === 'vocab');
  assert.deepEqual({ ...step, keys: undefined }, { kind: 'vocab', phase: 'vocab', title: 'Từ vựng', minutes: 3, keys: undefined });
  assert.equal(step.keys.length, 4);
  assert.ok(!withStep.steps.some((entry) => entry.kind === 'cards' && entry.items.some((item) => step.keys.includes(item.reviewKey))));
  assert.ok(kinds(withStep).indexOf('vocab') < kinds(withStep).indexOf('summary'));
  assert.equal(addVocabStep(withStep, { reviews, now: NOW }), withStep, 'added once');
  const few = vocab(VOCAB_STEP_MIN - 1);
  assert.equal(addVocabStep(plan(few), { reviews: few, now: NOW }).steps.some((entry) => entry.kind === 'vocab'), false);
  const many = vocab(20);
  assert.equal(addVocabStep(plan(many, 60), { reviews: many, now: NOW }).steps.find((entry) => entry.kind === 'vocab').keys.length, VOCAB_STEP_MAX);
});

test('a few optional steps a day, by the session’s length', () => {
  assert.deepEqual([15, 30, 60, 90].map(optionalStepCap), [1, 2, 3, 4]);
  const reviews = [...vocab(8), ...kanji(8), ...grammar(6)];
  for (const [minutes, cap] of [[15, 1], [30, 2], [60, 3], [90, 4]]) {
    const session = withOptionalSteps(plan(reviews, minutes), { reviews, now: NOW, dictation });
    const optional = session.steps.filter((step) => ['vocab', 'kanji', 'grammar', 'dictation'].includes(step.kind));
    assert.equal(optional.length, cap, `${minutes} minutes`);
    assert.equal(session.optional.cap, cap);
    assert.equal(session.optional.chosen.length + session.optional.held.length, 4);
  }
});

test('the most needed step goes first: more due cards and more mistakes', () => {
  // v57: a 15-minute session goes by need on even days, by turn on odd ones (2026-12-15 is even).
  const NOW = new Date(2026, 11, 15, 9, 0);
  const due = new Date(2026, 11, 15, 7, 0).toISOString();
  const reviews = [...vocab(3), ...kanji(KANJI_STEP_MAX, { lastResult: 'wrong' })].map((row) => ({ ...row, dueAt: due }));
  const base = buildStudySession({ lessons, reviews, now: NOW, minutes: 15 });
  const session = withOptionalSteps(base, { reviews, now: NOW });
  assert.deepEqual(session.optional.chosen, ['kanji']);
  assert.deepEqual(session.optional.held, ['vocab']);
  // The held step's cards stay with the recall step (v57: mistakes first, so the kanji
  // mistakes fill a short session's recall cards), or wait for tomorrow when a short session
  // made room for the chosen step: they are still due, nothing is lost.
  const cards = session.steps.find((step) => step.kind === 'cards');
  const planned = vocab(3).filter((row) => base.steps.find((step) => step.kind === 'cards')?.items.some((item) => item.reviewKey === row.key)).length;
  const kept = vocab(3).filter((row) => cards?.items.some((item) => item.reviewKey === row.key)).length;
  assert.equal(kept + session.optional.room.cards, planned);
  assert.ok(!cards?.items.some((item) => item.reviewKey.startsWith('k1d1:')));
  // With time enough they are asked today.
  const long = withOptionalSteps(buildStudySession({ lessons, reviews, now: NOW, minutes: 30 }), { reviews, now: NOW });
  const recall = long.steps.find((step) => step.kind === 'cards');
  assert.ok(long.optional.chosen.includes('vocab') || vocab(3).every((row) => recall.items.some((item) => item.reviewKey === row.key)));
  assert.ok(stepScore({ kind: 'vocab', keys: ['a', 'b', 'c'] }, '', 3) > stepScore({ kind: 'vocab', keys: ['a', 'b', 'c'] }, '', 0));
});

test('steps needed alike take turns from one day to the next', () => {
  const reviews = [...vocab(6), ...kanji(6), ...grammar(5)];
  const picks = new Set();
  for (let day = 1; day <= 8; day += 1) {
    const at = new Date(2026, 11, day + 10, 9, 0);
    const today = new Date(2026, 11, day + 10, 7, 0).toISOString();
    const rows = reviews.map((row) => ({ ...row, dueAt: today }));
    const session = withOptionalSteps(buildStudySession({ lessons, reviews: rows, now: at, minutes: 15 }), { reviews: rows, now: at, dictation });
    picks.add(session.optional.chosen[0]);
  }
  assert.ok(picks.size >= 3, `over a week every step gets a turn: ${[...picks]}`);
  // The turn is small: a step with nothing due never outranks a full one.
  assert.ok(stepScore({ kind: 'dictation' }, '2026-12-14') <= DICTATION_NEED + 0.3);
  assert.ok(stepScore({ kind: 'vocab', keys: Array(VOCAB_STEP_MAX).fill('k') }, '2026-12-14') >= 1);
});

test('the dictation step joins the choice and goes before the summary; due steps go before the lessons', () => {
  const reviews = vocab(8);
  const session = withOptionalSteps(plan(reviews, 60), { reviews, now: NOW, dictation });
  const order = kinds(session);
  assert.ok(order.includes('vocab') && order.includes('dictation'));
  assert.equal(order.at(-2), 'dictation');
  const firstLesson = order.indexOf('lesson');
  if (firstLesson >= 0) assert.ok(order.indexOf('vocab') < firstLesson);
  assert.equal(withOptionalSteps(plan([], 30), { reviews: [], now: NOW, dictation: null }).optional.chosen.length, 0);
});

test('the lessons keep their time: an extra step waits when it would squeeze them', () => {
  const reviews = [...vocab(8), ...kanji(8)];
  const session = withOptionalSteps(plan(reviews, 30), { reviews, now: NOW, dictation });
  const lessonsLeft = session.steps.filter((step) => step.kind === 'lesson');
  for (const step of lessonsLeft) assert.ok(step.minutes >= 3, `lesson ${step.minutes} min`);
  const total = session.steps.reduce((sum, step) => sum + step.minutes, 0);
  assert.ok(total <= 30 + 3, `the session stays near its length: ${total}`);
  // Built from a plan that already has steps, it chooses again instead of adding more.
  const again = withOptionalSteps(addKanjiStep(plan(reviews, 30), { reviews, now: NOW }), { reviews, now: NOW, dictation });
  assert.equal(again.steps.filter((step) => step.kind === 'kanji').length, session.steps.filter((step) => step.kind === 'kanji').length);
});

test('the overview says which steps wait for another day', () => {
  assert.equal(heldNoteText({ held: [] }), '');
  assert.match(heldNoteText({ held: ['grammar', 'dictation'] }), /Ngữ pháp, Nghe chép cho ngày khác\. Mục đến hạn/);
  assert.doesNotMatch(heldNoteText({ held: ['dictation'] }), /Mục đến hạn/);
  const page = fs.readFileSync(new URL('../js/session-page.js', import.meta.url), 'utf8');
  assert.match(page, /step\.kind === 'vocab'/);
  assert.match(page, /mountVocabStep\(vocabHost, step/);
});

test('v57: the optional steps take turns for the first place, so none waits for ever behind fuller ones', () => {
  // Kanji and vocabulary always fuller than the dictation: over two weeks of 30 minutes the
  // dictation still comes every few days, and so does each due step.
  const reviews = [...vocab(8), ...kanji(8, { lastResult: 'wrong' }), ...grammar(6)];
  const seen = { vocab: [], kanji: [], grammar: [], dictation: [] };
  for (let day = 1; day <= 14; day += 1) {
    const at = new Date(2027, 0, day, 9, 0);
    const today = new Date(2027, 0, day, 7, 0).toISOString();
    const rows = reviews.map((row) => ({ ...row, dueAt: today }));
    const session = withOptionalSteps(buildStudySession({ lessons, reviews: rows, now: at, minutes: 30 }), { reviews: rows, now: at, dictation });
    for (const kind of session.optional.chosen) seen[kind].push(day);
  }
  for (const [kind, days] of Object.entries(seen)) {
    assert.ok(days.length >= 3, `${kind} on ${days}`);
    const gaps = days.map((value, i) => value - (days[i - 1] ?? 0));
    assert.ok(Math.max(...gaps) <= 4, `${kind} waits ${Math.max(...gaps)} days`);
  }
});
