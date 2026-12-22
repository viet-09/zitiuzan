// v84: one plan for the Today page and #/session, and the session's "Đề thật" step — who gets it,
// which question type, and how it takes turns with the other optional steps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { EXAM_STEP_LESSONS, examStep, stepDetail } = await import('../js/session-plan.js');
const { buildStudySession, optionalStepCap, withOptionalSteps } = await import('../js/study-session.js');
const { heldNoteText } = await import('../js/session-page.js');
const { LANGUAGE_MONDAI } = await import('../js/exam-score.js');

const lessons = JSON.parse(fs.readFileSync(new URL('../data/lessons.json', import.meta.url), 'utf8'));
const NOW = new Date(2026, 11, 23, 9, 0);
const finished = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, true]));
/** One drilled set: `right` of `total`, `days` ago. */
const set = (right, total, days) => ({ t: NOW.getTime() - days * 86_400_000, v: [right, total] });
/** Every type of 問題1–8 drilled yesterday, all right, except what `rows` says. */
const allDone = (rows = {}) => Object.fromEntries(LANGUAGE_MONDAI.slice(0, 8).map(({ key }) => [`${key}|2012-07`, rows[key] || set(5, 5, 1)]));
const typeOf = (drills) => examStep({ drills, progress: finished(20), now: NOW }).type;

test('real exam questions come once there is something to test: twelve lessons, or an exam or drill before', () => {
  assert.equal(examStep({ now: NOW }), null);
  assert.equal(examStep({ progress: { ...finished(EXAM_STEP_LESSONS - 1), v1d1: false }, now: NOW }), null);
  assert.ok(examStep({ progress: finished(EXAM_STEP_LESSONS), now: NOW }));
  assert.ok(examStep({ history: [{ id: 'a' }], now: NOW }));
  assert.ok(examStep({ drills: { 'usage|2012-07': set(1, 5, 3) }, now: NOW }));
  // A 15-minute session keeps its time for the lesson.
  assert.equal(examStep({ progress: finished(20), minutes: 15, now: NOW }), null);
});

test('a type never done comes first, in the order of the paper', () => {
  assert.equal(typeOf({}), 'kanji-reading');
  assert.equal(typeOf({ 'kanji-reading|2012-07': set(0, 5, 1), 'word-formation|2012-07': set(0, 5, 1) }), 'orthography');
  // Reading passages and 文章の文法 are longer than a step: never offered.
  const { 'usage|2012-07': _left, ...rest } = allDone();
  assert.equal(typeOf(rest), 'usage');
});

test('then the weakest over its last two sets, and waiting counts, so no type is forgotten', () => {
  assert.equal(typeOf(allDone({ context: set(2, 7, 1) })), 'context');
  // Two good sets since: the old bad one is not held against it.
  assert.equal(typeOf({ ...allDone({ context: set(0, 7, 30), paraphrase: set(3, 5, 1) }), 'context|2013-07': set(7, 7, 2), 'context|2014-07': set(7, 7, 1) }), 'paraphrase');
  // 40 % wrong yesterday is 45 points; ten days without a set is 50.
  assert.equal(typeOf(allDone({ context: set(3, 5, 1), orthography: set(5, 5, 10) })), 'orthography');
});

test('the step says its length, and asks for its place more the longer no set was done', () => {
  const step = examStep({ progress: finished(20), now: NOW });
  assert.deepEqual(step, { kind: 'exam', phase: 'exam', title: 'Đề thật', type: 'kanji-reading', minutes: 3, need: 2 });
  assert.equal(examStep({ drills: allDone({ 'grammar-form': set(0, 12, 1) }), now: NOW }).minutes, 7);
  assert.equal(examStep({ drills: allDone(), now: NOW }).need, 0.25);
  assert.equal(examStep({ drills: { 'usage|2012-07': set(5, 5, 30) }, now: NOW }).need, 2);
  assert.match(stepDetail(step), /Đọc Hán tự/);
});

test('it is one optional step among the others: before the lessons, within the cap, and said when it waits', () => {
  const plan = buildStudySession({ lessons, reviews: [], now: NOW, minutes: 30 });
  const exam = examStep({ progress: finished(20), now: NOW });
  const session = withOptionalSteps(plan, { now: NOW, exam });
  const kinds = session.steps.map((step) => step.kind);
  assert.equal(kinds.filter((kind) => kind === 'exam').length, 1);
  assert.ok(kinds.indexOf('exam') < kinds.indexOf('lesson'));
  // Room is made for it even when another step has the day's turn.
  const both = withOptionalSteps(plan, { now: NOW, exam: { ...exam, minutes: 7 }, dictation: { kind: 'dictation', phase: 'dictation', title: 'Nghe chép', minutes: 3 } });
  assert.deepEqual([...both.optional.chosen].sort(), ['dictation', 'exam']);
  assert.ok(session.steps.reduce((sum, step) => sum + step.minutes, 0) <= 30);
  assert.ok(session.optional.chosen.length <= optionalStepCap(30));
  assert.match(heldNoteText({ held: ['exam'] }), /Đề thật cho ngày khác/);
  assert.doesNotMatch(heldNoteText({ held: ['exam', 'dictation'] }), /Mục đến hạn/);
});

test('the Today page starts the very plan #/session lists', () => {
  const source = (file) => fs.readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8');
  for (const file of ['dashboard.js', 'session-page.js']) {
    assert.match(source(file), /import \{[^}]*\btodaysPlan\b[^}]*\} from '\.\/session-plan\.js'/, file);
    assert.doesNotMatch(source(file), /buildStudySession\(/, `${file} builds no plan of its own`);
  }
});
