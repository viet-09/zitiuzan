// v90: an import adds to what is here, and undoing it takes back what it brought and nothing
// else. Both used to write a whole old copy: what was missing from it counted as removed, and
// saved sentences, bookmarks and shadowing ratings then went on every device of the account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_KEY, applyImport, canUndoImport, undoImport } from '../js/data-transfer.js';
import { createMinedStore, minedId } from '../js/mined-store.js';
import { createShadowingStore } from '../js/shadowing-store.js';
import { createLearningState } from '../js/learning-state.js';
import { ADAPTERS, captureChanges } from '../js/study-state-sync.js';

const memory = (seed = {}) => {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
};
const read = (storage, key) => JSON.parse(storage.getItem(key));
const everything = (storage) => Object.fromEntries([...storage.map].filter(([key]) => key !== BACKUP_KEY).map(([key, raw]) => [key, JSON.parse(raw)]));
const card = (text, extra = {}) => {
  const item = { kind: 'sentence', text, word: '', reading: '', meaning: '', lessonId: 'r1d1', categoryId: '', track: '', lineId: '', bounds: null, at: 1, interval: 0, dueDay: '2026-12-20', reviews: 0, ...extra };
  return { id: minedId(item), ...item };
};
const review = (key, day, extra = {}) => ({ key, lessonId: 'g1d1', categoryId: 'grammar', prompt: `${key}。`, options: ['a', 'b'], attempts: 1, lastReviewedAt: `2026-12-${day}T00:00:00.000Z`, ...extra });
const entry = (day, s = 0) => ({ s, w: 1, t: `2026-12-${day}T00:00:00.000Z`, c: null });

const attempt = (id, day) => ({ id, jlpt_level: 'N2', source_file: '2012-07', score: { total: 60, max: 100 }, created_at: `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z` });

/** This device before the import, and an older export from another one. */
const device = () => ({
  n2_progress_v2: { k1d1: true },
  n2_reviews_v1: [review('g1d1:q1', 20, { attempts: 4 }), review('g1d1:q2', 19)],
  n2_mistake_notebook_v1: { v: 1, items: { 'g1d1:q1': entry(20, 2), 'g1d1:q2': entry(19) } },
  n2_mined_sentences_v1: { v: 1, items: [card('今日の文。')] },
  n2_bookmarks_v1: ['g1d1'],
  n2_settings_v2: { theme: 'dark', studyMinutes: 60 },
  n2_shadowing_session_v1: { v: 1, tracks: { 'cd1/02.mp3': { ratings: { 'a.1': ['ok', 2000], 'a.2': ['hard', 1500] }, current: null, sessions: 1, at: 2000 } } },
  n2_dictation_v1: { v: 1, items: { 'l1d1|cd1/02.mp3': { t: '2026-12-20T00:00:00.000Z', n: 3, best: 90, lines: { 1.1: [90, 3, 80] } } } },
  n2_exam_drill_v1: { 'context|2012-07': { t: 2000, v: [6, 7] } },
  n2_exam_history_cache_v1: [attempt('b', 20), attempt('a', 5)],
  n2_leech_clinic_v1: { v: 1, items: { 'g1d1:q1': { until: 9_000, mode: 'slow' } }, hideUntil: 0 },
  n2_streak_v2: { streak: 12, lastDate: '2026-12-20' },
  n2_activity_log_v1: { v: 1, id: 'this-device-log', since: '2026-12-01', days: { '2026-12-20': { s: 900, l: [], a: 9, c: 8, n: {}, w: {} } }, meta: {} },
});
const file = () => ({
  n2_progress_v2: { g1d1: true },
  n2_reviews_v1: [review('g1d1:q1', 10), review('g1d1:q3', 11)],
  n2_mistake_notebook_v1: { v: 1, items: { 'g1d1:q1': entry(10), 'g1d1:q3': entry(11) } },
  n2_mined_sentences_v1: { v: 1, items: [card('前の文。')] },
  n2_bookmarks_v1: ['k1d1'],
  n2_settings_v2: { studyMinutes: 15 },
  n2_shadowing_session_v1: { v: 1, tracks: { 'cd1/02.mp3': { ratings: { 'a.1': ['hard', 1000], 'a.3': ['near', 1000] }, current: null, sessions: 1, at: 1000 } } },
  n2_dictation_v1: { v: 1, items: { 'l1d1|cd1/02.mp3': { t: '2026-12-10T00:00:00.000Z', n: 1, best: 40, lines: {} }, 'l1d2|cd1/05.mp3': { t: '2026-12-11T00:00:00.000Z', n: 1, best: 70, lines: {} } } },
  n2_exam_drill_v1: { 'context|2012-07': { t: 1000, v: [2, 7] }, 'context|2012-12': { t: 1100, v: [5, 7] } },
  n2_exam_history_cache_v1: [attempt('a', 5)],
  n2_leech_clinic_v1: { v: 1, items: { 'g1d1:q3': { until: 8_000, mode: 'shelve' } }, hideUntil: 0 },
  n2_streak_v2: { streak: 3, lastDate: '2026-12-11' },
  n2_activity_log_v1: { v: 1, id: 'this-device-log', since: '2026-12-01', days: { '2026-12-20': { s: 60, l: [], a: 1, c: 1, n: {}, w: {} } }, meta: {} },
});

test('an older file adds what this device lacks and never replaces something newer', () => {
  const here = memory(device());
  applyImport(file(), here);
  assert.deepEqual(read(here, 'n2_progress_v2'), { k1d1: true, g1d1: true });
  assert.deepEqual(read(here, 'n2_reviews_v1').map((row) => [row.key, row.attempts]), [['g1d1:q1', 4], ['g1d1:q2', 1], ['g1d1:q3', 1]]);
  const notebook = read(here, 'n2_mistake_notebook_v1').items;
  assert.deepEqual(Object.keys(notebook).sort(), ['g1d1:q1', 'g1d1:q2', 'g1d1:q3']);
  assert.equal(notebook['g1d1:q1'].s, 2);
  assert.deepEqual(read(here, 'n2_mined_sentences_v1').items.map((item) => item.text), ['今日の文。', '前の文。']);
  assert.deepEqual(read(here, 'n2_bookmarks_v1'), ['g1d1', 'k1d1']);
  assert.deepEqual(read(here, 'n2_settings_v2'), { theme: 'dark', studyMinutes: 15 }, 'a setting the file does not have stays');
  assert.deepEqual(read(here, 'n2_shadowing_session_v1').tracks['cd1/02.mp3'].ratings, { 'a.1': ['ok', 2000], 'a.2': ['hard', 1500], 'a.3': ['near', 1000] });
  const dictation = read(here, 'n2_dictation_v1').items;
  assert.equal(dictation['l1d1|cd1/02.mp3'].best, 90);
  assert.equal(dictation['l1d2|cd1/05.mp3'].best, 70);
  assert.deepEqual(read(here, 'n2_exam_drill_v1'), { 'context|2012-07': { t: 2000, v: [6, 7] }, 'context|2012-12': { t: 1100, v: [5, 7] } });
  assert.equal(read(here, 'n2_activity_log_v1').days['2026-12-20'].a, 9, 'an older copy of this very log is left out');
  assert.deepEqual(read(here, 'n2_exam_history_cache_v1').map((row) => row.id), ['b', 'a']);
  assert.deepEqual(Object.keys(read(here, 'n2_leech_clinic_v1').items), ['g1d1:q1', 'g1d1:q3']);
});

test('the same file applied again changes nothing, and the first time can still be undone', () => {
  const here = memory(device());
  const before = everything(here);
  applyImport(file(), here);
  const after = everything(here);
  applyImport(file(), here);
  assert.deepEqual(everything(here), after);
  undoImport(here);
  assert.deepEqual(everything(here), before);
});

test('the text of a line marked hard to hear comes with the file', () => {
  const heard = { v: 1, items: { 'listen:l1d1|cd1/02.mp3|1.0|abc': entry(11) }, marks: { 'listen:l1d1|cd1/02.mp3|1.0|abc': '有効期限です。' } };
  const here = memory(device());
  applyImport({ n2_mistake_notebook_v1: heard }, here);
  assert.deepEqual(read(here, 'n2_mistake_notebook_v1').marks, heard.marks);
});

test('of a track dictated on both sides the better score stays, on the whole and line by line', () => {
  const here = memory(device());
  const later = { t: '2026-12-21T00:00:00.000Z', n: 1, best: 30, lines: { 1.1: [30, 1, 30], 1.2: [20, 1, 20] } };
  applyImport({ n2_dictation_v1: { v: 1, items: { 'l1d1|cd1/02.mp3': later } } }, here);
  assert.deepEqual(read(here, 'n2_dictation_v1').items['l1d1|cd1/02.mp3'], { t: later.t, n: 3, best: 90, lines: { 1.1: [90, 3, 80], 1.2: [20, 1, 20] } });
});

test('an old phone’s study log is added day by day and undone day by day; one the account counts already is left out', () => {
  const day = (s) => ({ s, l: [], a: 1, c: 1, n: {}, w: {} });
  const phone = { n2_activity_log_v1: { v: 1, id: 'an-old-phone-log', since: '2026-11-01', days: { '2026-11-01': day(600), '2026-12-20': day(60) }, meta: {} } };
  const here = memory(device());
  applyImport(phone, here);
  const log = read(here, 'n2_activity_log_v1');
  assert.equal(log.id, 'this-device-log');
  assert.deepEqual(Object.entries(log.days).map(([key, { s }]) => [key, s]).sort(), [['2026-11-01', 600], ['2026-12-20', 900]]);
  log.days['2026-12-20'].s = 960; // a minute of study later
  here.setItem('n2_activity_log_v1', JSON.stringify(log));
  undoImport(here);
  assert.deepEqual(Object.entries(read(here, 'n2_activity_log_v1').days).map(([key, { s }]) => [key, s]), [['2026-12-20', 960]]);

  const synced = memory({ ...device(), n2_activity_remote_v1: { v: 1, logs: { 'an-old-phone-log': {} } } });
  applyImport(phone, synced);
  assert.deepEqual(Object.keys(read(synced, 'n2_activity_log_v1').days), ['2026-12-20']);
});

test('what was put aside longer and a pair mixed up more often stay as this device has them', () => {
  const here = memory({ ...device(), n2_confusable_evidence_v1: { v: 1, pairs: { x: { n: 5, lastDay: '2026-12-20' } } } });
  applyImport({
    n2_leech_clinic_v1: { v: 1, items: { 'g1d1:q1': { until: 4_000, mode: 'shelve' }, 'g1d1:q3': { until: 8_000, mode: 'shelve' } }, hideUntil: 7_000 },
    n2_confusable_evidence_v1: { v: 1, pairs: { x: { n: 2, lastDay: '2026-12-10' } } },
  }, here);
  assert.deepEqual(read(here, 'n2_leech_clinic_v1'), { v: 1, items: { 'g1d1:q1': { until: 9_000, mode: 'slow' }, 'g1d1:q3': { until: 8_000, mode: 'shelve' } }, hideUntil: 0 });
  assert.equal(read(here, 'n2_confusable_evidence_v1').pairs.x.n, 5);
});

test('undone at once, everything is as it was, and what was never there is gone again', () => {
  const here = memory(device());
  const before = everything(here);
  applyImport({ ...file(), n2_confusable_evidence_v1: { v: 1, pairs: { x: { n: 2 } } } }, here);
  assert.equal(canUndoImport(here), true);
  assert.equal(undoImport(here), true);
  assert.deepEqual(everything(here), before);
  assert.equal(here.getItem('n2_confusable_evidence_v1'), null);
  assert.equal(canUndoImport(here), false);
  assert.equal(undoImport(here), false);
});

test('undone after weeks of study, only what the import brought goes', () => {
  const here = memory(device());
  applyImport(file(), here);
  // The learner goes on: saves a sentence, reviews an imported one, bookmarks, rates, answers, studies.
  const mined = createMinedStore(here);
  mined.add({ text: '新しい文。', lessonId: 'r2d1' }, '2026-12-22');
  mined.remove(card('今日の文。').id);
  createLearningState(here).toggleBookmark('v1d1');
  createShadowingStore(here).rate('cd1/04.mp3', 'b.1', 'ok', 5000);
  createLearningState(here).recordReview({ ...review('g1d1:q2', 19), correct: true, now: new Date('2026-12-22T00:00:00Z') });
  const log = read(here, 'n2_activity_log_v1');
  log.days['2026-12-22'] = { s: 1200, l: [], a: 5, c: 5, n: {}, w: {} };
  here.setItem('n2_activity_log_v1', JSON.stringify(log));

  undoImport(here);
  assert.deepEqual(read(here, 'n2_mined_sentences_v1').items.map((item) => item.text), ['新しい文。'], 'the imported card goes, the one removed since stays removed');
  assert.deepEqual(read(here, 'n2_bookmarks_v1'), ['g1d1', 'v1d1']);
  const tracks = read(here, 'n2_shadowing_session_v1').tracks;
  assert.deepEqual(tracks['cd1/04.mp3'].ratings, { 'b.1': ['ok', 5000] });
  assert.deepEqual(Object.keys(tracks['cd1/02.mp3'].ratings), ['a.1', 'a.2']);
  const reviews = read(here, 'n2_reviews_v1');
  assert.deepEqual(reviews.map((row) => row.key), ['g1d1:q2', 'g1d1:q1']);
  assert.equal(reviews[0].lastReviewedAt, '2026-12-22T00:00:00.000Z');
  assert.deepEqual(Object.keys(read(here, 'n2_activity_log_v1').days), ['2026-12-20', '2026-12-22']);
  assert.deepEqual(read(here, 'n2_settings_v2'), { theme: 'dark', studyMinutes: 60 });
});

test('neither an import nor its undo tells the account to remove anything of its own', () => {
  const here = memory(device());
  const ctx = { storage: here, settings: { get: () => read(here, 'n2_settings_v2'), set: () => {} }, adapters: ADAPTERS, offset: 0 };
  const slot = {};
  const removed = (now) => {
    slot.pending = {};
    captureChanges(slot, ctx, now);
    return Object.entries(slot.pending).flatMap(([key, { s, v }]) => (s ? Object.keys(s).filter((id) => s[id].v === null).map((id) => `${key}:${id}`) : v === null ? [key] : []));
  };
  removed(10_000);
  applyImport(file(), here);
  assert.deepEqual(removed(20_000), []);
  createMinedStore(here).add({ text: '新しい文。', lessonId: 'r2d1' }, '2026-12-22');
  assert.deepEqual(removed(30_000), []);
  undoImport(here);
  // v98: the clinic plan syncs too, so the imported shelve is removed with the rest.
  assert.deepEqual(removed(40_000).sort(), ['bookmarks:k1d1', 'clinicPlan:g1d1:q3', `savedSentences:${card('前の文。').id}`, 'shadowing:cd1/02.mp3|a.3'], 'what the import brought, and only that');
});

test('a backup written before v90 cannot tell the two apart, so it is not offered', () => {
  const here = memory({ n2_bookmarks_v1: ['g1d1', 'v1d1'], [BACKUP_KEY]: { at: '2026-12-22T00:00:00.000Z', sections: { n2_bookmarks_v1: '["g1d1"]' } } });
  assert.equal(canUndoImport(here), false);
  assert.equal(undoImport(here), false);
  assert.deepEqual(read(here, 'n2_bookmarks_v1'), ['g1d1', 'v1d1']);
});

test('a section emptied since the import stays empty when it is undone', () => {
  const here = memory(device());
  applyImport(file(), here);
  for (const key of ['n2_streak_v2', 'n2_bookmarks_v1']) here.removeItem(key);
  undoImport(here);
  assert.deepEqual([here.getItem('n2_streak_v2'), here.getItem('n2_bookmarks_v1')], [null, null]);
});

test('storage that fills up half-way leaves what was written undoable', () => {
  const here = memory(device());
  const before = everything(here);
  const full = { ...here, setItem: (key, value) => { if (key === 'n2_bookmarks_v1') throw new Error('QuotaExceededError'); here.setItem(key, value); } };
  assert.throws(() => applyImport(file(), full));
  undoImport(here);
  assert.deepEqual(everything(here), before);
});
