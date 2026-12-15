import { createHash } from 'node:crypto';
import { validateExam } from '../../js/exam-content.js';

// Fingerprint the whole sitting, never publish individual keys in this repository.
const audited = {
  "2010-07": "f06d25056787cbbbc3bfe33bd2702d8ae3d57907297a539b584b8d421498b94c",
  "2010-12": "03ef48bf55989cbbe1df0530dddcec7f3d18dc66f84b7209c33f5e0f816af093",
  "2011-12": "03ea6f4b0ae4fe197ee0af0cc89f773569efdf1223f91bfe75fd2d4760e02723",
  "2012-07": "4860ac9eca1be52e8480ff8888b230116ffecc893d5fc7bf15c1f1b27c2594eb",
  "2012-12": "e25b2f1573f008fe764510cb04a3481dfbaf2d019279a1a193d5dbafdbfca088",
  "2013-12": "a6c0d34cb6caecb44531c422f03b92ee1a1ed907b55b905d0c46de24cb53bdf8",
  "2016-07": "28d554e8d76b82fd995df03c2fec49a45bf57cb7657ad84f3b24f426a5b92e7b",
  "2017-12": "427f37e3da08bcce284e0414900f176eb86ad4e2a8dff380442d18bb02aa8c3f",
  "2018-12": "5da1b820034bbab9298b924b52d75e25efa8e8bfaa0c7e21d57e5bdadd2ba547",
  "2019-07": "c7c669536b9fb7e3c29f10e669ccb279228458d9f3a7088a17f9e19a527e972c",
  "2020-12": "cedbc0624f2e426cf8be7abe3b9f98bf03d36ba74b54e281cd19a7452a4bb4cc",
  "2021-07": "2d8040dc3dc2aa6c26c4c99d8544772787a29dec499bc47ccf63242109a23d51",
};

export function validateExamImport(exam) {
  validateExam(exam, exam?.level, exam?.sitting);
  const rows = exam.sections.flatMap(s => s.parts.flatMap(p =>
    p.questions.map(q => [s.id, p.part, q.number, q.answerIndex, q.options])));
  if (rows.some(([, , , key, options]) => !Number.isInteger(key) || key < 0 || key >= options.length)) {
    throw new Error('Unusable answer index. Reconcile the source options before importing.');
  }
  const expected = exam.level === 'N2' && audited[exam.sitting];
  if (expected && createHash('sha256').update(JSON.stringify(rows)).digest('hex') !== expected) {
    throw new Error('Stale or modified exam. Reconcile with docs/EXAM_SOURCE_AUDIT.md before importing.');
  }
}
