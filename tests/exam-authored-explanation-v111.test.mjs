// v111 (docs/V111_SPEC.md): authored explanations for real-exam questions are
// shown at once on drill/practice/results with no automatic tutor.explain
// call; without one, those surfaces offer a manual ask button instead of
// calling AI on sight. Simple-and-correct stays compact.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAnswerExplanation } from '../js/answer-explanation.js';
import { renderResults } from '../js/exam-results.js';
import { practiceFromSnapshot, setExamSessionOwner, toSessionSnapshot } from '../js/exam-session.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const AUTHORED = 'Dấu hiệu trong câu cho thấy đáp án này đúng, đáp án gần nhất sai vì khác điều kiện.';
const nonSimple = {
  prompt: '次の文の（　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。彼は雨が降っているのに傘を持たずに出かけた。',
  options: ['にもかかわらず', 'ために', 'によって', 'に対して'],
  questionType: 'grammar-form', source: 'exam', manualAi: true,
};
const simple = {
  prompt: '規則を覚える。', options: ['きそく', 'きぞく', 'ぎそく', 'ぎぞく'],
  questionType: 'kanji-reading', source: 'exam', manualAi: true,
};

test('v111: authored explanation shows at once, right or wrong, with no AI region', () => {
  for (const isCorrect of [true, false]) {
    const html = renderAnswerExplanation({
      ...nonSimple, isCorrect,
      correctAnswer: nonSimple.options[0], chosenAnswer: nonSimple.options[isCorrect ? 0 : 1],
      explanation: AUTHORED, questionId: 'exam:N2-x:vocab_grammar:問題7:1',
    });
    assert.match(html, new RegExp(AUTHORED.slice(0, 24)));
    assert.doesNotMatch(html, /data-answer-explanation-ai|data-state="loading"|Gia sư đang phân tích|Hỏi gia sư giải thích/);
  }
});

test('v111: without authored, exam surfaces offer a manual ask button and never auto-call', () => {
  for (const isCorrect of [true, false]) {
    const html = renderAnswerExplanation({
      ...nonSimple, isCorrect,
      correctAnswer: nonSimple.options[0], chosenAnswer: nonSimple.options[isCorrect ? 0 : 1],
      explanation: '', questionId: 'exam:N2-x:vocab_grammar:問題7:1',
    });
    assert.match(html, /data-answer-explanation-ask/);
    assert.match(html, /Hỏi gia sư về câu này/);
    assert.doesNotMatch(html, /data-state="loading"|Gia sư đang phân tích/);
  }
  // The manual region only starts on its button's click; hydration (which
  // auto-starts data-state="loading") must not start it.
  const source = read('js/answer-explanation.js');
  assert.match(source, /data-answer-explanation-ask/);
  assert.match(source, /data-answer-explanation-ai\]\[data-state="idle"\]/);
  // Other surfaces keep the old automatic behaviour: manual is opt-in.
  const auto = renderAnswerExplanation({ ...nonSimple, manualAi: false, isCorrect: false, correctAnswer: 'a', chosenAnswer: 'b', explanation: '' });
  assert.match(auto, /data-state="idle"/);
});

test('v111: simple-and-correct stays compact even with authored; simple-and-wrong gets the manual button', () => {
  const right = renderAnswerExplanation({
    ...simple, isCorrect: true, correctAnswer: 'きそく', chosenAnswer: 'きそく', explanation: AUTHORED,
  });
  assert.doesNotMatch(right, new RegExp(AUTHORED.slice(0, 24)));
  assert.doesNotMatch(right, /data-answer-explanation|Hỏi gia sư/);
  const wrong = renderAnswerExplanation({
    ...simple, isCorrect: false, correctAnswer: 'きそく', chosenAnswer: 'ぎそく', explanation: '',
    questionId: 'exam:N2-x:vocab_grammar:問題1:1',
  });
  assert.match(wrong, /data-answer-explanation-ask/);
  assert.doesNotMatch(wrong, /data-state="loading"/);
});

const content = { level: 'N2', sitting: 'x', sections: [
  { id: 'vocab_grammar', parts: [{ part: '問題1', questions: [
    { number: 1, prompt: '規則を覚える。', options: ['きそく', 'きぞく', 'ぎそく', 'ぎぞく'] },
  ] }] },
  { id: 'reading', parts: [{ part: '問題10', questions: [
    { number: 55, prompt: '筆者の考えに合うものはどれか。', options: ['Aの考え', 'Bの考え', 'Cの考え', 'Dの考え'] },
  ] }] },
] };
const resultsHtml = (rows, extra = {}) => renderResults({
  review: { score: { total: 1, max: rows.length, bySection: {} }, detailed_review: rows },
  content, meta: { level: 'N2', sitting: 'x', mode: 'real' }, ...extra,
});
// Correct rows only enter the results list through the flagged filter.
const flaggedHtml = (row) => resultsHtml([row], {
  flaggedKeys: [row.question_id], resultFilter: 'flagged',
});
const readingRow = (extra) => ({
  question_id: 'reading:問題10:55', answered: true, remediation_rule: '', ...extra,
});

test('v111 results: authored wrong answer shows at once, sheet stays for follow-up', () => {
  const html = resultsHtml([readingRow({
    is_correct: false, user_answer: 'Bの考え', correct_answer: 'Aの考え', explanation: AUTHORED,
  })]);
  assert.match(html, new RegExp(AUTHORED.slice(0, 24)));
  assert.doesNotMatch(html, /data-answer-explanation-ai|Gia sư đang phân tích/);
  assert.match(html, /Hỏi gia sư về lỗi này/);
});

test('v111 results: no authored means a manual button, not an automatic AI call or a second tutor button', () => {
  const html = resultsHtml([readingRow({
    is_correct: false, user_answer: 'Bの考え', correct_answer: 'Aの考え', explanation: '',
  })]);
  assert.match(html, /data-answer-explanation-ask/);
  assert.match(html, /data-answer-explanation-ask/);
  assert.doesNotMatch(html, /data-state="loading"|Gia sư đang phân tích|Hỏi gia sư về lỗi này/);
});

test('v111 results: correct non-simple opens authored under "Vì sao đúng?", or a manual button without one', () => {
  const withAuthored = flaggedHtml(readingRow({
    is_correct: true, user_answer: 'Aの考え', correct_answer: '', explanation: AUTHORED,
  }));
  assert.match(withAuthored, /Vì sao đúng\?/);
  assert.match(withAuthored, new RegExp(AUTHORED.slice(0, 24)));
  assert.doesNotMatch(withAuthored, /data-answer-explanation-ai|Gia sư đang phân tích/);
  const without = flaggedHtml(readingRow({
    is_correct: true, user_answer: 'Aの考え', correct_answer: '', explanation: '',
  }));
  assert.match(without, /data-answer-explanation-ask/);
  assert.doesNotMatch(without, /data-state="loading"|Gia sư đang phân tích/);
});

test('v111 results: simple-and-correct stays compact even when the row carries authored', () => {
  const html = flaggedHtml({
    question_id: 'vocab_grammar:問題1:1', is_correct: true, answered: true,
    user_answer: 'きそく', correct_answer: '', explanation: AUTHORED, remediation_rule: '',
  });
  assert.doesNotMatch(html, new RegExp(AUTHORED.slice(0, 24)));
  assert.doesNotMatch(html, /data-answer-explanation-ai|Vì sao đúng\?/);
});

test('v111 practice resume: authored survives for right and wrong checks; the raw note is dropped', () => {
  setExamSessionOwner('user-a');
  const snapshot = toSessionSnapshot({
    level: 'N2', sitting: '2024-07', mode: 'practice', phaseRemaining: [1000, 1000],
    answers: new Map([['reading:問題10:55', 0], ['reading:問題10:56', 1]]),
    checks: new Map([
      ['reading:問題10:55', { c: true, i: 0, e: AUTHORED }],
      ['reading:問題10:56', { c: false, i: 0, e: AUTHORED, n: 'ghi chú thô' }],
    ]),
  });
  assert.deepEqual(snapshot.checks, [
    ['reading:問題10:55', { c: true, i: 0, e: AUTHORED }],
    ['reading:問題10:56', { c: false, i: 0, e: AUTHORED }],
  ]);
  assert.equal(practiceFromSnapshot(snapshot).checks.get('reading:問題10:55').e, AUTHORED);
  // A legacy snapshot's raw note is read without being kept for display.
  const legacy = practiceFromSnapshot({
    mode: 'practice',
    checks: [['reading:問題10:56', { c: false, i: 0, n: 'ghi chú thô' }]],
  });
  assert.deepEqual(legacy.checks.get('reading:問題10:56'), { c: false, i: 0 });
  setExamSessionOwner('');
});

test('v111 wiring: drill, practice and results opt into manual tutor; raw note is not rendered', () => {
  for (const file of ['js/exam-drill.js', 'js/exam.js']) {
    assert.match(read(file), /manualAi: true/, `${file} asks manually`);
  }
  assert.equal((read('js/exam-results.js').match(/manualAi: true/g) || []).length, 2,
    'both results branches ask manually');
  assert.doesNotMatch(read('js/exam.js'), /Ghi chú: \$\{check\.n\}|reference_note/,
    'practice neither renders nor stores the raw reference note');
  assert.match(read('js/exam-drill.js'), /check\.is_correct \|\| !check\.explanation \? '' : tutorLinkMarkup/,
    'drill sheet link only follows an authored explanation');
});

test('v113: in a check result only the verdict line is coloured and bold; the explanation is ordinary text', () => {
  const css = read('css/learning.css');
  const box = css.match(/\.exam-check-result(?:\[data-check='\w+'\])? \{[^}]*\}/g);
  assert.equal(box.length, 3);
  for (const rule of box) assert.doesNotMatch(rule, /[{;] color:|font: 700|font-weight/, rule);
  assert.match(css, /\.exam-check-result > p \{ color: var\(--verdict\); font-weight: 700; \}/);
  // The verdict is the only paragraph that is a direct child of the box.
  assert.match(read('js/exam-question.js'), /class="exam-check-result"[^`]*><p>/);
});
