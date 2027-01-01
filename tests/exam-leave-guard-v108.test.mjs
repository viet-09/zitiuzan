// v108: leaving a real mock exam asks first (the clock keeps running), and
// Hôm nay carries the unfinished real sitting with its remaining time — or,
// once time is up, only the way to submit it. Practice is untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  examTodayCard,
  markExamSessionLive,
  shouldConfirmExamLeave,
} from '../js/exam-session.js';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const NOW = 1_800_000_000_000;

test('v108: only a real sitting being taken, with time left, asks before leaving', () => {
  const taking = { view: 'taking', mode: 'real', phaseDeadline: NOW + 60_000 };
  assert.equal(shouldConfirmExamLeave(taking, NOW), true);
  // No answer yet still counts: the sitting has started and its clock runs.
  assert.equal(shouldConfirmExamLeave({ ...taking, answers: new Map() }, NOW), true);
  assert.equal(shouldConfirmExamLeave({ ...taking, mode: 'practice' }, NOW), false, 'practice pauses on leave, as before');
  assert.equal(shouldConfirmExamLeave({ ...taking, view: 'picker' }, NOW), false);
  assert.equal(shouldConfirmExamLeave({ ...taking, view: 'score' }, NOW), false);
  assert.equal(shouldConfirmExamLeave({ ...taking, view: 'elsewhere' }, NOW), false);
  assert.equal(shouldConfirmExamLeave({ ...taking, phaseDeadline: NOW }, NOW), false, 'time up: the hand-in flow owns the screen');
  assert.equal(shouldConfirmExamLeave({ ...taking, phaseDeadline: NOW - 1 }, NOW), false);
  assert.equal(shouldConfirmExamLeave({ ...taking, phaseDeadline: 0 }, NOW), false);
  assert.equal(shouldConfirmExamLeave(null, NOW), false);
  assert.equal(shouldConfirmExamLeave(undefined, NOW), false);
});

test('v108: the Hôm nay card resumes a real sitting with time left, by its absolute deadline', () => {
  const saved = {
    userId: 'learner-a', level: 'N2', sitting: '2010-07', phaseIndex: 1,
    phaseDeadline: NOW + 12 * 60_000 + 30_000,
    answers: [['listening:問題1:1', 0], ['listening:問題1:2', 1]],
  };
  assert.deepEqual(examTodayCard(saved, NOW), {
    kind: 'resume', level: 'N2', sitting: '2010-07', phaseIndex: 1,
    answered: 2, remainingMs: 12 * 60_000 + 30_000,
  });
  // A flags-only sitting (nothing answered yet) is still a sitting to return to.
  assert.equal(examTodayCard({ ...saved, answers: [], flags: ['listening:問題1:1'] }, NOW)?.kind, 'resume');
  assert.equal(examTodayCard({ ...saved, answers: [], flags: ['listening:問題1:1'] }, NOW)?.answered, 0);
});

test('v108: once time is up (or a submission failed) the card only offers submitting', () => {
  const saved = {
    userId: 'learner-a', level: 'N2', sitting: '2010-07', phaseIndex: 0,
    phaseDeadline: NOW - 1, answers: [['vocab_grammar:問題1:1', 0]],
  };
  assert.deepEqual(examTodayCard(saved, NOW), {
    kind: 'submit', level: 'N2', sitting: '2010-07', phaseIndex: 0, answered: 1, remainingMs: 0,
  });
  assert.equal(examTodayCard({ ...saved, phaseDeadline: NOW }, NOW)?.kind, 'submit', 'the deadline itself is time up');
  assert.equal(
    examTodayCard({ ...saved, phaseDeadline: NOW + 60_000, submitPending: true }, NOW)?.kind,
    'submit',
    'a failed submission is never reopened for answering',
  );
});

test('v108: no card for practice, a blank paper, or a malformed snapshot', () => {
  const saved = {
    userId: 'learner-a', level: 'N2', sitting: '2010-07', phaseIndex: 0,
    phaseDeadline: NOW + 60_000, answers: [['vocab_grammar:問題1:1', 0]],
  };
  assert.equal(examTodayCard({ ...saved, mode: 'practice' }, NOW), null, 'practice keeps its picker banner only');
  assert.equal(examTodayCard({ ...saved, answers: [] }, NOW), null, 'nothing answered or flagged: no sitting to resume');
  assert.equal(examTodayCard({ ...saved, answers: 'nope' }, NOW), null);
  assert.equal(examTodayCard({ ...saved, level: '' }, NOW), null);
  assert.equal(examTodayCard(null, NOW), null);
  // A phase index from storage is clamped to a real phase.
  assert.equal(examTodayCard({ ...saved, phaseIndex: 9 }, NOW)?.phaseIndex, 1);
  assert.equal(examTodayCard({ ...saved, phaseIndex: -3 }, NOW)?.phaseIndex, 0);
});

test('v108: pressing the card claims the sitting for this tab, like a reload resume', () => {
  const storage = createFakeStorage();
  const saved = { userId: 'learner-a', level: 'N2', sitting: '2010-07' };
  assert.equal(markExamSessionLive(saved, storage), true);
  assert.equal(storage.getItem('n2_exam_session_live_v1'), 'learner-a|N2|2010-07');
  assert.equal(markExamSessionLive(null, storage), false);
});

test('v108: the router holds a navigation for the guard, and the exam/dashboard wire it up', () => {
  const router = read('js/router.js');
  assert.match(router, /export function setRouteLeaveGuard/, 'the router offers a leave guard');
  assert.match(router, /pushState/, 'a held navigation restores the exam hash without a hashchange, so Back asks again');

  const exam = read('js/exam.js');
  assert.match(exam, /setRouteLeaveGuard/, 'the exam route registers the guard');
  assert.match(exam, /shouldConfirmExamLeave\(state\)/, 'the guard reads the live sitting state');
  assert.match(exam, /đồng hồ vẫn chạy/, 'the dialog says the clock keeps running');
  assert.match(exam, /alertdialog/, 'the confirmation is an alert dialog');
  assert.match(exam, /activateModalDialog/, 'focus is trapped and restored by the shared modal layer');

  const dashboard = read('js/dashboard.js');
  assert.match(dashboard, /examTodayCard\(readExamSession\(\)\)/, 'Hôm nay reads only the signed-in owner\'s snapshot');
  assert.match(dashboard, /data-exam-today/, 'the card is marked for its countdown');
  assert.match(dashboard, /markExamSessionLive/, 'the card resumes straight into the sitting');
});
