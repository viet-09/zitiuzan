import test from 'node:test';
import assert from 'node:assert/strict';
import { validateExam } from '../js/exam-content.js';
import { validateExamImport } from '../scripts/lib/exam-import.mjs';

const item = { number: 1, options: ['a', 'b'], answerIndex: 0 };
const exam = { level: 'N2', sitting: '2099-07', sections: [{ id: 'listening', parts: [
  { part: '問題1', questions: [item] }, { part: '問題2', questions: [item] },
] }] };

test('a number may restart across parts but never share a submission identity', () => {
  validateExamImport(exam);
  const duplicate = structuredClone(exam);
  duplicate.sections[0].parts[1].part = '問題1';
  assert.throws(() => validateExamImport(duplicate), /trùng/);
  assert.throws(() => validateExam(exam, 'N2', '2099-12'), /đề thi/);
  assert.throws(() => validateExamImport({ ...exam, sections: [] }), /đề thi/);
});

test('public questions need no key, private imports reject invalid keys and stale audited content', () => {
  const copy = structuredClone(exam);
  delete copy.sections[0].parts[0].questions[0].answerIndex;
  validateExam(copy, copy.level, copy.sitting);
  assert.throws(() => validateExamImport(copy), /index/);
  for (const sitting of ['2010-07', '2018-12', '2025-12']) assert.throws(() => validateExamImport({ ...exam, sitting }), /Stale/);
});
