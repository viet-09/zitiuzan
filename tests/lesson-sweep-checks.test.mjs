// The checks behind scripts/lesson-sweep.mjs, and the data the first sweep corrected.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ISSUE_TYPES, audioIssues, bracketIssues, dataIssues, furiganaDataIssues, pageTextIssues, textIssues, walkStrings,
} from '../scripts/lib/lesson-sweep-checks.mjs';
import { buildReport, renderMarkdown, allLessons } from '../scripts/lesson-sweep.mjs';
import { cleanBook, stripChineseGloss } from '../scripts/strip-gloss-chinese.mjs';
import { renderFurigana } from '../js/furigana.js';

const book = (name) => JSON.parse(fs.readFileSync(new URL(`../data/book/${name}.json`, import.meta.url), 'utf8'));
const types = (issues) => issues.map((issue) => `${issue.type}:${issue.detail}`);

test('leftover markup and placeholders are caught, the book\'s own marks are not', () => {
  assert.deepEqual(types(textIssues('彼は<u>言葉づかい</u>が悪い')), ['leftover-markup:html tag']);
  assert.deepEqual(types(textIssues('{必|かなら}ず')), ['leftover-markup:{base|reading}', 'leftover-markup:stray brace', 'leftover-markup:stray |']);
  assert.deepEqual(types(textIssues('a&amp;b')), ['leftover-markup:html entity']);
  assert.deepEqual(types(textIssues('line\\nnext')), ['leftover-markup:\\n']);
  assert.deepEqual(types(textIssues('の[表]火遊び')), ['leftover-markup:[表]']);
  assert.deepEqual(textIssues('[表] 火遊びによる火災'), []);
  assert.deepEqual(types(textIssues('**bold**')), ['leftover-markup:**']);
  assert.deepEqual(types(textIssues('[object Object]')), ['placeholder-text:[object Object]']);
  assert.deepEqual(types(textIssues('score: NaN')), ['placeholder-text:NaN']);
  assert.deepEqual(types(textIssues('value undefined here')), ['placeholder-text:undefined']);
  // A printed separator, a masked phone number, Vietnamese and the na + N notation are fine.
  for (const ok of ['**********', '見られそうです**。', 'TEL：XXX-123-4567', 'vấn đề nan giải', 'Kết nối: VるnaN']) {
    assert.deepEqual(textIssues(ok), [], ok);
  }
});

test('bracket pairs must balance, but a label like 例題） or 1） opens nothing', () => {
  assert.deepEqual(types(bracketIssues('「よくいらっしゃいました。')), ['unbalanced-brackets:「1 」0']);
  assert.deepEqual(types(bracketIssues('（注')), ['unbalanced-brackets:（1 ）0']);
  assert.deepEqual(bracketIssues('例題）まち（町）\n①ひっこし（引っ越し）'), []);
  assert.deepEqual(bracketIssues('1）はい 2）いいえ'), []);
  assert.deepEqual(bracketIssues('「a」と『b』【c】'), []);
});

test('furigana that is empty or only repeats its kana is flagged in data', () => {
  assert.deepEqual(types(furiganaDataIssues('{漢字|}と{かな|かな}と{字|じ}')), ['rt-empty:漢字', 'rt-same-as-base:かな']);
  assert.deepEqual(furiganaDataIssues('{必|かなら}ず'), []);
});

test('walkStrings yields every string with its path', () => {
  assert.deepEqual([...walkStrings({ a: ['x', { b: 'y' }], c: 1 })], [['a[0]', 'x'], ['a[1].b', 'y']]);
});

test('data checks: ungradable questions, foreign glosses, garbled readings; table pipes and <s> marks pass', () => {
  const lesson = {
    passages: [{ text: '仕事内容 | 時給\nA | 1000円' }],
    patterns: [{ connection: 'V<s>ます</s>がち' }],
    sections: [{ words: [{ jp: '飛ぶ', reading: '飛ぶ', en: 'fly 飞' }] }],
    practice: [
      { prompt: 'one', options: ['a'], answerIndex: 0 },
      { prompt: 'two', options: ['a', 'b'] },
      { prompt: 'three', type: 'multi', options: ['a', 'b'], answerIndices: [] },
      { prompt: 'four', type: 'order', options: ['a', 'b'], answerOrder: [0, 1] },
      { prompt: 'five', type: 'written', options: [], answerText: '' },
    ],
  };
  const found = types(dataIssues(lesson));
  assert.ok(found.includes('few-options:q0: 1 option(s)'));
  assert.ok(found.includes('no-answer-key:q1 (choice)'));
  assert.ok(found.includes('no-answer-key:q2 (multi)'));
  assert.ok(found.includes('no-answer-key:q4 (written)'));
  assert.ok(!found.some((entry) => entry.startsWith('no-answer-key:q3')));
  assert.ok(found.includes('gloss-language:sections[0].words[0].en'));
  assert.ok(found.includes('reading-garbled:sections[0].words[0].reading'));
  assert.ok(!found.some((entry) => /stray \||html tag/.test(entry)), found.join('\n'));
});

test('page text issues are deduplicated; brackets are judged per printed unit', () => {
  const issues = pageTextIssues({ textBlocks: ['<br>', '<br>', 'ok'], unitTexts: [['div.passage-body', '「a']] });
  assert.deepEqual(types(issues), ['leftover-markup:<br>', 'unbalanced-brackets:div.passage-body: 「1 」0']);
});

test('audio keys must be listed in the lesson\'s audio manifest', () => {
  const lesson = { audioTracks: [{ src: 'cd1/02.mp3' }], introTracks: [{ src: 'cd1/01.mp3' }] };
  const valid = (key) => /^cd[12]\/\d{2}\.mp3$/.test(key);
  assert.deepEqual(audioIssues(['cd1/02.mp3', 'cd1/01.mp3'], lesson, valid), []);
  assert.deepEqual(types(audioIssues(['', 'cd1/09.mp3'], lesson, valid)), [
    'audio-missing:audio element without a track key', "audio-missing:cd1/09.mp3 not in the lesson's audioTracks/introTracks",
  ]);
});

test('the report folds an issue seen at several widths into one line and counts every type', () => {
  const issue = { type: 'element-overflow', detail: 'div 0–400px', sample: 'x' };
  const report = buildReport([{
    id: 'r1d1', category: 'reading', data: [{ type: 'rt-empty', detail: 'x' }],
    runs: [{ width: 360, theme: 'light', issues: [issue], info: {} }, { width: 360, theme: 'dark', issues: [issue], info: {} }],
  }], { lessons: 1, runs: 2, seconds: 1 });
  assert.equal(report.counts['element-overflow'], 1);
  assert.equal(report.dataCounts['rt-empty'], 1);
  assert.deepEqual(Object.keys(report.counts), Object.keys(ISSUE_TYPES));
  assert.deepEqual(report.lessons[0].issues[0].where, ['360', '360d']);
  const markdown = renderMarkdown(report);
  assert.match(markdown, /\| element-overflow \| 1 \|/);
  assert.match(markdown, /### r1d1 \(1 page, 1 data\)/);
  assert.match(markdown, /\[360,360d\] div 0–400px/);
});

test('the sweep covers every lesson in data/lessons.json', () => {
  const lessons = allLessons();
  assert.equal(lessons.length, 233);
  assert.equal(new Set(lessons.map((lesson) => lesson.id)).size, 233);
});

test('Chinese translations are cut from English glosses; Japanese or Chinese-only glosses are left for a look', () => {
  assert.equal(stripChineseGloss('registration 登记 '), 'registration');
  assert.equal(stripChineseGloss('a private seal (常用的) 图章、便章 '), 'a private seal');
  assert.equal(stripChineseGloss('fear/risk 有…的危险 , '), 'fear/risk');
  assert.equal(stripChineseGloss('eat an unpeeled apple\n苹果带皮吃   '), 'eat an unpeeled apple');
  assert.equal(stripChineseGloss('a (TV) program'), 'a (TV) program');
  assert.equal(stripChineseGloss('鸟飞  '), null);
  assert.equal(stripChineseGloss('欠けている点'), null);
  const sample = { k1: { kanji: [{ words: [{ jp: '登録', en: 'registration 登记 ' }, { jp: '夢', en: '梦' }] }] } };
  const { changed, left } = cleanBook(sample);
  assert.equal(changed.length, 1);
  assert.equal(left.length, 1);
  assert.equal(sample.k1.kanji[0].words[0].en, 'registration');
});

test('a literal <u>…</u> renders as the same underline as 《…》, and nothing else is let through', () => {
  assert.equal(renderFurigana('重い<u>{手|て}伝って</u>。'), '重い<u><ruby>手<rt>て</rt></ruby>伝って</u>。');
  assert.equal(renderFurigana('<u>a<b>b</b></u>'), '&lt;u&gt;a&lt;b&gt;b&lt;/b&gt;&lt;/u&gt;');
});

/* ---------- The data the first sweep corrected (each checked against the page scans) ---------- */

const kanji = book('kanji');
const vocabulary = book('vocabulary');
const grammar = book('grammar');
const words = (lesson) => [...(lesson.kanji || []), ...(lesson.sections || [])].flatMap((group) => group.words || []);

test('no English gloss of a word keeps the book\'s Chinese translation', () => {
  const allowed = new Set(['〈地名〉', '〈地名〉 ☞ 草 488', '☞ 永 556', '(人名)', '〈船の名前〉', '(=首になる)']);
  for (const [id, lesson] of [...Object.entries(kanji), ...Object.entries(vocabulary)]) {
    for (const word of words(lesson)) {
      if (allowed.has(word.en)) continue;
      // A printed (＝…) note is Japanese on purpose.
      assert.doesNotMatch(word.en.replace(/[(（]＝[^)）]*[)）]/gu, ''), /[\u4e00-\u9fff]/u, `${id} ${word.jp}: ${word.en}`);
    }
  }
});

test('kanji readings sit in the right field and use the book\'s separators', () => {
  const card = (id, char) => kanji[id].kanji.find((item) => item.char === char);
  assert.deepEqual([card('k7d3', '酒').on, card('k7d3', '酒').kun], ['シュ', 'さけ, さか']);
  assert.deepEqual([card('k7d3', '含').on, card('k7d3', '含').kun], ['', 'ふく-む, ふく-める']);
  assert.deepEqual([card('k6d5', '財').on, card('k6d5', '財').kun], ['ザイ, サイ', '']);
  for (const [id, lesson] of Object.entries(kanji)) {
    for (const item of lesson.kanji || []) {
      assert.doesNotMatch(item.on, /[\u3041-\u3096]|\\n/u, `${id} ${item.char} on`);
      assert.doesNotMatch(item.kun, /[\u30a1-\u30f6]|\\n/u, `${id} ${item.char} kun`);
    }
  }
  // 欠けている点 is the book's note on 欠点, not a word of its own.
  assert.ok(!words(kanji.k4d2).some((word) => word.jp === '欠けている'));
  const glosses = JSON.parse(fs.readFileSync(new URL('../data/book/kanji-words.vietnamese.json', import.meta.url), 'utf8'));
  assert.equal(glosses.k4d2.length, words(kanji.k4d2).length);
  assert.equal(words(kanji.k3d6).find((word) => word.jp === 'お越しの際').en, '(＝来たとき) when you come');
});

test('v4d1 prints each adverb\'s example sentence and its English, as the book does', () => {
  const list = words(vocabulary.v4d1);
  assert.equal(list.length, 18);
  assert.ok(list.every((word) => word.example && /[ぁ-ん]/u.test(word.example) && /^[\x20-\x7e\n]+$/u.test(word.en)));
  assert.equal(list[0].example, '(お){金|かね}{持|も}ちが{必|かなら}ずしも{幸福|こうふく}とは{限|かぎ}らない。');
  assert.equal(list[5].example, 'ついうそを{言|い}ってしまった。');
  assert.equal(list[17].jp, '確かに');
  assert.equal(list[17].en, "That guy is definitely Hayashi-san's father.");
});

test('v6d4 English sits on the printed phrase it translates', () => {
  const list = words(vocabulary.v6d4);
  const en = (jp) => list.find((word) => word.jp === jp).en;
  assert.equal(en('鳥が飛ぶ'), 'a bird flies');
  assert.equal(en('飛ぶ'), '');
  assert.equal(en('約束を破る'), 'break a promise');
  assert.equal(en('記録を破る'), 'break a record');
  assert.equal(en('紙を破る（＝破く）'), 'tear a piece of paper');
});

test('grammar notation and examples match the printed boxes', () => {
  const pattern = (id, index) => grammar[id].patterns[index];
  assert.equal(pattern('g4d5', 1).connection, 'V<s>ない</s>ざるをえない\n! しない→せざるをえない');
  assert.match(pattern('g4d5', 3).connection, /^V\/A\/na\/N普に\n! na<s>だ<\/s>であるに\nN<s>だ<\/s>に\n\} すぎない\n\[れい\] 単に…にすぎない\nあくまで\(も\)/u);
  assert.equal(pattern('g5d2', 0).connection, 'V/A/na/N普\n! na<s>だ</s>な\nN<s>だ</s>である\n} ことから');
  assert.equal(pattern('g4d2', 3).form, '次第です');
  assert.doesNotMatch(pattern('g4d2', 0).connection, /[为对适]/u);
  assert.equal(pattern('g8d5', 3).examples[0].en, 'The pain stopped as soon as I put some medicine on the wound.');
  assert.match(pattern('g8d5', 4).examples[0].jp, /^「私は外出していました。」/u);
  assert.match(pattern('g8d5', 1).examples[1].jp, /次回の日時は……/u);
  assert.match(pattern('g8d2', 3).examples[0].jp, /今度の試験/u);
  assert.match(pattern('g8d2', 0).connection, /^❶「a。」「それがb〈aと反する内容〉」/u);
  for (const [id, lesson] of Object.entries(grammar)) {
    lesson.patterns.forEach((item, index) => item.examples.forEach((example) => {
      assert.match(example.jp, /[ぁ-んァ-ン一-龯]/u, `${id} pattern ${index}: an example's Japanese is English`);
    }));
  }
});

test('grammar boxes the extraction garbled read as printed (g1d1, g4d1, g5d3, g7d1, g7d2)', () => {
  const pattern = (id, index) => grammar[id].patterns[index];
  const plain = (value) => String(value).replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
  assert.equal(plain(pattern('g1d1', 2).form), '忘れっぽい');
  assert.equal(plain(pattern('g1d1', 3).form), '疲れ気味');
  assert.match(pattern('g4d1', 0).examples[0].jp, /できる上に優しい/u);
  assert.equal(pattern('g4d1', 1).form, '上で／上の／上での／上');
  assert.equal(pattern('g4d1', 3).form, '上では／上でも／上／上は／上も');
  assert.equal(pattern('g5d3', 3).form, 'だけましだ');
  assert.ok(pattern('g5d3', 3).examples.every((example) => /だけましだ/u.test(example.jp)));
  assert.match(grammar.g5d3.practice[4].prompt, /だけましだ。$/u);
  assert.match(pattern('g7d1', 2).form, /Aい-Aくないに/u);
  assert.deepEqual([0, 1, 2].map((index) => pattern('g7d2', index).form), ['【aやらbやら】', '【aにつけ(bにつけ)】', '【aにしろ(bにしろ)】\n【aにせよ(bにせよ)】']);
  assert.match(plain(pattern('g7d2', 0).examples[0].jp), /本やらノートやら/u);
  assert.doesNotMatch(JSON.stringify(grammar), /\{和\||和ら|れれっぽい|れれ気味|上長に|上上|だけました/u);
});

test('Vietnamese explanations describe their own item (fixed misalignments)', () => {
  const read = (name) => JSON.parse(fs.readFileSync(new URL(`../data/book/${name}`, import.meta.url), 'utf8'));
  const grammarVi = read('grammar.vietnamese.json');
  const wordsVi = read('kanji-words.vietnamese.json');
  // Same count as the items they explain, none empty, no Japanese left mid-sentence in place of Vietnamese.
  for (const [id, lesson] of Object.entries(grammar)) {
    if (!lesson.patterns.length) continue; // day 7 is a practice test with no patterns
    assert.equal(grammarVi[id].length, lesson.patterns.length, id);
    assert.ok(grammarVi[id].every((text) => text.trim()), id);
  }
  assert.doesNotMatch(grammarVi.g2d5[0], /という意味を表します/u);
  assert.match(grammarVi.g4d2[1], /tùy vào N/u);
  assert.match(grammarVi.g4d4[1], /^Tuy… nhưng vẫn/u);
  assert.match(grammarVi.g8d2[0], /trái với/u);
  assert.match(grammarVi.g3d2[3], /^Không thể làm/u);
  const wordIndex = (id, jp) => kanji[id].kanji.flatMap((item) => item.words).findIndex((word) => word.jp === jp);
  assert.match(wordsVi.k6d5[wordIndex('k6d5', '月刊')], /tháng/u);
  assert.doesNotMatch(wordsVi.k6d5[wordIndex('k6d5', '月刊')], /tuần/u);
});

test('the Vietnamese gloss check finds count gaps, empty or untranslated entries and shifted runs', async () => {
  const { listProblems, hanVietScore } = await import('../scripts/check-vietnamese-glosses.mjs');
  const readings = { 禁: 'cấm', 止: 'chỉ', 安: 'an', 全: 'toàn', 注: 'chú', 意: 'ý' };
  assert.equal(hanVietScore('禁止', 'cấm, ngăn cấm', readings), 0.5);
  assert.equal(hanVietScore('すし', 'món sushi', readings), null);
  const kinds = (list) => listProblems(list, readings).map((problem) => `${problem.kind}:${problem.index}`);
  assert.deepEqual(kinds({ items: ['禁止', '安全'], glosses: ['cấm chỉ'] }), ['count:-1']);
  assert.deepEqual(kinds({ items: ['a', 'b'], glosses: ['', 'かな'] }), ['empty:0', 'untranslated:1']);
  assert.deepEqual(kinds({ items: ['a', 'b'], glosses: ['x', 'x'] }), ['repeated:1']);
  // Every explanation moved one place down: each item's syllables sit in the next entry.
  const shifted = { items: ['禁止', '安全', '注意', 'x'], glosses: ['?', 'cấm chỉ', 'an toàn', 'chú ý'] };
  assert.deepEqual(kinds(shifted), ['shifted:0', 'shifted:1', 'shifted:2']);
  assert.deepEqual(kinds({ items: ['禁止', '安全', '注意'], glosses: ['cấm chỉ', 'an toàn', 'chú ý'] }), []);
});

test('v4d3 prints each adverb with its example, as v4d1 does; readings are kana', () => {
  const list = words(vocabulary.v4d3);
  assert.equal(list.length, 27);
  assert.equal(list[0].example, '「たびたびお{電話|でんわ}してすみません。」');
  assert.equal(list[11].example, 'みかんがぎっしりつまっている。');
  assert.equal(list[19].example, 'さっさと{帰|かえ}る');
  assert.deepEqual([list[25].jp, list[26].jp], ['ひとりでに', 'いっせいに']);
  assert.equal(list[6].reading, 'それぞれ/めいめい\nひとりひとり/おのおの');
  for (const [id, lesson] of Object.entries(vocabulary)) {
    for (const word of words(lesson)) assert.doesNotMatch(word.reading, /[\u3400-\u9fff々]/u, `${id} ${word.jp}: ${word.reading}`);
  }
  assert.doesNotMatch(JSON.stringify(kanji), /<\/?small>/u);
});
