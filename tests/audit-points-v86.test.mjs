// v86: the smaller points left from the v77 audit that live in the browser: one daily review
// limit for all of a learner's devices, a practice sheet that keeps its id, a retest asked for
// again, and the GitHub Pages copy that sends people to the real site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { mergeReviewCollections } from '../js/review-sync.js';
import { planReviewLoad } from '../js/review-load.js';
import { practiceFromSnapshot, toSessionSnapshot } from '../js/exam-session.js';
import { renderResults } from '../js/exam-results.js';

const NOW = new Date('2026-12-23T12:00:00');
const at = (hours) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
const review = (i, extra = {}) => ({ key: `g1d1:q${i}`, source: 'lesson-book', lessonId: 'g1d1', categoryId: 'grammar', attempts: 2, correct: 2, lastResult: 'correct', intervalDays: 3, lastReviewedAt: at(-72), dueAt: at(-5), ...extra });

test('reviews done on the phone count against the same daily limit on the laptop', () => {
  const here = Array.from({ length: 60 }, (_, i) => review(i));
  // The server's rows: twenty answered an hour ago on the phone, without the due date they had.
  const account = here.map((mine, i) => (i < 20 ? { ...mine, attempts: 3, lastReviewedAt: at(-1), dueAt: at(24 * 7) } : { ...mine }));
  const settings = { reviewsPerDay: 50, spreadBacklog: false };
  const plan = planReviewLoad(mergeReviewCollections(here, account), { now: NOW, settings });
  assert.equal(plan.doneToday, 20);
  assert.equal(plan.offered.length, 30, 'fifty a day, wherever they are answered');
});

test('a practice sheet keeps its own id through a reload', () => {
  const sittingId = '11111111-2222-4333-8444-555555555555';
  const snapshot = toSessionSnapshot({ view: 'taking', mode: 'practice', level: 'N2', sitting: '2024-07', userId: 'learner-a', answers: [['reading:問題10:6', 1]], sittingId });
  assert.equal(practiceFromSnapshot(JSON.parse(JSON.stringify(snapshot))).sittingId, sittingId);
});

test('an explained result without its retest offers to ask for one', () => {
  const row = { question_id: 'vocab_grammar:問題1:1', is_correct: false, answered: true, user_answer: 'b', correct_answer: 'a', explanation: 'E', remediation_rule: 'R', explain_attempted: true };
  const page = (extra, rows = [row]) => renderResults({ meta: { level: 'N2', sitting: '2024-07' }, review: { score: { total: 0, max: 1, bySection: {} }, detailed_review: rows, ...extra } });
  const ask = /data-action="exam-view-detail"[^>]*>([^<]+)</;
  assert.match(page({})?.match(ask)?.[1] || '', /bài luyện tập củng cố/);
  assert.match(page({}, [{ ...row, explanation: '', explain_attempted: false }]).match(ask)[1], /giải thích/);
  const question = { prompt: '新', options: ['a', 'b', 'c', 'd'], answerIndex: 1 };
  assert.doesNotMatch(page({ retest_generated: true, retest_questions: [question] }), ask);
  assert.doesNotMatch(page({}, [{ ...row, explanation: '' }]), ask, 'the model had nothing to say: nothing to build a retest on');
});

test('the copy GitHub Pages publishes sends people to the real site, on the same page', () => {
  const boot = readFileSync(new URL('../js/boot.js', import.meta.url), 'utf8');
  const visit = (hostname) => {
    const went = [];
    const node = () => ({ setAttribute() {}, removeAttribute() {} });
    const window = { location: { hostname, hash: '#/lesson/k1d1', replace: (url) => went.push(url) }, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null }, addEventListener() {} };
    vm.runInNewContext(boot, { window, document: { documentElement: node(), createElement: node, head: { appendChild() {} } } });
    return went;
  };
  assert.deepEqual(visit('viet-09.github.io'), ['https://zitiuzan.vercel.app/#/lesson/k1d1']);
  for (const host of ['zitiuzan.vercel.app', 'localhost', 'someone-else.github.io']) assert.deepEqual(visit(host), []);
});
