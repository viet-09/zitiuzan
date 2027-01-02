// v112: authored example sentences, batch 2 for vocabulary (issue #41).
// Spec: docs/V112_SPEC.md. Authored sentences live in their own source file
// and the v109 builder merges them into vocabulary.examples.json, filling
// only empty slots, under the same certainty gates as reused examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVocabIndex } from '../js/vocab-study.js';
import {
  applyAuthoredExamples, buildV109Enrichment, strictExampleMatch, validExampleSentence,
} from '../scripts/build-v109-enrichment.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const CATEGORIES = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening'];
const book = Object.fromEntries(CATEGORIES.map((c) => [c, json(`data/book/${c}.json`)]));
const allBook = Object.assign({}, ...Object.values(book));
const lessons = json('data/lessons.json');
const vi = {
  ...json('data/book/kanji.vietnamese.json'),
  ...json('data/book/vocabulary.vietnamese.json'),
  ...json('data/book/grammar.vietnamese.json'),
};

const authored = json('data/book/vocabulary.examples.authored.json');
const built = buildV109Enrichment(root);
const vocab = buildVocabIndex({
  lessons, getContent: (id) => allBook[id] || null,
  getVietnamese: (id, i) => vi[id]?.[i] || '',
  getExample: (id, i) => built.vocabExamples[id]?.[i] || null,
});
const byKey = new Map(vocab.words.map((w) => [`${w.lessonId}:${w.index}`, w]));

test('v112: at least 256 authored examples, spread over all 8 weeks', () => {
  const keys = Object.keys(authored);
  assert.ok(keys.length >= 256, `authored ${keys.length} >= 256`);
  const weeks = new Set(keys.map((key) => byKey.get(key)?.week));
  assert.deepEqual([...weeks].sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (let week = 1; week <= 8; week += 1) {
    const count = keys.filter((key) => byKey.get(key)?.week === week).length;
    assert.ok(count >= 32, `week ${week} authored ${count} >= 32`);
  }
});

test('v112: every authored sentence passes the certainty gates with a Vietnamese translation', () => {
  const sentences = new Set();
  for (const [key, entry] of Object.entries(authored)) {
    const word = byKey.get(key);
    assert.ok(word, `${key} is a real vocabulary entry`);
    assert.ok(Array.isArray(entry) && entry.length === 2, `${key} is [jp, vi]`);
    const [jp, translation] = entry;
    assert.equal(validExampleSentence(jp), true, `${key}: ${jp}`);
    assert.ok(
      word.forms.some((form) => strictExampleMatch(jp, form.jp, form.reading)),
      `${key}: furigana confirms the reading of ${word.forms.map((f) => f.jp).join('/')} in ${jp}`,
    );
    assert.ok(typeof translation === 'string' && translation.trim().length >= 8,
      `${key} has a Vietnamese translation`);
    assert.ok(!sentences.has(jp), `${key} sentence is not reused for another word`);
    sentences.add(jp);
  }
});

test('v112: builder fills only empty slots and coverage reaches at least 566/1478', () => {
  assert.deepEqual(json('data/book/vocabulary.examples.json'), built.vocabExamples,
    'materialized file is exactly what the builder builds');
  for (const key of Object.keys(authored)) {
    const word = byKey.get(key);
    assert.deepEqual(built.vocabExamples[word.lessonId][word.index], authored[key],
      `${key} authored example is materialized`);
    assert.ok(word.exampleSentence, `${key} drill feedback carries the example`);
  }
  const covered = vocab.words.filter((w) => w.example || w.exampleSentence).length;
  assert.ok(covered >= 566, `vocab example coverage ${covered}/1478 >= 566`);
});

test('v112: authored examples never overwrite an existing example or target a missing entry', () => {
  const forms = new Map([['v1d1:0', [{ jp: '貼る', reading: 'はる' }]]]);
  assert.throws(
    () => applyAuthoredExamples({ v1d1: [['既にある文です。']] },
      { 'v1d1:0': ['{貼|は}る文です、これは例です。', 'Đây là câu ví dụ.'] }, forms),
    /already has an example/,
  );
  assert.throws(
    () => applyAuthoredExamples({ v1d1: [null] },
      { 'v9d9:0': ['{貼|は}る文です、これは例です。', 'Đây là câu ví dụ.'] }, forms),
    /unknown vocabulary entry/,
  );
  assert.throws(
    () => applyAuthoredExamples({ v1d1: [null] },
      { 'v1d1:0': ['短い。', 'Ngắn.'] }, forms),
    /invalid authored example/,
  );
});
