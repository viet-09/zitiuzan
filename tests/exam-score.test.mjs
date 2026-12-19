// js/exam-score.js: the JLPT N2 estimate (scaling, pass rule), the 問題 breakdown and the
// pass likelihood — and that the Edge Functions run the very same file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PASS_SECTION, PASS_TOTAL, SECTION_MAX, SCORED_SECTIONS, attemptEstimate, cleanSectionMs, estimateFromScore, isEstimate,
  likelihoodBand, mondaiBreakdown, mondaiType, normalCdf, numberingEra, parseQuestionId, passLikelihood, passVerdict,
  questionWeight, scaleSection, scaledEstimate, weakMondai,
} from '../js/exam-score.js';

test('the Edge Functions run a byte-identical copy of js/exam-score.js', () => {
  assert.equal(fs.readFileSync('supabase/functions/_shared/exam-score.js', 'utf8'), fs.readFileSync('js/exam-score.js', 'utf8'),
    'edit js/exam-score.js and copy it to supabase/functions/_shared/exam-score.js');
});

test('a section maps 0..possible onto 0..60, monotone, ends pinned, halves rounded up', () => {
  for (const possible of [1, 5, 8, 21, 32, 56, 60, 77]) {
    let previous = -1;
    for (let earned = 0; earned <= possible; earned += 1) {
      const scaled = scaleSection(earned, possible);
      assert.ok(Number.isInteger(scaled) && scaled >= 0 && scaled <= SECTION_MAX);
      assert.ok(scaled >= previous, `monotone at ${earned}/${possible}`);
      previous = scaled;
    }
    assert.equal(scaleSection(0, possible), 0);
    assert.equal(scaleSection(possible, possible), 60);
  }
  assert.equal(scaleSection(1, 8), 8, '7.5 rounds up');
  assert.equal(scaleSection(3, 8), 23, '22.5 rounds up');
  assert.equal(scaleSection(12, 10), 60, 'never above 60');
  assert.equal(scaleSection(-2, 10), 0);
  assert.equal(scaleSection(3, 0), null, 'nothing gradable is unknown, not 0');
  assert.equal(scaleSection(3, Number.NaN), null);
});

test('the pass rule: total 90+ and every section 19+', () => {
  assert.equal(passVerdict({ language: 30, reading: 30, listening: 30 }), true);
  assert.equal(passVerdict({ language: 30, reading: 30, listening: 29 }), false, '89 fails');
  assert.equal(passVerdict({ language: 19, reading: 41, listening: 30 }), true, 'exactly 19 passes');
  assert.equal(passVerdict({ language: 18, reading: 60, listening: 60 }), false, '138 with a section at 18 fails');
  assert.equal(passVerdict({ language: 50, reading: 50, listening: null }), null, 'unknown while a section is missing');
  assert.equal(passVerdict({ language: 10, reading: 50, listening: null }), false, 'a known section under 19 already fails');
  assert.equal(PASS_TOTAL, 90);
  assert.equal(PASS_SECTION, 19);
});

test('the estimate of a graded attempt, from points or from the score', () => {
  const estimate = scaledEstimate({ vocab_grammar: { correct: 40, total: 56 }, reading: { correct: 12, total: 21 }, listening: { correct: 20, total: 32 } });
  assert.deepEqual(Object.fromEntries(Object.entries(estimate.sections).map(([id, v]) => [id, v.scaled])), { language: 43, reading: 34, listening: 38 });
  assert.equal(estimate.total, 115);
  assert.equal(estimate.pass, true);
  assert.equal(estimate.complete, true);
  assert.equal(estimate.method, 'proportional');
  const partial = scaledEstimate({ vocab_grammar: { correct: 10, total: 56 } }, { method: 'weighted' });
  assert.equal(partial.complete, false);
  assert.equal(partial.total, null);
  assert.equal(partial.pass, false, 'language at 11 fails whatever the rest');
  assert.equal(partial.method, 'weighted');
  assert.equal(estimateFromScore({ total: 1 }), null);
  assert.deepEqual(estimateFromScore({ bySection: { reading: { correct: 3, total: 4 } } }).sections.reading, { raw: 3, max: 4, scaled: 45 });
});

test('a stored estimate is used only when well-formed, and its total and verdict are recomputed', () => {
  const stored = scaledEstimate({ vocab_grammar: { correct: 1, total: 2 }, reading: { correct: 1, total: 2 }, listening: { correct: 1, total: 2 } });
  const forged = { ...stored, total: 180, pass: true };
  assert.equal(attemptEstimate({ estimate: forged }).total, 90);
  assert.equal(attemptEstimate({ estimate: forged }).pass, true);
  const broken = { sections: { language: { scaled: 75 }, reading: { scaled: 1 }, listening: { scaled: 1 } } };
  assert.equal(isEstimate(broken), false);
  const score = { bySection: { vocab_grammar: { correct: 0, total: 2 }, reading: { correct: 0, total: 2 }, listening: { correct: 0, total: 2 } } };
  assert.equal(attemptEstimate({ estimate: broken, score }).total, 0, 'falls back to the score');
  assert.equal(attemptEstimate({}), null);
});

test('question weights: the question, else its part, else 1', () => {
  assert.equal(questionWeight({ weight: 2 }, { weight: 3 }), 2);
  assert.equal(questionWeight({}, { weight: 3 }), 3);
  assert.equal(questionWeight({}, {}), 1);
  for (const bad of [0, -1, 'x', 1000, Number.NaN, null]) assert.equal(questionWeight({ weight: bad }, {}), 1, String(bad));
});

test('問題 types in the old (with 語形成) and the new numbering, with their drills', () => {
  const old = { vocab_grammar: ['問題1', '問題3', '問題9'], reading: ['問題10', '問題14'], listening: ['問題1'] };
  const fresh = { vocab_grammar: ['問題1', '問題8'], reading: ['問題9', '問題13'] };
  assert.equal(numberingEra(old), 'old');
  assert.equal(numberingEra(fresh), 'new');
  assert.equal(mondaiType('vocab_grammar', '問題3', old).key, 'word-formation');
  assert.equal(mondaiType('vocab_grammar', '問題3', fresh).key, 'context');
  assert.equal(mondaiType('vocab_grammar', '問題8', old).href, '#/grammar/order');
  assert.equal(mondaiType('vocab_grammar', '問題7', fresh).href, '#/grammar/order');
  assert.equal(mondaiType('vocab_grammar', '問題1', old).href, '#/kanji/reading');
  assert.equal(mondaiType('reading', '問題14', old).key, 'reading-info');
  assert.equal(mondaiType('reading', '問題13', fresh).key, 'reading-info');
  assert.equal(mondaiType('reading', '問題9', fresh).key, 'reading-short');
  assert.equal(mondaiType('listening', '問題4', old).ja, '即時応答');
  const unknown = mondaiType('listening', '問題9', old);
  assert.equal(unknown.href, '');
  assert.equal(unknown.label, '問題9');
  for (const section of ['vocab_grammar', 'reading', 'listening']) {
    for (let n = 1; n <= 14; n += 1) {
      const type = mondaiType(section, `問題${n}`, old);
      assert.ok(!type.href || /^#\/(kanji|vocab|grammar|curriculum)\//.test(type.href), type.href);
    }
  }
});

test('question ids parse back to section, part and number', () => {
  assert.deepEqual(parseQuestionId('vocab_grammar:問題1:3'), { section: 'vocab_grammar', part: '問題1', number: 3 });
  assert.equal(parseQuestionId('nope'), null);
  assert.equal(parseQuestionId('a:b:x'), null);
});

test('the breakdown counts right, wrong and blank per 問題 in exam order', () => {
  const rows = [
    { question_id: 'listening:問題1:1', is_correct: true, answered: true },
    { question_id: 'vocab_grammar:問題2:6', is_correct: false, answered: true },
    { question_id: 'vocab_grammar:問題2:7', is_correct: false, answered: false },
    { question_id: 'vocab_grammar:問題10:60', is_correct: false, user_answer: 'x' },
    { question_id: 'vocab_grammar:問題2:8', is_correct: false, user_answer: '(không trả lời)' },
    { question_id: 'vocab_grammar:問題1:1', is_correct: true, answered: true },
    { question_id: 'broken' },
  ];
  const breakdown = mondaiBreakdown(rows);
  assert.deepEqual(breakdown.map((b) => `${b.section}:${b.part}`), ['vocab_grammar:問題1', 'vocab_grammar:問題2', 'vocab_grammar:問題10', 'listening:問題1']);
  const second = breakdown[1];
  assert.deepEqual([second.total, second.correct, second.wrong, second.blank, second.accuracy], [3, 0, 1, 2, 0]);
  assert.equal(second.type.key, 'orthography');
  const weak = weakMondai(breakdown);
  assert.deepEqual(weak.map((b) => b.part), ['問題2'], 'one-question parts are too small to call weak');
  assert.deepEqual(mondaiBreakdown(null), []);
});

test('the normal CDF is accurate enough', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normalCdf(1.6448536) - 0.95) < 1e-6);
  assert.ok(Math.abs(normalCdf(-1.959964) - 0.025) < 1e-6);
});

const NOW = Date.parse('2026-12-19T03:00:00Z');
const attempt = (daysAgo, l, r, s, extra = {}) => ({
  created_at: new Date(NOW - daysAgo * 86_400_000).toISOString(), jlpt_level: 'N2',
  score: { bySection: { vocab_grammar: { correct: l, total: 60 }, reading: { correct: r, total: 60 }, listening: { correct: s, total: 60 } } },
  ...extra,
});

test('the pass likelihood needs a complete recent attempt', () => {
  assert.deepEqual(passLikelihood([], { now: NOW }), { status: 'insufficient', reason: 'no-complete-attempt' });
  const partial = { created_at: new Date(NOW).toISOString(), score: { bySection: { reading: { correct: 30, total: 60 } } } };
  assert.equal(passLikelihood([partial], { now: NOW }).status, 'insufficient');
  assert.equal(passLikelihood([attempt(200, 50, 50, 50)], { now: NOW }).status, 'insufficient', 'older than 180 days');
  assert.equal(passLikelihood([attempt(1, 50, 50, 50, { jlpt_level: 'N3' })], { now: NOW }).status, 'insufficient');
});

test('the pass likelihood stays between 5 % and 95 %, rises with scores, and never says certain', () => {
  const low = passLikelihood([attempt(1, 10, 10, 10)], { now: NOW });
  const high = passLikelihood([attempt(1, 58, 58, 58)], { now: NOW });
  assert.equal(low.probability, 0.05);
  // v58: one sitting is one sitting — never more than 80 % from a single attempt.
  assert.equal(high.probability, 0.8);
  assert.equal(high.basis.cap, 0.8);
  const highThree = passLikelihood([attempt(1, 58, 58, 58), attempt(8, 58, 58, 58), attempt(15, 58, 58, 58)], { now: NOW });
  assert.equal(highThree.probability, 0.95);
  let previous = 0;
  for (let s = 10; s <= 58; s += 4) {
    const { probability } = passLikelihood([attempt(1, s, s, s)], { now: NOW });
    assert.ok(probability >= previous, `monotone at ${s}`);
    assert.equal(Math.round(probability * 20), probability * 20, 'rounded to 5 %');
    previous = probability;
  }
  for (const p of [0.05, 0.3, 0.5, 0.7, 0.95]) assert.doesNotMatch(likelihoodBand(p), /chắc chắn|đỗ chắc/i);
});

test('v58: no 95 % from little evidence — the cap grows with real-mode attempts, practice counts half', () => {
  const strong = (daysAgo, mode = 'real') => attempt(daysAgo, 50, 50, 50, { mode });
  assert.equal(passLikelihood([strong(1)], { now: NOW }).probability, 0.8);
  assert.equal(passLikelihood([strong(1, 'practice')], { now: NOW }).probability, 0.7);
  assert.equal(passLikelihood([strong(1), strong(3)], { now: NOW }).probability, 0.9);
  assert.equal(passLikelihood([strong(1, 'practice'), strong(3, 'practice')], { now: NOW }).probability, 0.8);
  assert.equal(passLikelihood([strong(1), strong(3), strong(5)], { now: NOW }).probability, 0.95);
  // A single practice sitting is less sure than a single real one, also at the same scores.
  const real = passLikelihood([attempt(1, 30, 30, 30)], { now: NOW });
  const practice = passLikelihood([attempt(1, 30, 30, 30, { mode: 'practice' })], { now: NOW });
  assert.ok(practice.margin > real.margin);
});

test('v58: a better score never lowers the likelihood (any attempt, any section)', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const sections = [['vocab_grammar', 'language'], ['reading', 'reading'], ['listening', 'listening']];
  for (let run = 0; run < 3000; run += 1) {
    const list = Array.from({ length: 1 + Math.floor(random() * 5) }, (_, i) => attempt(1 + i * 6, ...[0, 1, 2].map(() => Math.floor(random() * 61)), { mode: random() < 0.3 ? 'practice' : 'real' }));
    const which = Math.floor(random() * list.length);
    const [content] = sections[Math.floor(random() * 3)];
    const better = structuredClone(list);
    const bucket = better[which].score.bySection[content];
    if (bucket.correct >= 60) continue;
    bucket.correct = Math.min(60, bucket.correct + 1 + Math.floor(random() * 15));
    const before = passLikelihood(list, { now: NOW }).probability;
    const after = passLikelihood(better, { now: NOW }).probability;
    assert.ok(after >= before, `${JSON.stringify(list.map((a) => [a.mode, Object.values(a.score.bySection).map((b) => b.correct)]))} #${which} ${content} → ${bucket.correct}: ${before} → ${after}`);
  }
});

test('a weak section pulls the likelihood down even when the total clears 90', () => {
  const balanced = passLikelihood([attempt(1, 33, 33, 33)], { now: NOW });
  const lopsided = passLikelihood([attempt(1, 50, 50, 19)], { now: NOW });
  assert.ok(lopsided.probability < balanced.probability || lopsided.probability <= 0.6);
  assert.equal(lopsided.weakest, 'listening');
});

test('more and consistent evidence narrows the margin; practice and stale attempts count less', () => {
  const one = passLikelihood([attempt(1, 33, 33, 33)], { now: NOW });
  const three = passLikelihood([attempt(1, 33, 33, 33), attempt(5, 33, 33, 33), attempt(9, 33, 33, 33)], { now: NOW });
  assert.ok(three.margin < one.margin);
  const stale = passLikelihood([attempt(90, 33, 33, 33)], { now: NOW });
  assert.ok(stale.margin > one.margin);
  assert.equal(stale.basis.staleDays, 90);
  // A strong practice sitting and a weak real one: the real one weighs more.
  const mixed = passLikelihood([attempt(1, 55, 55, 55, { mode: 'practice' }), attempt(2, 25, 25, 25)], { now: NOW });
  assert.ok(mixed.projected.total < (165 + 75) / 2);
  assert.equal(mixed.basis.practice, 1);
  // Only the five newest count.
  const many = passLikelihood([...Array.from({ length: 5 }, (_, i) => attempt(i + 1, 40, 40, 40)), attempt(10, 0, 0, 0)], { now: NOW });
  assert.equal(many.basis.attempts, 5);
  assert.equal(many.projected.total, 120);
});

test('FSRS recall moves the 言語知識 projection by at most 3 points, and only with enough items', () => {
  const base = passLikelihood([attempt(1, 30, 30, 30)], { now: NOW });
  const weak = passLikelihood([attempt(1, 30, 30, 30)], { now: NOW, recall: 0.5, recallItems: 100 });
  const strong = passLikelihood([attempt(1, 30, 30, 30)], { now: NOW, recall: 0.99, recallItems: 100 });
  const few = passLikelihood([attempt(1, 30, 30, 30)], { now: NOW, recall: 0.5, recallItems: 5 });
  assert.equal(weak.projected.sections.language, 27);
  assert.equal(strong.projected.sections.language, 33);
  assert.equal(few.projected.sections.language, 30);
  assert.equal(few.basis.recall, null);
  assert.equal(weak.basis.recallShift, -3);
  assert.ok(weak.probability <= base.probability && base.probability <= strong.probability);
  assert.equal(SCORED_SECTIONS.length, 3);
});

test('time per section is cleaned: known sections, whole ms, at most 4 hours', () => {
  assert.deepEqual(cleanSectionMs({ vocab_grammar: 1000.6, reading: -1, listening: 9e9, other: 5 }), { vocab_grammar: 1001, listening: 4 * 3_600_000 });
  assert.deepEqual(cleanSectionMs([1, 2]), {});
  assert.deepEqual(cleanSectionMs(null), {});
});

test('v58: weighted points summed in floating point still round a half up (18.5 → 19 passes the floor)', () => {
  // 37 of 120 questions worth 0.1 each: 60 × 3.7 ÷ 12 = 18.5 exactly, but the sums carry float error.
  const sum = (count, weight) => Array.from({ length: count }).reduce((total) => total + weight, 0);
  assert.equal(scaleSection(sum(37, 0.1), sum(120, 0.1)), 19);
  assert.equal(scaleSection(sum(2, 0.1), sum(16, 0.1)), 8);
  for (const weight of [0.1, 0.2, 0.3, 0.7, 1.1, 1.3, 2.3]) {
    for (let n = 1; n <= 120; n += 1) {
      for (let k = 0; k <= n; k += 1) {
        assert.equal(scaleSection(sum(k, weight), sum(n, weight)), Math.floor((120 * k + n) / (2 * n)), `${k}/${n} × ${weight}`);
      }
    }
  }
  const estimate = scaledEstimate({ vocab_grammar: { correct: sum(37, 0.1), total: sum(120, 0.1) }, reading: { correct: 40, total: 60 }, listening: { correct: 40, total: 60 } }, { method: 'weighted' });
  assert.equal(estimate.sections.language.scaled, 19);
  assert.equal(estimate.pass, true);
});
