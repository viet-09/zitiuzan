import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { reviewFingerprint } from '../js/learning-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const book = (category) => JSON.parse(fs.readFileSync(path.join(root, `data/book/${category}.json`), 'utf8'));
const reading = book('reading');
const listening = book('listening');

/** Every piece of text a reading or listening lesson shows, as [where, text]. */
function textsOf(lessonId, lesson) {
  const texts = [['title', lesson.title], ['intro', lesson.intro], ['script', lesson.script]];
  (lesson.passages || []).forEach((passage, index) => texts.push([`p${index}.heading`, passage.heading], [`p${index}.text`, passage.text]));
  (lesson.questions || []).forEach((question, index) => {
    texts.push([`q${index}.prompt`, question.prompt], [`q${index}.answerText`, question.answerText]);
    (question.options || []).forEach((option, k) => texts.push([`q${index}.options[${k}]`, option]));
  });
  return texts.filter(([, text]) => typeof text === 'string').map(([where, text]) => [`${lessonId}.${where}`, text]);
}

// The book prints its 問題/練習/問N labels, (注N) note marks and 〇〇 placeholders without furigana,
// and the r5d3 article's vertical numeral 一七〇 (170 m) bare as well.
const UNREAD = /^(?:問題|練習|問[0-9０-９])|[（(]注[0-9０-９]*[）)]|〇|一七〇(?=メートル)/gmu;

test('every kanji in the reading and listening lessons carries its reading', () => {
  const bare = Object.entries({ ...reading, ...listening }).flatMap(([lessonId, lesson]) => textsOf(lessonId, lesson))
    .map(([where, text]) => [where, text.replace(/\{[^{}|]+\|[^{}]+\}/g, '').replace(UNREAD, '').match(/[\p{Script=Han}々]+/gu)])
    .filter(([, kanji]) => kanji);
  assert.deepEqual(bare, []);
});

test('readings follow the book where a dictionary reading would be wrong', () => {
  const has = (lesson, markup) => JSON.stringify(lesson).includes(markup);
  assert.ok(has(listening.l4d2, '{明日|あす}'), 'the weather forecast says あす');
  assert.ok(has(listening.l1d5, '{故郷|こきょう}'));
  assert.ok(has(reading.r2d2, '{水不足|みずぶそく}'));
  assert.ok(has(reading.r6d3, '1{匹|ぴき}'));
  assert.ok(has(reading.r6d7, '{今日|こんにち}'));
  assert.ok(has(reading.r5d7, '{震災|しんさい}(注1){後|ご}10{年|ねん}'), 'note marks stay bare inside a phrase');
});

test('the words the book underlines stay underlined in passage and question', () => {
  assert.match(reading.r3d1.passages[1].text, /《\{確認\|かくにん\}すれば》/);
  assert.match(reading.r3d1.questions[1].prompt, /①《\{確認\|かくにん\}すれば》とあるが/);
  // The passage underlines the footnote mark with the words; the question quotes only the words.
  assert.match(reading.r4d7.passages[0].text, /《[^《》]*（注4）[^《》]*》/);
  const underlined = Object.values(reading)
    .flatMap((lesson) => [...lesson.passages.map(({ text }) => text), ...lesson.questions.map(({ prompt }) => prompt)])
    .flatMap((text) => String(text).split('\n'))
    .filter((line) => /《/.test(line) && !/^《.*》$/.test(line.trim())).length;
  assert.ok(underlined >= 70, `${underlined} underlined lines`);
});

test('a review record keeps its question when furigana or underlines are added', () => {
  const before = { prompt: '確認すればとあるが、何を確認するのか。', options: ['予定', '場所'], correctIndex: 1 };
  const after = { prompt: '①《{確認|かくにん}すれば》とあるが、{何|なに}を{確認|かくにん}するのか。', options: ['{予定|よてい}', '{場所|ばしょ}'], correctIndex: 1 };
  assert.notEqual(reviewFingerprint(before), reviewFingerprint(after), 'the ① is a real change');
  assert.equal(reviewFingerprint({ ...before, prompt: `①${before.prompt}` }), reviewFingerprint(after));
  assert.notEqual(reviewFingerprint({ ...after, correctIndex: 0 }), reviewFingerprint(after));
});
