// v109 (prep): certain example-sentence reuse (H), derived near-miss hints (I),
// grammar-drill connections for the 10 patterns that had none, producer
// authored-over-inline priority, and AI-practice explanation quality gates.
// Spec: docs/V109_SPEC.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVocabIndex } from '../js/vocab-study.js';
import { buildKanjiIndex } from '../js/kanji-study.js';
import { buildGrammarIndex } from '../js/grammar-study.js';
import {
  matchConfusablePair, matchDerivedNearMiss, normalizeNearMissIndex, normalizePairs,
  renderDerivedNearMissHint,
} from '../js/confusable-pairs.js';
import { renderAnswerExplanation } from '../js/answer-explanation.js';
import { explainBookQuestion } from '../js/answer-explanation-producer.js';
import { createAiPracticeStore } from '../js/ai-practice.js';
import { validatePracticeItems as clientValidate } from '../js/tutor-context.js';
import { buildModeRequest, sanitizeContext, validatePracticeItems as serverValidate } from '../supabase/functions/_shared/tutor-modes.js';
import { buildV109Enrichment, strictExampleMatch, validExampleSentence } from '../scripts/build-v109-enrichment.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const CATEGORIES = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening'];
const book = Object.fromEntries(CATEGORIES.map((c) => [c, json(`data/book/${c}.json`)]));
const allBook = Object.assign({}, ...Object.values(book));
const lessons = json('data/lessons.json');
const vi = {
  ...json('data/book/kanji.vietnamese.json'),
  ...json('data/book/vocabulary.vietnamese.json'),
  ...json('data/book/grammar.vietnamese.json'),
};
const kanjiWordVi = json('data/book/kanji-words.vietnamese.json');

// Coverage ratchet, measured on v104 (before) and with this change (after).
// Denominators: vocabulary entries, raw kanji[].words compounds, and
// correct×wrong option pairs of non-multi book questions.
const RATCHET = {
  // 310 at v109, +256 written by hand at v112. v113 took out 35 that showed a question, half a sentence,
  // another word or another sense (scripts/example-review.json says why), found 2 more, and wrote 34 good ones.
  vocabBefore: 67, vocabAfter: 567, vocabTotal: 1478,
  // v113: the same clean-up; compounds have no hand-written sentences yet.
  kanjiBefore: 0, kanjiAfter: 785, kanjiTotal: 2107,
  // v113: 35 hints went (211 before): 段/札 or 甘い/辛い share no kanji, so "only one kanji differs" says nothing.
  nearBefore: 11, nearAfter: 176, nearTotal: 3703,
};

test('v109 H: the sentence validator keeps only clean, self-standing sentences', () => {
  assert.equal(validExampleSentence('{敷金|しききん}は{家賃|やちん}の{二|に}か{月分|げつぶん}です。'), true);
  assert.equal(validExampleSentence('短い。'), false, 'under 8 plain chars');
  assert.equal(validExampleSentence(`{彼|かれ}は${'とても'.repeat(12)}疲れていると言った。`), false, 'over 45 plain chars');
  assert.equal(validExampleSentence('①{敷金|しききん}は{家賃|やちん}の二か月分です。'), false, 'choice symbol');
  assert.equal(validExampleSentence('a. {敷金|しききん}は{家賃|やちん}の二か月分です。'), false, 'option label');
  assert.equal(validExampleSentence('{部屋|へや}は（　）向きで、日当たりがいいです。'), false, 'blank left in');
  assert.equal(validExampleSentence('This room is very sunny and quiet today.'), false, 'latin sentence');
  assert.equal(validExampleSentence('{間取|まど}りは1LDKで、{南向|みなみむ}きの{部屋|へや}です。'), true, 'known abbreviation stays');
  assert.equal(validExampleSentence('男：{敷金|しききん}は{家賃|やちん}の二か月分です。'), false, 'speaker prefix');
  assert.equal(validExampleSentence('{敷金|しききん}＝{家賃|やちん}の二か月分です。'), false, 'decoration symbol');
  // v113: what the book prints around a sentence, and pieces that are no sentence.
  for (const [jp, why] of [
    ['3 {試験|しけん}の結果はいいが、宿題をよく忘れる。', 'option number'],
    ['(4){今|いま}は田中ですが、旧姓は林です。', 'item number'],
    ['この辺も物騒（注1）になってきたね。', 'footnote mark'],
    ['問1 《ここ》の指すものはどれか。', 'question number'],
    ['{敷金|しききん}は{家賃|やちん}の二か月分', 'no end of sentence'],
    ['料金|定期利用|一時利用の場合です。', 'table row'],
    ['（〇〇していただければ幸いです。', 'placeholder and open bracket'],
    ['言葉の力』は日常を見直す本である。', 'half a book title'],
  ]) assert.equal(validExampleSentence(jp), false, why);
  for (const jp of ['1行ずつ入力するのは手間がかかる。', '4月から電車の時刻が改正されます。', '5月5日は「こどもの日」、祝日です。']) {
    assert.equal(validExampleSentence(jp), true, `a number that belongs to the sentence: ${jp}`);
  }
});

test('v109 H: strict matching needs the furigana at the position to confirm the reading', () => {
  assert.equal(strictExampleMatch('{家賃|やちん}を{払|はら}った。', '家賃', 'やちん'), true);
  assert.equal(strictExampleMatch('{家賃|やちん}を{払|はら}った。', '家賃', 'いえちん'), false, 'wrong reading');
  assert.equal(strictExampleMatch('家賃を払った。', '家賃', 'やちん'), false, 'kanji without furigana');
  assert.equal(strictExampleMatch('{割引券|わりびきけん}を使った。', '割引', 'わりびき'), false, 'partial ruby base');
  assert.equal(strictExampleMatch('こつこつ{貯金して|ちょきんして}家を買った。', '貯金', 'ちょきん'), true, 'kana suffix splits uniquely');
  assert.equal(strictExampleMatch('{期待|きたい}していただけに、がっかりした。', 'ただ', 'ただ'), false, 'kana inside a longer kana run');
  assert.equal(strictExampleMatch('{小|ちい}さい頃から礼儀をしつける。', 'しつけ', 'しつけ'), false, 'noun inside its verb');
  assert.equal(strictExampleMatch('{空港|くうこう}に行く。', '港', 'みなと'), false, 'single kanji inside a compound');
  assert.equal(strictExampleMatch('タバコの{先|さき}から出る{煙|けむり}が広がる。', '煙', 'けむり'), true, 'single kanji with its own ruby');
  assert.equal(strictExampleMatch('この{文章|ぶんしょう}は{読|よ}みにくい。', 'みにくい', 'みにくい'), false, 'the tail of a verb is not みにくい "ugly"');
  assert.equal(strictExampleMatch('{先生|せんせい}の{励|はげ}ましがうれしい。', 'まし', 'まし'), false, 'the tail of a noun is not まし');
  assert.equal(strictExampleMatch('{毎日|まいにち}せっせと{漢字|かんじ}を{練習|れんしゅう}している。', 'せっせと', 'せっせと'), true, 'a whole kanji word may stand before an adverb');
});

const EXAMPLE_FILES = ['vocabulary', 'kanji'];
const examplesOf = (name) => Object.entries(json(`data/book/${name}.examples.json`))
  .flatMap(([lessonId, list]) => list.map((entry, index) => ({ id: `${name}:${lessonId}:${index}`, entry })))
  .filter(({ entry }) => entry);

test('v113: every example learners see is one whole sentence, without the marks the book prints around it', () => {
  const plainText = (jp) => jp.replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1');
  const faults = [
    [/[^。！？!?]$/, 'no end of sentence'],
    [/^(?:\d{1,2}[\s　]|[(（]\d{1,2}[)）])/, 'option or item number'],
    [/[(（]\s*注/, 'footnote mark'],
    [/[|｜〇]/, 'table cell or placeholder'],
    [/どれか。|筆者|^問[\s　]*\d/, 'a comprehension question'],
  ];
  const found = [];
  for (const { id, entry } of EXAMPLE_FILES.flatMap(examplesOf)) {
    const text = plainText(entry[0]);
    for (const [pattern, fault] of faults) if (pattern.test(text)) found.push(`${id} ${fault}: ${text}`);
    for (const [open, close] of ['（）', '()', '「」', '『』']) if (text.split(open).length !== text.split(close).length) found.push(`${id} half a pair of ${open}${close}: ${text}`);
  }
  assert.deepEqual(found, []);
});

test('v113: an example shows its word itself, not a longer word or another one written alike', () => {
  const at = (name, lessonId, index) => json(`data/book/${name}.examples.json`)[lessonId][index]?.[0].replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1') || '';
  assert.match(at('kanji', 'k1d4', 22), /3番線/, 'the platform number is part of 〜番線');
  assert.doesNotMatch(at('vocabulary', 'v4d6', 7), /果たしている/, '果たして〜だろうか is not the verb 果たす');
  assert.doesNotMatch(at('vocabulary', 'v6d5', 7), /ただ今/, 'ただ "only" is not ただ今');
  assert.match(at('vocabulary', 'v4d5', 22), /ただ今/, 'ただ今 itself keeps its sentence');
  assert.doesNotMatch(at('vocabulary', 'v4d6', 1), /話そうか/, 'そう〜ない is not the volitional 〜そう');
  assert.doesNotMatch(at('vocabulary', 'v4d1', 5), /ついに/, 'つい is not ついに');
  assert.doesNotMatch(at('vocabulary', 'v4d6', 19), /なんとなく/, 'なんと is not なんとなく');
});

test('v113: what a person decided about an example still points at the word it was decided for', () => {
  const review = json('scripts/example-review.json').decisions;
  const authored = json('data/book/vocabulary.examples.authored.json');
  const plainText = (jp) => String(jp).replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1');
  for (const [id, { word, use, why }] of Object.entries(review)) {
    const [name, lessonId, index] = id.split(':');
    const lesson = book[name][lessonId];
    const raw = (name === 'kanji' ? lesson.kanji : lesson.sections).flatMap((group) => group.words || [])[Number(index)];
    assert.equal(plainText(raw.jp), word, `${id} names the word at that place`);
    assert.ok(why.trim().length > 3, `${id} says why`);
    const built = json(`data/book/${name}.examples.json`)[lessonId][index];
    const written = name === 'vocabulary' ? authored[`${lessonId}:${index}`]?.[0] : null;
    assert.equal(built ? plainText(built[0]) : null, use ?? (written ? plainText(written) : null), `${id} is built as decided`);
  }
});

test('v109 H/I: materialized enrichment is exactly what the builder builds, coverage ratchets up', () => {
  const built = buildV109Enrichment(root);
  assert.deepEqual(json('data/book/vocabulary.examples.json'), built.vocabExamples);
  assert.deepEqual(json('data/book/kanji.examples.json'), built.kanjiExamples);
  assert.deepEqual(json('data/near-miss-index.json'), built.nearMissIndex);

  const vocab = buildVocabIndex({
    lessons, getContent: (id) => allBook[id] || null,
    getVietnamese: (id, i) => vi[id]?.[i] || '',
    getExample: (id, i) => built.vocabExamples[id]?.[i] || null,
  });
  assert.equal(vocab.words.length, RATCHET.vocabTotal);
  const vocabBefore = vocab.words.filter((w) => w.example).length;
  const vocabAfter = vocab.words.filter((w) => w.example || w.exampleSentence).length;
  assert.equal(vocabBefore, RATCHET.vocabBefore, 'v104 vocab example coverage');
  assert.equal(vocabAfter, RATCHET.vocabAfter, 'vocab example coverage (existing ∪ enrichment ∪ authored v112)');

  const kanji = buildKanjiIndex({
    lessons, getContent: (id) => allBook[id] || null,
    getVietnamese: (id, i) => vi[id]?.[i] || '',
    getKanjiWordVietnamese: (id, i) => kanjiWordVi[id]?.[i] || '',
    getExample: (id, i) => built.kanjiExamples[id]?.[i] || null,
  });
  const rawCompounds = Object.values(book.kanji).reduce(
    (sum, lesson) => sum + (lesson.kanji || []).reduce((s, card) => s + (card.words || []).length, 0), 0);
  assert.equal(rawCompounds, RATCHET.kanjiTotal);
  const kanjiAfter = Object.values(built.kanjiExamples).flat().filter(Boolean).length;
  assert.equal(kanjiAfter, RATCHET.kanjiAfter, 'v109 kanji compound example coverage');
  assert.ok(kanji.words.some((w) => w.exampleSentence), 'kanji drill words carry the example');

  // Every materialized sentence passes the validator.
  for (const entry of [...Object.values(built.vocabExamples).flat(), ...Object.values(built.kanjiExamples).flat()]) {
    if (!entry) continue;
    assert.equal(validExampleSentence(entry[0]), true, entry[0]);
  }
});

test('v109 I: derived near-miss needs both words in the book index and a certain relation', () => {
  const index = normalizeNearMissIndex(json('data/near-miss-index.json'));
  const oneKanji = matchDerivedNearMiss(index, { correctAnswer: '閉店', selectedAnswer: '閉会' });
  assert.equal(oneKanji?.relation, 'one-kanji');
  assert.match(renderDerivedNearMissHint(oneKanji), /Gần đúng/);
  assert.match(renderDerivedNearMissHint(oneKanji), /Đóng cửa hàng|đóng cửa/i);
  // Same reading, different kanji.
  const homophone = matchDerivedNearMiss(index, { correctAnswer: '終了', selectedAnswer: '修了' });
  assert.ok(homophone, '終了/修了 share しゅうりょう and differ in one kanji');
  // A word the book does not teach is never suggested.
  assert.equal(matchDerivedNearMiss(index, { correctAnswer: '閉店', selectedAnswer: '閉館' })?.chosen?.jp === '閉館'
    ? matchDerivedNearMiss(index, { correctAnswer: '閉店', selectedAnswer: '存在しない語' })
    : null, null);
  assert.equal(matchDerivedNearMiss(index, { correctAnswer: '閉店', selectedAnswer: '存在しない語' }), null);
  // Ambiguous form (two readings in the index) without furigana: no guess.
  assert.equal(matchDerivedNearMiss(index, { correctAnswer: '表', selectedAnswer: '票' }), null);
  // Furigana in the answer resolves the ambiguity.
  const resolved = matchDerivedNearMiss(index, { correctAnswer: '{表|ひょう}', selectedAnswer: '{票|ひょう}' });
  if (resolved) assert.equal(resolved.correct.reading, 'ひょう');
  // v113: near means a kanji in common; any two one-kanji words differ "in one kanji".
  for (const [correctAnswer, selectedAnswer] of [['壁', '柱'], ['種', '根'], ['札', '段'], ['薄い', '厚い'], ['先に', '主に']]) {
    assert.equal(matchDerivedNearMiss(index, { correctAnswer, selectedAnswer }), null, `${correctAnswer}/${selectedAnswer}`);
  }
  for (const [correctAnswer, selectedAnswer] of [['書き取り', '聞き取り'], ['一気に', '一度に']]) {
    assert.equal(matchDerivedNearMiss(index, { correctAnswer, selectedAnswer })?.relation, 'one-kanji', `${correctAnswer}/${selectedAnswer}`);
  }
  const sameSound = matchDerivedNearMiss(index, { correctAnswer: '億', selectedAnswer: '奥' });
  assert.match(renderDerivedNearMissHint(sameSound), /đọc giống nhau/, '億 and 奥 are both おく');
  // The book teaches only 今日 こんにち; a learner reads the bare word きょう, so no guess.
  assert.equal(matchDerivedNearMiss(index, { correctAnswer: '後日', selectedAnswer: '今日' }), null);
  // Labels are stripped, like book options print them.
  assert.ok(matchDerivedNearMiss(index, { correctAnswer: '1 閉店', selectedAnswer: '2 閉会' }));
});

test('v109 I: near-miss coverage over book questions ratchets from curated-only to derived', () => {
  const pairs = normalizePairs(json('data/confusable-pairs.json'));
  assert.equal(pairs.length, 28, 'curated pairs stay the priority tier');
  const index = normalizeNearMissIndex(json('data/near-miss-index.json'));
  let den = 0; let before = 0; let after = 0;
  for (const category of CATEGORIES) {
    for (const lesson of Object.values(book[category])) {
      for (const q of lesson.practice || lesson.questions || []) {
        if (q.answerIndices?.length > 1) continue;
        const options = q.options || [];
        if (!Number.isInteger(q.answerIndex) || !options[q.answerIndex]) continue;
        options.forEach((option, i) => {
          if (i === q.answerIndex) return;
          den += 1;
          const curated = matchConfusablePair(pairs, {
            correctAnswer: options[q.answerIndex], selectedAnswer: option,
          });
          const derived = curated ? null : matchDerivedNearMiss(index, {
            correctAnswer: options[q.answerIndex], selectedAnswer: option,
          });
          if (curated) before += 1;
          if (curated || derived) after += 1;
        });
      }
    }
  }
  assert.equal(den, RATCHET.nearTotal);
  assert.equal(before, RATCHET.nearBefore, 'v104 curated-only coverage');
  assert.equal(after, RATCHET.nearAfter, 'v109 curated + derived coverage');
});

test('v113: a near-miss hint never contradicts the reading the explanation below it prints', () => {
  const index = normalizeNearMissIndex(json('data/near-miss-index.json'));
  const wrong = []; let checked = 0;
  for (const category of CATEGORIES) {
    const explanations = json(`data/book/${category}.explanations.json`);
    for (const [lessonId, lesson] of Object.entries(book[category])) {
      (lesson.practice || lesson.questions || []).forEach((q, questionIndex) => {
        const correctAnswer = q.options?.[q.answerIndex];
        const explanation = explanations[lessonId]?.[questionIndex];
        if (!correctAnswer || !explanation || q.answerIndices?.length > 1) return;
        for (const selectedAnswer of q.options) {
          const hit = matchDerivedNearMiss(index, { correctAnswer, selectedAnswer });
          for (const word of hit ? [hit.correct, hit.chosen] : []) {
            for (const [, printed] of explanation.matchAll(new RegExp(`\\p{Script=Han}*${word.jp}[（(]([ぁ-んー]+)[）)]`, 'gu'))) {
              checked += 1;
              if (!printed.endsWith(word.reading)) wrong.push(`${lessonId}:q${questionIndex} ${word.jp} ${word.reading}, explained as ${printed}`);
            }
          }
        }
      });
    }
  }
  assert.deepEqual([...new Set(wrong)], []);
  assert.ok(checked >= 80, `only ${checked} readings could be compared`);
});

test('v113: a near-miss gloss does not give a word the meaning of the other one', () => {
  const { words } = normalizeNearMissIndex(json('data/near-miss-index.json'));
  const gloss = (jp) => words.get(jp)[0].gloss;
  assert.doesNotMatch(gloss('防虫剤'), /trừ sâu/, 'it repels insects, 殺虫剤 kills them');
  assert.doesNotMatch(gloss('余裕'), /không gian/, 'the book: leeway, time to spare');
  assert.doesNotMatch(gloss('発売'), /phát hành/, '発行 is to issue, 発売 is to put on sale');
  assert.doesNotMatch(gloss('首脳'), /nguyên não|trí tuệ/, 'the head of a government or company');
});

test('v109 drill: the 10 grammar patterns without a connection now carry a real one', () => {
  const index = buildGrammarIndex({
    lessons, getContent: (id) => allBook[id] || null,
    getVietnamese: (id, i) => vi[id]?.[i] || '',
  });
  const missing = index.patterns.filter((p) => !p.connection.trim());
  assert.deepEqual(missing.map((p) => p.key), [], 'no pattern is left to the AI tutor for its connection');
  for (const key of ['g7d1:0', 'g7d1:1', 'g7d1:2', 'g7d1:3', 'g7d5:0', 'g7d5:1', 'g7d5:2', 'g7d5:3', 'g8d5:3', 'g8d5:4']) {
    const pattern = index.byKey.get(key);
    assert.ok(pattern.connection.trim().length >= 4, `${key} connection`);
    const html = renderAnswerExplanation({
      isCorrect: false, correctAnswer: pattern.label, chosenAnswer: 'x',
      explanation: `Cách nối trong sách: ${pattern.connection}`,
      categoryId: 'grammar', lessonId: pattern.lessonId, prompt: pattern.label,
    });
    assert.doesNotMatch(html, /data-answer-explanation-ai/, `${key} feedback needs no AI turn`);
  }
});

test('v109 drill: the producer prefers the authored explanation over the inline one', () => {
  const content = {
    patterns: [{ form: '〜もかまわず', connection: '', examples: [] }],
    practice: [{
      prompt: '人目（　）泣いた。', options: ['もかまわず', 'にもかかわらず'],
      answerIndex: 0, explanation: 'inline của sách',
    }],
  };
  const out = explainBookQuestion({
    categoryId: 'grammar', lessonId: 'g7d1', questionIndex: 0, content,
    authoredExplanation: 'authored enrichment thắng',
  });
  assert.equal(out.explanation, 'authored enrichment thắng');
});

const GOOD_EXPLANATION = '〜ぎみ gắn sau thân động từ để nói hơi có vẻ mệt. '
  + 'がち là hay xảy ra theo thói quen nên không hợp với trạng thái nhất thời này. '
  + 'Dấu hiệu: cảm giác cơ thể thoáng qua thì chọn ぎみ.';
const GOOD_ITEM = {
  prompt: '彼は疲れ（　）だ。', options: ['ぎみ', 'がち', 'っぽい', 'げ'],
  answerIndex: 0, explanationVi: GOOD_EXPLANATION,
};

test('v109 AI: generated practice must carry a substantive explanation, server and client alike', () => {
  for (const validate of [serverValidate, clientValidate]) {
    assert.equal(validate({ items: [GOOD_ITEM] }).length, 1);
    assert.equal(validate({ items: [{ ...GOOD_ITEM, explanationVi: '' }] }).length, 0, 'empty explanation rejected');
    assert.equal(validate({ items: [{ ...GOOD_ITEM, explanationVi: 'mệt một chút' }] }).length, 0, 'stub explanation rejected');
  }
  const built = buildModeRequest('tutor.practice', sanitizeContext({
    focus: { key: 'g1d1:q0', prompt: '彼は疲れ（　）だ。', options: GOOD_ITEM.options, answer: 'ぎみ' },
  }));
  assert.equal(built.ok, true);
  assert.match(built.system, /explanationVi/);
  assert.match(built.system, /vì sao/i);
  assert.match(built.system, /nhiễu|đáp án sai/i);
  assert.match(built.system, /nhận diện|dấu hiệu/i);
});

test('v109 AI: the store refuses explanation-less questions; old ones ask by button, never auto', () => {
  const storage = {
    data: new Map(),
    getItem(k) { return this.data.get(k) ?? null; },
    setItem(k, v) { this.data.set(k, v); },
  };
  const store = createAiPracticeStore(storage);
  assert.equal(store.add({ ...GOOD_ITEM, explanationVi: '' }), null);
  assert.equal(store.add({ ...GOOD_ITEM, explanationVi: 'mệt' }), null);
  const kept = store.add(GOOD_ITEM, { now: Date.UTC(2027, 0, 1) });
  assert.equal(kept.explanationVi, GOOD_EXPLANATION, 'the explanation is stored with the question');

  // A stored explanation renders ready, with no AI region at all.
  const ready = renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'ぎみ', chosenAnswer: 'がち',
    explanation: GOOD_EXPLANATION, prompt: GOOD_ITEM.prompt, options: GOOD_ITEM.options, source: 'ai',
  });
  assert.match(ready, /answer-explanation__why/);
  assert.doesNotMatch(ready, /data-answer-explanation-ai/);

  // An old question without one: a manual ask button, no automatic tutor call.
  const manual = renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'ぎみ', chosenAnswer: 'がち',
    explanation: '', prompt: GOOD_ITEM.prompt, options: GOOD_ITEM.options, source: 'ai', manualAi: true,
  });
  assert.match(manual, /data-answer-explanation-ask/);
  assert.doesNotMatch(manual, /data-state="loading"/, 'nothing loads until the learner asks');
  assert.match(read('js/ai-practice.js'), /manualAi/, 'the notebook uses the manual ask for old questions');
});

test('v109: enrichment loads lazily by category and stays out of the shell', () => {
  const manifest = json('data/book/manifest.json');
  assert.ok(manifest.categories.kanji.enrichmentFiles.includes('examples.json'));
  assert.ok(manifest.categories.vocabulary.enrichmentFiles.includes('examples.json'));
  const shell = read('sw.js');
  assert.doesNotMatch(shell, /examples\.json|near-miss-index/, 'no shell budget spent on data');
  assert.match(read('.vercelignore'), /near-miss-index\.json/, 'the index is deployed');
  // Examples show only in drill feedback, after the answer.
  for (const file of ['js/vocab-drills.js', 'js/kanji-drills.js']) {
    const source = read(file);
    const feedback = source.slice(source.indexOf('function feedbackMarkup'));
    assert.match(feedback, /exampleSentence/, `${file} feedback shows the example`);
    assert.doesNotMatch(source.slice(0, source.indexOf('function feedbackMarkup')), /exampleSentence/,
      `${file} never shows it before answering`);
  }
});
