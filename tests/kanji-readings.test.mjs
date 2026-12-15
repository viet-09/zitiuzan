import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { formatKanjiReading, kanjiReadingLabel, splitKanjiReadings } from '../js/kanji-readings.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('on and kun readings split into separately readable items', () => {
  assert.deepEqual(splitKanjiReadings('スウ'), ['スウ']);
  assert.deepEqual(splitKanjiReadings('かず、かぞ-える'), ['かず', 'かぞ-える']);
  assert.deepEqual(splitKanjiReadings('ゴ, オン'), ['ゴ', 'オン']);
  // ・ stays inside one kun reading: it marks where the kanji-owned part ends.
  assert.deepEqual(splitKanjiReadings('つ・ける, つ・く'), ['つ・ける', 'つ・く']);
  assert.deepEqual(splitKanjiReadings('う・ける'), ['う・ける']);
  assert.deepEqual(splitKanjiReadings('と・じる、し・める、し・まる'), ['と・じる', 'し・める', 'し・まる']);
  assert.deepEqual(splitKanjiReadings('む・く、む・ける、む・かう、む・こう'), ['む・く', 'む・ける', 'む・かう', 'む・こう']);
  assert.deepEqual(splitKanjiReadings('つめ-たい、ひ-える、ひ-やす、さ-める、さ-ます'), ['つめ-たい', 'ひ-える', 'ひ-やす', 'さ-める', 'さ-ます']);
  assert.deepEqual(splitKanjiReadings('あらわ-れる\nあらわ-す'), ['あらわ-れる', 'あらわ-す']);
  assert.deepEqual(splitKanjiReadings('ふく-む\\nふく-める'), ['ふく-む', 'ふく-める']);
  assert.deepEqual(splitKanjiReadings('しず-か しず-まる'), ['しず-か', 'しず-まる']);
  assert.deepEqual(splitKanjiReadings('《お》'), ['《お》']);
  assert.deepEqual(splitKanjiReadings(''), []);
  assert.deepEqual(splitKanjiReadings(null), []);
});

test('kanji cards never stack every reading as furigana over the big character', () => {
  const lesson = read('js/lesson.js');
  assert.match(lesson, /import \{ formatKanjiReading, kanjiReadingLabel, splitKanjiReadings \} from '\.\/kanji-readings\.js';/);
  // The headword remains tappable for its explanation, but its visible label
  // is only the character itself; readings live in the separated chips below.
  assert.match(lesson, /class="kanji-char">\$\{escapeHtml\(item\?\.char \|\| ''\)\}<\/span>/);
  assert.match(lesson, /readingChip\('音', item\?\.on, 'kanji-on'\)/);
  assert.match(lesson, /readingChip\('訓', item\?\.kun, 'kanji-kun'\)/);
  assert.match(lesson, /wordButton\(item\?\.char \|\| '', kanjiReadingLabel\(item\)/);
  // The joined readings may still travel in the button's hidden explanation
  // data, but never as its visible furigana label.
  const start = lesson.indexOf('wordButton(item?.char');
  const headword = start >= 0 ? lesson.slice(start, start + 220) : '';
  assert.ok(headword.includes('kanji-char'));
  assert.doesNotMatch(headword, /buildFuriganaMarkup/);
});

test('display form replaces the kun boundary dot and keeps on and kun labelled', () => {
  assert.equal(formatKanjiReading('う・ける'), 'う-ける');
  assert.equal(kanjiReadingLabel({ on: 'スウ', kun: 'かず、かぞ-える' }), '音 スウ · 訓 かず、かぞ-える');
  assert.equal(kanjiReadingLabel({ on: 'ヘイ', kun: 'と・じる、し・める、し・まる' }), '音 ヘイ · 訓 と-じる、し-める、し-まる');
  assert.equal(kanjiReadingLabel({ on: '', kun: 'は・く' }), '訓 は-く');
  assert.equal(kanjiReadingLabel({}), '');
});

test('recall cards use the same separated readings', () => {
  const knowledge = read('js/knowledge-items.js');
  assert.match(knowledge, /flatMap\(\(value\) => splitKanjiReadings\(value\)\.map\(formatKanjiReading\)\)\.join\(' · '\)/);
});
