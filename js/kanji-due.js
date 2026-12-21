// js/kanji-due.js — which kanji recall cards are due, and the clean-word rule that
// decides a card can be asked. Kept apart from js/kanji-study.js (v76, like
// js/vocab-due.js) so the dashboard's daily session can count due kanji without
// loading the drills' model and the kanji index on the first screen.

import { dueCutoff } from './learning-engine.js';
import { toHiragana } from './search-index.js';

const HAN = /\p{Script=Han}/u;
const KANA_WORD = /^[\u3041-\u3096\u30A1-\u30FAー]+$/u;
const OPEN = '(（';
const CLOSE = ')）';
const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1').replace(/<\/?s>/g, '').trim();
const hanOf = (text) => [...String(text ?? '')].filter((ch) => HAN.test(ch));
const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

// --- words ---

/** Splits on ／ and / outside brackets. */
function alternatives(value) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of String(value ?? '')) {
    if (OPEN.includes(ch)) depth += 1;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    if (!depth && (ch === '／' || ch === '/' || ch === '\n')) {
      parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

/** `text` with its bracketed parts removed, and what they held (in order). */
function stripBrackets(text) {
  const removed = [];
  const kept = String(text).replace(/[(（]([^()（）]*)[)）]/g, (match, inner, offset) => {
    removed.push({ inner, at: offset === 0 ? 'start' : 'other' });
    return '';
  });
  return { kept, removed };
}

const AFFIX = /[〜～~]/g;

/**
 * A book headword as a drillable word: { jp, reading } with the book's notation taken out
 * — alternatives (無料／ただ → 無料), a grammatical tail (安静(な)), a usage prefix
 * ((～に)関する → 関する, its に also dropped from the reading), affix marks (〜付き) —
 * or null when what is left is not a plain word in kanji with a kana reading: a bare
 * affix (〜化), a number (1万円札), a reading that does not hold the word's own kana.
 */
export function cleanWord(jp, reading) {
  const forms = alternatives(plain(jp).normalize('NFC'));
  const readings = alternatives(String(reading ?? '').normalize('NFC'));
  if (!forms.length || !readings.length) return null;
  const rawJp = forms[0];
  let read = readings.length === forms.length || readings.length === 1 ? readings[0] : '';
  if (!read) return null;
  const affixed = AFFIX.test(rawJp);
  AFFIX.lastIndex = 0;
  const { kept, removed } = stripBrackets(rawJp);
  let word = kept.replace(AFFIX, '').replace(/\s+/g, '');
  read = stripBrackets(read).kept.replace(AFFIX, '').replace(/\s+/g, '');
  for (const { inner, at } of removed) {
    const kana = toHiragana(inner.replace(AFFIX, '').replace(/[・、,]/g, ''));
    if (!kana || !/^[\u3041-\u3096]+$/u.test(kana)) continue;
    // "(～に)関する" is read にかんする, "保守的(な)" ほしゅてきな: the bracketed kana goes too.
    if (at === 'start' && toHiragana(read).startsWith(kana) && !toHiragana(word).startsWith(kana)) read = read.slice(kana.length);
    else if (at !== 'start' && toHiragana(read).endsWith(kana) && !toHiragana(word).endsWith(kana)) read = read.slice(0, -kana.length);
  }
  if (!word || !read || !HAN.test(word) || !KANA_WORD.test(read)) return null;
  if (/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]/u.test(word)) return null;
  if (affixed && hanOf(word).length === word.length && word.length === 1) return null;
  // The word's own kana (okurigana, katakana) must all be in its reading, in order.
  const own = toHiragana([...word].filter((ch) => !HAN.test(ch) && ch !== '々').join(''));
  const readKana = toHiragana(read);
  let at = 0;
  for (const ch of own) {
    at = readKana.indexOf(ch, at);
    if (at < 0) return null;
    at += 1;
  }
  if (readKana.length < hanOf(word).length) return null;
  return { jp: word, reading: read };
}

/** Is a recall card of the kanji book (a kanji or one of its words) due by today's end? */
export function isDueKanjiCard(review, now = new Date()) {
  return review?.source === 'flashcard' && review.categoryId === 'kanji' && /:f:(?:word|kanji):/.test(review.key || '')
    && time(review.dueAt) > 0 && time(review.dueAt) <= dueCutoff(now);
}

/** The kanji book's word cards due today that a drill can ask, from the records alone. */
export function dueKanjiWordReviews(reviews, now = new Date()) {
  return (Array.isArray(reviews) ? reviews : [])
    .filter((review) => isDueKanjiCard(review, now) && /:f:word:/.test(review.key))
    .filter((review) => cleanWord(review.prompt, String(review.correctAnswer || '').split(' · ')[0]))
    .sort((a, b) => Number(a.lastResult === 'correct') - Number(b.lastResult === 'correct') || time(a.dueAt) - time(b.dueAt));
}
