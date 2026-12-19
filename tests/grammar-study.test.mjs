// Grammar study model (js/grammar-study.js, js/grammar-meta.js, js/grammar-due.js): example
// sentences cleaned from the book's markup, bunsetsu-like chunks and 並べ替え puzzles over
// every example, the book's own ordering questions, blanks and their wrong options, the
// connection drill, so-sánh pairs, rounds, records, and the session's "Ngữ pháp" step.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const study = await import('../js/grammar-study.js');
const { PATTERN_META, INTERCHANGEABLE, SKIP_EXAMPLES, TAG_LABEL } = await import('../js/grammar-meta.js');
const { recordReviewResult } = await import('../js/learning-engine.js');
const { buildKnowledgeItems } = await import('../js/knowledge-items.js');
const { buildNotebook } = await import('../js/mistake-notebook.js');
const { GRAMMAR_STEP_MAX, GRAMMAR_STEP_MIN, addGrammarStep, addKanjiStep, buildStudySession } = await import('../js/study-session.js');

const read = (path) => JSON.parse(fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const lessons = read('data/lessons.json');
const book = read('data/book/grammar.json');
const vi = read('data/book/grammar.vietnamese.json');
const index = study.buildGrammarIndex({ lessons, getContent: (id) => book[id] || null, getVietnamese: (id, i) => vi[id]?.[i] || '' });
const NOW = new Date(2026, 11, 14, 9, 0);
const pattern = (key) => index.byKey.get(key);

test('the index holds every pattern of the book, each with its own recall card', () => {
  const total = Object.values(book).reduce((sum, lesson) => sum + lesson.patterns.length, 0);
  assert.equal(index.patterns.length, total);
  assert.equal(total, 196);
  // The key a drill answer writes is the one the lesson's recall card uses.
  for (const entry of index.patterns) {
    const cards = buildKnowledgeItems(entry.lessonId, 'grammar', book[entry.lessonId], (i) => vi[entry.lessonId]?.[i] || '');
    assert.ok(entry.recall, `${entry.key} has a recall card`);
    assert.ok(cards.some((card) => card.key === entry.recall.key), entry.key);
  }
  assert.equal(pattern('g1d1:1').meaningVi.startsWith('Diễn tả xu hướng'), true);
  assert.equal(pattern('g8d1:0').connector, true);
  assert.equal(pattern('g1d1:0').connector, false);
});

test('every pattern of the book has its table entry, and every surface is printed in its examples', () => {
  const keys = Object.entries(book).flatMap(([id, lesson]) => lesson.patterns.map((_, i) => `${id}:${i}`));
  assert.deepEqual(Object.keys(PATTERN_META).sort(), keys.sort());
  for (const [key, meta] of Object.entries(PATTERN_META)) {
    const examples = pattern(key).examples.map((example) => example.plain).join('\n');
    // Each surface is printed by the book: in an example, its headword or its connection notes.
    const printed = `${examples}\n${study.plain(pattern(key).form)}\n${study.plain(pattern(key).connection)}`.replace(/\s+/g, '');
    for (const core of meta.core) assert.ok(printed.includes(core), `${key}: ${core} is printed in the book`);
    if (meta.core.length) assert.ok(meta.core.some((core) => examples.includes(core)), `${key} is found in its examples`);
    for (const tag of [...meta.takes, ...(meta.not || [])]) assert.ok(TAG_LABEL[tag], `${key}: ${tag} is a known form`);
  }
  for (const group of INTERCHANGEABLE) for (const key of group) assert.ok(PATTERN_META[key], key);
  for (const entry of SKIP_EXAMPLES) assert.ok(pattern(entry.split(':').slice(0, 2).join(':')), entry);
  assert.equal(study.interchangeable('g1d4:0', 'g1d4:2'), true);
  assert.equal(study.interchangeable('g1d4:2', 'g1d4:0'), true);
  assert.equal(study.interchangeable('g5d4:1', 'g5d4:2'), false);
});

test('the source furigana slips are mended where a ruby base repeats its kana', () => {
  assert.equal(study.fixRuby('{忘れ|わす}れっぽくなる'), '{忘|わす}れっぽくなる');
  assert.equal(study.fixRuby('{疲れ|つか}ている'), '{疲|つか}れている');
  assert.equal(study.fixRuby('{確か|たし}めねば'), '{確|たし}かめねば');
  // A base whose reading covers its kana stays as it is.
  assert.equal(study.fixRuby('{思い|おもい}をして{皆さん|みなさん}'), '{思い|おもい}をして{皆さん|みなさん}');
  assert.equal(study.plain(study.fixRuby('{残業|ざんぎょう}で{疲れ|つか}れ{気味|ぎみ}だ。')), '残業で疲れ気味だ。');
});

test('an example becomes one clean sentence: paraphrase, page references and optional parts out', () => {
  const plainOf = (jp, en = '') => study.cleanExample({ jp, en });
  const a = plainOf('あの{人|ひと}はさびしげな{目|め}をしている。(=さびしそうな)', 'That person…');
  assert.equal(a.plain, 'あの人はさびしげな目をしている。');
  assert.equal(a.paraphrase, 'さびしそうな');
  assert.equal(a.en, 'That person…');
  assert.equal(a.lines, 1);
  assert.equal(plainOf('お{忙|いそが}しいところ(を)すみません。(=今忙しいのに)').plain, 'お忙しいところすみません。');
  assert.equal(plainOf('{大気中|たいきちゅう}の{上昇|じょうしょう}とともに(p.40)、{進|すす}む{一方|いっぽう}だ。').plain, '大気中の上昇とともに、進む一方だ。');
  // A sentence the print broke over two lines, and an English line inside the Japanese.
  const broken = plainOf('{英語|えいご}も{嫌|きら}いになって\nしまった。(={嫌|きら}いなために)');
  assert.equal(broken.plain, '英語も嫌いになってしまった。');
  assert.equal(broken.lines, 1);
  const english = plainOf('この{手紙|てがみ}は{間違|まちが}いだらけだ。(=いっぱい)\nThe letter is full of mistakes.');
  assert.equal(english.en, 'The letter is full of mistakes.');
  assert.equal(plainOf('「A。」\n「B。」').lines, 2);
  // Alternatives (A／B) are not one sentence.
  assert.equal(plainOf('{借金|しゃっきん}してまで／{借金|しゃっきん}までして{行|い}く。'), null);
  assert.equal(plainOf(''), null);
});

test('bunsetsu cuts at content words, after を, a topic は and particles, and keeps compounds whole', () => {
  const cut = (jp) => study.bunsetsu(jp).map((unit) => unit.plain);
  assert.deepEqual(cut('あの{人|ひと}はさびしげな{目|め}をしている。'), ['あの', '人は', 'さびしげな', '目を', 'している', '。']);
  // 見た目, 問い合わせた, 読み切った: one word each.
  assert.deepEqual(cut('{母|はは}の{料理|りょうり}は{見|み}た{目|め}はともかく'), ['母の', '料理は', '見た目は', 'ともかく']);
  assert.deepEqual(cut('{駅|えき}に{問|と}い{合|あ}わせたところ、'), ['駅に', '問い合わせた', 'ところ', '、']);
  assert.deepEqual(cut('1{日|にち}で{読|よ}み{切|き}った。'), ['1日で', '読み切った', '。']);
  // An honorific お/ご goes with its word; a formal noun opens its own unit after a verb.
  assert.deepEqual(cut('プランをお{作|つく}りします。'), ['プランを', 'お作りします', '。']);
  assert.deepEqual(cut('{休|やす}むわけにはいかない。'), ['休む', 'わけにはいかない', '。']);
  // がち and である stay with what they follow.
  assert.deepEqual(cut('{病気|びょうき}がちだった。'), ['病気がちだった', '。']);
  assert.deepEqual(cut('{学者|がくしゃ}である{反面|はんめん}'), ['学者である', '反面']);
});

test('every example of the book is tried as a 並べ替え: the ones that qualify cut cleanly into four chunks', (t) => {
  let tried = 0;
  let qualified = 0;
  for (const entry of index.patterns) {
    for (const example of entry.examples) {
      tried += 1;
      const puzzle = example.lines === 1 ? study.orderPuzzle(example.jp, entry.core, study.seededRandom(example.plain)) : null;
      if (!puzzle) continue;
      qualified += 1;
      const chunks = puzzle.chunks.map((chunk) => chunk.plain);
      assert.equal(chunks.length, 4);
      // Nothing is lost or added: prefix + chunks + suffix is the sentence, in markup too.
      assert.equal(puzzle.prefixPlain + chunks.join('') + puzzle.suffixPlain, example.plain);
      assert.equal(puzzle.prefix + puzzle.chunks.map((chunk) => chunk.markup).join('') + puzzle.suffix, study.bunsetsu(example.jp).map((unit) => unit.markup).join(''));
      assert.equal(new Set(chunks).size, 4, 'four different chunks');
      for (const chunk of chunks) {
        assert.ok(chunk.length >= 2 && chunk.length <= 10, chunk);
        assert.doesNotMatch(chunk, /[、。！？「」]/u);
        assert.doesNotMatch(chunk, /^[ぁぃぅぇぉっゃゅょ]/u);
      }
      // At most one chunk that could trade places (a particle phrase or a free word).
      assert.ok(chunks.filter((chunk) => /[はがをにでへともやか]$/u.test(chunk)).length <= 1, chunks.join('|'));
      // The pattern is inside the chunks.
      const middle = chunks.join('');
      const core = [...entry.core].sort((a, b) => b.length - a.length).find((surface) => example.plain.includes(surface));
      const at = example.plain.indexOf(core);
      assert.ok(at >= puzzle.prefixPlain.length && at < puzzle.prefixPlain.length + middle.length, `${entry.key}: ${core} is in ${middle}`);
    }
  }
  t.diagnostic(`並べ替え from examples: ${qualified} of ${tried} examples qualify`);
  assert.equal(tried, 410);
  assert.ok(qualified >= 25, `${qualified} examples qualify`);
  // A dialogue, a fragment and a three-word sentence do not.
  assert.equal(study.orderPuzzle('「A。」\n「B。」', ['A']), null);
  assert.equal(study.orderPuzzle('{彼|かれ}は{何|なに}か{言|い}いたげだった。', ['げ']), null);
  assert.equal(study.orderPuzzle('やりがいのある{仕事|しごと}', ['がい']), null);
});

test('the book’s own 並べ替え questions become puzzles with their printed order', (t) => {
  const all = Object.values(book).flatMap((lesson) => lesson.practice.filter((question) => question.type === 'order'));
  const parsed = all.map(study.bookOrderPuzzle).filter(Boolean);
  t.diagnostic(`book 並べ替え questions: ${parsed.length} of ${all.length} parsed, ${index.patterns.reduce((sum, entry) => sum + entry.bookOrders.length, 0)} tied to a pattern`);
  assert.ok(parsed.length >= 60, `${parsed.length} parsed`);
  const first = study.bookOrderPuzzle(book.g1d1.practice[5]);
  assert.equal(first.prefixPlain, '彼は両親を');
  assert.equal(first.suffixPlain, 'だ。');
  assert.deepEqual(first.chunks.map((chunk) => chunk.plain), ['亡くしてから', '悲しげで', '仕事も', '休みがち']);
  // The printed "1 休まずに 2 授業には…" line under the prompt is left out.
  assert.equal(study.bookOrderPuzzle(book.g1d2.practice[5]).suffixPlain, 'ついていけない。');
  assert.ok(pattern('g1d1:1').bookOrders.some((puzzle) => puzzle.chunks[3].plain === '休みがち'));
  assert.equal(study.bookOrderPuzzle({ type: 'order', prompt: '＿＿＿ ＿＿＿', options: ['a', 'b', 'c', 'd'], answerOrder: [0, 1, 2, 3] }), null);
  assert.equal(study.bookOrderPuzzle({ type: 'choice', prompt: 'x' }), null);
});

test('a blank covers the pattern once, on whole words, and the example as a whole stays readable', (t) => {
  const blank = study.blankSentence('{年|とし}を{取|と}ると、{忘|わす}れっぽくなる。', ['っぽい', 'っぽく']);
  assert.deepEqual({ before: study.plain(blank.before), answer: blank.answerPlain, after: study.plain(blank.after) },
    { before: '年を取ると、忘れ', answer: 'っぽく', after: 'なる。' });
  // Twice in the sentence: the second copy would give it away.
  assert.equal(study.blankSentence('{行|い}くにしろ{行|い}かないにしろ、', ['にしろ']), null);
  // A surface that would cut a ruby word is not blanked.
  assert.equal(study.blankSentence('{上手|じょうず}だ。', ['手']), null);
  const blankable = index.patterns.reduce((sum, entry) => sum + study.clozeBlanks(entry).length, 0);
  t.diagnostic(`文の文法1 blanks: ${blankable} examples`);
  assert.ok(blankable >= 350);
});

test('wrong options of a blank: never the answer twice, never a duplicate, never a pattern that fits as well', () => {
  let items = 0;
  for (const entry of index.patterns) {
    for (const seed of [1, 2, 3]) {
      const [item] = study.buildRound(index, { mode: 'cloze', pool: [entry], seed: `${entry.key}-${seed}` });
      if (!item) continue;
      items += 1;
      assert.ok(item.options.length >= 3 && item.options.length <= 4, entry.key);
      assert.equal(new Set(item.options).size, item.options.length, `${entry.key}: options are all different`);
      assert.equal(item.options[item.correctIndex], item.answer);
      assert.equal(item.optionKeys.filter((key) => key === entry.key).length, 1, 'the answer is there once');
      item.optionKeys.forEach((key, position) => {
        if (position === item.correctIndex) return;
        const other = pattern(key);
        const text = item.options[position];
        assert.ok(!entry.core.includes(text), `${entry.key}: ${text} is not a form of the answer`);
        assert.ok(!text.includes(item.answer) && !item.answer.includes(text), `${entry.key}: ${text} vs ${item.answer}`);
        assert.equal(study.interchangeable(entry, other), false, `${entry.key} / ${key}`);
        assert.equal(other.connector, entry.connector, 'connectors only meet connectors');
        // Outside the book's own lesson, a wrong option is wrong by its connection for sure.
        if (other.lessonId !== entry.lessonId && !entry.connector) assert.equal(study.connectionClash(entry, other), true, `${entry.key} / ${key}`);
      });
      // No two wrong options of one sense either.
      const wrong = item.optionKeys.filter((key) => key !== entry.key);
      for (const a of wrong) for (const b of wrong) if (a !== b) assert.equal(study.interchangeable(a, b), false);
    }
  }
  assert.ok(items > 400, `${items} blanks built`);
  // The book's lesson-mates come first: げ beside がち. っぽい and 気味 read as well in some of
  // its sentences (忘れがち / 忘れっぽい, 疲れがち / 疲れ気味), so they stay out (v56 review).
  const [gachi] = study.buildRound(index, { mode: 'cloze', pool: [pattern('g1d1:1')], seed: 4 });
  assert.ok(gachi.options.includes('げ'), gachi.options.join());
  assert.ok(!gachi.options.some((option) => ['っぽい', '気味'].includes(option)), gachi.options.join());
  // 〜てたまらない and 〜て仕方がない say the same: neither is the other's wrong option.
  for (const seed of [1, 2, 3, 4, 5]) {
    const [item] = study.buildRound(index, { mode: 'cloze', pool: [pattern('g1d4:0')], seed });
    if (item) assert.ok(!item.options.some((option) => ['仕方がない', 'しょうがない', 'かなわない', 'ならない'].includes(option)), item.options.join());
  }
});

test('connection drill: one form the book allows, three nothing allows', () => {
  let items = 0;
  for (const entry of index.patterns) {
    const item = study.connectItem(entry, study.seededRandom(entry.key), index);
    if (!entry.takes.length) {
      assert.equal(item, null, entry.key);
      continue;
    }
    if (!item) continue;
    items += 1;
    assert.equal(item.options.length, 4);
    assert.equal(new Set(item.options).size, 4);
    assert.ok(entry.takes.includes(item.options[item.correctIndex]), entry.key);
    const allowed = study.takesClosure(entry.takes);
    for (const tag of entry.not) allowed.add(tag);
    item.options.forEach((tag, position) => {
      if (position !== item.correctIndex) assert.ok(!allowed.has(tag), `${entry.key}: ${tag} is not allowed`);
    });
  }
  assert.ok(items >= 140, `${items} connection items`);
  // 〜たまま is everyday Japanese though the book prints 〜るまま: never a wrong answer.
  for (let seed = 0; seed < 20; seed += 1) {
    const item = study.connectItem(pattern('g3d1:1'), study.seededRandom(seed), index);
    assert.ok(!item.options.includes('Vta'));
  }
  // 〜ところ after Aい (お忙しいところ) is right for its twin 〜たところ too.
  for (let seed = 0; seed < 20; seed += 1) {
    const item = study.connectItem(pattern('g3d4:1'), study.seededRandom(seed), index);
    assert.ok(!item.options.some((tag, i) => i !== item.correctIndex && ['Ai', 'Nno'].includes(tag)), item.options.join());
  }
  assert.deepEqual([...study.takesClosure(['Vru', 'Vta'])].sort(), ['Ai', 'Vnai', 'Vru', 'Vta', 'Vteiru', 'nana'].sort());
  // げ after a stem is clash enough for がち, except that 自信ありげ puts げ after Vます too (v56).
  assert.equal(study.connectionClash(pattern('g1d1:1'), pattern('g1d1:0')), false);
  assert.equal(study.connectionClash(pattern('g1d1:1'), pattern('g1d5:2')), true);
  // 雨にしろ: a bare noun goes before にしろ, so にしろ is no sure wrong option in a noun's blank.
  assert.equal(study.connectionClash(pattern('g4d3:1'), pattern('g7d2:2')), false);
  assert.equal(study.connectionClash(pattern('g1d1:1'), pattern('g1d1:3')), false);
});

test('so-sánh pairs: confusable patterns and shared cores, never across connectors', () => {
  const pairs = study.comparePairs(index);
  const has = (a, b) => (pairs.get(a) || []).some((entry) => entry.key === b);
  assert.ok(has('g5d4:1', 'g5d4:2'), 'ばかりか / ばかりに');
  assert.ok(has('g3d2:0', 'g3d2:1'), 'わけだ / わけではない');
  assert.ok(has('g1d4:0', 'g1d4:1'), 'たまらない / 仕方がない');
  assert.equal((pairs.get('g1d4:0') || []).find((entry) => entry.key === 'g1d4:1').reason, 'same');
  assert.ok(has('g4d1:0', 'g4d1:2'), '上に / 上は');
  for (const [key, list] of pairs) {
    for (const entry of list) {
      assert.equal(pattern(key).connector, pattern(entry.key).connector, `${key} / ${entry.key}`);
      assert.ok(has(entry.key, key), 'pairs go both ways');
    }
  }
  // A lesson-mate comes before a pattern of another lesson that shares the word.
  assert.equal(pairs.get('g5d4:2')[0].key, 'g5d4:1');
  // だけあって is not set beside ないことはない for the こと of だけのことはある.
  assert.equal(has('g5d4:0', 'g1d5:0'), false);
});

test('order answers: right when the sentence reads the same, with the slots and ★ counted', () => {
  const [item] = study.buildRound(index, { mode: 'order', pool: [pattern('g1d1:1')], seed: 1 });
  assert.equal(item.mode, 'order');
  assert.notDeepEqual(item.shown, [0, 1, 2, 3], 'shown in an order that is not the answer');
  assert.ok(item.star >= 1 && item.star <= 3);
  assert.deepEqual(study.checkOrder(item, [0, 1, 2, 3]), { correct: true, starRight: true, slotsRight: 4, slots: [true, true, true, true] });
  const swapped = study.checkOrder(item, [1, 0, 2, 3]);
  assert.equal(swapped.correct, false);
  assert.equal(swapped.slotsRight, 2);
  // Two chunks that read the same make either order right.
  const twin = { chunks: [{ plain: 'あ' }, { plain: 'い' }, { plain: 'あ' }, { plain: 'う' }], answer: 'あいあう', star: 2 };
  assert.equal(study.checkOrder(twin, [2, 1, 0, 3]).correct, true);
});

test('rounds: reproducible, one item per pattern, every mode and the mixed session round', () => {
  const pool = study.pickPool(index, { lesson: 'g3d2' });
  for (const mode of ['cloze', 'order', 'connect']) {
    const a = study.buildRound(index, { mode, pool, seed: 7 });
    const b = study.buildRound(index, { mode, pool, seed: 7 });
    assert.deepEqual(a.map((item) => item.pattern.key), b.map((item) => item.pattern.key));
    assert.ok(a.length >= 5 && a.length <= study.GRAMMAR_ROUND_SIZE, `${mode}: ${a.length}`);
    assert.equal(new Set(a.map((item) => item.pattern.key)).size, a.length);
    assert.ok(a.every((item) => item.mode === mode));
  }
  const order = study.buildRound(index, { mode: 'order', pool, seed: 7 });
  assert.deepEqual(order.slice(0, 2).map((item) => item.ask), ['star', 'full']);
  const mixed = study.buildRound(index, { mode: 'mixed', pool: pool.slice(0, 6), size: 6, seed: 'x' });
  assert.ok(new Set(mixed.map((item) => item.mode)).size >= 2, mixed.map((item) => item.mode).join());
});

test('the pool puts the focus first, then due mistakes, due cards, mistakes, studied lessons', () => {
  const card = (key, extra) => ({ key: pattern(key).recall.key, lessonId: pattern(key).lessonId, categoryId: 'grammar', source: 'flashcard', attempts: 2, lapses: 0, lastResult: 'correct', dueAt: '2026-12-30T00:00:00Z', lastReviewedAt: '2026-12-01T00:00:00Z', ...extra });
  const reviews = [
    card('g5d1:1', { dueAt: '2026-12-13T00:00:00Z' }),
    card('g6d1:1', { dueAt: '2026-12-13T00:00:00Z', lastResult: 'wrong' }),
    card('g7d1:1', { lapses: 2 }),
  ];
  const pool = study.pickPool(index, { reviews, progress: { g2d1: true }, now: NOW });
  assert.deepEqual(pool.slice(0, 3).map((entry) => entry.key), ['g6d1:1', 'g5d1:1', 'g7d1:1']);
  assert.ok(pool.slice(3, 7).every((entry) => entry.lessonId === 'g2d1'));
  const focused = study.pickPool(index, { reviews, focus: 'g3d2:1', now: NOW });
  assert.equal(focused[0].key, 'g3d2:1');
  assert.ok(focused.slice(1, 4).some((entry) => entry.key.startsWith('g3d2')), 'its look-alikes next');
  assert.deepEqual(study.pickPool(index, { lesson: 'g4d4', now: NOW }).slice(0, 5).map((entry) => entry.lessonId), Array(5).fill('g4d4'));
  // Nothing studied: the book's first lessons.
  assert.equal(study.pickPool(index, { now: NOW })[0].lessonId, 'g1d1');
});

test('an answer writes the pattern’s recall card: picks count as Hard, a whole order as Good, a miss reaches the notebook', () => {
  const [cloze] = study.buildRound(index, { mode: 'cloze', pool: [pattern('g5d4:2')], seed: 1 });
  const wrong = recordReviewResult(null, study.reviewInput(cloze, { correct: false, selectedAnswer: 'ばかりか', now: NOW }));
  assert.equal(wrong.key, pattern('g5d4:2').recall.key);
  assert.equal(wrong.categoryId, 'grammar');
  assert.equal(wrong.source, 'flashcard');
  assert.equal(wrong.lastResult, 'wrong');
  assert.equal(wrong.selectedAnswer, 'ばかりか');
  assert.equal(buildNotebook([wrong], undefined, NOW).length, 1);
  assert.equal(study.reviewInput(cloze, { correct: true }).grade, 'hard');
  const [full] = study.buildRound(index, { mode: 'order', pool: [pattern('g1d1:1')], seed: 1 }).map((item) => ({ ...item, ask: 'full' }));
  assert.equal(study.reviewInput(full, { correct: true }).grade, 'good');
  assert.equal(study.reviewInput(full, { correct: false }).grade, 'again');
  const due = recordReviewResult(null, study.reviewInput(cloze, { correct: true, now: NOW }));
  assert.equal(study.isDueGrammarCard(due, NOW), false);
  assert.equal(study.isDueGrammarCard({ ...due, dueAt: '2026-12-14T00:00:00Z' }, NOW), true);
  assert.equal(study.isDueGrammarCard({ ...due, categoryId: 'kanji', dueAt: '2026-12-14T00:00:00Z' }, NOW), false);
  assert.deepEqual(study.summarizeRound([{ item: 1, correct: true }, { item: 2, correct: false }]), { total: 2, correct: 1, percent: 50, missed: [2] });
});

test('due grammar cards become a 3-minute "Ngữ pháp" step and leave the recall cards', () => {
  const lessonsTiny = { categories: [{ id: 'grammar', weeks: [{ week: 1, lessons: [{ id: 'g1d1', day: 1, title: '文1' }] }] }] };
  const due = new Date(2026, 11, 14, 7, 0).toISOString();
  const card = (key, extra = {}) => ({ key, lessonId: 'g1d1', categoryId: 'grammar', source: 'flashcard', prompt: key, correctAnswer: 'nghĩa',
    attempts: 2, correctAttempts: 1, lapses: 1, lastResult: 'correct', intervalDays: 2, dueAt: due, lastReviewedAt: '2026-12-12T09:00:00.000Z', ...extra });
  const reviews = [card('g1d1:f:grammar:a'), card('g1d1:f:grammar:b', { lastResult: 'wrong' }), card('g1d1:f:grammar:c'), { ...card('g1d1:f:word:z'), categoryId: 'vocabulary' }];
  const plan = buildStudySession({ lessons: lessonsTiny, reviews, now: NOW, minutes: 30 });
  const withStep = addGrammarStep(plan, { reviews, now: NOW });
  const step = withStep.steps.find((entry) => entry.kind === 'grammar');
  assert.deepEqual({ ...step, keys: undefined }, { kind: 'grammar', phase: 'grammar', title: 'Ngữ pháp', minutes: 3, keys: undefined });
  assert.deepEqual(step.keys, ['g1d1:f:grammar:b', 'g1d1:f:grammar:a', 'g1d1:f:grammar:c']);
  assert.deepEqual(withStep.steps.find((entry) => entry.kind === 'cards').items.map((item) => item.reviewKey), ['g1d1:f:word:z']);
  const kinds = withStep.steps.map((entry) => entry.kind);
  assert.ok(kinds.indexOf('grammar') > kinds.indexOf('cards') && kinds.indexOf('grammar') < kinds.indexOf('summary'));
  assert.equal(addGrammarStep(withStep, { reviews, now: NOW }), withStep);
  // Together with the kanji step, grammar comes after it.
  assert.ok(addGrammarStep(addKanjiStep(plan, { reviews, now: NOW }), { reviews, now: NOW }).steps.some((entry) => entry.kind === 'grammar'));
  // Too few due patterns: no step.
  const one = reviews.slice(0, GRAMMAR_STEP_MIN - 1);
  const small = buildStudySession({ lessons: lessonsTiny, reviews: one, now: NOW });
  assert.equal(addGrammarStep(small, { reviews: one, now: NOW }), small);
  const many = Array.from({ length: 12 }, (_, i) => card(`g1d1:f:grammar:m${i}`));
  const big = addGrammarStep(buildStudySession({ lessons: lessonsTiny, reviews: many, now: NOW }), { reviews: many, now: NOW });
  assert.equal(big.steps.find((entry) => entry.kind === 'grammar').keys.length, GRAMMAR_STEP_MAX);
  assert.equal(addGrammarStep(null, { reviews }), null);
});

test('coverage over the whole book is reported', (t) => {
  const numbers = study.coverage(index);
  t.diagnostic(JSON.stringify(numbers));
  assert.equal(numbers.patterns, 196);
  assert.ok(numbers.orderable + numbers.bookOrders >= 80);
  assert.ok(numbers.connectable >= 140);
});
