import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const { toSessionSnapshot, readExamSession, setExamSessionOwner } = await import('../js/exam-session.js');
const { renderResults } = await import('../js/exam-results.js');

test('v64: flags persist in the account-scoped exam snapshot', () => {
  setExamSessionOwner('user-1');
  const snapshot = toSessionSnapshot({
    userId: 'user-1', level: 'N2', sitting: '2024-07', answers: [], flags: ['reading:問題8:1', 'reading:問題8:1', 42],
  });
  assert.deepEqual(snapshot.flags, ['reading:問題8:1']);
  const storage = { getItem: () => JSON.stringify(snapshot) };
  assert.deepEqual(readExamSession('user-1', storage).flags, ['reading:問題8:1']);
  assert.equal(readExamSession('user-2', storage), null);
});

test('v64: question flag, navigator state and pre-submit check are wired', () => {
  const exam = read('js/exam.js');
  assert.match(exam, /flags: new Set\(\)/);
  assert.match(exam, /data-action="exam-flag"/);
  assert.match(exam, /aria-pressed="\$\{flagged\}"/);
  assert.match(exam, /is-flagged/);
  assert.match(exam, /đã đánh dấu/);
  assert.match(exam, /data-action="exam-jump-attention"/);
  assert.match(exam, /flagged > 0/);
});

test('v64: real exam hides furigana without changing the learner setting', () => {
  const css = read('css/styles.css') + read('css/learning.css');
  assert.match(css, /\.exam-page\[data-exam-mode="real"\] rt\s*\{\s*display:\s*none/);
  assert.doesNotMatch(read('js/exam.js'), /setFurigana\(false\)/);
});

test('v64: results can filter wrong and flagged questions', () => {
  const review = {
    score: { total: 1, max: 3, bySection: {} },
    detailed_review: [
      { question_id: 'reading:問題8:1', is_correct: false, user_answer: 'A', correct_answer: 'B' },
      { question_id: 'reading:問題8:2', is_correct: true, user_answer: 'B', correct_answer: 'B' },
      { question_id: 'reading:問題8:3', is_correct: false, user_answer: 'C', correct_answer: 'D' },
    ],
  };
  const html = renderResults({ review, content: null, meta: { level: 'N2', sitting: 'x', mode: 'real' }, history: [], flaggedKeys: ['reading:問題8:2', 'reading:問題8:3'], resultFilter: 'flagged' });
  assert.match(html, /data-result-filter="wrong"/);
  assert.match(html, /data-result-filter="flagged"/);
  assert.match(html, /問題8 · câu 2/);
  assert.match(html, /問題8 · câu 3/);
  assert.doesNotMatch(html, /問題8 · câu 1/);
});
