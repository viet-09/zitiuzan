// One-answer questions read as "pick one" (a radio group with round markers); only the book's
// choose-all (□) questions keep pressable, square markers. Same markup in every lesson.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { listeningBlocks, numberedChoices, readingBlocks } from '../js/book-layout.js';
import { handleQuizAction, handleQuizKeydown, quizItemKind, renderQuizItem, singleChoiceOptions } from '../js/quiz-items.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (category) => JSON.parse(fs.readFileSync(path.join(root, `data/book/${category}.json`), 'utf8'));
const reading = load('reading');
const listening = load('listening');
const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');

test('a single-answer question renders a radio group, a choose-all question toggle buttons', () => {
  const single = renderQuizItem({ prompt: '問1 正しくないのはどれか。', options: ['1 a', '2 b', '3 c', '4 d'], answerIndex: 2, answerSource: 'book-key' }, { categoryId: 'reading' });
  assert.match(single, /<div class="quiz-options is-single" role="radiogroup" aria-label="Chọn một đáp án">/);
  assert.equal((single.match(/role="radio" aria-checked="false"/g) || []).length, 4);
  // v108: the only toggle on a single-answer question is "Tôi chưa chắc".
  assert.equal((single.match(/aria-pressed/g) || []).length, 1);
  assert.match(single, /data-guess-toggle aria-pressed="false"[^>]*data-action="quiz-guess"/);

  const multi = renderQuizItem({ prompt: '練習 正しいものを選ぼう。', options: ['1 a', '2 b', '3 c'], type: 'multi', answerIndices: [0, 2], answerSource: 'book-key' }, { categoryId: 'reading' });
  assert.match(multi, /<div class="quiz-options is-multi" role="group" aria-label="Chọn tất cả đáp án đúng">/);
  assert.equal((multi.match(/aria-pressed="false"/g) || []).length, 3);
  assert.ok(!multi.includes('role="radio'));
});

test('every reading and listening question in the book uses the markers of its kind', () => {
  const rendered = [];
  for (const [lessonId, content] of Object.entries(reading)) {
    for (const block of readingBlocks(lessonId, content)) block.questions.forEach((q) => rendered.push([lessonId, q, renderQuizItem(q, { categoryId: 'reading' })]));
  }
  for (const [lessonId, content] of Object.entries(listening)) {
    for (const block of listeningBlocks(lessonId, content)) block.questions.forEach((q) => rendered.push([lessonId, q, renderQuizItem(q, { categoryId: 'listening' })]));
  }
  let single = 0;
  let multi = 0;
  for (const [lessonId, question, html] of rendered) {
    const kind = quizItemKind(question);
    if (kind === 'choice') {
      single += 1;
      assert.match(html, /role="radiogroup"/, `${lessonId} q${question._originalIndex}`);
      assert.ok(!html.includes('is-multi'), `${lessonId} q${question._originalIndex}`);
    } else if (kind === 'multi') {
      multi += 1;
      assert.match(html, /quiz-options is-multi/, `${lessonId} q${question._originalIndex}`);
      assert.ok(!html.includes('role="radio"'), `${lessonId} q${question._originalIndex}`);
    }
  }
  assert.ok(single > 150 && multi > 30, `${single} single, ${multi} choose-all`);
  // r1d2 mixes a choose-all 練習 (□ in the book) with one-answer 問 items; each keeps its own marker.
  const r1d2 = rendered.filter(([id]) => id === 'r1d2').map(([, , html]) => (html.includes('is-multi') ? 'multi' : 'single'));
  assert.deepEqual(r1d2, ['multi', 'single', 'single']);
  // r2d7 is four one-answer questions; its price question is a radio group like the others.
  const r2d7 = rendered.filter(([id]) => id === 'r2d7').map(([, , html]) => html);
  assert.equal(r2d7.length, 4);
  assert.ok(r2d7.every((html) => html.includes('role="radiogroup"')));
});

test('the price tags of r1d2 問2 are a radio group too', () => {
  const question = readingBlocks('r1d2', reading.r1d2).flatMap((block) => block.questions).find((q) => q._originalIndex === 2);
  const html = renderQuizItem(question, { categoryId: 'reading' });
  assert.match(html, /<div class="price-tag-row" role="radiogroup" aria-label="Chọn một mức giá">/);
  assert.equal((html.match(/class="price-tag"[^>]*role="radio" aria-checked="false"/g) || []).length, 4);
});

/** A tiny DOM stand-in: enough for gradeChoice and the arrow-key handler. */
function fakeQuestion(count, correct) {
  const options = [];
  const container = {
    dataset: { kind: 'choice', correctIdx: String(correct), answerSource: 'book', reviewOptions: '[]' },
    classList: { add() {}, contains: () => false },
    querySelectorAll: (selector) => (selector.includes('price-tag') ? [] : selector.includes('button[data-action]') ? options : options),
    querySelector: () => ({ hidden: true, textContent: '' }),
  };
  for (let index = 0; index < count; index += 1) {
    const attrs = { 'aria-checked': 'false' };
    options.push({
      dataset: { idx: String(index) },
      disabled: false,
      classList: { add() {} },
      textContent: `${index + 1}`,
      attrs,
      setAttribute: (name, value) => { attrs[name] = value; },
      closest: (selector) => (selector === '.quiz-question' ? container : null),
    });
  }
  return { container, options };
}

test('answering a single-answer question checks only the chosen radio', () => {
  const { options } = fakeQuestion(4, 1);
  const result = handleQuizAction('quiz-option', options[2]);
  assert.equal(result.isCorrect, false);
  assert.deepEqual(options.map((option) => option.attrs['aria-checked']), ['false', 'false', 'true', 'false']);
});

test('arrow keys move focus between the choices of a radio group, wrapping round', () => {
  const focused = [];
  const radios = [0, 1, 2].map((index) => ({ disabled: false, focus: () => focused.push(index) }));
  const group = { querySelectorAll: () => radios };
  radios.forEach((radio) => { radio.closest = (selector) => (selector === '[role="radio"]' ? radio : selector === '[role="radiogroup"]' ? group : null); });
  let prevented = 0;
  const press = (key, target) => handleQuizKeydown({ key, target, preventDefault: () => { prevented += 1; } });
  assert.equal(press('ArrowDown', radios[0]), true);
  assert.equal(press('ArrowUp', radios[0]), true);
  assert.equal(press('ArrowRight', radios[2]), true);
  assert.equal(press('Enter', radios[1]), false);
  assert.deepEqual(focused, [1, 2, 0]);
  assert.equal(prevented, 3);
  assert.equal(handleQuizKeydown({ key: 'ArrowDown', target: { closest: () => null } }), false);
});

test('singleChoiceOptions can start hidden and keep its own label', () => {
  const html = singleChoiceOptions(['a', 'b'], { hidden: true, label: 'Chọn' });
  assert.match(html, /role="radiogroup" aria-label="Chọn" hidden>/);
});

test('listening choices print the numbers the book prints', () => {
  assert.deepEqual(numberedChoices(['新館の本の売り場', '本館の本の売り場']), ['1 新館の本の売り場', '2 本館の本の売り場']);
  assert.deepEqual(numberedChoices(['1 a', '2 b']), ['1 a', '2 b'], 'already numbered');
  assert.deepEqual(numberedChoices(['1', '2', '3']), ['1', '2', '3'], 'bare numbers are the numbers');
  assert.deepEqual(numberedChoices(['①ひ＿こ', '②こ＿きょ']), ['①ひ＿こ', '②こ＿きょ']);
  // l1d2 prints the three names inside the sentence, to be circled: no numbers there.
  assert.deepEqual(numberedChoices(['{男|おとこ}の{人|ひと}', '{女|おんな}の{人|ひと}', '{森|もり}さん'], '({男|おとこ}の{人|ひと} {女|おんな}の{人|ひと} {森|もり}さん)が{教|おし}えます。'),
    ['{男|おとこ}の{人|ひと}', '{女|おんな}の{人|ひと}', '{森|もり}さん']);

  const shown = (lessonId) => listeningBlocks(lessonId, listening[lessonId]).flatMap((block) => block.questions).map((q) => q.shown.options.map(plain));
  assert.deepEqual(shown('l4d1')[0], ['1 新館の本の売り場', '2 本館の本の売り場', '3 新館の布団の売り場', '4 本館の布団の売り場']);
  assert.deepEqual(shown('l1d4')[0], ['1 取りに来なくていいです。', '2 取りに来てください。']);
  assert.deepEqual(shown('l1d2')[0], ['男の人', '女の人', '森さん']);
  // What is graded stays the stored options.
  const stored = listeningBlocks('l4d1', listening.l4d1).flatMap((block) => block.questions)[0].options.map(plain);
  assert.deepEqual(stored, ['新館の本の売り場', '本館の本の売り場', '新館の布団の売り場', '本館の布団の売り場']);
});
