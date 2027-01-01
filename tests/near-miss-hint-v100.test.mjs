// v100: a one-line near-miss hint at the moment of a wrong answer, when the
// chosen and correct answers are opposite sides of a hand-reviewed confusable
// pair (Bunpro-style alternate-answer hints, authored, no AI quota).
// Spec: docs/V100_SPEC.md, issue #17.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchConfusablePair, normalizePairs, renderConfusableCard, renderNearMissHint } from '../js/confusable-pairs.js';
import { renderAnswerExplanation } from '../js/answer-explanation.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const pairs = normalizePairs(JSON.parse(read('data/confusable-pairs.json')));

test('v100: a wrong answer carries a near-miss placeholder, a right one never does', () => {
  const wrong = renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'わけだ', chosenAnswer: 'はずだ',
    explanation: 'わけだ là kết luận rút ra từ tình huống.', questionId: 'g1d1:q1',
  });
  assert.match(wrong, /data-near-miss-hint/);
  assert.match(wrong, /data-correct="%E3%82%8F%E3%81%91%E3%81%A0"/);
  assert.match(wrong, /data-chosen="%E3%81%AF%E3%81%9A%E3%81%A0"/);
  // Simple + correct stays compact (QUANG's rule): no hint, no explanation.
  const right = renderAnswerExplanation({ isCorrect: true, correctAnswer: 'わけだ', chosenAnswer: 'わけだ' });
  assert.doesNotMatch(right, /data-near-miss-hint/);
  // Missing chosen answer or an explicit opt-out (notebook shows the full card).
  assert.doesNotMatch(renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'わけだ', chosenAnswer: '', explanation: 'x',
  }), /data-near-miss-hint/);
  assert.doesNotMatch(renderAnswerExplanation({
    isCorrect: false, correctAnswer: 'わけだ', chosenAnswer: 'はずだ', explanation: 'x', nearMiss: false,
  }), /data-near-miss-hint/);
  // Placeholder answers are escaped like every other attribute.
  const evil = renderAnswerExplanation({
    isCorrect: false, correctAnswer: '"><script>alert(1)</script>', chosenAnswer: 'はずだ', explanation: 'x',
  });
  assert.doesNotMatch(evil, /<script>/);
});

test('v100: pairs also match by reading when the two sides read differently', () => {
  // Kanji-reading questions offer readings, not the kanji themselves.
  const hit = matchConfusablePair(pairs, { correctAnswer: 'すてる', selectedAnswer: 'ひろう' });
  assert.equal(hit?.pair.id, 'kanji-suteru-hirou');
  assert.equal(hit.correctSide.term, '捨');
  assert.equal(hit.chosenSide.term, '拾');
  // A side with several readings matches any one of them.
  assert.equal(matchConfusablePair(pairs, { correctAnswer: 'まだ', selectedAnswer: 'すえ' })?.pair.id, 'kanji-mi-matsu');
  // Same reading on both sides is ambiguous: never guess from the reading.
  assert.equal(matchConfusablePair(pairs, { correctAnswer: 'きかい', selectedAnswer: 'きかい' }), null);
  assert.equal(matchConfusablePair(pairs, { correctAnswer: 'ケン', selectedAnswer: 'ケン' }), null);
  // Term matching is unchanged, including the longer-term-wins rule.
  assert.equal(matchConfusablePair(pairs, { correctAnswer: '学生に限り無料', selectedAnswer: '学生限り無料' })?.correctSide.term, 'に限り');
});

test('v100: the hint names the chosen side, the correct side and the cue', () => {
  const hit = matchConfusablePair(pairs, { correctAnswer: 'わけだ', selectedAnswer: 'はずだ' });
  const html = renderNearMissHint(hit);
  assert.match(html, /Gần đúng/);
  assert.match(html, /bạn chọn/);
  assert.match(html, /はずだ/);
  assert.match(html, /わけだ/);
  assert.ok(html.includes(hit.pair.cue), 'the authored cue is shown');
  assert.equal(renderNearMissHint(null), '');
});

test('v100: the confusable card no longer claims the count is only on this device', () => {
  const pair = pairs.find((entry) => entry.id === 'grammar-wakeda-hazuda');
  const html = renderConfusableCard(pair, { count: 2 });
  assert.match(html, /Bạn từng nhầm cặp này 2 lần/);
  assert.doesNotMatch(html, /trên máy này/, 'evidence syncs since v98');
});

test('v100: hydration is lazy, the watcher sees placeholders, the notebook opts out', () => {
  const explanation = read('js/answer-explanation.js');
  assert.match(explanation, /data-near-miss-hint/, 'placeholder rendered with the explanation');
  assert.match(explanation, /import\('\.\/confusable-pairs\.js'\)/, 'pairs load lazily, off the first screen');
  assert.match(read('js/learning-features.js'), /data-near-miss-hint/, 'watcher hydrates near-miss placeholders');
  assert.match(read('js/notebook-page.js'), /nearMiss: false/, 'notebook keeps the full card only');
});
