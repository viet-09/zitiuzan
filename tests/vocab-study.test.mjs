// v56 vocabulary drills (js/vocab-study.js): the book's headwords as drillable words, the
// book's 練習 sentences with a blank tied to their word, wrong options (same lesson, same part
// of speech, never a word glossed the same), the five drills and the typed check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  VOCAB_MODES, VOCAB_ROUND_SIZE, alternatives, blankWord, bookBlank, buildRound, buildVocabIndex, checkTyped, cleanForm, clozeSources,
  coverage, dueVocabReviews, eligible, headword, isDueVocabCard, neighbours, optionText, partOfSpeech, pickPool, plain, readingOptions,
  reviewInput, sameMeaning, seededRandom, splitPhrase, stripNotation, summarizeRound, wordOverReading,
} from '../js/vocab-study.js';
import { readingsFromJson } from '../js/jp-compare.js';

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const book = read('data/book/vocabulary.json');
const vi = read('data/book/vocabulary.vietnamese.json');
const lessons = read('data/lessons.json');
const index = buildVocabIndex({ lessons, getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const readings = readingsFromJson(read('data/jp-readings.json'));
const word = (jp, lessonId = '') => index.words.find((entry) => entry.jp === jp && (!lessonId || entry.lessonId === lessonId));

test('headwords: the book’s notation goes, partial readings are rebuilt around the word’s own kana', () => {
  assert.deepEqual(alternatives('無料／ただ'), ['無料', 'ただ']);
  assert.deepEqual(alternatives('(マウス)ポインター / (マウス)カーソル'), ['(マウス)ポインター', '(マウス)カーソル']);
  assert.deepEqual(cleanForm('無料', 'むりょう'), { jp: '無料', reading: 'むりょう', markup: '{無料|むりょう}' });
  assert.deepEqual(cleanForm('ただ', 'ただ'), { jp: 'ただ', reading: 'ただ', markup: 'ただ' });
  // The book prints only the kanji's readings.
  assert.equal(cleanForm('神に祈る', 'かみ いの').reading, 'かみにいのる');
  assert.equal(cleanForm('落ち込む', 'お こ').markup, '{落|お}ち{込|こ}む');
  assert.equal(cleanForm('データが消える', 'き').reading, 'データがきえる');
  // Notes inside the headword: (N), (=…), (⇔…) with their kanji's readings, 〈俗語〉.
  assert.equal(cleanForm('振り込み(N)', 'ふりこみ').jp, '振り込み');
  assert.equal(cleanForm('紙を破る（＝破く）', 'かみ を やぶる（＝ やぶく）').reading, 'かみをやぶる');
  assert.equal(cleanForm('軽い（⇔重い）罪', 'かる おも つみ').reading, 'かるいつみ');
  assert.equal(cleanForm('キレる〈俗語〉', 'キレる〈ぞくご〉').jp, 'キレる');
  assert.deepEqual(stripNotation('軽い（＝簡単な）気持ち', 'かる かんたん きも'), { jp: '軽い気持ち', reading: 'かる きも' });
  // Not words to drill: sentences, numbers, a bare affix, a reading that leaves out the word's kana.
  for (const [jp, reading] of [['「おじゃまします。」', ''], ['徒歩5分', 'とほごふん'], ['〜ごと', ''], ['これ以外に方法はない。', 'これいがいにほうほうはない'], ['豊かな', 'ゆたな']]) {
    assert.equal(cleanForm(jp, reading), null, jp);
  }
  // A reading split into more parts than the word has kanji runs is not trusted.
  assert.equal(cleanForm('会議ミーティングの準備をする', 'かいぎ じゅんび を する'), null);
  // A word printed with its example after a space, or two phrases side by side: the first.
  assert.deepEqual(headword('ふり 寝たふりをする', 'ね'), { jp: 'ふり', reading: 'ふり' });
  assert.deepEqual(headword('当てはめる 自分に当てはめて考える', 'あてはめる じぶんにあてはめてかんがえる'), { jp: '当てはめる', reading: 'あてはめる' });
  assert.deepEqual(headword('大変な目にあう 危険な目にあう', 'たいへんな め に あう きけんな め に あう'), { jp: '大変な目にあう', reading: 'たいへんな め に あう' });
  assert.deepEqual(headword('アドレスを 入力する', 'あどれすを にゅうりょくする'), { jp: 'アドレスを 入力する', reading: 'あどれすを にゅうりょくする' });
  assert.deepEqual(wordOverReading('思わず\nおも', 'いた おも さけ'), { jp: '思わず', reading: 'おも' });
});

test('phrases "Nを V" ask for their last word; が and に only after a kanji or katakana', () => {
  assert.deepEqual(splitPhrase('{子|こ}どもを{甘|あま}やかす'), { head: '{子|こ}どもを', tail: '{甘|あま}やかす' });
  assert.deepEqual(splitPhrase('{秘密|ひみつ}がもれる'), { head: '{秘密|ひみつ}が', tail: 'もれる' });
  assert.equal(splitPhrase('あこがれる'), null, 'が inside a word');
  assert.equal(splitPhrase('うそをつく'), null, 'a two-kana tail is no word alone');
  assert.equal(splitPhrase('{安全性|あんぜんせい}をも{確|たし}かめる'), null, 'a tail that opens with a particle');
  assert.equal(word('子どもを甘やかす').phrase.tail, '{甘|あま}やかす');
});

test('a rough part of speech keeps wrong options of one kind', () => {
  assert.equal(partOfSpeech('処分する'), 'suru');
  assert.equal(partOfSpeech('無関心(な)'), 'na-adj');
  assert.equal(partOfSpeech('やかましい'), 'i-adj');
  assert.equal(partOfSpeech('怒鳴る', 'yell'), 'verb');
  assert.equal(partOfSpeech('一人住まい'), 'noun');
  assert.equal(partOfSpeech('賃貸アパート', 'a rental apartment'), 'noun');
  assert.equal(word('会議が長引く').pos, 'verb', 'a phrase takes its last word’s kind');
});

test('the book’s 練習 with a blank: brackets, inline options, an opening instruction; paraphrase questions are left out', () => {
  assert.equal(optionText('a. 建て'), '建て');
  assert.equal(optionText('1 暮らした'), '暮らした');
  assert.deepEqual(bookBlank({ prompt: '②明日から2日間、東京へ(a. 転勤 b. 出張)します。', options: ['a. 転勤', 'b. 出張'], answerIndex: 1 }),
    { before: '明日から2日間、東京へ', after: 'します。', options: ['転勤', '出張'], correctIndex: 1 });
  assert.equal(bookBlank({ prompt: '問題1 ( )に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。1 私は将来( )になるのが夢です。', options: ['人物', '学者', '作者', '人間'], answerIndex: 1 }).before, '私は将来');
  assert.equal(bookBlank({ prompt: 'もう着られなくなったスーツを捨てた。', options: ['処分した', '分別した'], answerIndex: 0 }), null);
  assert.equal(bookBlank({ prompt: '（　）と（　）', options: ['a', 'b'], answerIndex: 0 }), null);
  // Tied to the word the answer prints, inflected or not.
  const blank = index.blanks.find((entry) => entry.lessonId === 'v2d3' && entry.options.includes('組んで'));
  assert.equal(blank.word.jp, 'スケジュールを組む');
  assert.equal(blank.exact, false);
  const exact = index.blanks.find((entry) => entry.lessonId === 'v5d4' && entry.options.includes('地元'));
  assert.equal(exact.word.jp, '地元');
  assert.ok(index.blanks.every((entry) => entry.word.key && entry.options[entry.correctIndex]));
  // A kanji the answer opens with is no match for a word that only starts with it (見事 ≠ 見る).
  assert.ok(!index.blanks.some((entry) => entry.options[entry.correctIndex] === '見事だった' && /見る$/.test(entry.word.jp)));
});

test('the index covers the book: most words drillable, each with its recall card', () => {
  const count = coverage(index);
  assert.equal(count.words, 1478); // v59: an OCR artefact ("command") left v8d4
  assert.ok(count.clean >= 1250, `clean ${count.clean}`);
  assert.ok(count.withCard >= 1400, `cards ${count.withCard}`);
  assert.ok(count.type >= 1150 && count.meaning >= 1200 && count.reading >= 450 && count.cloze >= 220 && count.blanks >= 220, JSON.stringify(count));
  for (const entry of index.words.filter((candidate) => candidate.jp)) {
    assert.ok(!/[\s。、「」]/u.test(entry.jp), entry.jp);
    if (entry.reading) assert.match(entry.reading, /^[\u3041-\u3096\u30A1-\u30FAー]+$/u, entry.jp);
    assert.equal(plain(entry.markup), entry.jp);
  }
  // Every recall key belongs to the vocabulary book, so answers land on the card the lesson shows.
  assert.ok([...index.byKey.keys()].every((key) => /^v\d+d\d+:f:word:/.test(key)));
});

test('wrong options: same lesson first, never the same word or a word glossed the same', () => {
  const target = word('家賃');
  const random = seededRandom(3);
  const others = neighbours(index, target, { count: 3, random });
  assert.equal(others.length, 3);
  assert.ok(others.every((other) => other.jp !== target.jp && !sameMeaning(other, target)));
  assert.ok(others.some((other) => other.lessonId === target.lessonId));
  assert.ok(sameMeaning({ meaning: 'tiền thuê nhà' }, { meaning: 'Tiền thuê nhà' }));
  assert.ok(!sameMeaning({ meaning: 'phí quản lý' }, { meaning: 'tiền đặt cọc' }));
  // Readings: the 漢字読み traps, never a reading the book gives the word.
  const options = readingOptions(word('管理費'), index, seededRandom(1));
  assert.ok(options.length >= 2);
  assert.ok(!options.includes('かんりひ'));
  // The word's own kana stay as they are: only the kanji's reading is changed.
  const end = readingOptions(word('終了する'), index, seededRandom(1));
  assert.ok(end.length >= 2 && end.every((option) => option.endsWith('する')), end.join(' '));
});

test('each drill builds a 10-item round; listening only with a voice', () => {
  const pool = pickPool(index, {});
  for (const mode of VOCAB_MODES) {
    const items = buildRound(index, { mode, pool: pickPool(index, { mode, voice: true }), seed: 7, voice: true });
    assert.equal(items.length, VOCAB_ROUND_SIZE, mode);
    assert.equal(new Set(items.map((item) => item.word.jp)).size, items.length, `${mode}: one item per word`);
    for (const item of items) {
      assert.ok(item.word.key, 'every item answers a recall card');
      if (item.options) {
        assert.ok(item.options.length >= 2 && item.options.length <= 4, `${mode} options`);
        assert.equal(new Set(item.options).size, item.options.length, `${mode}: options differ`);
        assert.ok(item.correctIndex >= 0 && item.options[item.correctIndex] !== undefined);
      }
    }
  }
  assert.deepEqual(buildRound(index, { mode: 'listen', pool, voice: false }), [], 'no voice, no listening');
  // The same seed builds the same round.
  const a = buildRound(index, { mode: 'meaning', pool, seed: 11 });
  const b = buildRound(index, { mode: 'meaning', pool, seed: 11 });
  assert.deepEqual(a.map((item) => [item.word.id, item.options]), b.map((item) => [item.word.id, item.options]));
  // Meaning options are the meanings of other words; reading options are hiragana.
  const meaning = buildRound(index, { mode: 'meaning', pool, seed: 2 })[0];
  assert.equal(meaning.options[meaning.correctIndex], meaning.word.meaning);
  const reading = buildRound(index, { mode: 'reading', pool: pickPool(index, { mode: 'reading' }), seed: 2 });
  assert.ok(reading.every((item) => item.options.every((option) => /^[\u3041-\u3096ー]+$/u.test(option))));
});

test('cloze: the book’s sentence keeps its options; an uninflected two-option question gets two more of its kind', () => {
  const target = word('地元');
  const sources = clozeSources(index, target);
  assert.ok(sources.some((source) => source.source === 'book'));
  const [item] = buildRound(index, { mode: 'cloze', pool: [target], seed: 1 });
  assert.equal(item.options[item.correctIndex], '地元');
  assert.ok(item.options.includes('地下'), 'the book’s own wrong option stays');
  assert.equal(item.options.length, 4);
  assert.ok(item.optionWords.filter(Boolean).every((other) => other === target || /\p{Script=Han}/u.test(other.jp)));
  // An inflected answer keeps the book's options only; every book sentence keeps all of its own.
  const items = buildRound(index, { mode: 'cloze', pool: index.words.filter((entry) => eligible(entry, 'cloze', index)), size: 400, seed: 5 });
  assert.ok(items.length >= 200);
  for (const entry of items.filter((candidate) => candidate.source === 'book')) {
    const blank = index.blanks.find((candidate) => candidate.lessonId === entry.question.lessonId && candidate.question === entry.question.index);
    assert.ok(blank.options.every((option) => entry.options.includes(option)), entry.answer);
    if (!blank.exact) assert.equal(entry.options.length, blank.options.length, entry.answer);
  }
  // A word's own example sentence with the word blanked.
  assert.deepEqual(blankWord('{人間|にんげん}は{必|かなら}ず{死|し}ぬ。', '必ず'), { before: '{人間|にんげん}は', answer: '{必|かなら}ず', after: '{死|し}ぬ。' });
  assert.equal(blankWord('{人間|にんげん}は', '間'), null, 'never cuts a ruby word');
});

test('typed answers: kana, romaji, the kanji form, other okurigana, the book’s alternatives; kanji the IME picked', () => {
  const item = (jp) => buildRound(index, { mode: 'type', pool: [word(jp)], seed: 1 })[0];
  const free = item('無料');
  for (const input of ['むりょう', 'ムリョウ', 'muryou', '無料', 'ただ']) assert.equal(checkTyped(free, input).status, 'correct', input);
  assert.equal(checkTyped(free, 'むりょ').status, 'wrong');
  assert.equal(checkTyped(free, '').status, 'empty');
  const homophone = checkTyped(free, '無量', { readings });
  assert.equal(homophone.status, 'correct');
  assert.equal(homophone.homophone, true);
  assert.equal(checkTyped(free, '無量').status, 'wrong', 'without the dictionary only the book’s kanji count');
  const buy = item('買い換える');
  assert.equal(checkTyped(buy, '買換える').status, 'correct');
  assert.equal(checkTyped(buy, 'かいかえる').status, 'correct');
  assert.equal(checkTyped(item('家賃'), 'やちん').status, 'correct');
  assert.equal(checkTyped(free, 'むりよう').status, 'near', 'a small kana written big is a near miss');
  // A phrase asks its last word; a kana word typed in kanji is asked again, not graded.
  const leak = item('秘密がもれる');
  assert.equal(leak.head, '{秘密|ひみつ}が');
  assert.equal(checkTyped(leak, 'もれる').status, 'correct');
  assert.equal(checkTyped(leak, '漏れる').status, 'kanji');
});

test('answers land on the word’s recall card: a pick counts as Hard, a typed word as Good', () => {
  const [item] = buildRound(index, { mode: 'type', pool: [word('家賃')], seed: 1 });
  const typed = reviewInput(item, { correct: true, selectedAnswer: 'やちん', now: new Date('2026-12-14T09:00:00Z') });
  assert.deepEqual({ ...typed, now: undefined }, {
    key: word('家賃').key, lessonId: 'v1d1', categoryId: 'vocabulary', prompt: '家賃', correctAnswer: word('家賃').correctAnswer,
    correct: true, grade: 'good', source: 'flashcard', selectedAnswer: 'やちん', now: undefined,
  });
  const [pick] = buildRound(index, { mode: 'meaning', pool: [word('家賃')], seed: 1 });
  assert.equal(reviewInput(pick, { correct: true }).grade, 'hard');
  assert.equal(reviewInput(pick, { correct: false }).grade, 'again');
  assert.deepEqual(summarizeRound([{ item: pick, correct: true }, { item, correct: false }]), { total: 2, correct: 1, percent: 50, missed: [item] });
});

test('the pool: a focus word and its lesson first, then due mistakes, due cards, mistakes, studied lessons', () => {
  const now = new Date(2026, 11, 14, 9, 0);
  const due = new Date(2026, 11, 14, 7, 0).toISOString();
  const later = new Date(2026, 11, 30).toISOString();
  const card = (jp, extra) => ({ key: word(jp).key, lessonId: word(jp).lessonId, categoryId: 'vocabulary', source: 'flashcard', lastReviewedAt: '2026-12-10T00:00:00Z', ...extra });
  const reviews = [
    card('敷金', { dueAt: due, lastResult: 'correct' }),
    card('礼金', { dueAt: due, lastResult: 'wrong' }),
    card('家賃', { dueAt: later, lastResult: 'wrong', lapses: 1 }),
  ];
  const pool = pickPool(index, { reviews, now, mode: 'meaning' });
  assert.deepEqual(pool.slice(0, 3).map((entry) => entry.jp), ['礼金', '敷金', '家賃']);
  const focused = pickPool(index, { reviews, now, focus: word('有料').id, mode: 'meaning' });
  assert.equal(focused[0].jp, '有料');
  assert.ok(focused.slice(1, 5).every((entry) => entry.lessonId === 'v1d1'));
  const lesson = pickPool(index, { reviews, now, lesson: 'v3d2', mode: 'type' });
  assert.ok(lesson.slice(0, 5).every((entry) => entry.lessonId === 'v3d2'));
  assert.ok(pickPool(index, { mode: 'reading' }).every((entry) => eligible(entry, 'reading', index)));
  assert.deepEqual(pickPool(index, { mode: 'listen', voice: false }), []);
});

test('due vocabulary cards: word cards of the vocabulary book due by today’s end, mistakes first', () => {
  const now = new Date(2026, 11, 14, 9, 0);
  const at = (hours) => new Date(2026, 11, 14, hours).toISOString();
  const rows = [
    { key: 'v1d1:f:word:a', categoryId: 'vocabulary', source: 'flashcard', dueAt: at(7), lastResult: 'correct' },
    { key: 'v1d1:f:word:b', categoryId: 'vocabulary', source: 'flashcard', dueAt: at(20), lastResult: 'wrong' },
    { key: 'v1d1:f:word:c', categoryId: 'vocabulary', source: 'flashcard', dueAt: new Date(2026, 11, 15, 1).toISOString() },
    { key: 'k1d1:f:word:d', categoryId: 'kanji', source: 'flashcard', dueAt: at(7) },
    { key: 'v1d1:q1', categoryId: 'vocabulary', source: 'lesson-book', dueAt: at(7) },
  ];
  assert.deepEqual(dueVocabReviews(rows, now).map((row) => row.key), ['v1d1:f:word:b', 'v1d1:f:word:a']);
  assert.equal(isDueVocabCard(rows[2], now), false);
});
