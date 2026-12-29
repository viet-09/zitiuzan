// v71: hand-reviewed confusable pairs + repeated personal evidence.
// Spec: docs/V71_SPEC.md — cards only on a definite correct/chosen match, the
// personal label only from the second recorded confusion, local-only counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONFUSABLE_EVIDENCE_KEY, PERSONAL_THRESHOLD, applyConfusionEvidence, createEvidenceStore,
  matchConfusablePair, normalizePairs, personalPairs, renderConfusableCard,
} from '../js/confusable-pairs.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/confusable-pairs.json'), 'utf8'));
const pairs = normalizePairs(data);

test('v71: at least 24 hand-reviewed pairs across kanji, vocabulary and grammar', () => {
  assert.ok(pairs.length >= 24, `${pairs.length} pairs`);
  for (const kind of ['kanji', 'vocabulary', 'grammar']) {
    assert.ok(pairs.filter((pair) => pair.kind === kind).length >= 6, kind);
  }
  const ids = new Set(pairs.map((pair) => pair.id));
  assert.equal(ids.size, pairs.length, 'unique ids');
  for (const pair of pairs) {
    for (const side of [pair.a, pair.b]) {
      assert.ok(side.term && side.gloss && side.example, `${pair.id} side complete`);
      assert.doesNotMatch(side.example, /\{[^{}|]*$|\{\|/, `${pair.id} markup clean`);
    }
    assert.ok(pair.point.length >= 20 && pair.cue.length >= 10, `${pair.id} point/cue`);
    assert.notEqual(pair.a.term, pair.b.term);
  }
});

test('v71: every side of every pair occurs in the curriculum data', () => {
  const plain = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening']
    .map((cat) => fs.readFileSync(path.join(root, 'data/book', `${cat}.json`), 'utf8'))
    .join('').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1');
  for (const pair of pairs) {
    for (const side of [pair.a, pair.b]) assert.ok(plain.includes(side.term), `${pair.id}: ${side.term} in curriculum`);
  }
});

test('v71: a card matches only when correct and chosen are opposite sides', () => {
  const hit = matchConfusablePair(pairs, { correctAnswer: 'わけだ', selectedAnswer: 'はずだ' });
  assert.equal(hit?.pair.id, 'grammar-wakeda-hazuda');
  assert.equal(hit.correctSide.term, 'わけだ');
  assert.equal(hit.chosenSide.term, 'はずだ');
  // Either direction, furigana and punctuation tolerated.
  assert.equal(matchConfusablePair(pairs, { correctAnswer: '{機械|きかい}', selectedAnswer: '機会。' })?.pair.id, 'vocab-kikai-kikai');
  // Same side, unrelated, or missing answers never match.
  assert.equal(matchConfusablePair(pairs, { correctAnswer: 'わけだ', selectedAnswer: 'わけだ' }), null);
  assert.equal(matchConfusablePair(pairs, { correctAnswer: 'わけだ', selectedAnswer: 'ものだ' }), null);
  assert.equal(matchConfusablePair(pairs, { correctAnswer: '', selectedAnswer: 'はずだ' }), null);
  // Nested terms: に限り is its own side, not 限り.
  const nested = matchConfusablePair(pairs, { correctAnswer: '学生に限り無料', selectedAnswer: '学生限り無料' });
  assert.equal(nested?.correctSide.term, 'に限り');
});

test('v71: personal evidence needs a repeat before it is labelled personal', () => {
  let evidence = applyConfusionEvidence(null, 'grammar-wakeda-hazuda', new Date('2026-12-21T00:00:00Z'));
  assert.equal(personalPairs(pairs, evidence).length, 0, 'one confusion is not a pattern');
  evidence = applyConfusionEvidence(evidence, 'grammar-wakeda-hazuda', new Date('2026-12-22T00:00:00Z'));
  const personal = personalPairs(pairs, evidence);
  assert.equal(personal.length, 1);
  assert.equal(personal[0].count, PERSONAL_THRESHOLD);
  // Unknown ids and malformed storage never create evidence.
  assert.deepEqual(applyConfusionEvidence({ pairs: { nope: { n: 9 } } }, '', new Date()).pairs, {});
  const memory = new Map();
  const store = createEvidenceStore({ getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) });
  store.record('vocab-kikai-kikai');
  store.record('vocab-kikai-kikai');
  assert.equal(store.read().pairs['vocab-kikai-kikai'].n, 2);
  assert.ok(!memory.get(CONFUSABLE_EVIDENCE_KEY).includes('機械'), 'counts only, no answers stored');
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(CONFUSABLE_EVIDENCE_KEY), 'account-scoped');
});

test('v71: the contrast card shows both sides, the decisive point and the cue', () => {
  const pair = pairs.find((entry) => entry.id === 'grammar-wakeda-hazuda');
  const html = renderConfusableCard(pair, { count: 2 });
  assert.match(html, /data-confusable-pair="grammar-wakeda-hazuda"/);
  assert.match(html, /わけだ/);
  assert.match(html, /はずだ/);
  assert.match(html, /Bạn từng nhầm cặp này 2 lần/); // v100: evidence syncs since v98, no longer "on this device"
  assert.doesNotMatch(renderConfusableCard(pair, { count: 1 }), /Bạn từng nhầm/);
  assert.equal(renderConfusableCard(null), '');
});

test('v77: once the pairs are read, a wrong answer is counted before its own card is drawn', async () => {
  const values = new Map();
  const [realFetch, realStorage] = [globalThis.fetch, globalThis.localStorage];
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  globalThis.fetch = async () => ({ ok: true, json: async () => JSON.parse(fs.readFileSync(new URL('../data/confusable-pairs.json', import.meta.url), 'utf8')) });
  try {
    const fresh = await import('../js/confusable-pairs.js?fresh');
    const [pair] = await fresh.loadConfusablePairs();
    fresh.countConfusion({ correctAnswer: pair.a.term, selectedAnswer: pair.b.term });
    assert.equal(fresh.confusableEvidence.read().pairs[pair.id]?.n, 1);
  } finally {
    Object.assign(globalThis, { fetch: realFetch, localStorage: realStorage });
  }
});
