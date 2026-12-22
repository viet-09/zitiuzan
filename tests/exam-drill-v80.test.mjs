// v80 "Luyện theo dạng": a question type is read from its printed number, the order sittings are drilled in,
// how passages and questions are laid out, and the sets done following the learner to another device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

let current = createFakeStorage();
Object.defineProperty(globalThis, 'localStorage', { get: () => current, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });

const { LANGUAGE_MONDAI, mondaiBreakdown, mondaiType } = await import('../js/exam-score.js');
const { HELD_SITTINGS, findMondai, nextSitting } = await import('../js/exam-drill.js');
const { partBodyHtml } = await import('../js/exam-question.js');
const sync = await import('../js/study-state-sync.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');
const { EXPORT_KEYS } = await import('../js/data-transfer.js');
const { parseHash } = await import('../js/router.js');

test('every 問題 of 言語知識・読解 has one type, whichever section it is filed under', () => {
  assert.equal(LANGUAGE_MONDAI.length, 14);
  LANGUAGE_MONDAI.forEach((type, index) => {
    for (const section of ['vocab_grammar', 'reading']) assert.equal(mondaiType(section, `問題${index + 1}`).key, type.key);
  });
  assert.deepEqual([3, 9, 10, 14].map((n) => LANGUAGE_MONDAI[n - 1].key), ['word-formation', 'text-grammar', 'reading-short', 'reading-info']);
});

test('問題9 filed under 読解 does not shift the names of the other 問題 (2014-07, 2017-12, 2019-07, 2023-12)', () => {
  const rows = [['vocab_grammar', 3], ['vocab_grammar', 8], ['reading', 9], ['reading', 14]]
    .map(([section, n]) => ({ question_id: `${section}:問題${n}:1`, is_correct: false, answered: true }));
  assert.deepEqual(mondaiBreakdown(rows).map((entry) => entry.type.key), ['word-formation', 'grammar-order', 'text-grammar', 'reading-info']);
});

test('sets come from the oldest sitting not done yet, then from the one done longest ago', () => {
  const sittings = ['2025-07', '2011-07', '2010-12', '2014-07'];
  assert.ok(HELD_SITTINGS.has('2010-12'), 'a sitting with wrong keys on the server waits');
  assert.equal(nextSitting('usage', sittings, {}), '2011-07');
  assert.equal(nextSitting('usage', sittings, {}, new Set(['2011-07'])), '2014-07', 'the sitting being taken is left alone');
  const done = { 'usage|2011-07': { t: 20, v: [1, 5] }, 'usage|2014-07': { t: 10, v: [5, 5] }, 'context|2025-07': { t: 5, v: [1, 7] } };
  assert.equal(nextSitting('usage', sittings, done), '2025-07', 'another type done on a sitting does not count');
  assert.equal(nextSitting('usage', sittings, { ...done, 'usage|2025-07': { t: 30, v: [2, 5] } }), '2014-07');
  assert.equal(nextSitting('usage', ['2010-12'], {}), null);
});

test('the 問題 of a type is found in either section, the first one when it is printed twice', () => {
  const part = (name, questions = [{ number: 1 }]) => ({ part: name, questions });
  const content = { sections: [
    { id: 'vocab_grammar', parts: [part('問題1'), part('問題9', [])] },
    { id: 'reading', parts: [part('問題9', [{ number: 50 }]), part('問題9', [{ number: 60 }])] },
  ] };
  assert.deepEqual([findMondai(content, 'text-grammar').section, findMondai(content, 'text-grammar').part.questions[0].number], ['reading', 50]);
  assert.equal(findMondai(content, 'usage'), null);
  assert.equal(findMondai(null, 'usage'), null);
});

test('a short passage stands right above its own questions; an 統合理解 pair stays together', () => {
  const part = {
    passages: [{ id: 'a', text: '本文A' }, { id: 'b', text: '本文B' }],
    questions: [{ number: 1, passageId: 'a' }, { number: 2, passageId: 'b' }, { number: 3, passageId: 'a' }],
  };
  const order = (type, body = part) => partBodyHtml(body, type, (q) => `[${q.number}]`).match(/本文[AB]|\[\d\]/g).join('');
  assert.equal(order('reading-short'), '本文A[1][3]本文B[2]');
  assert.equal(order('reading-integrated'), '本文A本文B[1][2][3]');
  assert.equal(order('reading-medium', { ...part, questions: [...part.questions, { number: 4 }] }), '本文A本文B[1][2][3][4]', 'a question without a passage loses nothing');
  assert.equal(partBodyHtml({ questions: [{ number: 7 }] }, 'usage', (q) => `[${q.number}]`), '[7]');
});

const ctx = (storage, offset = 0) => ({ storage, settings: { get: () => ({}), set: () => {} }, adapters: sync.ADAPTERS, offset });
const slot = () => ({ pending: {}, seen: {}, format: sync.SLOT_FORMAT });

test('a set done on the phone counts on the PC; the newer result wins and nothing bounces back', () => {
  const phone = createFakeStorage({ n2_exam_drill_v1: JSON.stringify({ 'usage|2011-07': { t: 2_000, v: [4, 5] }, 'usage|bad': { t: 1, v: [1, 1] }, 'context|2011-07': { t: 1, v: 'x' } }) });
  const out = slot();
  sync.captureChanges(out, ctx(phone, 50), 9_000);
  assert.deepEqual(out.pending.examDrill.s, { 'usage|2011-07': { t: 2_050, v: [4, 5] } }, 'malformed entries stay home');
  const pc = createFakeStorage({ n2_exam_drill_v1: JSON.stringify({ 'usage|2011-07': { t: 1_000, v: [1, 5] }, 'usage|2014-07': { t: 3_000, v: [5, 5] } }) });
  const mine = slot();
  sync.captureChanges(mine, ctx(pc), 9_000);
  mine.pending = {};
  assert.deepEqual(sync.applyDocument({ examDrill: { t: 2_050, s: { 'usage|2011-07': { t: 2_050, v: [4, 5] }, 'usage|2014-07': { t: 2_000, v: [0, 5] } } } }, mine, ctx(pc)), ['examDrill']);
  assert.deepEqual(sync.readExamDrills(pc), { 'usage|2014-07': { t: 3_000, v: [5, 5] }, 'usage|2011-07': { t: 2_050, v: [4, 5] } });
  sync.captureChanges(mine, ctx(pc), 9_500);
  assert.equal(mine.pending.examDrill, undefined);
});

test('only the 200 newest sets travel, a few KB', () => {
  const storage = createFakeStorage({ n2_exam_drill_v1: JSON.stringify(Object.fromEntries(Array.from({ length: 434 }, (_, i) => [`grammar-order|${2000 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, { t: 1_700_000_000_000 + i, v: [5, 5] }]))) });
  const out = slot();
  sync.captureChanges(out, ctx(storage), 1_800_000_000_000);
  assert.equal(Object.keys(out.pending.examDrill.s).length, 200);
  assert.ok(JSON.stringify(out.pending.examDrill).length < 16_000);
});

test('the sets done are the learner\'s: cleared on sign-out, exported, and reached at #/exam/drill', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes('n2_exam_drill_v1'));
  assert.ok(EXPORT_KEYS.includes('n2_exam_drill_v1'));
  assert.deepEqual(parseHash('#/exam/drill/usage'), { name: 'exam', params: ['drill', 'usage'] });
  assert.deepEqual(parseHash('#/exam/drill'), { name: 'exam', params: ['drill', ''] });
  assert.deepEqual(parseHash('#/exam'), { name: 'exam', params: [] });
});

test('a due card made from an exam question never sends the learner to a lesson: there is none', async () => {
  const { buildDailyPlan, getContextReviews } = await import('../js/learning-engine.js');
  const card = { key: 'exam:N2-2012-12:vocab_grammar:問題1:2', lessonId: 'exam:N2-2012-12', categoryId: 'kanji', prompt: '規則', correctAnswer: '(1) きそく', source: 'flashcard', attempts: 1, lastResult: 'wrong', dueAt: '2026-01-01T00:00:00Z', lastReviewedAt: '2025-12-31T00:00:00Z' };
  assert.equal(buildDailyPlan({ lessons: [], reviews: [card] })[0].requiresLesson, false);
  assert.deepEqual(getContextReviews([card]), []);
  assert.equal(getContextReviews([{ ...card, key: 'flash:g1d1:1', lessonId: 'g1d1' }]).length, 1, 'a card of a lesson still opens it');
});
