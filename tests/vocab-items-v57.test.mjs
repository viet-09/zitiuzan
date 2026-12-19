// v57 review of the generated vocabulary items (js/vocab-study.js), read as a Japanese
// teacher reads them (dump: 150 meaning, 150 reading, 100 typing items and every cloze).
// Each class of item that turned out wrong has a regression test here:
//   · a reading that is not the word's reading (a transcription slip of the data, checked on
//     the book's page scans; a rebuilt reading that put the example's kanji on the word);
//   · a headword the cleaning broke (別に～ない → べつににない, 休み / 休暇 を取る → 休み);
//   · a typing item that asks for the part of a phrase its gloss is not about;
//   · a book question tied to the wrong word (the polysemy lessons: 切れる, かける, 取る…);
//   · a wrong option that is also right (a synonym, つい for ついに, めんどくさい);
//   · an example sentence that gives the answer away ((＝できるだけ) after the blank);
//   · a part of speech that lets a learner rule options out by their form.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as vocabStudy from '../js/vocab-study.js';
import { buildKnowledgeItems } from '../js/knowledge-items.js';
import {
  buildRound, buildVocabIndex, checkTyped, cleanForm, clozeSources, headword, neighbours, partOfSpeech, plain, readingOptions,
  sameMeaning, seededRandom, wordOverReading,
} from '../js/vocab-study.js';

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const book = read('data/book/vocabulary.json');
const vi = read('data/book/vocabulary.vietnamese.json');
const lessons = read('data/lessons.json');
const index = buildVocabIndex({ lessons, getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const byId = (id) => index.byId.get(id);
const HAN = /[\p{Script=Han}々]/u;

test('readings the data mistyped are read as the book prints them (checked on the page scans)', () => {
  // [word id, written form, reading]: p.12–13 (v1d1), p.30–31 (v2d2), p.84 (v5d5), p.100 (v6d5).
  const fixed = [
    ['v1d1:15', '広々としている', 'ひろびろとしている'],
    ['v1d1:18', '人通りが多い', 'ひとどおりがおおい'],
    ['v1d1:32', '真ん前', 'まんまえ'],
    ['v2d2:26', '仕事を怠ける', 'しごとをなまける'],
    ['v5d5:0', '手当て', 'てあて'],
    ['v5d5:6', '話し手', 'はなして'],
    ['v5d5:7', '聞き手', 'ききて'],
    ['v5d5:15', '合図', 'あいず'],
    ['v6d5:12', '無理に引っ張る', 'むりにひっぱる'],
    ['v2d6:6', '標準サイズの用紙', 'ひょうじゅんサイズのようし'],
    ['v4d5:4', '一度に', 'いちどに'],
  ];
  for (const [id, jp, reading] of fixed) {
    const word = byId(id);
    assert.equal(word.jp, jp, id);
    assert.equal(word.reading, reading, id);
  }
  assert.equal(byId('v3d2:14').forms.find((form) => form.jp === '長さが等しい')?.reading, 'ながさがひとしい');
  // The other spelling the book gives stays a form of the word (typed answers count it).
  assert.ok(byId('v4d5:4').forms.some((form) => form.jp === 'いっぺんに'));
  assert.ok(byId('v1d1:15').forms.some((form) => form.jp === '広々している' && form.reading === 'ひろびろしている'));
  assert.ok(byId('v2d2:26').forms.some((form) => form.jp === '仕事をサボる'));
  assert.ok(byId('v5d5:15').key);
});

// v58: the corrections live in data/book/vocabulary.json itself (checked again on the scans),
// so the lesson, its recall card, the notebook and search read them too, not only the drills.
const RAW_BEFORE_V58 = Object.freeze({
  'v1d1:15': ['広々(と)している', 'ひろひろとしている'],
  'v1d1:18': ['人通りが多い', 'ひととおりがおおい'],
  'v1d1:32': ['真前', 'ままえ'],
  'v2d2:26': ['仕事量を怠る / サボる', 'しごとをなまける / サボる'],
  'v2d6:6': ['標準サイズの用紙', 'ひょうじゅんしゅん ようし'],
  'v3d2:14': ['等しい / 長さが等しい', 'ひとしい / なさが ひとしい'],
  'v3d2:15': ['みにくい / にくい争い', 'みにくい / にくい あらそい'],
  'v4d5:4': ['一度に\nいっぺんに', 'いちど おぼ む'],
  'v5d5:0': ['手当て(する)', 'てあ'],
  'v5d5:6': ['話し手', 'はなて'],
  'v5d5:7': ['聞き手', 'きて'],
  'v5d5:15': ['合図(する)', 'あいす'],
  'v6d5:12': ['無理に引っ張る', 'むり ひ ば'],
});
const rawWord = (id) => {
  const [lessonId, position] = id.split(':');
  return book[lessonId].sections.flatMap((section) => section.words)[Number(position)];
};

test('v58: the book data itself holds the corrected words and readings (no drill-only errata)', () => {
  assert.equal(vocabStudy.READING_ERRATA, undefined);
  const expected = {
    'v1d1:15': ['広々としている／広々している', 'ひろびろとしている／ひろびろしている'],
    'v1d1:18': ['人通りが多い', 'ひとどおりがおおい'],
    'v1d1:32': ['真ん前', 'まんまえ'],
    'v2d2:26': ['仕事を怠ける / 仕事をサボる', 'しごとをなまける / しごとをサボる'],
    'v2d6:6': ['標準サイズの用紙', 'ひょうじゅんサイズのようし'], // v59: a full reading
    'v3d2:14': ['等しい / 長さが等しい', 'ひとしい / ながさが ひとしい'],
    'v3d2:15': ['みにくい / みにくい争い', 'みにくい / みにくい あらそい'],
    'v4d5:4': ['一度に\nいっぺんに', 'いちどに\nいっぺんに'], // v59: a full reading
    'v5d5:0': ['手当て(する)', 'てあて'],
    'v5d5:6': ['話し手', 'はなして'],
    'v5d5:7': ['聞き手', 'ききて'],
    'v5d5:15': ['合図(する)', 'あいず'],
    'v6d5:12': ['無理に引っ張る', 'むりにひっぱる'], // v59: a full reading
  };
  for (const [id, [jp, reading]] of Object.entries(expected)) {
    assert.equal(rawWord(id).jp, jp, id);
    assert.equal(rawWord(id).reading, reading, id);
  }
  assert.ok(byId('v3d2:15').forms.some((form) => form.jp === 'みにくい争い' && form.reading === 'みにくいあらそい'));
});

test('v58: a corrected word keeps its recall card key, so its FSRS history carries over', () => {
  for (const [id, [jp, reading]] of Object.entries(RAW_BEFORE_V58)) {
    const lessonId = id.split(':')[0];
    const [before] = buildKnowledgeItems(lessonId, 'vocabulary', { sections: [{ words: [{ jp, reading, en: 'x' }] }] });
    const word = byId(id);
    assert.equal(word.key, before.key, `${id} keeps ${before.key}`);
    // The card's faces show the corrected word and reading.
    const card = buildKnowledgeItems(lessonId, 'vocabulary', book[lessonId], (i) => vi[lessonId]?.[i] || '').find((item) => item.key === before.key);
    assert.ok(card, id);
    assert.equal(card.prompt, rawWord(id).jp.replace(/<\/?s>/g, '').trim(), id);
    assert.ok(card.correctAnswer.startsWith(rawWord(id).reading), id);
  }
});

test('a reading is never shorter than the word: one kana a kanji at least, and the word’s own kana', () => {
  assert.equal(cleanForm('聞き手', 'きて'), null);
  assert.equal(cleanForm('手当て', 'てあ'), null);
  // One reading over several kanji runs holds the kana between them (手ごろな価格 / かかく is 価格's alone).
  assert.equal(cleanForm('手ごろな価格', 'かかく'), null);
  assert.equal(cleanForm('真っ先に', 'まっさき').reading, 'まっさきに');
  for (const word of index.words) {
    for (const form of word.forms) {
      if (!HAN.test(form.jp)) continue;
      const kanji = [...form.jp].filter((ch) => HAN.test(ch)).length;
      const own = [...form.jp].filter((ch) => !HAN.test(ch)).length;
      assert.ok(form.reading.length >= kanji + own, `${word.id} ${form.jp} ${form.reading}`);
      assert.ok(form.reading.length <= own + kanji * 5, `${word.id} ${form.jp} ${form.reading}`);
    }
  }
});

test('a headword printed with its example takes its own reading, not the example’s (真っ先に, 単に, 次々, 意外…)', () => {
  assert.deepEqual(headword('真っ先に 真っ先に家に帰る', 'まっさき まっさき いえ かえ'), { jp: '真っ先に', reading: 'まっさき' });
  assert.deepEqual(headword('単に 原因は、単に不注意だったということだ。', 'たんに げんいん たん ふちゅうい'), { jp: '単に', reading: 'たんに' });
  // The book left out the headword's own furigana: its reading is where it comes again.
  assert.deepEqual(headword('意外(に/と) 今年の夏は意外と涼しかった。', 'ことし なつ いがい すず'), { jp: '意外(に/と)', reading: 'いがい' });
  const expected = { 'v6d5:3': ['真っ先に', 'まっさきに'], 'v6d5:6': ['単に', 'たんに'], 'v6d5:20': ['次々', 'つぎつぎ'], 'v6d5:22': ['案外', 'あんがい'], 'v6d5:23': ['意外', 'いがい'], 'v6d5:24': ['余計に', 'よけいに'] };
  for (const [id, [jp, reading]] of Object.entries(expected)) {
    assert.equal(byId(id).jp, jp, id);
    assert.equal(byId(id).reading, reading, id);
  }
});

test('a frame with 〜 inside (別に～ない) is drilled as its word, and shown as the frame', () => {
  const frames = { 'v4d6:0': ['別に', 'べつに', '別に〜ない'], 'v4d6:2': ['大して', 'たいして', '大して〜ない'], 'v4d6:7': ['果たして', 'はたして', '果たして〜だろうか'] };
  for (const [id, [jp, reading, frame]] of Object.entries(frames)) {
    const word = byId(id);
    assert.equal(word.jp, jp, id);
    assert.equal(word.reading, reading, id);
    assert.equal(plain(word.frame), frame, id);
  }
  // No word of the index is a frame glued together (せっかくから, とてもない, どうせだろう).
  for (const word of index.words) {
    if (!/[〜～~]./u.test(word.rawJp.split('\n')[0].replace(/^[〜～~]/u, ''))) continue;
    assert.ok(!word.jp || !/(?:から|ない|だろう|のに)$/u.test(word.jp) || word.frame, `${word.id} ${word.jp}`);
  }
});

test('alternatives that share a tail keep it (休み / 休暇 を取る is 休みを取る or 休暇を取る)', () => {
  const word = byId('v2d2:16');
  assert.equal(word.jp, '休みを取る');
  assert.equal(word.reading, 'やすみをとる');
  assert.ok(word.forms.some((form) => form.jp === '休暇を取る' && form.reading === 'きゅうかをとる'));
});

test('a kana line that ends like the word is another spelling, not the word’s furigana', () => {
  assert.deepEqual(wordOverReading('思わず\nおも', ''), { jp: '思わず', reading: 'おも' });
  assert.deepEqual(wordOverReading('一度に\nいっぺんに', 'いちど おぼ む'), { jp: '一度に\nいっぺんに', reading: 'いちど おぼ む' });
});

test('in a lesson of one kanji’s words, typing asks for the word with that kanji, which its gloss is about', () => {
  // 大半が賛成する is glossed "phần lớn, đa số": the word asked is 大半, not 賛成する.
  const word = index.words.find((entry) => entry.jp === '大半が賛成する');
  assert.equal(word.section, '大');
  const [item] = buildRound(index, { mode: 'type', pool: [word], seed: 3 });
  assert.equal(item.answer, '大半');
  assert.equal(plain(item.after), 'が賛成する');
  assert.equal(item.head, '');
  assert.equal(checkTyped(item, 'たいはん').status, 'correct');
  assert.equal(checkTyped(item, '賛成する').status, 'wrong');
  // Every kanji-lesson phrase whose kanji sits in its first words is asked that way.
  for (const entry of index.words.filter((candidate) => candidate.focus)) {
    assert.ok(entry.focus.jp.includes(entry.section), `${entry.id} ${entry.focus.jp}`);
  }
  // A phrase whose kanji is in its last word is asked as before (集中して勉強する: 集中 is first).
  assert.ok(index.words.filter((entry) => entry.focus).length >= 25);
});

test('a book question is tied to its word only when the sentence holds the word, not a basic verb of another phrase', () => {
  const owner = (fragment) => index.blanks.filter((blank) => plain(blank.before + blank.after).includes(fragment)).map((blank) => blank.word.jp);
  // 切れる, かける, 取る, 高い, きつい: the lessons on words with many senses.
  assert.deepEqual(owner('賞味期限が'), ['賞味期限が切れる']);
  assert.ok(!owner('しびれが').includes('電池が切れる'));
  assert.ok(!owner('保険を').includes('壁に絵をかける'));
  assert.ok(!owner('格式が').includes('芸術への関心が高い'));
  assert.ok(!owner('夏の日差しは').includes('ベルトがきつい'));
  // A grammar question of the vocabulary book (行く / 行くことの / 行けば) is no word's.
  assert.deepEqual(owner('余裕がない'), []);
  // An answer that is another verb with the same first kana (ついている, つかまえられた) is not this word's.
  assert.ok(!owner('今日は').includes('ついていく'));
  assert.ok(!owner('泥棒が').includes('ロープにつかまる'));
  // A unique tail still owns its question (ビンはよく すすいで → ペットボトルをすすぐ).
  assert.deepEqual(owner('ビンはよく'), ['ペットボトルをすすぐ']);
  assert.ok(index.blanks.length >= 220, `${index.blanks.length} book questions`);
});

test('a wrong option is never also right: synonyms, a word inside the other, a common other reading', () => {
  const pairs = [['v1d3:20', 'のんびりする'], ['v6d5:0', 'あらゆる'], ['v6d5:4', 'かつて'], ['v6d5:6', 'ただ']];
  for (const [id, other] of pairs) {
    const word = byId(id);
    const twin = index.words.find((entry) => entry.jp === other && entry.lessonId === word.lessonId);
    assert.ok(twin, other);
    for (let seed = 1; seed <= 40; seed += 1) {
      assert.ok(!neighbours(index, word, { random: seededRandom(seed) }).includes(twin), `${word.jp} / ${other}`);
      assert.ok(!neighbours(index, twin, { random: seededRandom(seed) }).includes(word), `${other} / ${word.jp}`);
    }
  }
  assert.ok(sameMeaning(byId('v1d3:20'), byId('v1d3:21')));
  // Glosses that only share a common word stay apart (thư giãn / thư viện are not one meaning).
  assert.ok(!sameMeaning({ meaning: 'đi tắm biển' }, { meaning: 'lặn xuống biển' }));
  // Example-sentence blanks: つい never stands for ついに, 確か for 確かに, 必ず for 必ずしも.
  for (const id of ['v4d1:5', 'v4d1:6', 'v4d1:16', 'v4d1:17', 'v4d1:1', 'v4d1:0']) {
    const word = byId(id);
    for (let seed = 1; seed <= 30; seed += 1) {
      const [item] = buildRound(index, { mode: 'cloze', pool: [word], seed });
      if (!item || item.source !== 'example') continue;
      for (const other of item.optionWords) if (other !== word) assert.ok(!other.jp.includes(word.jp) && !word.jp.includes(other.jp), `${word.jp}: ${other.jp}`);
    }
  }
  // めんどくさい is how 面倒くさい is said: never a wrong reading of it.
  const mendou = index.words.find((entry) => entry.jp === '面倒くさい');
  for (let seed = 1; seed <= 20; seed += 1) assert.ok(!readingOptions(mendou, index, seededRandom(seed)).includes('めんどくさい'));
});

test('an example sentence never gives its answer away with the book’s paraphrase after the blank', () => {
  for (const word of index.words) {
    for (const { source, blank } of clozeSources(index, word)) {
      if (source !== 'example') continue;
      assert.doesNotMatch(plain(blank.before + blank.after), /[(（]\s*[=＝]/u, `${word.id} ${plain(blank.after)}`);
      assert.doesNotMatch(plain(blank.after), /^[(（／/]/u, `${word.id} ${plain(blank.after)}`);
    }
  }
});

test('parts of speech: いっそう is no な-adjective, a kana adverb is no verb', () => {
  assert.notEqual(partOfSpeech('いっそう', 'This one is a lot bigger.'), 'na-adj');
  assert.notEqual(partOfSpeech('なるべく', 'Please come early if you can.'), 'verb');
  assert.notEqual(partOfSpeech('あいにく', 'Unfortunately I am not available.'), 'verb');
  assert.equal(partOfSpeech('おいしそう', 'looks delicious'), 'na-adj');
  assert.equal(partOfSpeech('あきる', 'get bored'), 'verb');
  // Meaning options for an adverb of the book are adverbs of its lesson, not verbs of another week.
  const word = index.words.find((entry) => entry.jp === 'なるべく');
  for (let seed = 1; seed <= 10; seed += 1) {
    for (const other of neighbours(index, word, { random: seededRandom(seed) })) assert.equal(other.lessonId, word.lessonId, other.jp);
  }
});
