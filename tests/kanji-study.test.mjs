// Kanji study model (js/kanji-study.js): clean words, the kanji index, look-alike pairs,
// drill rounds, reading checks, the records an answer writes, one kanji's state; and the
// look-alike data built from the stroke outlines (scripts/build-kanji-similar.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const study = await import('../js/kanji-study.js');
const { pathPoints, similarity } = await import('../scripts/build-kanji-similar.mjs');
const { recordReviewResult } = await import('../js/learning-engine.js');
const { buildNotebook } = await import('../js/mistake-notebook.js');

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const lessons = read('data/lessons.json');
const kanjiBook = read('data/book/kanji.json');
const vocabBook = read('data/book/vocabulary.json');
const content = { ...kanjiBook, ...vocabBook };
const vi = { ...read('data/book/kanji.vietnamese.json'), ...read('data/book/vocabulary.vietnamese.json') };
const wordVi = read('data/book/kanji-words.vietnamese.json');
const hanviet = read('data/kanji-hanviet.json').readings;
const similarData = read('data/kanji-similar.json');

const realIndex = () => study.buildKanjiIndex({
  lessons,
  getContent: (id) => content[id] || null,
  getVietnamese: (id, i) => vi[id]?.[i] || '',
  getKanjiWordVietnamese: (id, i) => wordVi[id]?.[i] || '',
  hanViet: (char) => hanviet[char] || '',
});
const index = realIndex();
const bookPairs = study.bookDistractorPairs(Object.entries(kanjiBook).map(([, lesson]) => lesson));
const confusables = study.findConfusables(index, { similar: similarData.similar, bookPairs });
// A book kanji nothing else links to 禁, to stand for a confusion only the learner made.
const stranger = [...index.kanji.keys()].find((char) => char !== '禁' && !(confusables.get('禁') || []).some((pair) => pair.char === char)
  && !(confusables.get(char) || []).some((pair) => pair.char === '禁'));
const mixedUp = `${stranger}止`;

test('book headwords become plain drillable words, notation and affixes taken out', () => {
  assert.deepEqual(study.cleanWord('安静(な)', 'あんせい'), { jp: '安静', reading: 'あんせい' });
  assert.deepEqual(study.cleanWord('(～に)関する', 'にかんする'), { jp: '関する', reading: 'かんする' });
  assert.deepEqual(study.cleanWord('保守的(な)', 'ほしゅてきな'), { jp: '保守的', reading: 'ほしゅてき' });
  assert.deepEqual(study.cleanWord('緑(色)', 'みどり(いろ)'), { jp: '緑', reading: 'みどり' });
  assert.deepEqual(study.cleanWord('不思議（な）', 'ふしぎ（な）'), { jp: '不思議', reading: 'ふしぎ' });
  assert.deepEqual(study.cleanWord('(口・目・本を)閉じる', 'とじる'), { jp: '閉じる', reading: 'とじる' });
  assert.deepEqual(study.cleanWord('無料／ただ', 'むりょう／ただ'), { jp: '無料', reading: 'むりょう' });
  assert.deepEqual(study.cleanWord('消しゴム', 'けしゴム'), { jp: '消しゴム', reading: 'けしゴム' });
  assert.deepEqual(study.cleanWord('{禁止|きんし}', 'きんし'), { jp: '禁止', reading: 'きんし' });
  // A bare affix, a number, a reading that lacks the word's own kana, or no kanji: not a word to drill.
  assert.equal(study.cleanWord('〜化', 'か'), null);
  assert.equal(study.cleanWord('御〜／御〜', 'ご／お'), null);
  assert.equal(study.cleanWord('1万円札', 'いちまんえんさつ'), null);
  assert.equal(study.cleanWord('〜の際', 'さい'), null);
  assert.equal(study.cleanWord('チラシ', 'チラシ'), null);
  assert.equal(study.cleanWord('禁止', 'kinshi'), null);
  assert.equal(study.cleanWord('', ''), null);
});

test('the index holds every book kanji with its readings, gloss, cards, words and lessons', () => {
  assert.equal(index.kanji.size, 683);
  assert.ok(index.words.filter((word) => word.categoryId === 'kanji').length > 1900);
  const kin = index.kanji.get('禁');
  assert.equal(kin.lessonId, 'k1d1');
  assert.equal(kin.on, 'キン');
  assert.equal(kin.hanviet, 'cấm');
  assert.match(kin.meaning, /cấm/);
  assert.match(kin.key, /^k1d1:f:kanji:/);
  // Its own lesson's words first, each once, then the words of other lessons and the vocabulary book.
  const words = kin.words.map((word) => word.jp);
  assert.deepEqual(words.slice(0, 2), ['禁止', '禁煙']);
  assert.equal(words.filter((jp) => jp === '禁煙').length, kin.words.filter((word) => word.jp === '禁煙').map((word) => word.lessonId).length);
  assert.equal(new Set(kin.words.map((word) => `${word.jp}|${word.lessonId}`)).size, kin.words.length);
  assert.equal(kin.lessons[0], 'k1d1');
  assert.ok(kin.lessons.includes('k1d7'), 'a practice question that prints the kanji counts as an appearance');
  // A kanji-book word knows its recall card, the same key the lesson's Thẻ nhớ answers.
  const kinshi = kin.words.find((word) => word.jp === '禁止');
  assert.match(kinshi.key, /^k1d1:f:word:/);
  assert.equal(kinshi.prompt, '禁止');
  assert.equal(kinshi.correctAnswer, 'きんし · prohibition');
  assert.deepEqual(kinshi.target, { kind: 'kanji-word', index: 0, sub: 0 });
  // Vocabulary words are listed (with their lesson) but have no kanji-book card.
  const vocab = index.words.find((word) => word.categoryId === 'vocabulary' && word.kanji.length);
  assert.equal(vocab.key, '');
  assert.equal(vocab.target.kind, 'vocab');
});

test('the index skips categories that are not loaded yet', () => {
  const partial = study.buildKanjiIndex({ lessons, getContent: (id) => (id.startsWith('k') ? kanjiBook[id] : null) });
  assert.equal(partial.kanji.size, 683);
  assert.ok(partial.words.every((word) => word.categoryId === 'kanji'));
  const empty = study.buildKanjiIndex({ lessons, getContent: () => null });
  assert.equal(empty.kanji.size, 0);
  assert.equal(study.buildKanjiIndex({ lessons: null, getContent: () => null }).words.length, 0);
});

test('two written forms differing in one kanji are a swap; anything else is not', () => {
  assert.deepEqual(study.oneKanjiSwap('精算所', '清算所'), ['精', '清']);
  assert.deepEqual(study.oneKanjiSwap('{精算|せいさん}', '清算'), ['精', '清']);
  assert.equal(study.oneKanjiSwap('段階', '階段'), null);
  assert.equal(study.oneKanjiSwap('閉めて', '閉じて'), null);
  assert.equal(study.oneKanjiSwap('準急', '準決勝'), null);
  assert.equal(study.oneKanjiSwap('同じ', '同じ'), null);
});

test('the book’s own practice options yield look-alike pairs', () => {
  const pairs = study.bookDistractorPairs([{ practice: [{ options: ['精算所', '清算所'] }, { options: ['段階', '階段'] }, { options: ['きんし', 'ぎんし'] }] }]);
  assert.deepEqual(pairs, [['精', '清']]);
  assert.ok(bookPairs.some(([a, b]) => a === '精' && b === '清'));
  assert.deepEqual(study.bookDistractorPairs(null), []);
});

test('kanji the learner picked by mistake are read from their own answers', () => {
  const reviews = [
    { key: 'a', source: 'flashcard', prompt: '精算', selectedAnswer: '清算', lastReviewedAt: '2026-12-01T00:00:00Z' },
    { key: 'b', source: 'lesson-book', correctAnswer: '検査', selectedAnswer: '険査', lastReviewedAt: '2026-12-02T00:00:00Z' },
    { key: 'c', source: 'flashcard', prompt: '禁止', selectedAnswer: 'Chưa nhớ' },
    { key: 'd', source: 'flashcard', prompt: '禁止', selectedAnswer: 'きんじ' },
  ];
  assert.deepEqual(study.learnerConfusions(reviews).map(({ right, chosen, key }) => [right, chosen, key]), [['検', '険', 'b'], ['精', '清', 'a']]);
  assert.deepEqual(study.learnerConfusions(null), []);
});

test('confusable pairs combine shape, sound, Hán Việt, the book and the learner, strongest first', () => {
  const sei = confusables.get('精');
  assert.equal(sei[0].char, '清');
  assert.deepEqual(sei[0].reasons, ['book', 'shape', 'sound']);
  assert.ok(sei[0].score > sei[1].score);
  assert.equal(confusables.get('険')[0].char, '検');
  assert.ok(confusables.get('険')[0].reasons.includes('shape'));
  const sei2 = confusables.get('制').find((pair) => pair.char === '製');
  assert.deepEqual(sei2.reasons, ['sound', 'hanviet']);
  // Every list is sorted, capped, and above the evidence threshold.
  for (const list of confusables.values()) {
    assert.ok(list.length <= 8);
    assert.ok(list.every((pair) => pair.score >= study.MIN_CONFUSION_SCORE));
    assert.ok(list.every((pair, i) => i === 0 || list[i - 1].score >= pair.score));
  }
  // The learner's own confusion outranks everything else and is symmetric.
  const mine = study.findConfusables(index, {
    similar: similarData.similar, bookPairs,
    reviews: [{ key: 'x', source: 'flashcard', prompt: '禁止', selectedAnswer: mixedUp }],
  });
  assert.equal(mine.get('禁')[0].char, stranger);
  assert.deepEqual(mine.get('禁')[0].reasons, ['mine']);
  assert.equal(mine.get(stranger)[0].char, '禁');
  // A confusion with a kanji the book does not teach is not a pair.
  const outside = study.findConfusables(index, { reviews: [{ key: 'x', source: 'flashcard', prompt: '禁止', selectedAnswer: '鬱止' }] });
  assert.equal(outside.get('禁')?.some((pair) => pair.char === '鬱') ?? false, false);
  // Kanji outside the book never appear.
  assert.equal(study.findConfusables(index, { bookPairs: [['禁', '鬱']] }).get('禁')?.some((pair) => pair.char === '鬱') ?? false, false);
});

test('a sparse index pairs by on-reading and Hán Việt alone', () => {
  const tiny = { kanji: new Map([
    ['制', { char: '制', on: 'セイ', hanviet: 'chế' }],
    ['製', { char: '製', on: 'セイ', hanviet: 'chế' }],
    ['静', { char: '静', on: 'セイ、ジョウ', hanviet: 'tĩnh' }],
    ['山', { char: '山', on: 'サン', hanviet: 'sơn' }],
  ]) };
  const found = study.findConfusables(tiny);
  assert.deepEqual(found.get('制').map((pair) => [pair.char, pair.score]), [['製', 2.5], ['静', 1.5]]);
  assert.equal(found.has('山'), false);
});

test('look-alike data is derived from the stroke outlines and keeps the KanjiVG licence', () => {
  assert.equal(similarData.license.licence, 'CC BY-SA 3.0');
  assert.match(similarData.license.source, /KanjiVG/);
  const pairs = Object.entries(similarData.similar);
  assert.ok(pairs.length > 400);
  for (const [char, list] of pairs) {
    assert.ok(index.kanji.has(char));
    assert.ok(list.length <= 5);
    for (const [other, score] of list) {
      assert.ok(index.kanji.has(other));
      assert.ok(score >= 0.4 && score <= 1);
      assert.ok(similarData.similar[other].some(([back]) => back === char) || similarData.similar[other].length === 5, `${char}/${other} is symmetric unless the other list is full`);
    }
  }
  assert.ok(similarData.similar['積'].some(([other]) => other === '績'));
  assert.ok(fs.statSync(new URL('../data/kanji-similar.json', import.meta.url)).size < 60_000);
});

test('stroke similarity: a path parser and Dice over matched strokes', () => {
  const points = pathPoints('M10,10c0,0,5,0,10,0C30,10,40,10,50,10s10,0,20,0');
  assert.deepEqual(points[0], { x: 10, y: 10 });
  assert.deepEqual(points.at(-1), { x: 70, y: 10 });
  const line = (x1, y1, x2, y2) => Array.from({ length: 16 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / 15, y: y1 + ((y2 - y1) * i) / 15 }));
  const a = [line(0.1, 0.2, 0.9, 0.2), line(0.5, 0.1, 0.5, 0.9)];
  const b = [line(0.1, 0.2, 0.9, 0.2), line(0.2, 0.5, 0.8, 0.5)];
  assert.equal(similarity(a, a), 1);
  assert.equal(similarity(a, b), 0.5);
  assert.equal(similarity([], []), 0);
});

test('reading traps: long vowels, small っ, voicing, ゅ/ょ — never the reading itself', () => {
  assert.deepEqual(new Set(study.readingVariants('ちゅうしゃ')), new Set(['ちょうしゃ', 'ちゅしゃ', 'ちゅうじゃ']));
  assert.ok(study.readingVariants('がっこう').includes('がこう'));
  assert.ok(study.readingVariants('がっこう').includes('がっこ'));
  assert.ok(study.readingVariants('きんし').includes('ぎんし'));
  for (const reading of ['きんし', 'ちゅうしゃ', 'がっこう', 'けむり', 'あんせい']) {
    const variants = study.readingVariants(reading);
    assert.ok(!variants.includes(reading));
    assert.equal(new Set(variants).size, variants.length);
    assert.ok(variants.every((variant) => !/[ぢづ]/.test(variant) || /[ぢづ]/.test(reading)));
  }
  assert.ok(study.readingVariants('せんせい').includes('せんせ'));
  assert.deepEqual(study.readingVariants(''), []);
});

test('the seeded generator repeats itself for the same seed', () => {
  const a = study.seededRandom(42);
  const b = study.seededRandom(42);
  const c = study.seededRandom('42x');
  const first = [a(), a(), a()];
  assert.deepEqual(first, [b(), b(), b()]);
  assert.ok(first.every((value) => value >= 0 && value < 1));
  assert.notDeepEqual(first, [c(), c(), c()]);
});

const NOW = new Date('2026-12-19T09:00:00+09:00');
const kinshi = index.words.find((word) => word.jp === '禁止' && word.lessonId === 'k1d1');
const record = (word, overrides = {}) => ({
  key: word.key, lessonId: word.lessonId, categoryId: 'kanji', source: 'flashcard', prompt: word.prompt, correctAnswer: word.correctAnswer,
  attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'wrong', lastReviewedAt: '2026-12-17T09:00:00+09:00', dueAt: '2026-12-18T09:00:00+09:00', intervalDays: 0,
  ...overrides,
});

test('the pool puts the focus kanji, due mistakes, due cards and weak words first', () => {
  const anzen = index.words.find((word) => word.jp === '安静');
  const kemuri = index.words.find((word) => word.jp === '煙' && word.lessonId === 'k1d1');
  const reviews = [
    record(kinshi, { lastResult: 'correct', lapses: 0, dueAt: '2026-12-18T00:00:00Z' }),
    record(anzen),
    record(kemuri, { lastResult: 'correct', dueAt: '2027-02-01T00:00:00Z' }),
  ];
  const pool = study.pickPool(index, { reviews, progress: { k1d1: true }, now: NOW });
  assert.deepEqual(pool.slice(0, 3).map((word) => word.jp), ['安静', '禁止', '煙']);
  assert.ok(pool.every((word) => word.categoryId === 'kanji' && word.key));
  const focused = study.pickPool(index, { reviews, progress: {}, now: NOW, focus: '険', confusables });
  assert.ok(focused[0].kanji.includes('険'));
  // Nothing studied: the book's first lessons, in order.
  const fresh = study.pickPool(index, { now: NOW });
  assert.ok(fresh.length >= study.KANJI_ROUND_SIZE);
  assert.equal(fresh[0].lessonId, 'k1d1');
  assert.deepEqual(study.pickPool(null), []);
});

const pool = study.pickPool(index, { progress: Object.fromEntries(['k1d1', 'k1d2', 'k1d3', 'k2d1'].map((id) => [id, true])), now: NOW });

test('a reading round types each word once; a pick round offers four distinct readings', () => {
  const typed = study.buildRound(index, { mode: 'reading', pool, seed: 3 });
  assert.equal(typed.length, 10);
  assert.equal(new Set(typed.map((item) => item.word.jp)).size, 10);
  assert.ok(typed.every((item) => item.mode === 'reading' && item.answer === item.word.reading && !item.options));
  const picked = study.buildRound(index, { mode: 'reading-pick', pool, seed: 3 });
  assert.equal(picked.length, 10);
  for (const item of picked) {
    assert.ok(item.options.length >= 3 && item.options.length <= 4);
    assert.equal(new Set(item.options).size, item.options.length);
    assert.equal(item.options[item.correctIndex], item.answer);
    assert.equal(item.options.filter((option) => option === item.answer).length, 1);
  }
  assert.deepEqual(study.buildRound(index, { mode: 'reading-pick', pool, seed: 3 }), picked, 'same seed, same round');
});

test('a meaning round asks a word by its meaning among words of other meanings', () => {
  const round = study.buildRound(index, { mode: 'meaning', pool, seed: 5 });
  assert.equal(round.length, 10);
  for (const item of round) {
    assert.ok(item.word.meaning || item.word.meaningEn);
    assert.equal(item.options[item.correctIndex], item.word.jp);
    assert.equal(new Set(item.options).size, item.options.length);
    assert.equal(item.readings.length, item.options.length);
    const others = item.options.filter((option) => option !== item.word.jp)
      .map((option) => index.words.find((word) => word.jp === option));
    assert.ok(others.every((other) => other.meaning !== item.word.meaning));
  }
  // 標準 "Tiêu chuẩn", 基準 "tiêu chuẩn": a capital letter does not make a second meaning.
  const twins = index.words.filter((word) => word.categoryId === 'kanji' && ['標準', '基準', '追い抜く', '追い越す'].includes(word.jp));
  const meaningOf = (jp) => index.words.find((word) => word.categoryId === 'kanji' && word.jp === jp).meaning.toLowerCase();
  for (let seed = 1; seed <= 40; seed += 1) {
    for (const item of study.buildRound(index, { mode: 'meaning', pool: twins, seed })) {
      assert.equal(item.options.filter((option) => meaningOf(option) === meaningOf(item.word.jp)).length, 1, item.options.join(' '));
    }
  }
});

test('a confusable round swaps one kanji for a look-alike, never offering the word twice', () => {
  const round = study.buildRound(index, { mode: 'confusable', pool, confusables, seed: 9 });
  assert.equal(round.length, 10);
  for (const item of round) {
    assert.equal(item.options[item.correctIndex], item.word.jp);
    assert.equal(new Set(item.options).size, item.options.length);
    assert.ok(item.options.length >= 3);
    assert.ok(item.word.jp.includes(item.focus));
    for (const option of item.options) {
      if (option === item.word.jp) continue;
      const swap = study.oneKanjiSwap(item.word.jp, option);
      assert.equal(swap[0], item.focus);
      assert.ok(item.swaps.some((pair) => pair.char === swap[1]));
    }
  }
  // A word whose kanji have no look-alikes yields no item; an empty pool no round.
  assert.deepEqual(study.buildRound(index, { mode: 'confusable', pool, confusables: new Map(), seed: 1 }), []);
  assert.deepEqual(study.buildRound(index, { mode: 'reading', pool: [] }), []);
  // The learner's own confusion is the one asked.
  const mine = study.findConfusables(index, { similar: similarData.similar, bookPairs, reviews: [{ key: 'x', source: 'flashcard', prompt: '禁止', selectedAnswer: mixedUp }] });
  const item = study.buildRound(index, { mode: 'confusable', pool: [kinshi], confusables: mine, seed: 2 })[0];
  assert.ok(item.options.includes(mixedUp));
});

test('a mixed round (the session step) alternates readings with look-alikes', () => {
  const round = study.buildRound(index, { mode: 'mixed', pool, confusables, size: 6, seed: 4 });
  assert.equal(round.length, 6);
  assert.equal(round[0].mode, 'reading');
  assert.ok(round.some((item) => item.mode === 'confusable'));
});

test('a typed reading is checked the Japanese way, kanji input sent back', () => {
  assert.equal(study.checkReading('きんし', 'kinshi').status, 'correct');
  assert.equal(study.checkReading('きんし', 'キンシ').status, 'correct');
  assert.equal(study.checkReading('こうこう', 'こーこー').status, 'correct');
  assert.equal(study.checkReading('がっこう', 'がつこう').status, 'near');
  const wrong = study.checkReading('ちゅうしゃ', 'ちゅしゃ');
  assert.equal(wrong.status, 'wrong');
  assert.ok(wrong.score < 100);
  assert.deepEqual(wrong.issues, [{ expected: 'う', typed: '', kind: 'missed' }]);
  assert.equal(study.checkReading('きんし', '禁止').status, 'kanji');
  assert.equal(study.checkReading('きんし', '  ').status, 'empty');
  assert.equal(study.kanaPreview('kinshi'), 'きんし');
  assert.equal(study.kanaPreview('きんし'), '');
});

test('an answer writes the word’s own recall card: typed right is Good, picked right is Hard', () => {
  const typed = study.reviewInput({ mode: 'reading', word: kinshi }, { correct: true, selectedAnswer: 'きんし', now: NOW });
  assert.deepEqual(typed, {
    key: kinshi.key, lessonId: 'k1d1', categoryId: 'kanji', prompt: '禁止', correctAnswer: 'きんし · prohibition',
    correct: true, grade: 'good', source: 'flashcard', selectedAnswer: 'きんし', now: NOW,
  });
  assert.equal(study.reviewInput({ mode: 'confusable', word: kinshi }, { correct: true }).grade, 'hard');
  assert.equal(study.reviewInput({ mode: 'meaning', word: kinshi }, { correct: false }).grade, 'again');
  // Through the app's own scheduler: a wrong answer is due now and filed in the notebook.
  const wrong = recordReviewResult(null, study.reviewInput({ mode: 'confusable', word: kinshi }, { correct: false, selectedAnswer: '近止', now: NOW }));
  assert.equal(wrong.lastResult, 'wrong');
  assert.ok(Date.parse(wrong.dueAt) <= NOW.getTime() + 1000);
  assert.ok(wrong.fsrs.s > 0);
  const notebook = buildNotebook([wrong], undefined, NOW);
  assert.equal(notebook.length, 1);
  assert.equal(notebook[0].drill, 'card');
  assert.deepEqual(study.learnerConfusions([wrong]).map(({ right, chosen }) => [right, chosen]), [['禁', '近']]);
  const right = recordReviewResult(null, study.reviewInput({ mode: 'reading', word: kinshi }, { correct: true, now: NOW }));
  assert.ok(right.intervalDays >= 1);
});

test('a round summary counts right answers and keeps the missed items', () => {
  const items = [{ word: { jp: 'a' } }, { word: { jp: 'b' } }, { word: { jp: 'c' } }];
  assert.deepEqual(study.summarizeRound([{ item: items[0], correct: true }, { item: items[1], correct: false }, null, { item: items[2], correct: true }]),
    { total: 3, correct: 2, percent: 67, missed: [items[1]] });
  assert.deepEqual(study.summarizeRound(undefined), { total: 0, correct: 0, percent: 0, missed: [] });
});

test('one kanji’s state: its card, its words’ cards, recent mistakes and its confusions', () => {
  const kin = index.kanji.get('禁');
  const reviews = [
    { key: kin.key, source: 'flashcard', categoryId: 'kanji', lessonId: 'k1d1', attempts: 3, lapses: 0, lastResult: 'correct', lastReviewedAt: '2026-12-10T00:00:00Z', dueAt: '2026-12-30T00:00:00Z', intervalDays: 20 },
    record(kinshi, { selectedAnswer: '近止' }),
  ];
  const state = study.kanjiLearnerState('禁', index, reviews, NOW);
  assert.equal(state.card.attempts, 3);
  assert.equal(state.card.due, false);
  assert.ok(state.card.stability > 0);
  assert.ok(state.card.recall > 0 && state.card.recall <= 100);
  assert.equal(state.words.length, 1);
  assert.equal(state.mistakes[0].word.jp, '禁止');
  assert.equal(state.mistakes[0].state.selectedAnswer, '近止');
  assert.deepEqual(state.confused, ['近']);
  assert.equal(state.due, 1);
  assert.equal(state.practised, true);
  const blank = study.kanjiLearnerState('禁', index, [], NOW);
  assert.deepEqual([blank.card, blank.words, blank.mistakes, blank.practised, blank.due], [null, [], [], false, 0]);
  assert.equal(study.kanjiLearnerState('鬱', index, reviews, NOW).card, null);
});

test('due kanji word cards are found from the records alone, mistakes first', () => {
  const anzen = index.words.find((word) => word.jp === '安静');
  const cards = [
    record(kinshi, { lastResult: 'correct', dueAt: '2026-12-18T00:00:00Z' }),
    record(anzen, { dueAt: '2026-12-19T00:00:00Z' }),
    record(anzen, { key: 'k1d1:f:kanji:zz', dueAt: '2026-12-18T00:00:00Z' }),
    record(kinshi, { key: 'k1d2:f:word:later', dueAt: '2027-01-30T00:00:00Z' }),
    record(kinshi, { key: 'v1d1:f:word:vocab', categoryId: 'vocabulary' }),
    { ...record(kinshi, { key: 'k1d2:f:word:affix' }), prompt: '〜化', correctAnswer: 'か · -ization' },
  ];
  assert.deepEqual(study.dueKanjiWordReviews(cards, NOW).map((review) => review.prompt), ['安静(な)', '禁止']);
  assert.equal(study.isDueKanjiCard(cards[2], NOW), true);
  assert.deepEqual(study.dueKanjiWordReviews(null, NOW), []);
});

// v55 review: a written word the book reads two ways. The other reading is right when it
// means the same (二十歳 はたち); with another meaning (表 おもて for 表 ひょう) it is not a
// mistake to record, but the learner is told which word that reading belongs to.
test('typed readings: another book reading of the same written word is right, or pointed out', () => {
  const sameWord = (jp) => index.words.filter((word) => word.jp === jp && word.categoryId === 'kanji');
  const [age, ...ageOthers] = sameWord('二十歳');
  assert.ok(ageOthers.length);
  const ageAlts = study.otherReadings(index, age);
  const typedOther = ageOthers[0].reading;
  assert.equal(study.checkReading(age.reading, typedOther, { others: ageAlts }).status, 'correct');
  const table = sameWord('表').find((word) => word.reading === 'ひょう');
  const tableAlts = study.otherReadings(index, table);
  assert.deepEqual(tableAlts.map((alt) => [alt.reading, alt.same]), [['おもて', false]]);
  const check = study.checkReading('ひょう', 'omote', { others: tableAlts });
  assert.equal(check.status, 'other');
  assert.equal(check.other.reading, 'おもて');
  assert.match(check.other.meaning, /Mặt ngoài/);
  // Its own reading is still simply right; something else still wrong.
  assert.equal(study.checkReading('ひょう', 'ひょう', { others: tableAlts }).status, 'correct');
  assert.equal(study.checkReading('ひょう', 'ひよう', { others: tableAlts }).status, 'near');
  // A word read one way only has no others.
  assert.deepEqual(study.otherReadings(index, index.words.find((word) => word.jp === '禁止')), []);
});
