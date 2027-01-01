import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EXPLAINED_QUESTIONS, UNANSWERED_LABEL, attemptForClient, buildExplainItems, forClient, isAnsweredRow, rowsToExplain, sanitizeExamContent,
} from '../supabase/functions/_shared/exam-rules.js';

const row = (id, { correct = false, answered = true } = {}) => ({
  question_id: id,
  is_correct: correct,
  answered,
  user_answer: answered ? 'B' : UNANSWERED_LABEL,
  correct_answer: 'A',
  explanation: 'why',
  remediation_rule: 'rule',
});

test('a blank answer is never "answered", for new and legacy rows', () => {
  assert.equal(isAnsweredRow(row('1')), true);
  assert.equal(isAnsweredRow(row('1', { answered: false })), false);
  assert.equal(isAnsweredRow({ user_answer: UNANSWERED_LABEL }), false, 'legacy row without the flag');
  assert.equal(isAnsweredRow({ user_answer: '  ' }), false);
  assert.equal(isAnsweredRow({ user_answer: 'B' }), true);
  assert.equal(isAnsweredRow(null), false);
});

test('one answered question does not unlock explanations for the rest of the exam', () => {
  const review = [row('1'), ...Array.from({ length: 60 }, (_, i) => row(String(i + 2), { answered: false }))];
  assert.deepEqual(rowsToExplain(review).map((r) => r.question_id), ['1']);
});

test('only answered-and-wrong rows are explained, capped in count', () => {
  const review = Array.from({ length: 80 }, (_, i) => row(String(i), { correct: i % 4 === 0 }));
  const picked = rowsToExplain(review);
  assert.equal(picked.length, MAX_EXPLAINED_QUESTIONS);
  assert.ok(picked.every((r) => !r.is_correct && r.answered));
  assert.deepEqual(rowsToExplain('nope'), []);
});

test('the browser gets the key only for wrong answers, the authored explanation for answered ones', () => {
  const [wrong, right, blank, blankRight] = forClient([
    row('1'), row('2', { correct: true }), row('3', { answered: false }),
    row('4', { correct: true, answered: false }),
  ]);
  assert.equal(wrong.correct_answer, 'A');
  assert.equal(wrong.explanation, 'why');
  // v111: an answered question keeps its authored explanation either way;
  // the key itself still only goes out for a wrong answer.
  assert.equal(right.correct_answer, '');
  assert.equal(right.explanation, 'why');
  assert.equal(blank.correct_answer, '');
  assert.equal(blank.explanation, '');
  assert.equal(blank.remediation_rule, '');
  // A blank row reveals nothing even if is_correct is somehow true.
  assert.equal(blankRight.correct_answer, '');
  assert.equal(blankRight.explanation, '');
  assert.equal(blankRight.remediation_rule, '');
  assert.deepEqual(forClient(null), []);
});

test('a stored attempt goes out filtered, and one from before v57 still gets its estimate', () => {
  const stored = { id: 'a1', created_at: 'then', jlpt_level: 'N2', source_file: '2024-07', user_id: 'u1',
    score: { total: 1, max: 2, percentage: '50%', bySection: { reading: { correct: 1, total: 2 } } }, weakness_tags: null,
    detailed_review: [row('1'), row('2', { answered: false })], retest_generated: false, retest_questions: null };
  const sent = attemptForClient(stored);
  assert.equal(sent.session_id, 'a1');
  assert.deepEqual(sent.detailed_review.map((r) => r.correct_answer), ['A', '']);
  assert.equal(sent.user_id, undefined);
  assert.deepEqual([sent.mode, sent.section_ms, sent.weakness_tags], ['real', {}, []]);
  assert.ok(sent.estimate, 'computed from the score');
  assert.equal(attemptForClient({ ...stored, mode: 'practice', section_ms: { reading: 5 } }).section_ms.reading, 5);
});

test('the explanation prompt is bounded in size and only lists what was sent', () => {
  const byId = new Map();
  const rows = [];
  for (let i = 0; i < 30; i += 1) {
    byId.set(String(i), { prompt: 'p'.repeat(5_000), options: ['正', 'x'.repeat(900)], answerIndex: 0, referenceNote: 'n'.repeat(5_000) });
    rows.push(row(String(i)));
  }
  const { items, ids, json } = buildExplainItems(rows, byId, 10_000);
  assert.ok(json.length <= 10_000, `prompt list is ${json.length} chars`);
  assert.ok(items.length > 0 && items.length < 30);
  assert.equal(ids.size, items.length);
  assert.equal(items[0].prompt.length, 1_200);
  assert.equal(items[0].options[1].length, 300);
  assert.equal(items[0].correctAnswerText, '正', 'the key comes from exam_content');
  // A question that is not in the content is skipped rather than guessed.
  assert.equal(buildExplainItems([row('missing')], byId).items.length, 0);
});

test('exam content reaches the browser by allowlist only', () => {
  const content = {
    level: 'N2', sitting: '2024-07', answerGrid: [1, 2, 3],
    sections: [{
      id: 'vocab', nameJa: '言語知識', secretNote: 'leak',
      parts: [{
        part: '問題1', instructionJa: '選びなさい', transcript: 'leak', answers: [0],
        passages: [{ id: 'p1', text: '本文', answer: 'leak' }],
        questions: [{ number: 1, passageId: 'p1', prompt: '問', options: ['a', 'b', 3], answerIndex: 1, explanation: 'leak', referenceNote: 'leak' }],
      }],
    }],
  };
  const safe = sanitizeExamContent(content);
  const text = JSON.stringify(safe);
  assert.doesNotMatch(text, /leak|answerIndex|answerGrid|transcript|answers/);
  assert.deepEqual(safe.sections[0].parts[0].questions[0], { number: 1, passageId: 'p1', prompt: '問', options: ['a', 'b'] });
  assert.deepEqual(safe.sections[0].parts[0].passages[0], { id: 'p1', text: '本文' });
  assert.deepEqual(sanitizeExamContent(null).sections, []);
});

test('an audio-only listening stub keeps its flag and nothing answer-bearing', () => {
  const safe = sanitizeExamContent({
    sections: [{ id: 'listening', parts: [{ part: '1', questions: [
      { number: 3, prompt: '', options: ['1', '2', '3', '4'], answerIndex: 2, referenceNote: 'x', audioOnly: true },
      { number: 4, prompt: '問', options: ['a'], audioOnly: 'yes' },
    ] }] }],
  });
  const [stub, other] = safe.sections[0].parts[0].questions;
  assert.equal(stub.audioOnly, true);
  assert.equal(stub.answerIndex, undefined);
  assert.equal(stub.referenceNote, undefined);
  assert.equal(Object.hasOwn(other, 'audioOnly'), false, 'only a real true is forwarded');
});
