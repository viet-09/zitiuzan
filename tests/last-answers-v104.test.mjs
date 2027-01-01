// v104: last answers in the session summary (issue #25).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { addResult } from '../js/study-session.js';

const page = fs.readFileSync(new URL('../js/session-page.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../css/styles.css', import.meta.url), 'utf8');

test('addResult keeps the last answers, right and wrong, without changing counts or mistakes', () => {
  let results = addResult(undefined, { kind: 'question', correct: true, prompt: 'P1', correctAnswer: 'A1', lessonId: 'g1d1' });
  results = addResult(results, { kind: 'question', correct: false, prompt: 'P2', correctAnswer: 'A2', lessonId: 'g1d1' });
  results = addResult(results, { kind: 'card', correct: true, prompt: 'P3', correctAnswer: 'A3' });
  assert.deepEqual(results.answers, [
    { prompt: 'P1', correctAnswer: 'A1', correct: true },
    { prompt: 'P2', correctAnswer: 'A2', correct: false },
    { prompt: 'P3', correctAnswer: 'A3', correct: true },
  ]);
  assert.deepEqual(
    [results.answered, results.correct, results.cards, results.remembered, results.mistakes],
    [2, 1, 1, 1, [{ prompt: 'P2', correctAnswer: 'A2', lessonId: 'g1d1' }]],
  );
});

test('answers keep only the newest 30 and a prompt-less result adds none', () => {
  let results;
  for (let i = 0; i < 35; i += 1) {
    results = addResult(results, { kind: 'question', correct: i % 2 === 0, prompt: `P${i}`, correctAnswer: `A${i}` });
  }
  assert.equal(results.answers.length, 30);
  assert.equal(results.answers[0].prompt, 'P5');
  assert.equal(results.answers.at(-1).prompt, 'P34');
  const bare = addResult(results, { kind: 'question', correct: true });
  assert.equal(bare.answers.length, 30, 'no prompt, no entry');
  assert.equal(bare.answered, 36);
});

test('a pre-v104 stored result without answers still folds in', () => {
  const old = { answered: 3, correct: 2, cards: 0, remembered: 0, mistakes: [], lessons: [] };
  const next = addResult(old, { kind: 'question', correct: false, prompt: 'P', correctAnswer: 'A' });
  assert.deepEqual(next.answers, [{ prompt: 'P', correctAnswer: 'A', correct: false }]);
  assert.equal(next.answered, 4);
});

test('the summary lists last answers newest first and says what was cut', () => {
  assert.match(page, /session-last-answers/);
  assert.match(page, /Đáp án vừa rồi/);
  assert.match(page, /answers[\s\S]{0,200}reverse\(\)/, 'newest answer first');
  assert.match(page, /Chưa đúng/);
  assert.match(page, /đáp án gần nhất/, 'says when older answers are not shown');
  assert.match(page, /lỗi gần nhất/, 'says when older mistakes are not shown');
  assert.match(page, /Lỗi sai cần nhớ \(\$\{/, 'mistake heading carries the total');
  assert.match(css, /\.session-last-answers > summary \{[^}]*min-height: 44px/);
});

test('flashcards pass their prompt and answer into the results', () => {
  assert.match(page, /addResult\(session\.results, \{ kind: 'card', correct, prompt: item\.prompt, correctAnswer: item\.correctAnswer \}\)/);
});
