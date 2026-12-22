import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const {
  buildItemIndex, glossLine, normalizeQuery, queryVariants, romajiToKana, searchItems, toHiragana,
} = await import('../js/search-index.js');

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('katakana folds to hiragana', () => {
  assert.equal(toHiragana('キッサテン・ガムテープ'), 'きっさてん・がむてーぷ');
  assert.equal(toHiragana(null), '');
});

test('romaji becomes kana', () => {
  const cases = {
    kissaten: 'きっさてん', shinbun: 'しんぶん', kyou: 'きょう', chotto: 'ちょっと', matcha: 'まっちゃ', 'kon\'ya': 'こんや',
    konnichiha: 'こんにちは', tsukue: 'つくえ', fujisan: 'ふじさん', jisho: 'じしょ', ryokou: 'りょこう', 'ra-men': 'らーめん',
    gakkou: 'がっこう', onna: 'おんな', denki: 'でんき', sinbun: 'しんぶん', tyotto: 'ちょっと', nyuuin: 'にゅういん',
  };
  // A final n stays unread (it may begin な…); the search tries it both ways.
  const read = ({ kana, rest }) => kana + (rest === 'n' ? 'ん' : rest);
  for (const [romaji, kana] of Object.entries(cases)) assert.equal(read(romajiToKana(romaji)), kana, romaji);
  assert.deepEqual(romajiToKana('kyou'), { kana: 'きょう', rest: '' });
  assert.deepEqual(romajiToKana('tab'), { kana: 'た', rest: 'b' });
  assert.deepEqual(romajiToKana('hon'), { kana: 'ほ', rest: 'n' });
  assert.deepEqual(romajiToKana('qa'), { kana: '', rest: 'qa' });
  assert.deepEqual(romajiToKana(''), { kana: '', rest: '' });
});

test('queries fold width, case, diacritics, katakana and punctuation', () => {
  assert.equal(normalizeQuery('  Tiết  Kiệm! '), 'tiet kiem');
  assert.equal(normalizeQuery('Tiết Kiệm', { keepMarks: true }), 'tiết kiệm');
  assert.equal(normalizeQuery('Đường'), 'duong');
  assert.equal(normalizeQuery('ＡＢＣ　ｶﾀｶﾅ'), 'abc かたかな');
  assert.equal(normalizeQuery('非〜'), '非');
  assert.equal(normalizeQuery('が'), 'が');
  assert.equal(glossLine('cấm, ngăn cấm\n★ dùng trong biển báo'), 'cấm, ngăn cấm');
  assert.equal(glossLine('★ ghi chú'), 'ghi chú');
});

test('query variants: as typed, with diacritics, and as kana for romaji', () => {
  assert.deepEqual(queryVariants(''), []);
  assert.deepEqual(queryVariants('cấm'), [{ text: 'cam', marked: 'cấm', kana: '' }]);
  assert.deepEqual(queryVariants('kissa'), [{ text: 'kissa', marked: '', kana: '' }, { text: '', marked: '', kana: 'きっさ', weight: 1 }]);
  assert.deepEqual(queryVariants('hon').map((variant) => variant.kana), ['', 'ほん', 'ほ']);
  assert.equal(queryVariants('hon')[2].weight, 0.8);
  // Japanese input is never read as romaji.
  assert.equal(queryVariants('喫茶').length, 1);
});

const lessons = {
  categories: [
    { id: 'kanji', weeks: [{ week: 1, lessons: [{ id: 'k1d1', day: 1, title: '表示' }] }] },
    { id: 'vocabulary', weeks: [{ week: 1, lessons: [{ id: 'v1d1', day: 1, title: '引っ越し' }, { id: 'v1d2', day: 2, title: 'x' }] }] },
    { id: 'grammar', weeks: [{ week: 1, lessons: [{ id: 'g1d1', day: 1, title: '文法' }, { id: 'g1d9', day: 9, title: 'not loaded' }] }] },
    { id: 'reading', weeks: [{ week: 1, lessons: [{ id: 'r1d1', day: 1, title: 'r' }] }] },
  ],
};
const content = {
  k1d1: { kanji: [{ char: '禁', on: 'キン', kun: '', words: [{ jp: '禁止', reading: 'きんし', en: 'prohibition' }, { jp: '禁煙', reading: 'きんえん', en: 'no smoking' }] }, { char: '' }] },
  v1d1: { sections: [{ words: [{ jp: '段ボール箱', reading: 'だんボールばこ', en: 'a cardboard box' }, { jp: '' }] }, { words: [{ jp: '（卵・牛乳などの）パック', reading: '（たまご・ぎゅうにゅうなどの）パック', en: 'an egg carton' }] }] },
  v1d2: { sections: [{ words: [{ jp: '禁煙', reading: 'きんえん', en: 'no smoking' }] }] },
  g1d1: { patterns: [{ form: '{帰|かえ}れるものなら', meaningEn: 'If I could...', connection: 'Vれる [ものなら / もんなら]' }, { form: 'V<s>ます</s>がち', meaningEn: 'tend to' }] },
  r1d1: { passages: [] },
};
const vietnamese = { k1d1: ['cấm, ngăn cấm\n★ biển báo'], v1d1: ['thùng các-tông', 'bỏ qua', 'hộp đựng trứng'], g1d1: ['nếu có thể', 'hay, thường'] };
const index = buildItemIndex({
  lessons,
  getContent: (id) => content[id] || null,
  getVietnamese: (id, i) => vietnamese[id]?.[i] || '',
  getKanjiWordVietnamese: (id, i) => ({ k1d1: ['sự cấm đoán', 'cấm hút thuốc'] })[id]?.[i] || '',
  hanViet: (char) => ({ 禁: 'cấm' })[char] || '',
});

test('the index holds kanji, the words under them, vocabulary and grammar, with their place in the lesson', () => {
  assert.deepEqual(index.map((item) => [item.id, item.type, item.target]), [
    ['k1d1:kanji:0', 'kanji', { kind: 'kanji', index: 0 }],
    ['k1d1:kanji-word:0:0', 'word', { kind: 'kanji-word', index: 0, sub: 0 }],
    ['k1d1:kanji-word:0:1', 'word', { kind: 'kanji-word', index: 0, sub: 1 }],
    ['v1d1:vocab:0', 'word', { kind: 'vocab', index: 0 }],
    // The empty word still counts in the flattened order the lesson renders.
    ['v1d1:vocab:2', 'word', { kind: 'vocab', index: 2 }],
    ['v1d2:vocab:0', 'word', { kind: 'vocab', index: 0 }],
    ['g1d1:grammar:0', 'grammar', { kind: 'grammar', index: 0 }],
    ['g1d1:grammar:1', 'grammar', { kind: 'grammar', index: 1 }],
  ]);
  const kanji = index[0];
  assert.equal(kanji.meaning, 'cấm, ngăn cấm');
  assert.equal(kanji.hanviet, 'cấm');
  assert.deepEqual([kanji.week, kanji.day, kanji.lessonTitle, kanji.categoryId], [1, 1, '表示', 'kanji']);
  assert.equal(index[1].meaning, 'sự cấm đoán');
  assert.equal(index[4].meaning, 'hộp đựng trứng');
});

const ids = (query, options) => searchItems(index, query, options).map((item) => item.id);

test('finds by headword, reading, romaji, Hán Việt, Vietnamese and English meaning', () => {
  assert.equal(ids('禁')[0], 'k1d1:kanji:0');
  assert.equal(ids('きん')[0], 'k1d1:kanji:0');
  assert.equal(ids('キン')[0], 'k1d1:kanji:0');
  assert.equal(ids('kinshi')[0], 'k1d1:kanji-word:0:0');
  assert.equal(ids('cấm')[0], 'k1d1:kanji:0');
  assert.equal(ids('cam')[0], 'k1d1:kanji:0');
  assert.equal(ids('ngăn cấm')[0], 'k1d1:kanji:0');
  assert.equal(ids('thung cac tong')[0], 'v1d1:vocab:0');
  assert.equal(ids('cardboard box')[0], 'v1d1:vocab:0');
  assert.equal(ids('egg carton')[0], 'v1d1:vocab:2');
  // A parenthetical in the headword does not hide the word.
  assert.equal(ids('パック')[0], 'v1d1:vocab:2');
  assert.equal(ids('ぱっく')[0], 'v1d1:vocab:2');
  // Grammar by its form as printed or as read, by its connection, and by meaning.
  assert.equal(ids('帰れるものなら')[0], 'g1d1:grammar:0');
  assert.equal(ids('かえれるものなら')[0], 'g1d1:grammar:0');
  assert.equal(ids('もんなら')[0], 'g1d1:grammar:0');
  assert.equal(ids('nếu có thể')[0], 'g1d1:grammar:0');
  assert.equal(ids('tend to')[0], 'g1d1:grammar:1');
  // The strikethrough notation is not text.
  assert.equal(ids('vがち')[0], 'g1d1:grammar:1');
  assert.deepEqual(ids('zzzz'), []);
  assert.deepEqual(ids('   '), []);
});

test('ranking: exact before prefix before contained; the same word in two lessons shows once', () => {
  const results = searchItems(index, '禁煙');
  assert.equal(results[0].id, 'k1d1:kanji-word:0:1');
  assert.deepEqual(results[0].alsoIn, ['v1d2']);
  assert.equal(results.filter((item) => item.jp === '禁煙').length, 1);
  const kin = searchItems(index, '禁');
  assert.ok(kin[0].score > kin[1].score);
  assert.equal(ids('禁', { type: 'word' })[0], 'k1d1:kanji-word:0:0');
  assert.deepEqual(ids('禁', { type: 'grammar' }), []);
  assert.equal(searchItems(index, 'き', { limit: 1 }).length, 1);
});

test('the whole book indexes and answers common queries quickly', () => {
  const book = {};
  const vi = {};
  for (const category of ['kanji', 'vocabulary', 'grammar']) {
    Object.assign(book, read(`data/book/${category}.json`));
    Object.assign(vi, read(`data/book/${category}.vietnamese.json`));
  }
  const words = read('data/book/kanji-words.vietnamese.json');
  const hanviet = read('data/kanji-hanviet.json').readings;
  const full = buildItemIndex({
    lessons: read('data/lessons.json'),
    getContent: (id) => book[id],
    getVietnamese: (id, i) => vi[id]?.[i],
    getKanjiWordVietnamese: (id, i) => words[id]?.[i],
    hanViet: (char) => hanviet[char] || '',
  });
  assert.ok(full.length > 3000, `indexed ${full.length}`);
  assert.ok(full.every((item) => item.lessonId && item.jp && item.target));
  const started = performance.now();
  for (const query of ['喫茶店', 'kissaten', 'tiết kiệm', 'coffee', 'ものなら', 'cam']) {
    assert.ok(searchItems(full, query).length > 0, query);
  }
  assert.ok(performance.now() - started < 1500);
  assert.equal(searchItems(full, 'kissaten')[0].jp, '喫茶店');
  assert.equal(searchItems(full, '喫')[0].type, 'kanji');
  assert.match(searchItems(full, '1dk')[0]?.jp || '', /^1DK/, 'a headword in Latin letters finds itself');
});

test('a headword printed with its example or an alternative is found exactly by either form', () => {
  // The book writes some entries as "headword\nexample" or "form / other form".
  const lessons = { categories: [{ id: 'vocabulary', weeks: [{ week: 1, lessons: [{ id: 'v9d1', day: 1, title: 't' }] }] }] };
  const content = { v9d1: { sections: [{ words: [
    { jp: '学者\n言語学者', reading: 'がくしゃ\nげんごがくしゃ', en: 'scholar' },
    { jp: '学者会議', reading: 'がくしゃかいぎ', en: 'conference' },
    { jp: '同僚 / 仕事仲間', reading: 'どうりょう / しごとなかま', en: 'colleague' },
  ] }] } };
  const index = buildItemIndex({ lessons, getContent: (id) => content[id] });
  const [first] = searchItems(index, '学者');
  assert.equal(first.jp, '学者\n言語学者');
  assert.equal(first.score, 100, 'the headword itself is an exact match');
  assert.equal(searchItems(index, 'gakusha')[0].score, 92, 'and so is its reading');
  assert.equal(searchItems(index, '仕事仲間')[0].score, 100, 'an alternative after " / " is a headword too');
  assert.equal(searchItems(index, 'しごとなかま')[0].score, 92);
});
