// v60: one reading-list token per kanji run is kept as that run's reading unless the token
// spells out the kana printed next to it. Until v59 any token holding any of the headword's
// kana was distrusted, and the aligner then anchored on a な inside しなもの:
// 高価な品物 / こうか しなもの read {高価|こうかし}な{品物|もの}. Measured over every
// { jp, reading } pair in data/book (3865): this and 高～ 高い～ ⇔ 低～ are the only two that
// change, both for the better.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFuriganaMarkup } from '../js/furigana.js';

test('v60: 高価な品物 places each reading over its own kanji', () => {
  assert.equal(buildFuriganaMarkup('高価(な) 高価な品物', 'こうか こうか しなもの'), '{高価|こうか}(な) {高価|こうか}な{品物|しなもの}');
  assert.equal(buildFuriganaMarkup('高価な品物', 'こうか しなもの'), '{高価|こうか}な{品物|しなもの}');
  assert.equal(buildFuriganaMarkup('高～ 高い～ ⇔ 低～', 'こう たか てい'), '{高|こう}～ {高|たか}い～ ⇔ {低|てい}～');
});

test('v60: a token that spells out the kana beside its kanji is still left to the aligner', () => {
  assert.equal(buildFuriganaMarkup('疲れが取れる', 'つかれが とれる'), '{疲|つか}れが{取|と}れる');
  assert.equal(buildFuriganaMarkup('真っ白な歯', 'まっしろ な は'), '{真|ま}っ{白|しろ}な{歯|は}');
  assert.equal(buildFuriganaMarkup('ズボンの折り目', 'ズボンの おりめ'), 'ズボンの{折|お}り{目|め}');
  assert.equal(buildFuriganaMarkup('取り次ぐ', 'とりつぐ'), '{取|と}り{次|つ}ぐ');
  // A one-kana token equal to the okurigana after it is still that kanji's reading.
  assert.equal(buildFuriganaMarkup('＊人にお土産などをあげるときの謙譲した言い方。', 'ひと みやげ けんじょう い かた'),
    '＊{人|ひと}にお{土産|みやげ}などをあげるときの{謙譲|けんじょう}した{言|い}い{方|かた}。');
  assert.equal(buildFuriganaMarkup('贈り物', 'おくもの'), '{贈|おく}り{物|もの}');
});
