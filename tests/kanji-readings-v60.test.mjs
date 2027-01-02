// v60: the kanji lessons' word readings, checked against the page scans (data/book/images/kanji).
// Until v59 some `reading` fields held a slip of the transcription: 心細かい / こころぼそい (the book
// prints 心細い), 畳む / たたみ, 贈り物 / おくもの, お歳暮 / せいぼ (only the furigana over 歳暮), その他 /
// ほか (the book prints た／ほか), 〜の際 / さい, 得ることが / え-る, う-る, KANJIDIC-style marks
// (拝む / おが.む, 告げる / つ-げる), 鳴る / な る, 埋まる / うまると, 心得得, (卵の)身黄 and 沙漠 (the book prints
// 砂漠). Recall cards showed those as the answer and the kanji drills skipped the word. A word
// whose spelling or reading changed keeps its recall card through `cardIdentity`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildKnowledgeItems } from '../js/knowledge-items.js';
import { cleanWord } from '../js/kanji-study.js';
import { alignReading, buildJpReadings } from '../scripts/build-jp-readings.mjs';

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const book = read('data/book/kanji.json');
const wordsVi = read('data/book/kanji-words.vietnamese.json');

const entries = () => Object.entries(book).flatMap(([lessonId, lesson]) => lesson.kanji
  .flatMap((card) => card.words.map((word) => ({ lessonId, char: card.char, word }))));
const find = (lessonId, jp) => entries().find((entry) => entry.lessonId === lessonId && entry.word.jp === jp)?.word;

/** Book notation a reading may hold besides kana: affix marks, brackets, alternatives. */
const READING = /^[\u3041-\u3096\u30A1-\u30FAー〜～~()（）／]+$/u;
/** A headword the drills leave out on purpose: an affix (〜化), a number (1万円札), a book mark (◎ ①). */
const NOTATION = /[〜～~0-9◎①-⑳]/u;
/** Words the book prints under a kanji they do not contain: 拡大 ⇔ 縮小. */
const OTHER_KANJI = new Set(['k2d6:縮小']);
/** 承る うけたまわる: one kanji read with five kana, longer than the aligner tries. */
const LONG_READ = new Set(['承る']);

test('v60: every kanji-lesson reading is kana and book notation only (no KANJIDIC marks or slips)', () => {
  for (const { lessonId, char, word } of entries()) {
    assert.match(word.reading, READING, `${lessonId} ${char} ${word.jp}: ${word.reading}`);
    assert.ok(word.jp.includes(char) || OTHER_KANJI.has(`${lessonId}:${word.jp}`), `${lessonId}: ${word.jp} is listed under ${char}`);
  }
});

test('v60: every plain kanji-lesson word lines up with its reading, kanji by kanji', () => {
  for (const { lessonId, char, word } of entries()) {
    const forms = word.jp.split(/[／/]/u);
    const reads = word.reading.split(/[／/]/u);
    const pairs = forms.length === reads.length ? forms.map((form, i) => [form, reads[i]]) : reads.map((reading) => [forms[0], reading]);
    for (const [form, reading] of pairs) {
      const clean = cleanWord(form, reading);
      if (!clean) {
        assert.ok(NOTATION.test(form), `${lessonId} ${char}: ${form} / ${reading} is a plain word the drills cannot use`);
        continue;
      }
      if (LONG_READ.has(clean.jp)) continue;
      assert.ok(alignReading(clean.jp, clean.reading).length > 0, `${lessonId} ${char}: ${form} / ${reading} does not line up`);
    }
  }
});

test('v60: the readings checked against the scans', () => {
  const expected = [
    ['k1d6', '〜の際', '〜のさい'], ['k3d1', '心細い', 'こころぼそい'], ['k3d2', 'その他', 'そのた／そのほか'],
    ['k3d4', '埋まる', 'うまる'], ['k4d3', 'お歳暮', 'おせいぼ'], ['k4d4', '拝む', 'おがむ'], ['k4d4', '退く', 'しりぞく'],
    ['k5d2', '(卵の)黄身', 'きみ'], ['k6d1', '得る', 'える／うる'], ['k6d1', '心得る', 'こころえる'], ['k6d1', '告げる', 'つげる'],
    ['k6d1', '募る', 'つのる'], ['k6d2', '贈り物', 'おくりもの'], ['k6d3', '畳む', 'たたむ'], ['k7d3', '砂漠', 'さばく'],
    ['k6d6', '極', 'ごく'], // v113: p.103 prints ごく, "very/extremely"; 極める is another word
    // v113, printed p.33, 39, 78, 102, 103, 134, 135: a lost ゛/゜ or a dropped kana.
    ['k2d3', '全般', 'ぜんぱん'], ['k2d6', '生存', 'せいぞん'], ['k5d2', '毛皮', 'けがわ'], ['k6d6', '大皿', 'おおざら'],
    ['k6d6', '小皿', 'こざら'], ['k6d6', '革製', 'かわせい'], ['k8d6', '◎県境', 'けんざかい'], ['k8d6', '日独', 'にちどく'],
  ];
  for (const [lessonId, jp, reading] of expected) assert.equal(find(lessonId, jp)?.reading, reading, `${lessonId} ${jp}`);
  // 候補(者) is printed under 補 (660), not 党; its Vietnamese gloss moved with it.
  const lesson = book.k8d1;
  const flat = lesson.kanji.flatMap((card) => card.words.map((word) => ({ char: card.char, word })));
  const at = flat.findIndex(({ word }) => word.jp === '候補(者)');
  assert.equal(flat[at].char, '補');
  assert.equal(wordsVi.k8d1[at], 'ứng cử viên');
  assert.equal(wordsVi.k8d1.length, flat.length);
});

// The recall-card identity of the corrected words as v59 published them ("jp|reading").
const BEFORE_V60 = Object.freeze([
  ['k1d6', '〜の際', 'さい'], ['k3d1', '心細かい', 'こころぼそい'], ['k3d2', 'その他', 'ほか'], ['k3d4', '埋まる', 'うまると'],
  ['k4d3', 'お歳暮', 'せいぼ'], ['k4d4', '拝む', 'おが.む'], ['k5d2', '(卵の)身黄', 'きみ'], ['k6d1', '得ることが', 'え-る, う-る'],
  ['k6d1', '心得得', 'こころえ'], ['k6d1', '告げる', 'つ-げる'], ['k6d2', '贈り物', 'おくもの'], ['k6d3', '畳む', 'たたみ'],
  ['k7d3', '沙漠', 'さばく'], ['k5d6', '鳴る', 'な る'], ['k6d6', '極', 'きわめる'],
  ['k2d3', '全般', 'ぜんばん'], ['k2d6', '生存', 'せいそん'], ['k5d2', '毛皮', 'けかわ'], ['k6d6', '大皿', 'おおさら'],
  ['k6d6', '小皿', 'こさら'], ['k6d6', '革製', 'かせい'], ['k8d6', '◎県境', 'けんさかい'], ['k8d6', '日独', 'にどく'],
]);

test('v60: a kanji word whose reading was corrected keeps its recall card key; the card shows the new reading', () => {
  for (const [lessonId, jp, reading] of BEFORE_V60) {
    const [before] = buildKnowledgeItems(lessonId, 'kanji', { kanji: [{ char: '一', on: '', kun: '', words: [{ jp, reading, en: 'x' }] }] })
      .filter((item) => item.kind === 'word');
    const cards = buildKnowledgeItems(lessonId, 'kanji', book[lessonId]);
    const card = cards.find((item) => item.key === before.key);
    assert.ok(card, `${lessonId} ${jp} keeps ${before.key}`);
    const word = book[lessonId].kanji.flatMap((entry) => entry.words).find((entry) => entry.cardIdentity === `${jp}|${reading}`);
    assert.ok(word, `${lessonId} ${jp}: cardIdentity kept`);
    assert.equal(card.prompt, word.jp.replace(/\{([^{}|]+)\|[^{}|]+\}/g, '$1'));
    assert.ok(card.correctAnswer.startsWith(word.reading), `${lessonId} ${jp}: ${card.correctAnswer}`);
  }
  // No two words of a lesson share a card.
  for (const [lessonId, lesson] of Object.entries(book)) {
    const keys = buildKnowledgeItems(lessonId, 'kanji', lesson).map((item) => item.key);
    const words = lesson.kanji.reduce((sum, card) => sum + card.words.length, 0) + lesson.kanji.length;
    assert.ok(keys.length <= words && new Set(keys).size === keys.length, lessonId);
    const identities = lesson.kanji.flatMap((card) => card.words).filter((word) => word.cardIdentity).map((word) => word.cardIdentity);
    assert.equal(new Set(identities).size, identities.length, lessonId);
  }
});

test('v60: the dictation dictionary learns both readings of a word the book reads two ways', () => {
  const { words } = buildJpReadings();
  assert.deepEqual(words['他'].split('|').filter((r) => r === 'た' || r === 'ほか').sort(), ['た', 'ほか']);
  assert.ok(words['得'].split('|').includes('え') && words['得'].split('|').includes('う'));
  assert.equal(words['心得得'], undefined);
  assert.equal(words['砂漠'], 'さばく');
  // つ-げる folded to つー: no single kanji is read with a trailing long-vowel mark.
  for (const [key, value] of Object.entries(words)) {
    if ([...key].length === 1) assert.ok(!value.split('|').some((reading) => reading.endsWith('ー')), `${key}: ${value}`);
  }
});
