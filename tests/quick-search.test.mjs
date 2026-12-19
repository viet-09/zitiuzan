// Quick search result rendering: a book headword printed with its example on the next
// line ("学者\n言語学者") or with alternatives side by side ("同僚 / 仕事仲間") shows its
// first form as the headword and the rest on a quieter line below.
import test from 'node:test';
import assert from 'node:assert/strict';

const { splitHeadword } = await import('../js/quick-search.js');

test('a headword with its example on the next line keeps the first line as the headword', () => {
  assert.deepEqual(splitHeadword('学者\n言語学者', 'がくしゃ\nげんごがくしゃ'), { head: '学者', reading: 'がくしゃ', rest: ['言語学者'] });
});

test('alternatives side by side: the first is the headword, the others follow', () => {
  assert.deepEqual(splitHeadword('同僚 / 仕事仲間', 'どうりょう / しごとなかま'), { head: '同僚', reading: 'どうりょう', rest: ['仕事仲間'] });
  assert.deepEqual(splitHeadword('品がある/品がいい', 'ひんがある/ひんがいい'), { head: '品がある', reading: 'ひんがある', rest: ['品がいい'] });
});

test('a reading that does not line up with the forms is kept whole, on one line', () => {
  assert.deepEqual(splitHeadword('プリンターで印刷する / プリントする', 'いんさつする'), { head: 'プリンターで印刷する', reading: 'いんさつする', rest: ['プリントする'] });
  assert.deepEqual(splitHeadword('赤ちゃんを\nおんぶする\nおぶう', 'あかちゃんを おんぶする おぶう'),
    { head: '赤ちゃんを', reading: 'あかちゃんを おんぶする おぶう', rest: ['おんぶする', 'おぶう'] });
});

test('slashes inside brackets and quotes do not split, and a lone particle stays with its word', () => {
  assert.deepEqual(splitHeadword('友人を家に[招く / 招待する]', 'ゆうじんをいえに[まねく / しょうたいする]'),
    { head: '友人を家に[招く / 招待する]', reading: 'ゆうじんをいえに[まねく / しょうたいする]', rest: [] });
  assert.deepEqual(splitHeadword('「(私のことは) \n ほっといて!」', ''), { head: '「(私のことは) ほっといて!」', reading: '', rest: [] });
  assert.deepEqual(splitHeadword('おむつ\nを\nおしめ\n換える\n当てる', 'おむつを おしめ かえる あてる'),
    { head: 'おむつを', reading: 'おむつを おしめ かえる あてる', rest: ['おしめ', '換える', '当てる'] });
});

test('a plain headword is unchanged', () => {
  assert.deepEqual(splitHeadword('喫茶店', 'きっさてん'), { head: '喫茶店', reading: 'きっさてん', rest: [] });
  assert.deepEqual(splitHeadword('', ''), { head: '', reading: '', rest: [] });
});
