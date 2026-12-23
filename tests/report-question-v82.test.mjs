// v82: "Báo câu này" under the explanation of a wrong answer, and the bell's dot when one of the learner's
// messages has been answered. The dialog and the pages run in tests/e2e/report-question-v82.spec.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

globalThis.localStorage = createFakeStorage();

const { renderAnswerExplanation, reportLinkMarkup } = await import('../js/answer-explanation.js');
const { FEEDBACK_WAITING_KEY, markReleasesSeen, paintBell } = await import('../js/release-notes.js');
const { USER_SCOPED_STORAGE_KEYS } = await import('../js/account-storage.js');

test('a wrong answer can be reported with the id of its question', () => {
  const wrong = { isCorrect: false, correctAnswer: 'きそく', chosenAnswer: 'ぎそく' };
  assert.match(renderAnswerExplanation({ ...wrong, questionId: 'k1d2:q3' }), /<button type="button"[^>]* data-report="k1d2:q3">Báo câu này<\/button>/);
  assert.doesNotMatch(renderAnswerExplanation(wrong), /data-report/, 'no id, nothing to point at');
  assert.doesNotMatch(renderAnswerExplanation({ ...wrong, isCorrect: true, questionId: 'k1d2:q3' }), /data-report/, 'correct answers have no report link');
  assert.equal(reportLinkMarkup(''), '');
  assert.match(reportLinkMarkup('a"><img src=x>'), /data-report="a&quot;&gt;&lt;img src=x&gt;"/);
});

test('the bell says what waits behind it: a new release, an answer, both or neither', () => {
  const bell = { attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, toggleAttribute(name, on) { this[name] = on; } };
  globalThis.document = { getElementById: (id) => (id === 'btn-notices' ? bell : null) };
  const shows = (options) => { paintBell(options); return [bell['data-unseen'], bell.attributes['aria-label']]; };
  assert.deepEqual(shows(), [true, 'Thông báo và góp ý, có bản mới']);
  assert.deepEqual(shows({ replied: true }), [true, 'Thông báo và góp ý, có bản mới, có trả lời mới']);
  markReleasesSeen();
  assert.deepEqual(shows({ replied: true }), [true, 'Thông báo và góp ý, có trả lời mới']);
  assert.deepEqual(shows(), [false, 'Thông báo và góp ý']);
});

test('how many messages wait for an answer goes with the account', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(FEEDBACK_WAITING_KEY));
});
