// How printed lesson structure is laid out on screen: lead sentences, worked examples,
// figures standing in for their captions, listening section headings and the book's own
// Japanese instructions (checked against the listening scans named below).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  aroundFigure, exampleGroups, isLeadSentence, listeningBlocks, pagePointer, readingBlocks, withoutFigureLines,
} from '../js/book-layout.js';
import { renderPagePointer } from '../js/quiz-items.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (file) => JSON.parse(fs.readFileSync(path.join(root, 'data/book', file), 'utf8'));
const reading = load('reading.json');
const listening = load('listening.json');
const plain = (text) => String(text ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');

test('a sentence-long passage title is a lead paragraph, a short title stays a heading', () => {
  assert.equal(isLeadSentence(reading.r5d1.passages[0].heading), true);
  assert.equal(isLeadSentence(reading.r6d1.passages[0].heading), true);
  assert.equal(isLeadSentence('I 森山駅周辺 ホテル情報'), false);
  assert.equal(isLeadSentence('B'), false);
  assert.equal(isLeadSentence('問題 次の文章を読んで、後の問いに答えなさい。'), false);
});

test('headline examples become numbered cards; other passages keep their lines', () => {
  const withExamples = Object.entries(reading).flatMap(([lessonId, lesson]) => lesson.passages
    .map((passage, index) => [`${lessonId}:p${index}`, exampleGroups(passage.text)])
    .filter(([, groups]) => groups));
  assert.deepEqual(withExamples.map(([where, groups]) => `${where}×${groups.length}`), ['r5d1:p0×3', 'r5d2:p0×3']);
  const [first] = exampleGroups(reading.r5d1.passages[0].text);
  assert.deepEqual(first.headline.map(plain), ['A鉄道新線 2030年に延期', '収益悪化のため']);
  assert.deepEqual(first.lines.map(plain), ['A鉄道は新線の開通を、収益悪化のため2030年に延期した。']);
  assert.match(first.english, /^"A" Railway decided/);
  // r2d2's ◆ list and r6d1's cut sentence are not example runs.
  assert.equal(exampleGroups(reading.r2d2.passages[0].text), null);
  assert.equal(exampleGroups(reading.r6d1.passages[0].text), null);
});

test('a chart crop hides the caption lines it already prints, never anything else', () => {
  const [r5d4] = readingBlocks('r5d4', reading.r5d4)[0].passages;
  const shown = withoutFigureLines(r5d4.text, r5d4.figure).split('\n').map(plain);
  assert.deepEqual(shown, [
    '★グラフが2つ以上あるときはどこが違うかよく見比べてみましょう。',
    'When there are multiple graphs, have a close look at what the differences are.',
  ]);
  const r5d5 = readingBlocks('r5d5', reading.r5d5).flatMap((block) => block.passages).find((passage) => passage.figure);
  const kept = withoutFigureLines(r5d5.text, r5d5.figure);
  assert.doesNotMatch(plain(kept), /円グラフ|14,948件/);
  assert.match(plain(kept), /行為者\(注3\)の年齢/, 'the table stays');
  assert.match(r5d5.figure.alt, /17,160件 \(53%\).*14,948件 \(47%\)/, 'the hidden numbers live on in the alt text');
  // The pie goes where its captions were printed: under the [図] title, above the [表] table.
  const { before, after } = aroundFigure(r5d5.text, r5d5.figure);
  assert.match(plain(before), /^\[図\] 火遊びによる火災/);
  assert.match(plain(before), /（平成11～20年 全国（全年齢））$/);
  assert.match(plain(after), /^\[表\]/);
  assert.equal(aroundFigure(r5d4.text, r5d4.figure).before, '', 'r5d4 opens with its charts');
  assert.deepEqual(aroundFigure('a\nb', undefined), { before: '', after: 'a\nb' });
  // Passages without a figure are untouched.
  assert.equal(withoutFigureLines('a\nb', undefined), 'a\nb');
});

test('listening figures describe what the picture prints', () => {
  const alts = Object.fromEntries(['l3d3', 'l4d2', 'l4d4', 'l4d5', 'l5d1'].map((lessonId) => [lessonId,
    listeningBlocks(lessonId, listening[lessonId]).flatMap((block) => block.questions).find((question) => question.figure)?.figure.alt]));
  assert.match(alts.l3d3, /10月2日 19:05.*1212-3344-5656/);
  assert.match(alts.l4d2, /1 大雪のため.*4 スト決行中/);
  assert.match(alts.l4d4, /8月20日 20:01.*代金引換/);
  assert.match(alts.l4d5, /10階 レストラン街.*1階 アクセサリー／ギフトコーナー/);
  assert.match(alts.l5d1, /お預け入れ \(nhãn 1\).*残高照会 \(nhãn 4\)/);
});

test('day pages of chapters 1, 3 and 4 head their exercises with れんしゅう and the printed instruction', () => {
  // listening/l1d3_p17_1, l1d4_p19_1, l3d1_p41_1 and the other day pages print a れんしゅう box.
  for (const lessonId of ['l1d1', 'l1d2', 'l1d3', 'l1d4', 'l3d1', 'l3d2', 'l3d3', 'l3d4', 'l4d1', 'l4d2', 'l4d3', 'l4d4']) {
    const [first, ...rest] = listeningBlocks(lessonId, listening[lessonId]);
    assert.equal(first.title, 'れんしゅう', lessonId);
    assert.match(plain(first.instruction), /^CDを聞いて/, lessonId);
    assert.ok(rest.every((block) => !block.title && !block.instruction), `${lessonId} heads once`);
  }
  assert.equal(plain(listeningBlocks('l3d1', listening.l3d1)[0].instruction), 'CDを聞いて、質問の答えとして最もよいものを一つ選んでください。');
  // Lessons with printed 問題 sections keep them.
  assert.equal(listeningBlocks('l2d7', listening.l2d7)[0].title, '問題I · 即時応答');
  assert.equal(listeningBlocks('l1d5', listening.l1d5)[0].title, '問題I');
});

test('chapter 1 tracks show the book\'s Japanese task with the Vietnamese under it', () => {
  // listening/l1d2_p15_1, l1d3_p17_1, l1d4_p19_1, l1d5_p20_1 / p21_1.
  const tasks = (lessonId) => listeningBlocks(lessonId, listening[lessonId]).filter((block) => block.questions.length)
    .map((block) => plain(block.taskJa));
  assert.deepEqual(tasks('l1d2'), ['だれがしますか。正しいものを選んでください。', '会話の内容と合うものを選んでください。']);
  assert.deepEqual(tasks('l1d3'), ['内容の正しいほうを選んでください。', '会話の内容と合うものを選んでください。']);
  assert.deepEqual(tasks('l1d4'), [
    '男の人の答えはどちらの意味ですか。正しいほうを選んでください。',
    '男の人と女の人が話しています。女の人のあとに男の人が言うのはどちらですか。正しいほうを選んでください。',
    '男の人の気持ちはどちらですか。正しいほうを選んでください。',
  ]);
  // 4番 and 5番 of l1d5 are on a page the scans lack: only the Vietnamese gloss is shown.
  assert.deepEqual(tasks('l1d5'), ['', 'どちらの意味ですか。', 'だれがしますか。', '内容と合っているのはどちらですか。', '', '']);
  assert.ok(listeningBlocks('l1d5', listening.l1d5).every((block) => block.task), 'every l1d5 track keeps its gloss');
  // l1d1 prints its instructions inside the stored prompts; they are not repeated.
  assert.ok(listeningBlocks('l1d1', listening.l1d1).every((block) => !block.taskJa));
});

test('右の値札 says the price tag is under the question on screen', () => {
  const pointer = pagePointer(reading.r1d2.questions[2].prompt);
  assert.equal(pointer.term, '右の値札');
  const html = renderPagePointer(reading.r1d2.questions[2].prompt);
  assert.match(html, /in ở bên phải câu hỏi/);
  assert.match(html, /hình thẻ giá ngay bên dưới câu hỏi/);
  assert.match(renderPagePointer('右の文章を読んで'), /nằm ở trang kế bên/);
});

test('r1d3 names the printed page the scans lost (reading/r1d2_p15 is p.15, r1d3_p16 is p.17)', async () => {
  const { missingPracticePage } = await import('../js/book-layout.js');
  assert.equal(missingPracticePage('r1d3'), 16);
  const lost = Object.keys(reading).filter((lessonId) => missingPracticePage(lessonId));
  assert.deepEqual(lost, ['r1d3']);
  // Its two 問題 questions are the ones that need the lost conversation.
  const needing = readingBlocks('r1d3', reading.r1d3).flatMap((block) => block.questions)
    .filter((question) => Array.isArray(question.leftPage) && !question.leftPage.length).map((question) => question._originalIndex);
  assert.deepEqual(needing, [0, 1]);
});
