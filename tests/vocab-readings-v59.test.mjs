// v59 review: the vocabulary readings, audited word by word.
// Until v58 many `reading` fields held only the furigana printed over the kanji (手入れ / てい,
// 悩む / なや, 部屋の中をのぞく / へや なか), a slip of the transcription (逆らう / さかう,
// 豊かな / ゆたな, 用紙が切れる / ようしき), or, for the whole of v4d5, the furigana of the
// example sentence (いわば / きのう かいさい えんかい). Recall cards showed those as the answer,
// TTS read them aloud, and the lesson page placed them as furigana in the wrong place
// (手数料がかかる → {手|てすうりょう}{数|が}{料|かかる}). The data now holds the full reading of
// each headword; a word whose reading changed keeps its card through `cardIdentity`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildKnowledgeItems } from '../js/knowledge-items.js';
import { buildFuriganaMarkup } from '../js/furigana.js';

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const book = read('data/book/vocabulary.json');
const vi = read('data/book/vocabulary.vietnamese.json');
const jpReadings = read('data/jp-readings.json');

const HAN = /[\p{Script=Han}々]/u;
const KANA = /[\u3041-\u3096\u30A1-\u30FAー]/u;
const RUBY = /\{([^{}|]+)\|([^{}|]+)\}/g;
const ANNOTATION = /[（(][^（()）]*[)）]/gu;
const SMALL_START = /^[ぁぃぅぇぉゃゅょゎっんー]/u;
const hira = (value) => String(value).replace(/[\u30A1-\u30F6]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));

const words = () => Object.entries(book).flatMap(([lessonId, lesson]) => lesson.sections
  .flatMap((section) => section.words).map((word, position) => ({ id: `${lessonId}:${position}`, lessonId, position, word })));

/** A plain headword: one line, one form, kanji in it, no notes, digits or marks. */
function plainHeadword(jp) {
  const text = jp.replace(ANNOTATION, '');
  return HAN.test(text) && !/[\n/／\s⇔＝=〜～*＊※⇒➔<〈0-9０-９A-Za-z]/u.test(text);
}

/** The reading is the whole headword's: every kanji run read with one kana or more, every kana matched. */
function readsWhole(jp, reading) {
  const segments = [];
  for (const ch of jp.replace(ANNOTATION, '')) {
    if (HAN.test(ch)) {
      if (segments.at(-1)?.run !== undefined) segments.at(-1).run += ch;
      else segments.push({ run: ch });
    } else if (KANA.test(ch)) segments.push({ kana: hira(ch) });
  }
  const target = [...hira(reading.replace(ANNOTATION, '')).replace(/[^\u3041-\u3096ー]/gu, '')];
  const walk = (at, position) => {
    if (at === segments.length) return position === target.length;
    const segment = segments[at];
    if (segment.kana !== undefined) return target[position] === segment.kana && walk(at + 1, position + 1);
    const size = [...segment.run].length;
    for (let length = size; length <= size * 5 && position + length <= target.length; length += 1) {
      if (walk(at + 1, position + length)) return true;
    }
    return false;
  };
  return walk(0, 0);
}

test('v59: every plain headword carries its full reading, not the furigana over its kanji', () => {
  const plainWords = words().filter(({ word }) => plainHeadword(word.jp));
  assert.ok(plainWords.length >= 700, `plain headwords ${plainWords.length}`);
  const fragments = plainWords.filter(({ word }) => !readsWhole(word.jp, word.reading));
  assert.deepEqual(fragments.map(({ id, word }) => `${id} ${word.jp} / ${word.reading}`), []);
});

test('v59: readings the transcription got wrong read as the book prints them (checked on the page scans)', () => {
  // p.38 (v2d6), p.46 (v3d2), p.52 (v3d5), p.68–69 (v4d5): the scans print the furigana that
  // the old data cut short or ran together.
  const expected = {
    手入れ: ['v5d5', 'ていれ'], 手書き: ['v5d5', 'てがき'], 手作り: ['v5d5', 'てづくり'], 力強い: ['v5d5', 'ちからづよい'],
    逆らう: ['v3d5', 'さからう'], 仕事を任せる: ['v3d5', 'しごとをまかせる'], 恋しい: ['v3d4', 'こいしい'], 悩む: ['v3d4', 'なやむ'],
    'プリンターの用紙が切れる': ['v2d6', 'プリンターのようしがきれる'], 個人情報を盗まれる: ['v2d6', 'こじんじょうほうをぬすまれる'],
    '豊かな / 豊かな国': ['v3d2', 'ゆたかな / ゆたかな くに'], 手ごろな価格: ['v1d3', 'てごろなかかく'],
    外食する: ['v1d6', 'がいしょくする'], 手数料がかかる: ['v1d6', 'てすうりょうがかかる'], 'ハンドルを右に切る': ['v7d1', 'ハンドルをみぎにきる'],
    // v113, printed p.30, 102, 108 and 128: every headword read once more by the Windows analyzer, the odd ones on the scans.
    体がもたない: ['v2d2', 'からだがもたない'], 'これ以外に方法はない。': ['v6d6', 'これいがいにほうほうはない。'], 野菜の水気を切る: ['v7d1', 'やさいのみずけをきる'],
    '事件のことを聞いて、耳を疑った。': ['v8d3', 'じけん の こと を きい て 、 みみ を うたがっ た 。'],
  };
  for (const [jp, [lessonId, reading]] of Object.entries(expected)) {
    const word = book[lessonId].sections.flatMap((section) => section.words).find((entry) => entry.jp.replace(ANNOTATION, '') === jp);
    assert.ok(word, jp);
    assert.equal(word.reading, reading, jp);
  }
});

test('v59: v4d5 (adverbs) holds each word with its own reading and the example the book prints beside it', () => {
  const list = book.v4d5.sections.flatMap((section) => section.words);
  assert.equal(list.length, 24);
  assert.equal(vi.v4d5.length, 24);
  for (const word of list) {
    assert.ok(word.example && /[。…る]$/u.test(word.example.split('\n')[0]) || word.example, word.jp);
    assert.ok(!word.jp.split('\n').some((line) => !HAN.test(line) && word.jp.includes('\n') && /^[\u3041-\u3096 ]+$/u.test(line) && line.includes(' ')), `${word.jp}: no furigana line in the headword`);
    if (!HAN.test(word.jp)) assert.equal(word.reading, word.jp, word.jp);
    else assert.ok(readsWhole(word.jp.split('\n')[0], word.reading.split('\n')[0]), `${word.jp} / ${word.reading}`);
  }
  const by = Object.fromEntries(list.map((word) => [word.jp.split('\n')[0], word]));
  assert.equal(by['思わず'].reading, 'おもわず');
  assert.equal(by['思わず'].example, '{痛|いた}くて{思|おも}わず{叫|さけ}んだ。');
  assert.equal(by['いわば'].example, '{昨日|きのう}の{会議|かいぎ}は、いわば{宴会|えんかい}のようなものだった。');
  assert.equal(by['たった今'].reading, 'たったいま');
  // The OCR artefact "command" (a copy of the next line's reading) is gone, with its gloss.
  assert.ok(!words().some(({ word }) => word.jp === 'command'));
  assert.equal(book.v8d4.sections.flatMap((section) => section.words).length, vi.v8d4.length);
});

// The card identity of a sample of corrected words, as v58 published them ("jp|reading").
const BEFORE_V59 = Object.freeze({
  'v5d5:1': ['手入れ(する)', 'てい'],
  'v3d5:24': ['逆らう', 'さかう'],
  'v1d6:15': ['外食する', 'がいしょく する'],
  'v4d5:0': ['いわば', 'きのう かいさい えんかい'],
  'v4d5:8': ['思わず\nおも', 'いた おも さけ'],
  'v4d5:23': ['たった今\nいま', 'かれ いまかえ'],
  'v2d6:6': ['標準サイズの用紙', 'ひょうじゅんしゅん ようし'],
  'v3d3:1': ['部屋の中をのぞく', 'へや なか'],
  'v2d2:22': ['体をもたない', 'からだをもたない'],
  'v6d6:6': ['これ以外に方法はない。', 'これいがいにかほうほうはない。'],
  'v7d1:6': ['野菜の水気を切る', 'やさいのみずきをきる'],
  'v8d3:16': ['事件のことを聞いて、耳を疑った。', 'じけん の こと を きい て 、 みみ を うたかっ た 。'],
});

test('v59: a word whose reading was corrected keeps its recall card key; the card shows the full reading', () => {
  for (const [id, [jp, reading]] of Object.entries(BEFORE_V59)) {
    const [lessonId, position] = id.split(':');
    const [before] = buildKnowledgeItems(lessonId, 'vocabulary', { sections: [{ words: [{ jp, reading, en: 'x' }] }] });
    const cards = buildKnowledgeItems(lessonId, 'vocabulary', book[lessonId], (i) => vi[lessonId]?.[i] || '');
    const card = cards.find((item) => item.key === before.key);
    assert.ok(card, `${id} keeps ${before.key}`);
    const word = book[lessonId].sections.flatMap((section) => section.words)[Number(position)];
    assert.ok(card.correctAnswer.startsWith(word.reading.split('\n')[0]), `${id}: ${card.correctAnswer}`);
  }
  // No two words of a lesson share a card.
  for (const [lessonId, lesson] of Object.entries(book)) {
    const identities = lesson.sections.flatMap((section) => section.words).filter((word) => word.cardIdentity).map((word) => word.cardIdentity);
    assert.equal(new Set(identities).size, identities.length, lessonId);
  }
});

test('v59: the lesson page places every word\'s furigana where it belongs', () => {
  for (const { id, word } of words()) {
    const markup = buildFuriganaMarkup(word.jp, word.reading);
    for (const [, run, ruby] of markup.matchAll(RUBY)) {
      assert.ok(!SMALL_START.test(hira(ruby)), `${id}: {${run}|${ruby}}`);
      assert.ok([...ruby].length <= [...run].length * 5, `${id}: {${run}|${ruby}}`);
    }
    if (plainHeadword(word.jp)) {
      assert.ok(!HAN.test(markup.replace(RUBY, '').replace(ANNOTATION, '')), `${id}: ${markup}`);
    }
  }
  assert.equal(buildFuriganaMarkup('手数料がかかる', 'てすうりょうがかかる'), '{手数料|てすうりょう}がかかる');
  assert.equal(buildFuriganaMarkup('用紙に記入する', 'ようし に きにゅうする'), '{用紙|ようし}に{記入|きにゅう}する');
});

test('v59: data/jp-readings.json holds no reading cut in the middle of a mora', () => {
  for (const [key, value] of Object.entries(jpReadings.words)) {
    for (const reading of value.split('|')) assert.ok(!SMALL_START.test(reading), `${key}=${reading}`);
  }
  assert.ok(!String(jpReadings.words['入社'] || '').startsWith('ゅ'));
  assert.equal(jpReadings.words['手入'], 'てい');
});

test('v59: a vocabulary drill\'s wrong answer hands the tutor the item, the pick and the right answer', async () => {
  const { vocabTutorFocus } = await import('../js/vocab-drills.js');
  const { normalizeFocus } = await import('../js/tutor-context.js');
  const word = { key: 'v5d5:f:word:abc', jp: '手入れ', reading: 'ていれ', meaning: 'chăm sóc, bảo dưỡng', lessonId: 'v5d5' };
  const pick = normalizeFocus(vocabTutorFocus({ mode: 'meaning', word, options: ['chăm sóc, bảo dưỡng', 'tự tay viết', 'đồ handmade', 'trợ cấp'], correctIndex: 0 }, { correct: false, selected: 2 }));
  assert.equal(pick.key, 'v5d5:f:word:abc');
  assert.equal(pick.kind, 'vocab-meaning');
  assert.equal(pick.chosen, 'đồ handmade');
  assert.equal(pick.answer, 'chăm sóc, bảo dưỡng');
  assert.equal(pick.gloss, '手入れ（ていれ）: chăm sóc, bảo dưỡng');
  assert.equal(pick.lessonId, 'v5d5');
  assert.equal(pick.source, 'book');
  // Furigana in options and sentences reach the tutor as plain text.
  const cloze = normalizeFocus(vocabTutorFocus({ mode: 'cloze', word, before: 'カメラの', after: 'をする', options: ['{手入|てい}れ', '{手当|てあ}て'], correctIndex: 0 }, { correct: false, selected: 1 }));
  assert.equal(cloze.prompt, 'Chọn từ hợp với chỗ trống: カメラの（　）をする');
  assert.deepEqual([cloze.answer, cloze.chosen], ['手入れ', '手当て']);
  const typed = normalizeFocus(vocabTutorFocus({ mode: 'type', word, target: '{手入|てい}れ', options: [] }, { correct: false, typed: 'ていり' }));
  assert.deepEqual([typed.answer, typed.chosen, typed.options.length], ['手入れ', 'ていり', 0]);
  const gaveUp = normalizeFocus(vocabTutorFocus({ mode: 'type', word, target: '手入れ' }, { correct: false, gaveUp: true }));
  assert.equal(gaveUp.chosen, '');
});

test('v60: 座り心地 and 寝心地 hold the whole reading and keep their cards', async () => {
  const { readFileSync } = await import('node:fs');
  const vocab = JSON.parse(readFileSync(new URL('../data/book/vocabulary.json', import.meta.url), 'utf8'));
  const words = Object.values(vocab).flatMap((lesson) => (lesson.sections || []).flatMap((s) => s.words || []));
  const sofa = words.find((w) => w.jp === '座り心地が※いいソファー');
  const bed = words.find((w) => w.jp === '⇒寝心地が※いいベッド');
  assert.equal(sofa.reading, 'すわりごこちがいいソファー');
  assert.equal(sofa.cardIdentity, '座り心地が※いいソファー|す ごこち');
  assert.equal(bed.reading, 'ねごこちがいいベッド');
  assert.equal(bed.cardIdentity, '⇒寝心地が※いいベッド|ね ごこち');
});
