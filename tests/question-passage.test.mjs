import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { listeningBlocks, passageParts, readingBlocks } from '../js/book-layout.js';
import { renderQuizItem, splitQuestionPassage } from '../js/quiz-items.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const reading = JSON.parse(fs.readFileSync(path.join(root, 'data/book/reading.json'), 'utf8'));
const listening = JSON.parse(fs.readFileSync(path.join(root, 'data/book/listening.json'), 'utf8'));

const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
/** What a reader sees of rendered markup: no tags, no furigana readings. */
const visible = (html) => html.replace(/<rt>[\s\S]*?<\/rt>/g, '').replace(/<[^>]+>/g, '');
/** Rendered markup without the data-* attributes that keep the stored question for grading. */
const withoutData = (html) => html.replace(/\sdata-[a-z-]+="[^"]*"/g, '');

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
  assert.match(html, /<span class="speaker">夫<\/span><span>今日も暑いね。<\/span>/);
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

test('no listening question is mistaken for a dialogue prompt', () => {
  for (const lesson of Object.values(listening)) {
    for (const question of lesson.questions || []) {
      assert.deepEqual(splitQuestionPassage(question.prompt || '').passageLines, []);
    }
  }
});

/* ---------- Reading: the book's printed order ---------- */

// P = passage, Q = question, by stored index; " · " separates what the page prints in turn.
// "P2+P3": passage 3 holds only footnotes, printed with the passage (or 練習 question) above it.
const READING_ORDER = {
  r1d1: 'P0 · Q0 · P1 P2+P3 · Q1 Q2', r1d2: 'P0 · Q0 · P1+P2 · Q1 Q2', r1d3: 'P0 P1 · Q0 Q1',
  r1d4: 'P0 · Q0 · P1 P2 · Q1 Q2', r1d5: 'P0 · Q0 · P1+P2 · Q1 Q2', r1d6: 'P0 · Q0+P3 · P1 P2 · Q1 Q2',
  r1d7: 'P0 P1 P2 · Q0 Q1 · P3 · Q2 Q3',
  r2d1: 'P0 · Q0 · P1 P2 P3+P4 · Q1 Q2', r2d2: 'P0 · Q0 · P1 P2+P3 · Q1 Q2', r2d3: 'P0 · Q0 · P1 · Q1 Q2',
  r2d4: 'P0 P1 · Q0 · P2 P3 · Q1 Q2', r2d5: 'P0 P1 · Q0 · P2 P3 · Q1 Q2', r2d6: 'P0 P1 · Q0 · P2 · Q1 Q2',
  r2d7: 'P0 P1 · Q0 Q1 · P2 · Q2 Q3',
  // Weeks 3 and 4 store the 練習 conversation as passage 0; it is printed inside question 0.
  r3d1: 'Q0 · P1 · Q1 Q2', r3d2: 'Q0 · P1 · Q1 Q2', r3d3: 'Q0 · P1 · Q1 Q2', r3d4: 'Q0 · P1 · Q1 Q2',
  r3d5: 'Q0 · P1 · Q1 Q2', r3d6: 'Q0 · P1 · Q1 Q2', r3d7: 'P0 P1 P2 · Q0 Q1 · P3 · Q2 Q3',
  r4d1: 'Q0 · P1 · Q1 Q2', r4d2: 'Q0 · P1 · Q1 Q2 Q3', r4d3: 'Q0 · P1 · Q1 Q2', r4d4: 'Q0 · P1 · Q1 Q2',
  r4d5: 'Q0 · P1 · Q1 Q2', r4d6: 'Q0 · P1 · Q1 Q2', r4d7: 'P0 · Q0 Q1 Q2 Q3 · P1 P2 · Q4 Q5',
  r5d1: 'P0 · Q0 · P1 · Q1 Q2', r5d2: 'P0 · Q0 · P1 · Q1 Q2', r5d3: 'P0 P1 · Q0 · P2 · Q1 Q2',
  r5d4: 'P0 · Q0 · P1 · Q1', r5d5: 'P0 · Q0 · P1 · Q1', r5d6: 'P0 · Q0 · P1 · Q1 Q2',
  r5d7: 'P0 · Q0 Q1 · P1 · Q2 Q3 · P2 · Q4 Q5',
  r6d1: 'P0 · Q0 · P1 · Q1 Q2', r6d2: 'P0 · Q0 · P1 · Q1 Q2', r6d3: 'P0 · Q0 · P1 · Q1 Q2',
  r6d4: 'P0 · Q0 · P1 · Q1 Q2', r6d5: 'P0 · Q0 · P1 · Q1 Q2', r6d6: 'P0 · Q0 · P1 · Q1 Q2',
  r6d7: 'P0 · Q0 Q1 · P1 · Q2 Q3 · P2 · Q4 Q5 Q6 Q7',
};

/** Which stored passage a laid-out one is (book-layout records it, and the footnote passages it took in). */
const passageIndex = (lesson, passage) => passage.storedIndex;
const withNotes = (label, item) => [label, ...(item.notesFrom || []).map((index) => `P${index}`)].join('+');

test('every reading lesson prints each question right under the passages it needs', () => {
  assert.deepEqual(Object.keys(READING_ORDER).sort(), Object.keys(reading).sort());
  for (const [lessonId, lesson] of Object.entries(reading)) {
    const order = readingBlocks(lessonId, lesson).map(({ passages, questions }) => [
      passages.map((passage) => withNotes(`P${passageIndex(lesson, passage)}`, passage)).join(' '),
      questions.map((question) => withNotes(`Q${question._originalIndex}`, question)).join(' '),
    ].filter(Boolean).join(' · ')).join(' · ');
    assert.equal(order, READING_ORDER[lessonId], lessonId);
  }
});

test('no reading passage or question is lost or shown twice', () => {
  for (const [lessonId, lesson] of Object.entries(reading)) {
    const blocks = readingBlocks(lessonId, lesson);
    const questions = blocks.flatMap((block) => block.questions.map((question) => question._originalIndex));
    assert.deepEqual([...questions].sort((a, b) => a - b), lesson.questions.map((_, index) => index), `${lessonId} questions`);
    const shown = blocks.flatMap((block) => [
      ...block.passages.flatMap((passage) => [passageIndex(lesson, passage), ...(passage.notesFrom || [])]),
      ...block.questions.flatMap((question) => question.notesFrom || []),
    ]);
    const carried = blocks.flatMap((block) => block.questions)
      .filter((question) => question.conversation && lesson.passages[0]?.text.endsWith(question.conversation.join('\n'))).map(() => 0);
    assert.deepEqual([...shown, ...carried].sort((a, b) => a - b), lesson.passages.map((_, index) => index), `${lessonId} passages`);
  }
});

test('every 練習 conversation is set as a dialogue above its choices', () => {
  let practiceCount = 0;
  for (const [lessonId, lesson] of Object.entries(reading)) {
    for (const block of readingBlocks(lessonId, lesson).filter(({ label }) => label === '練習')) {
      for (const question of block.questions) {
        practiceCount += 1;
        const where = `${lessonId}:q${question._originalIndex}`;
        const html = renderQuizItem(question, { reviewKey: where, categoryId: 'reading' });
        assert.match(html, /class="quiz-passage script-frame"/, where);
        assert.ok(html.indexOf('quiz-passage') < html.indexOf('quiz-options'), `${where} dialogue above the choices`);
        const instruction = visible(html.match(/<div class="quiz-q-text"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '');
        assert.equal(instruction.split('\n').filter(Boolean).length, 1, `${where} shows one instruction line`);
        assert.doesNotMatch(instruction, /^練習|答えは/, `${where} drops the label and the answer-page note`);
      }
    }
  }
  // Every lesson day 1–6 has one; r1d3 lost its 練習 page in the source scan.
  assert.equal(practiceCount, 35);
});

test('a question about the 左ページ reopens that conversation, or says the page is lost', () => {
  const lines = (lessonId) => Object.fromEntries(readingBlocks(lessonId, reading[lessonId]).flatMap(({ questions }) => questions)
    .filter((question) => question.leftPage).map((question) => [question._originalIndex, question.leftPage.length]));
  assert.deepEqual(lines('r1d4'), { 1: 7, 2: 7 });
  // r1d6: the conversation's ＊ footnote now sits under the line that carries the mark.
  assert.deepEqual(lines('r1d6'), { 1: 8 });
  assert.deepEqual(lines('r1d3'), { 0: 0, 1: 0 });
  const [lost] = readingBlocks('r1d3', reading.r1d3).flatMap(({ questions }) => questions);
  assert.match(renderQuizItem(lost, { reviewKey: 'r1d3:q0', categoryId: 'reading' }), /thiếu đúng trang đó/);
});

test('printed tables become rows, with the blank header cells and remarks kept', () => {
  assert.deepEqual(passageParts('料金表\n | 平日 | 休日\n大人 | 500円 | 700円\n※税込み\n子ども | 300円 | 400円 | 3歳以下無料'), [
    { line: '料金表' },
    { rows: [['', '平日', '休日'], ['大人', '500円', '700円'], ['※税込み'], ['子ども', '300円', '400円\n3歳以下無料']] },
  ]);
  const withTables = Object.entries(reading)
    .filter(([, lesson]) => lesson.passages.some(({ text }) => passageParts(text).some(({ rows }) => rows))).map(([lessonId]) => lessonId);
  assert.deepEqual(withTables, ['r1d3', 'r1d4', 'r1d5', 'r1d7', 'r2d6', 'r2d7', 'r5d5']);
  for (const lesson of Object.values(reading)) {
    for (const { text } of lesson.passages) {
      for (const { line } of passageParts(text)) if (line) assert.doesNotMatch(line, /\s\|\s|｜/, line);
    }
  }
});

test('no reading or listening question shows raw furigana markup', () => {
  const lessons = [
    ...Object.entries(reading).map(([lessonId, lesson]) => [lessonId, readingBlocks(lessonId, lesson), 'reading']),
    ...Object.entries(listening).map(([lessonId, lesson]) => [lessonId, listeningBlocks(lessonId, lesson), 'listening']),
  ];
  for (const [lessonId, blocks, categoryId] of lessons) {
    for (const question of blocks.flatMap(({ questions }) => questions)) {
      const html = withoutData(renderQuizItem(question, { reviewKey: `${lessonId}:q${question._originalIndex}`, categoryId }));
      assert.doesNotMatch(html, /\{[^{}|]+\|[^{}]+\}/, `${lessonId}:q${question._originalIndex}`);
    }
  }
});

/* ---------- Listening: one block per CD track ---------- */

const scriptLines = (script) => String(script ?? '').split(/\n+/).filter(Boolean)
  .filter((line) => !/^問題\s*[IVX]+$|^\d+番$/.test(plain(line).trim()));
const tally = (lines) => lines.reduce((counts, line) => counts.set(line, (counts.get(line) || 0) + 1), new Map());

test('every listening question, CD track and transcript line appears once, in order', () => {
  for (const [lessonId, lesson] of Object.entries(listening)) {
    const blocks = listeningBlocks(lessonId, lesson);
    assert.deepEqual(blocks.flatMap(({ questions }) => questions.map((question) => question._originalIndex)), lesson.questions.map((_, index) => index), `${lessonId} questions`);
    assert.deepEqual(blocks.map(({ track }) => track).filter(Boolean), lesson.audioTracks || [], `${lessonId} tracks`);
    assert.deepEqual(tally(blocks.flatMap(({ transcript }) => transcript || [])), tally(scriptLines(lesson.script)), `${lessonId} transcript`);
  }
});

test('listening tests keep their printed sections and numbers', () => {
  const outline = (lessonId) => listeningBlocks(lessonId, listening[lessonId])
    .map(({ title, label, questions }) => [title.split(' · ')[0], label, questions.length].filter((part) => part !== '').join(' '));
  assert.deepEqual(outline('l1d5'), ['問題I 5', '問題II 1番 5', '2番 5', '3番 5', '4番 5', '5番 5']);
  assert.deepEqual(outline('l2d7').slice(-2), ['問題V 1番 1', '2番 2']);
  const [first, second] = listeningBlocks('l2d7', listening.l2d7).at(-1).questions;
  assert.deepEqual([plain(first.shown.prompt), plain(second.shown.prompt)], ['質問1', '質問2']);
});

test('every listening track has its transcript, or names the 別冊 page that prints it', () => {
  const gaps = Object.entries(listening).flatMap(([lessonId, lesson]) => listeningBlocks(lessonId, lesson)
    .filter((block) => block.transcript && !block.transcript.length)
    .map((block) => `${lessonId} ${block.label} p.${block.scriptPage}`));
  assert.deepEqual(gaps, ['l2d7 1番 p.20', 'l2d7 2番 p.21', 'l5d1 3番 p.54']);
  const l4d5 = listeningBlocks('l4d5', listening.l4d5);
  assert.match(plain(l4d5[5].transcript.join('\n')), /紳士用品半額セール/);
  assert.match(plain(l4d5[7].transcript.join('\n')), /だれに質問しても/);
});

test('a listening prompt never repeats the section or number its block already shows', () => {
  for (const [lessonId, lesson] of Object.entries(listening)) {
    for (const question of listeningBlocks(lessonId, lesson).flatMap(({ questions }) => questions)) {
      assert.doesNotMatch(plain(question.shown.prompt), /^(?:問題\s*[IVX]+|\d+番)/, `${lessonId}:q${question._originalIndex}`);
      assert.equal(question.shown.options.length, question.options.length, `${lessonId}:q${question._originalIndex} options`);
    }
  }
});
