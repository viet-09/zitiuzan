import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderQuizItem, splitQuestionPassage } from '../js/quiz-items.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reading = JSON.parse(fs.readFileSync(path.join(root, 'data/book/reading.json'), 'utf8'));
const listening = JSON.parse(fs.readFileSync(path.join(root, 'data/book/listening.json'), 'utf8'));

const DIALOGUE_PROMPT = '練習 次の会話文を読んで、後の文から正しいものを選ぼう。\n夫：今日も暑いね。\n妻：うん、昨日来てた。\n夫：なんだ、3日間だけか。';

test('a dialogue stored in the prompt splits into instruction plus passage', () => {
  const { instruction, passageLines } = splitQuestionPassage(DIALOGUE_PROMPT);
  assert.equal(instruction, '練習 次の会話文を読んで、後の文から正しいものを選ぼう。');
  assert.deepEqual(passageLines, ['夫：今日も暑いね。', '妻：うん、昨日来てた。', '夫：なんだ、3日間だけか。']);
});

test('stage directions stay with the dialogue lines', () => {
  const prompt = '練習 次の会話文を読んで。\n《Aさんは新聞を見ながら話しています。》\nA：またひき逃げだって。\nB：どうして逃げるのかな。';
  const { passageLines } = splitQuestionPassage(prompt);
  assert.equal(passageLines.length, 3);
  assert.equal(passageLines[0], '《Aさんは新聞を見ながら話しています。》');
});

test('footnotes and indented continuations ride along with the dialogue', () => {
  const prompt = '練習 次の会話文を読んで。\n女：見て、すごい！\n男：落ちないよ。\n　　1/2 + 1/3 + 1/9はどうやって足す？\n（注1） てっぺん：頂上';
  const { passageLines } = splitQuestionPassage(prompt);
  assert.equal(passageLines.length, 4);
  // Footnotes in the stored data use halfwidth parentheses.
  const half = splitQuestionPassage('練習 次の会話文を読んで。\n女：見て。\n男：落ちないよ。\n(注1) てっぺん：頂上');
  assert.equal(half.passageLines.length, 3);
});

test('listening options and vocabulary blanks are never split', () => {
  const listeningPrompt = '1 {女の人|おんな ひと}は犬を死なせてしまった。\n2 {男の人|おとこ ひと}は犬が死んでしまった。\n3 {女の人|おんな ひと}は心配で元気がない。';
  assert.deepEqual(splitQuestionPassage(listeningPrompt).passageLines, []);
  const blankPrompt = '⑦ 医師にどんな ( ) なのか聞かれた。\n① 場所\n② 病気';
  assert.deepEqual(splitQuestionPassage(blankPrompt).passageLines, []);
  assert.deepEqual(splitQuestionPassage('問1 正しくないのはどれか。').passageLines, []);
});

test('rendered dialogue item keeps the full prompt for grading and tutor context', () => {
  const html = renderQuizItem(
    { prompt: DIALOGUE_PROMPT, type: 'multi', options: ['1 正', '2 誤'], answerIndices: [0], answerIndex: -1, answerSource: 'book-key' },
    { reviewKey: 'r1d2:q0', categoryId: 'reading' },
  );
  assert.match(html, /class="quiz-passage script-frame"/);
  assert.match(html, /<span class="speaker">夫<\/span>今日も暑いね。/);
  assert.match(html, /quiz-q-text[^>]*>練習 次の会話文を読んで/);
  // The stored review prompt still carries the whole dialogue, untouched.
  const marker = 'data-review-prompt="';
  const start = html.indexOf(marker) + marker.length;
  const end = html.indexOf('" data-review-options', start);
  const stored = html.slice(start, end)
    .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  assert.equal(stored, DIALOGUE_PROMPT);
  assert.match(html, /data-answer-set="0"/);
});

test('every stored dialogue prompt in reading renders as a passage above its choices', () => {
  let splitCount = 0;
  for (const [lessonId, lesson] of Object.entries(reading)) {
    (lesson.questions || []).forEach((question, index) => {
      const { passageLines } = splitQuestionPassage(question.prompt || '');
      if (!passageLines.length) return;
      splitCount += 1;
      const html = renderQuizItem(question, { reviewKey: `${lessonId}:q${index}`, categoryId: 'reading' });
      assert.match(html, /class="quiz-passage script-frame"/, `${lessonId}:q${index} should render a passage`);
      assert.ok(
        html.indexOf('quiz-passage') < html.indexOf('quiz-options'),
        `${lessonId}:q${index} passage must sit above the choices`,
      );
      // The hidden data-review-prompt attribute keeps the full prompt for
      // grading and tutor context, by design; only the visible question
      // text must be the single instruction line.
      const qText = html.match(/<div class="quiz-q-text"[^>]*>([^<]*)<\/div>/)?.[1] ?? '';
      assert.equal(qText.split('\n').filter(Boolean).length, 1, `${lessonId}:q${index} question text is one instruction line`);
    });
  }
  assert.equal(splitCount, 23);
});

test('no listening question is mistaken for a dialogue prompt', () => {
  for (const lesson of Object.values(listening)) {
    for (const question of lesson.questions || []) {
      assert.deepEqual(splitQuestionPassage(question.prompt || '').passageLines, []);
    }
  }
});
