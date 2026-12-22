import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MINED_KEY, MINED_LIMIT, minedId, normalizeMined, createMinedStore, dueMined,
} from '../js/sentence-mining.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const sentence = { kind: 'sentence', text: '{有効|ゆうこう}{期限|きげん}に注意。', lessonId: 'r1d1', categoryId: 'reading' };

test('v74: identity is deterministic and re-saving never duplicates or resets the schedule', () => {
  assert.equal(minedId(sentence), minedId({ ...sentence, text: '  {有効|ゆうこう}{期限|きげん}に注意。 ' }));
  assert.match(minedId(sentence), /^mined:[0-9a-f]{8}$/);
  assert.notEqual(minedId(sentence), minedId({ ...sentence, kind: 'word', word: '有効' }));
  assert.notEqual(minedId(sentence), minedId({ ...sentence, lessonId: 'r1d2' }));
  const store = createMinedStore(memory());
  assert.equal(store.add(sentence, '2026-12-21').status, 'added');
  store.rate(minedId(sentence), true, '2026-12-21');
  const again = store.add(sentence, '2026-12-22');
  assert.equal(again.status, 'duplicate');
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].dueDay, '2026-12-24', 'schedule kept');
});

test('v74: caps, junk, delete/restore and the simple recall schedule', () => {
  const store = createMinedStore(memory());
  assert.equal(store.add({ ...sentence, text: 'x'.repeat(400) }, '2026-12-21').item.text.length, 300);
  for (let i = 0; i < MINED_LIMIT; i += 1) store.add({ ...sentence, text: `文${i}。` }, '2026-12-21');
  assert.equal(store.list().length, MINED_LIMIT);
  assert.equal(store.add({ ...sentence, text: '新しい文。' }, '2026-12-21').status, 'full');
  assert.deepEqual(normalizeMined('junk'), { v: 1, items: [] });
  assert.equal(normalizeMined({ items: [{ text: '' }, { text: '文。', lessonId: 'r1d1', dueDay: 'bad', interval: 999 }] }).items[0].interval, 30);

  const s2 = createMinedStore(memory());
  const { item } = s2.add(sentence, '2026-12-21');
  assert.equal(dueMined(s2.list(), '2026-12-21').length, 1);
  s2.rate(item.id, false, '2026-12-21');
  assert.equal(s2.list()[0].dueDay, '2026-12-22');
  s2.rate(item.id, true, '2026-12-22');
  assert.equal(s2.list()[0].interval, 3);
  for (let i = 0; i < 6; i += 1) s2.rate(item.id, true, '2026-12-22');
  assert.equal(s2.list()[0].interval, 30, 'capped');
  const removed = s2.remove(item.id);
  assert.equal(s2.list().length, 0);
  s2.restore(removed);
  assert.equal(s2.list().length, 1);
  s2.restore(removed);
  assert.equal(s2.list().length, 1, 'restore is idempotent');
});

test('v74: local account-scoped, optional shell, never FSRS/AI/server', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(MINED_KEY));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(!sw.slice(sw.indexOf('CORE_SHELL'), sw.indexOf('OPTIONAL_SHELL')).includes('sentence-mining'));
  assert.ok(sw.slice(sw.indexOf('OPTIONAL_SHELL')).includes("'./js/sentence-mining.js'"));
  const source = fs.readFileSync(new URL('../js/sentence-mining.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /recordReview|gemini|supabase|fetch\(/i);
  assert.match(source, /chưa đồng bộ/);
});

test('v77: two tabs keep each other\'s cards, and a card that did not fit is not called saved', () => {
  const storage = memory();
  const [one, two] = [createMinedStore(storage), createMinedStore(storage)];
  one.add(sentence, '2026-12-21');
  two.add({ ...sentence, text: '二つ目の文。' }, '2026-12-21');
  one.add({ ...sentence, text: '三つ目の文。' }, '2026-12-21');
  assert.deepEqual([one.list().length, two.list().length], [3, 3]);
  const full = { getItem: () => null, removeItem() {}, setItem() { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } };
  assert.equal(createMinedStore(full).add(sentence, '2026-12-21').status, 'failed');
});
