// js/confusable-pairs.js — v71 hand-reviewed pairs (data/confusable-pairs.json,
// optional fetch) + personal evidence {pairId:{n,lastDay}}, account-scoped and
// synced since v98. A card needs definite opposite sides; the label needs n≥2.
import { escapeHtml } from './html.js';
import { dayKey } from './local-days.js';

export const CONFUSABLE_EVIDENCE_KEY = 'n2_confusable_evidence_v1';
export const PERSONAL_THRESHOLD = 2;

const text = (v) => String(v ?? '').replace(/\{([^|}]+)\|[^}]+\}/g, '$1').replace(/[\s。、・／/「」『』()（）〜~…]/g, '');
const side = (s) => (s?.term && s.gloss && s.example
  ? { term: String(s.term), reading: String(s.reading || ''), gloss: String(s.gloss), example: String(s.example) } : null);

export function normalizePairs(data) {
  return (Array.isArray(data?.pairs) ? data.pairs : []).flatMap((p) => {
    const a = side(p?.a); const b = side(p?.b);
    return p?.id && a && b && a.term !== b.term && p.point && p.cue
      ? [{ id: String(p.id), kind: String(p.kind || ''), a, b, point: String(p.point), cue: String(p.cue) }] : [];
  });
}

// Which side a text names: term containment (longer term wins, equal is ambiguous),
// or (v100) exactly one side's reading, unless both sides share that reading.
function sideOf(pair, value) {
  const t = text(value);
  if (!t) return null;
  const hits = [pair.a, pair.b].filter((s) => t.includes(text(s.term)));
  if (hits.length === 1) return hits[0];
  if (hits.length === 2) {
    return hits[0].term.length === hits[1].term.length ? null : hits.sort((x, y) => y.term.length - x.term.length)[0];
  }
  const byReading = [pair.a, pair.b].filter((s) => String(s.reading || '').split('・').map(text).includes(t));
  return byReading.length === 1 ? byReading[0] : null;
}

export function matchConfusablePair(pairs, { correctAnswer, selectedAnswer } = {}) {
  for (const pair of pairs || []) {
    const correctSide = sideOf(pair, correctAnswer);
    const chosenSide = sideOf(pair, selectedAnswer);
    if (correctSide && chosenSide && correctSide !== chosenSide) return { pair, correctSide, chosenSide };
  }
  return null;
}

function normalizeEvidence(data) {
  const pairs = {};
  for (const [id, e] of Object.entries(data?.pairs || {})) {
    if (Number.isInteger(e?.n) && e.n >= 1 && typeof e.lastDay === 'string') pairs[id] = { n: Math.min(e.n, 999), lastDay: e.lastDay };
  }
  return { v: 1, pairs };
}

export function applyConfusionEvidence(data, pairId, now = new Date()) {
  const evidence = normalizeEvidence(data);
  if (pairId) {
    const e = evidence.pairs[pairId] || { n: 0, lastDay: '' };
    evidence.pairs[pairId] = { n: e.n + 1, lastDay: dayKey(now) };
  }
  return evidence;
}

export function createEvidenceStore(storage = globalThis.localStorage) {
  const read = () => { try { return normalizeEvidence(JSON.parse(storage?.getItem(CONFUSABLE_EVIDENCE_KEY) || 'null')); } catch { return { v: 1, pairs: {} }; } };
  return {
    read,
    record(pairId) {
      const next = applyConfusionEvidence(read(), pairId);
      try { storage?.setItem(CONFUSABLE_EVIDENCE_KEY, JSON.stringify(next)); } catch { /* best effort */ }
      return next;
    },
  };
}
export const confusableEvidence = createEvidenceStore();

export function personalPairs(pairs, evidence) {
  return (pairs || []).flatMap((pair) => {
    const count = evidence?.pairs?.[pair.id]?.n || 0;
    return count >= PERSONAL_THRESHOLD ? [{ pair, count }] : [];
  }).sort((x, y) => y.count - x.count);
}

let pairsPromise = null;
let loadedPairs = null;
/** The curated pairs, [] when the optional file cannot be read (no card, no breakage). */
export function loadConfusablePairs() {
  pairsPromise ||= fetch('data/confusable-pairs.json')
    .then((r) => (r.ok ? r.json() : null)).then(normalizePairs).catch(() => [])
    .then((pairs) => { loadedPairs = pairs; return pairs; });
  return pairsPromise;
}

/**
 * Counts a wrong answer that is the other side of a curated pair, on this device. At once when
 * the pairs are read: the card drawn with the answer shows the count.
 */
export function countConfusion(review) {
  const count = (pairs) => {
    const hit = matchConfusablePair(pairs, review);
    if (hit) confusableEvidence.record(hit.pair.id);
  };
  if (loadedPairs) count(loadedPairs);
  else void loadConfusablePairs().then(count);
}

export function renderConfusableCard(pair, { count = 0 } = {}) {
  if (!pair) return '';
  const cell = (s) => `<div class="confusable-side"><p class="confusable-term" lang="ja">${escapeHtml(s.term)}${s.reading ? ` <small>${escapeHtml(s.reading)}</small>` : ''}</p><p>${escapeHtml(s.gloss)}</p><p lang="ja">${escapeHtml(s.example)}</p></div>`;
  return `<aside class="confusable-card" data-confusable-pair="${escapeHtml(pair.id)}" aria-label="Cặp dễ nhầm">
    <p class="confusable-title">Cặp dễ nhầm${count >= PERSONAL_THRESHOLD ? ` · Bạn từng nhầm cặp này ${count} lần` : ''}</p>
    <div class="confusable-sides">${cell(pair.a)}${cell(pair.b)}</div>
    <p>${escapeHtml(pair.point)}</p><p class="confusable-cue">${escapeHtml(pair.cue)}</p></aside>`;
}

/** v100: one-line near-miss hint under a wrong answer. */
export function renderNearMissHint(hit) {
  if (!hit) return '';
  const side = (s) => `<strong lang="ja">${escapeHtml(s.term)}</strong> (${escapeHtml(s.gloss)})`;
  return `Gần đúng: bạn chọn ${side(hit.chosenSide)} — đáp án là ${side(hit.correctSide)}. ${escapeHtml(hit.pair.cue)}`;
}
