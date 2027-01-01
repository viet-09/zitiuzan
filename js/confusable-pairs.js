// Hand-reviewed confusable pairs + personal evidence (label needs n≥2).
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

// v109 derived near-miss: both answers in the book word index, uniquely read
// (furigana may resolve ambiguity), one kanji apart or same reading.
const hira=(v)=>String(v??'').replace(/[\u30a1-\u30f6]/g,(c)=>String.fromCodePoint(c.codePointAt(0)-96));
const unlabel=(v)=>String(v??'').trim().replace(/^(?:[a-dA-D1-4①-⑳][.)．、:]?\s*)/,'');
const surface=(v)=>unlabel(v).replace(/\{([^{}|]+)\|[^{}]*\}/g,'$1').replace(/<[^>]+>/g,'').trim();
function furiReading(v){const raw=unlabel(v);if(!raw.includes('{'))return'';let out='',last=0;
 for(const m of raw.matchAll(/\{([^{}|]+)\|([^{}]*)\}/g)){const between=raw.slice(last,m.index);
  if(/\p{Script=Han}/u.test(between))return'';out+=between+m[2];last=m.index+m[0].length;}
 const tail=raw.slice(last);return /\p{Script=Han}/u.test(tail)?'':hira(out+tail);}
export function normalizeNearMissIndex(data){const words=new Map(),similar=new Map();
 for(const [jp,entries] of Object.entries(data?.words||{})){const list=(Array.isArray(entries)?entries:[])
  .filter((e)=>Array.isArray(e)&&e[0]&&e[1]).map(([reading,gloss])=>({jp,reading:hira(reading),gloss:String(gloss)}));
  if(list.length)words.set(jp,list);}
 for(const [ch,others] of Object.entries(data?.similar||{}))if(others&&typeof others==='object')similar.set(ch,others);
 return {words,similar};}
function lookup(index,answer){const list=index?.words?.get(surface(answer))||[];
 if(!list.length)return null;
 return new Set(list.map((e)=>e.reading)).size===1?list[0]
  :list.find((e)=>e.reading===furiReading(answer))||null;}
export function matchDerivedNearMiss(index,{correctAnswer,selectedAnswer}={}){
 const correct=lookup(index,correctAnswer),chosen=lookup(index,selectedAnswer);
 if(!correct||!chosen||correct.jp===chosen.jp)return null;
 const x=[...correct.jp],y=[...chosen.jp];let diff=null;
 if(x.length===y.length)for(let i=0;i<x.length;i++){if(x[i]===y[i])continue;
  if(diff||!/\p{Script=Han}/u.test(x[i]+y[i])){diff=null;break;}diff=[x[i],y[i]];}
 const relation=diff?'one-kanji':correct.reading===chosen.reading?'same-reading':null;
 if(!relation)return null;
 const lookAlike=Boolean(diff&&(index.similar.get(diff[0])?.[diff[1]]>=0.5||index.similar.get(diff[1])?.[diff[0]]>=0.5));
 return {correct,chosen,relation,lookAlike};}
export function renderDerivedNearMissHint(hit){if(!hit)return'';
 const side=(s)=>`<strong lang="ja">${escapeHtml(s.jp)}</strong> (${escapeHtml(s.reading)} · ${escapeHtml(s.gloss)})`;
 const note=hit.relation==='same-reading'?'Hai từ đọc giống nhau, khác mặt chữ.'
  :`Hai từ chỉ khác một chữ Hán${hit.lookAlike?', hai chữ trông giống nhau':''}.`;
 return `Gần đúng: bạn chọn ${side(hit.chosen)} — đáp án là ${side(hit.correct)}. ${note}`;}
let nearMissPromise=null;
export function loadNearMissIndex(){nearMissPromise||=fetch('data/near-miss-index.json')
 .then((r)=>(r.ok?r.json():null)).then((d)=>(d?normalizeNearMissIndex(d):null)).catch(()=>null);
 return nearMissPromise;}
