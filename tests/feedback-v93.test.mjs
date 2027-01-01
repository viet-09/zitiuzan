import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dictationTurns, pickSessionDialogue } from '../js/dictation.js';
import { compareDialogue } from '../js/jp-compare.js';
import { recordDialogueAttempt } from '../js/dictation-records.js';
import {
  buildAnswerExplanation, explanationNeedsTutor, renderAnswerExplanation,
} from '../js/answer-explanation.js';
import { buildTutorContext } from '../js/tutor-context.js';
import { buildModeRequest, sanitizeContext, PROMPT_VERSION } from '../supabase/functions/_shared/tutor-modes.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('v93 dictation turns keep one transcript line as one speaker turn', () => {
  const turns = dictationTurns([
    '男：今日は、明日の会議について確認したいことがあります。資料を先に読んでおいてください。質問があれば、終わってから聞いてください。',
    '女：え',
    '（注）これは説明です',
    '《ドアの音》',
    '質問です。男の人は何をしますか。',
  ]);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].speaker, '男');
  assert.match(turns[0].text, /今日は.*聞いてください。$/);
  assert.ok(turns[0].parts.length >= 2, 'old pieces remain only for record compatibility');
  assert.equal(turns[1].text, 'え');
  assert.equal(turns[2].speaker, '');
});

test('v93 dialogue grading reports weighted total and each turn', () => {
  const turns = [
    { id: '0.0', speaker: '男', text: 'はい' },
    { id: '1.0', speaker: '女', text: '明日行きます' },
  ];
  const result = compareDialogue(turns, '男：はい\n明日行きます');
  assert.equal(result.score, 100);
  assert.equal(result.correct, result.length);
  assert.equal(result.heardRight, 2);
  assert.deepEqual(result.turns.map((turn) => turn.result.score), [100, 100]);

  const weighted = compareDialogue([
    { id: '0.0', speaker: '男', text: 'はい' },
    { id: '1.0', speaker: '女', text: 'あ'.repeat(98) },
  ], `はい\n${'あ'.repeat(49)}`);
  assert.equal(weighted.score, 51, 'long turns weigh more than a two-kana turn');
});

test('v93 dialogue grading keeps blank and missing turns aligned', () => {
  const turns = [
    { id: '0.0', speaker: '男', text: 'おはよう' },
    { id: '1.0', speaker: '女', text: 'おはようございます' },
    { id: '2.0', speaker: '男', text: '行きましょう' },
  ];
  const blankMiddle = compareDialogue(turns, 'おはよう\n\n行きましょう');
  assert.deepEqual(blankMiddle.turns.map((turn) => turn.result.score), [100, 0, 100]);
  assert.deepEqual(blankMiddle.missingTurns, [1]);

  const missingMiddle = compareDialogue(turns, 'おはよう\n行きましょう');
  assert.equal(missingMiddle.turns[2].result.score, 100, 'later turn is rescued instead of cascading');
  assert.equal(missingMiddle.enteredRows, 2);

  const extra = compareDialogue(turns.slice(0, 1), 'おはよう\nよけい');
  assert.equal(extra.extraRows, 1);
  assert.ok(extra.score < 100);
});

test('v93 session picks a consecutive dialogue segment within budget', () => {
  const listening = JSON.parse(read('data/book/listening.json'));
  const picked = pickSessionDialogue('l2d2', listening.l2d2, { v: 1, items: {} }, { day: '2026-12-24' });
  assert.ok(picked.track);
  assert.ok(picked.turns.length >= 1 && picked.turns.length <= 14);
  assert.ok(picked.turns.reduce((sum, turn) => sum + turn.length, 0) <= 260);
  const lines = picked.turns.map((turn) => turn.line);
  assert.deepEqual(lines, lines.map((_, i) => lines[0] + i), 'turns are consecutive');
});

test('v93 one dialogue check is one track attempt with per-turn records', () => {
  const next = recordDialogueAttempt({ v: 1, items: {} }, {
    lessonId: 'l1d1', track: 'cd1/x.mp3', score: 86,
    turns: [{ id: '0.0', score: 100 }, { id: '1.0', score: 72 }],
  }, '2026-12-24T00:00:00.000Z');
  const item = next.items['l1d1|cd1/x.mp3'];
  assert.equal(item.n, 1);
  assert.equal(item.best, 86);
  assert.deepEqual(item.lines['1.0'], [72, 1, 72]);
});

test('v93 correct answers also carry a reason and tutor decision', () => {
  const correct = buildAnswerExplanation({
    isCorrect: true, chosenText: '行く', correctText: '行く',
    authored: { whyCorrect: 'Sau ために cần động từ nguyên mẫu.', evidence: '行くために' },
  });
  assert.equal(correct.source, 'authored');
  assert.match(correct.whyCorrect, /nguyên mẫu/);
  assert.equal(explanationNeedsTutor(correct), false);

  const correctThin = buildAnswerExplanation({
    isCorrect: true, chosenText: '行く', correctText: '行く', prompt: '___ために',
  });
  assert.equal(explanationNeedsTutor(correctThin), true, 'non-simple missing explanation may ask the tutor (v108: only on tap)');

  const wrong = buildAnswerExplanation({
    isCorrect: false, chosenText: '行った', correctText: '行く',
    authored: { whyCorrect: 'Sau ために cần động từ nguyên mẫu.' },
  });
  assert.equal(explanationNeedsTutor(wrong), false, 'v95: ready explanation never calls AI again');

  const html = renderAnswerExplanation(wrong, { tutorContext: { key: 'q1' }, outcome: 'wrong' });
  assert.doesNotMatch(html, /data-answer-explanation-ai/);
});

test('v93 tutor context carries outcome, passage and evidence without history', () => {
  const context = buildTutorContext({
    key: 'l1d1:q1', lessonId: 'l1d1', prompt: '___ために', options: ['行く', '行った'],
    chosen: '行った', answer: '行く', outcome: 'wrong', passage: '日本へ行くために勉強する。',
    evidence: '行くために', explanation: 'Nguyên mẫu + ために.', source: 'book',
  });
  assert.equal(context.focus.outcome, 'wrong');
  assert.match(context.focus.passage, /日本へ/);
  assert.equal(context.focus.evidence, '行くために');
  assert.equal('history' in context, false);
});

test('v93 manual tutor prompt still analyzes correct and wrong choices deeply', () => {
  assert.notEqual(PROMPT_VERSION, 'v58.1');
  const context = sanitizeContext({ focus: {
    key: 'custom', prompt: '___ために', options: ['行く', '行った'], chosen: '行った',
    answer: '行く', outcome: 'wrong', passage: '日本へ行くために勉強する。', evidence: '行くために',
  } });
  const request = buildModeRequest('tutor.explain', context, { user: 'Giải thích' });
  const prompt = `${request.system}\n${request.user}`;
  assert.match(prompt, /Các đáp án còn lại/);
  assert.match(prompt, /trường hợp nào/);
  assert.match(prompt, /đúng nghĩa nhưng sai ngữ pháp/);
  assert.doesNotMatch(prompt, /câu hỏi kiểm tra ngắn/);
});

test('v93 answering surfaces mount the shared explanation layer', () => {
  for (const file of [
    'js/quiz-items.js', 'js/session-page.js', 'js/review.js', 'js/notebook-page.js',
    'js/exam.js', 'js/exam-results.js', 'js/exam-drill.js', 'js/grammar-drills.js',
    'js/kanji-drills.js', 'js/ai-practice.js',
  ]) {
    assert.match(read(file), /answer-explanation|renderAnswerExplanation|hydrateAnswerExplanations/, file);
  }
});
