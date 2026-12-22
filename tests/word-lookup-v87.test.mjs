// v87: a word tapped in a line finds its entry in the book — the right one, or none (js/word-lookup.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderFurigana } from '../js/furigana.js';
import { buildKanjiIndex } from '../js/kanji-study.js';
import { findEntry, lineWords, popoverMarkup, sentenceAt } from '../js/word-lookup.js';
import { lineMarkup } from '../js/transcript-tools.js';

const read = (file) => JSON.parse(readFileSync(new URL(`../data/${file}`, import.meta.url), 'utf8'));
const books = { ...read('book/kanji.json'), ...read('book/vocabulary.json') };
const glosses = { ...read('book/kanji.vietnamese.json'), ...read('book/vocabulary.vietnamese.json') };
const wordGlosses = read('book/kanji-words.vietnamese.json');
const { words } = buildKanjiIndex({
  lessons: read('lessons.json'), getContent: (id) => books[id] || null,
  getVietnamese: (id, index) => glosses[id]?.[index] || '', getKanjiWordVietnamese: (id, index) => wordGlosses[id]?.[index] || '',
});
const found = (markup, position = 0) => findEntry(words, lineWords(markup), position)?.jp || null;

test('a word is found in its dictionary form, however the sentence bends it', () => {
  for (const [markup, expected] of [
    ['{消費税|しょうひぜい}および', '消費税'], ['{減|へ}っていく', '減る'], ['{育|そだ}てられる', '育てる'], ['{美|うつく}しくなる', '美しい'],
    ['{遊|あそ}んでばかり', '遊ぶ'], ['{払|はら}えなくなった', '払う'], ['{避|さ}けられる', '避ける'], ['{怖|こわ}さが{違|ちが}う', '怖い'],
    ['{感謝|かんしゃ}の{気持|きも}ち', '感謝する'], ['《{失|うしな}われた{命|いのち}》', '失う'],
  ]) assert.equal(found(markup), expected, markup);
});

test('a compound is found from either of its halves, and a half of one the book lacks is no entry', () => {
  for (const position of [0, 1]) assert.equal(found('{申|もう}し{込|こ}みください', position), '申し込む');
  assert.equal(found('{当|あ}たり{前|まえ}になる', 1), '当たり前');
  for (const position of [0, 1]) assert.equal(found('{取|と}り{囲|かこ}むように', position), null, '取り囲む is neither 取る nor 囲む');
  assert.equal(found('{繰|く}り{返|かえ}していた', 1), null, '繰り返す is not 返す');
  assert.equal(found('お{祈|いの}り{申|もう}し{上|あ}げます', 1), '申し上げる');
  assert.equal(found('{会話|かいわ}に{続|つづ}く', 1), '続く', 'a particle joins nothing');
});

test('the reading decides between words written alike', () => {
  assert.equal(found('{生|う}まれた'), '生まれる');
  assert.equal(found('{生|なま}ビール'), '生');
  assert.equal(found('{生|い}きた{化石|かせき}'), null, 'read い, it is neither of them');
  assert.equal(found('はちに{刺|さ}されると'), '刺す', 'the passive of 刺す, not 刺さる');
  assert.equal(found('{円|えん}です'), null, 'a word the book does not teach');
});

test('the words of every line are the rubies the page prints, in order', () => {
  const lines = [];
  const walk = (value) => {
    if (typeof value === 'string') lines.push(...value.split('\n').filter((line) => line.includes('|')));
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  for (const file of ['reading', 'grammar', 'listening', 'vocabulary']) walk(read(`book/${file}.json`));
  assert.ok(lines.length > 4000);
  const rubies = (html) => [...html.matchAll(/<ruby>(.*?)<rt>/g)].map((match) => match[1]);
  for (const line of lines) {
    const surfaces = lineWords(line).words.map((word) => word.surface);
    assert.deepEqual(rubies(renderFurigana(line)), surfaces, line);
    if (!line.includes('<')) assert.deepEqual(rubies(lineMarkup(line)), surfaces, line);
  }
});

test('the sentence around a word stops at its full stops, not at one inside quotes', () => {
  const line = '{今日|きょう}は{雨|あめ}だ。「またか！」と{声|こえ}を《{上|あ}げた》。{次|つぎ}の{日|ひ}';
  assert.equal(sentenceAt(line, 0), '{今日|きょう}は{雨|あめ}だ。');
  assert.equal(sentenceAt(line, 3), '「またか！」と{声|こえ}を{上|あ}げた。');
  assert.equal(sentenceAt(line, 5), '{次|つぎ}の{日|ひ}');
});

test('the popover: the entry in its dictionary form, or an honest "not in the book"', () => {
  const kanji = [{ char: '謝', hanviet: 'tạ', meaning: 'xin lỗi' }];
  const entry = { jp: '謝る', reading: 'あやまる', meaning: 'xin lỗi <b>', meaningEn: 'apologize' };
  const options = { word: '謝', reading: 'あやま', sentence: '{謝|あやま}っても', explain: true };
  const loading = popoverMarkup({ ...options, book: null });
  assert.match(loading, /Đang tra trong sách…/);
  const pop = popoverMarkup({ ...options, book: { entry, kanji, missing: false } });
  assert.match(pop, /lp-pop__word" id="lp-pop-word" lang="ja">謝る<[\s\S]*あやまる[\s\S]*xin lỗi &lt;b&gt;/);
  assert.match(pop, /Hán Việt: <span lang="ja">謝<\/span> Tạ</);
  assert.match(pop, /data-lp-mine-word data-word="謝る" data-reading="あやまる" data-meaning="xin lỗi &lt;b&gt;"/);
  assert.match(pop, /data-action="explain-sentence" data-jp="\{謝\|あやま\}っても"/);
  const unknown = popoverMarkup({ ...options, book: { entry: null, kanji, missing: false } });
  assert.match(unknown, /Sách không có mục riêng cho từ này\.[\s\S]*Tạ \(xin lỗi\)/);
  assert.doesNotMatch(popoverMarkup({ ...options, book: { entry: null, kanji: [], missing: true } }), /Sách không có/, 'data that did not load says nothing about the book');
  assert.doesNotMatch(popoverMarkup({ word: 'パソコン', reading: 'ぱそこん' }), /role="status"|data-action/);
});
