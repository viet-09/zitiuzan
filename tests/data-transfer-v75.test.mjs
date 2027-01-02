import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  EXPORT_KEYS, BACKUP_KEY, buildExport, parseImport, previewImport, applyImport, undoImport,
  minedCsv, summaryMarkdown,
} from '../js/data-transfer.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';

const memory = (seed = {}) => {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), map: m };
};
const seed = () => ({
  n2_progress_v2: { k1d1: true, g1d1: true },
  n2_reviews_v1: [
    { key: 'g1d1:q0', lessonId: 'g1d1', prompt: '文。', options: ['a', 'b'], attempts: 3, dueAt: '2026-12-25' },
    { key: 'exam:N2-2019-12:q1', lessonId: 'exam:N2-2019-12', prompt: 'SECRET PROMPT', options: ['x'], correctAnswer: 'x', explanation: 'y', attempts: 1 },
  ],
  n2_mined_sentences_v1: { v: 1, items: [{ id: 'mined:aaaaaaaa', kind: 'sentence', text: '彼は"来る",と言った。', lessonId: 'r1d1', reviews: 2 }] },
  n2_settings_v2: { examDate: '2027-07-04' },
  n2_sb_session: { access_token: 'nope' },
  n2_review_sync_queue_v1: [{ userId: 'u' }],
  n2_exam_session_v1: { answers: [1] },
});

test('v75: export carries learning data only and strips exam content', () => {
  const file = buildExport(memory(seed()), new Date('2026-12-21T00:00:00Z'));
  assert.equal(file.app, 'zitiuzan');
  assert.equal(file.schema, 1);
  assert.ok(!('n2_sb_session' in file.data) && !('n2_review_sync_queue_v1' in file.data) && !('n2_exam_session_v1' in file.data));
  assert.ok(!JSON.stringify(file).includes('SECRET PROMPT'));
  const exam = file.data.n2_reviews_v1[1];
  assert.equal(exam.attempts, 1);
  assert.ok(!('prompt' in exam) && !('options' in exam) && !('correctAnswer' in exam));
  assert.equal(file.data.n2_reviews_v1[0].prompt, '文。');
  for (const key of Object.keys(file.data)) assert.ok(EXPORT_KEYS.includes(key));
});

test('v75: round trip into a clean store, preview, backup and undo', () => {
  const source = memory(seed());
  const file = buildExport(source);
  const target = memory({ n2_progress_v2: { old: true } });
  const parsed = parseImport(JSON.stringify(file));
  assert.equal(parsed.ok, true);
  const preview = previewImport(parsed.data, target);
  assert.ok(preview.some((row) => row.key === 'n2_reviews_v1' && row.incoming === 2 && row.current === 0));
  applyImport(parsed.data, target);
  for (const [key, value] of Object.entries(file.data)) {
    // The exam card comes without its question; with no copy here, it waits for the account's own.
    // Since v90 the file joins what is here instead of replacing it.
    const expected = { n2_reviews_v1: () => value.slice(0, 1), n2_progress_v2: () => ({ old: true, ...value }) }[key]?.() ?? value;
    assert.deepEqual(JSON.parse(target.getItem(key)), expected, key);
  }
  assert.equal(undoImport(target), true);
  assert.deepEqual(JSON.parse(target.getItem('n2_progress_v2')), { old: true });
  assert.equal(target.getItem('n2_reviews_v1'), null, 'sections absent before are absent again');
});

test('v75: mined cards merge by identity; broken, foreign, newer and legacy files', () => {
  const target = memory({ n2_mined_sentences_v1: { v: 1, items: [
    { id: 'mined:aaaaaaaa', text: '彼は"来る",と言った。', lessonId: 'r1d1', reviews: 5 },
    { id: 'mined:bbbbbbbb', text: '別の文。', lessonId: 'r1d2', reviews: 0 },
  ] } });
  applyImport(buildExport(memory(seed())).data, target);
  const items = JSON.parse(target.getItem('n2_mined_sentences_v1')).items;
  assert.equal(items.length, 2);
  assert.equal(items.find((i) => i.id === 'mined:aaaaaaaa').reviews, 5, 'more-reviewed copy kept');

  assert.equal(parseImport('not json').ok, false);
  assert.equal(parseImport(JSON.stringify({ app: 'other', schema: 1, data: {} })).ok, false);
  assert.match(parseImport(JSON.stringify({ app: 'zitiuzan', schema: 99, data: {} })).error, /mới hơn/);
  assert.equal(parseImport('x'.repeat(6_000_000)).ok, false);
  const legacy = parseImport(JSON.stringify({ data: { n2_progress_v2: { k1d1: true }, evil_key: 1, n2_reviews_v1: 'junk' } }));
  assert.equal(legacy.ok, true);
  assert.deepEqual(Object.keys(legacy.data), ['n2_progress_v2'], 'unknown and wrong-typed keys dropped');
});

test('v77: an import keeps exam cards whole and leaves a study log another device still writes', () => {
  const laptop = { v: 1, id: 'laptop-log', since: '2026-12-01', days: { '2026-12-20': { s: 600 } }, meta: {} };
  const phone = { v: 1, id: 'phone-log', since: '2026-12-10', days: { '2026-12-21': { s: 60 } }, meta: {} };
  const file = buildExport(memory({ ...seed(), n2_activity_log_v1: laptop }));
  const here = memory({
    n2_reviews_v1: [{ ...seed().n2_reviews_v1[1], attempts: 0 }],
    n2_activity_log_v1: phone,
    n2_activity_remote_v1: { v: 1, logs: { 'laptop-log': laptop.days } },
  });
  applyImport(file.data, here);
  const exam = JSON.parse(here.getItem('n2_reviews_v1')).find((review) => review.key.startsWith('exam:'));
  assert.equal(exam.attempts, 1, "the file's schedule");
  assert.equal(exam.prompt, 'SECRET PROMPT', "this device's question");
  assert.deepEqual(JSON.parse(here.getItem('n2_activity_log_v1')), phone);
  const elsewhere = memory();
  applyImport(file.data, elsewhere);
  assert.deepEqual(JSON.parse(elsewhere.getItem('n2_activity_log_v1')), laptop, 'an account without that log takes it over');
});

test('v75: readable Markdown and escaped CSV; backup is account-scoped, module optional', () => {
  const file = buildExport(memory(seed()));
  const md = summaryMarkdown(file);
  assert.match(md, /Bài đã học: 2/);
  assert.match(md, /Câu đã lưu: 1/);
  assert.ok(!md.includes('SECRET'));
  const csv = minedCsv(file);
  assert.match(csv, /^"id","kind","text"/);
  assert.ok(csv.includes('"彼は""来る"",と言った。"'));
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(BACKUP_KEY));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(!sw.slice(sw.indexOf('CORE_SHELL'), sw.indexOf('OPTIONAL_SHELL')).includes('data-transfer'));
  assert.ok(sw.slice(sw.indexOf('OPTIONAL_SHELL')).includes("'./js/data-transfer.js'"));
});

test('an imported later answer to an exam card does not inherit "Tôi chưa chắc" from the older one here', () => {
  const exam = seed().n2_reviews_v1[1];
  const later = { ...exam, attempts: 2, lastResult: 'correct', lastReviewedAt: '2027-01-03T03:00:00.000Z' };
  const here = memory({ n2_reviews_v1: [{ ...exam, guessed: true, lastResult: 'correct', lastReviewedAt: '2027-01-01T03:00:00.000Z' }] });
  applyImport(buildExport(memory({ n2_reviews_v1: [later] })).data, here);
  const [card] = JSON.parse(here.getItem('n2_reviews_v1'));
  assert.deepEqual([card.attempts, Boolean(card.guessed), card.prompt], [2, false, exam.prompt]);
});
