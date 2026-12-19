// js/kanji-study.js — the model behind the kanji detail sheet and the kanji drills.
// Pure module (no DOM, no storage): js/kanji-detail.js and js/kanji-drills.js build on it.
//
// Everything comes from the book and the learner's own answers:
//   · the kanji index: every kanji the book teaches, its readings, âm Hán Việt, gloss,
//     every clean word of the book that uses it, and the lessons it appears in;
//   · look-alike and easily confused kanji, scored from five kinds of evidence: the
//     strokes two kanji draw in the same place (data/kanji-similar.json, derived from the
//     KanjiVG outlines already in the repo), the same on-reading, the same âm Hán Việt,
//     the book's own practice questions setting two kanji side by side, and the kanji
//     the learner picked in place of the right one;
//   · 10-item rounds of three drills (a word's reading, meaning → word, the right kanji
//     for a word), answered against the word's own recall card (js/knowledge-items.js),
//     so every answer lands in the FSRS schedule and the Sổ lỗi sai like any other.

import { buildKnowledgeItems } from './knowledge-items.js';
import { dueCutoff } from './learning-engine.js';
import { cardForReview, recallNow } from './fsrs.js';
import { compareDictation, normalizeInput } from './jp-compare.js';
import { splitKanjiReadings } from './kanji-readings.js';
import { toHiragana } from './search-index.js';

export const KANJI_ROUND_SIZE = 10;
export const DRILL_MODES = Object.freeze(['reading', 'reading-pick', 'meaning', 'confusable']);
export const DRILL_LABEL = Object.freeze({
  reading: 'Gõ cách đọc',
  'reading-pick': 'Chọn cách đọc',
  meaning: 'Nghĩa → từ',
  confusable: 'Chữ dễ nhầm',
});
export const CONFUSION_REASON = Object.freeze({
  mine: 'bạn từng nhầm',
  book: 'sách đặt cạnh nhau',
  shape: 'giống hình',
  sound: 'cùng âm On',
  hanviet: 'cùng âm Hán Việt',
});
const REASON_WEIGHT = Object.freeze({ mine: 3, book: 2, sound: 1.5, hanviet: 1 });
const SHAPE_WEIGHT = 3;
/** A pair needs at least this much evidence to count as confusable. */
export const MIN_CONFUSION_SCORE = 1.5;

const HAN = /\p{Script=Han}/u;
const HAN_ALL = /\p{Script=Han}/gu;
const KANA_WORD = /^[\u3041-\u3096\u30A1-\u30FAー]+$/u;
const OPEN = '(（';
const CLOSE = ')）';

const plain = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1').replace(/<\/?s>/g, '').trim();
const firstGlossLine = (value) => String(value ?? '').split('\n')[0].replace(/^★\s*/, '').trim();
const hanOf = (text) => [...String(text ?? '')].filter((ch) => HAN.test(ch));

// --- words ----------------------------------------------------------------------------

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

/** The book's recall card for each word and kanji of a lesson, found by its front and back. */
function cardFinder(lessonId, categoryId, content, getVietnamese) {
  const items = buildKnowledgeItems(lessonId, categoryId, content, (index) => getVietnamese(lessonId, index));
  // A kanji is on one card per lesson, so its front finds it; a word needs its back too
  // (the same word can be listed under two kanji with different glosses).
  const face = (item) => (item.kind === 'kanji' ? `kanji\u0000${item.prompt}` : `${item.kind}\u0000${item.prompt}\u0000${item.correctAnswer}`);
  const byFace = new Map(items.map((item) => [face(item), item]));
  return (kind, prompt, answer = '') => byFace.get(face({ kind, prompt: plain(prompt), correctAnswer: String(answer ?? '').trim() })) || null;
}

function lessonRows(lessons) {
  const rows = [];
  for (const category of lessons?.categories || []) {
    for (const week of category?.weeks || []) {
      for (const lesson of week?.lessons || []) {
        rows.push({ lessonId: lesson.id, categoryId: category.id, week: week.week, day: lesson.day, title: lesson.title || '' });
      }
    }
  }
  return rows;
}

/**
 * The kanji index: { kanji: Map(char → entry), words: [word], order: [char] }.
 *   entry = { char, lessonId, index, on, kun, strokes, meaning, hanviet, key, prompt,
 *             correctAnswer, words: [word], lessons: [lessonId] }
 *   word  = { id, jp, reading, rawJp, rawReading, meaning, meaningEn, lessonId, categoryId,
 *             target, key, prompt, correctAnswer, kanji: [char] }
 * `getContent(lessonId)` is null for a category not loaded yet: those lessons are skipped.
 * `getVietnamese(lessonId, index)` / `getKanjiWordVietnamese(lessonId, index)` give the
 * glosses and `hanViet(char)` the âm Hán Việt ('' when unknown).
 */
export function buildKanjiIndex({ lessons, getContent, getVietnamese = () => '', getKanjiWordVietnamese = () => '', hanViet = () => '' }) {
  const kanji = new Map();
  const words = [];
  const order = [];
  const rows = lessonRows(lessons);
  const appearances = new Map();
  const appear = (char, lessonId) => {
    if (!appearances.has(char)) appearances.set(char, new Set());
    appearances.get(char).add(lessonId);
  };

  for (const row of rows.filter((entry) => entry.categoryId === 'kanji')) {
    const content = getContent(row.lessonId);
    if (!content || typeof content !== 'object') continue;
    const find = cardFinder(row.lessonId, 'kanji', content, getVietnamese);
    let wordIndex = 0;
    (Array.isArray(content.kanji) ? content.kanji : []).forEach((card, index) => {
      const char = [...String(card?.char || '')][0] || '';
      if (!char || !HAN.test(char)) return;
      const gloss = getVietnamese(row.lessonId, index) || '';
      const recall = find('kanji', char);
      if (!kanji.has(char)) {
        kanji.set(char, {
          char, lessonId: row.lessonId, index, on: String(card.on || ''), kun: String(card.kun || ''),
          strokes: Number.isFinite(Number(card.strokes)) ? Number(card.strokes) : 0,
          meaning: firstGlossLine(gloss), note: String(gloss).split('\n').slice(1).join(' ').replace(/^★\s*/, '').trim(),
          hanviet: String(hanViet(char) || ''),
          key: recall?.key || '', prompt: recall?.prompt || '', correctAnswer: recall?.correctAnswer || '',
          words: [], lessons: [],
        });
        order.push(char);
      }
      appear(char, row.lessonId);
      (Array.isArray(card.words) ? card.words : []).forEach((raw, sub) => {
        const vi = getKanjiWordVietnamese(row.lessonId, wordIndex);
        wordIndex += 1;
        const clean = cleanWord(raw?.jp, raw?.reading);
        if (!clean) return;
        const recallWord = find('word', raw.jp, [raw.reading, raw.en].filter(Boolean).join(' · '));
        words.push({
          id: `${row.lessonId}:kanji-word:${index}:${sub}`,
          jp: clean.jp, reading: clean.reading, rawJp: String(raw.jp), rawReading: String(raw.reading || ''),
          meaning: firstGlossLine(vi), meaningEn: String(raw.en || '').trim(),
          lessonId: row.lessonId, categoryId: 'kanji', target: { kind: 'kanji-word', index, sub },
          key: recallWord?.key || '', prompt: recallWord?.prompt || '', correctAnswer: recallWord?.correctAnswer || '',
          kanji: [],
        });
      });
    });
    // A kanji also "appears" in a lesson whose practice questions print it.
    for (const question of Array.isArray(content.practice) ? content.practice : []) {
      const text = [question?.prompt, ...(Array.isArray(question?.options) ? question.options : [])].map(plain).join('');
      for (const char of new Set(text.match(HAN_ALL) || [])) appear(char, row.lessonId);
    }
  }

  for (const row of rows.filter((entry) => entry.categoryId === 'vocabulary')) {
    const content = getContent(row.lessonId);
    if (!content || typeof content !== 'object') continue;
    let position = 0;
    for (const section of Array.isArray(content.sections) ? content.sections : []) {
      for (const raw of Array.isArray(section?.words) ? section.words : []) {
        const index = position;
        position += 1;
        const clean = cleanWord(raw?.jp, raw?.reading);
        if (!clean) continue;
        words.push({
          id: `${row.lessonId}:vocab:${index}`,
          jp: clean.jp, reading: clean.reading, rawJp: String(raw.jp), rawReading: String(raw.reading || ''),
          meaning: firstGlossLine(getVietnamese(row.lessonId, index)), meaningEn: String(raw.en || '').trim(),
          lessonId: row.lessonId, categoryId: 'vocabulary', target: { kind: 'vocab', index },
          key: '', prompt: '', correctAnswer: '',
          kanji: [],
        });
      }
    }
  }

  const listed = new Set();
  for (const word of words) {
    word.kanji = [...new Set(hanOf(word.jp))].filter((char) => kanji.has(char));
    for (const char of word.kanji) {
      appear(char, word.lessonId);
      // 禁煙 is listed under both 禁 and 煙 in the same lesson: once per kanji is enough.
      const identity = `${char}|${word.jp}|${word.reading}|${word.lessonId}`;
      if (listed.has(identity)) continue;
      listed.add(identity);
      kanji.get(char).words.push(word);
    }
  }
  const position = new Map(rows.map((row, index) => [row.lessonId, index]));
  for (const entry of kanji.values()) {
    // The kanji's own lesson first, then its own words before other lessons' uses.
    entry.words.sort((a, b) => Number(b.lessonId === entry.lessonId) - Number(a.lessonId === entry.lessonId)
      || Number(a.categoryId !== 'kanji') - Number(b.categoryId !== 'kanji')
      || (position.get(a.lessonId) ?? 1e9) - (position.get(b.lessonId) ?? 1e9));
    entry.lessons = [...(appearances.get(entry.char) || [])].sort((a, b) => Number(b === entry.lessonId) - Number(a === entry.lessonId)
      || (position.get(a) ?? 1e9) - (position.get(b) ?? 1e9));
  }
  return { kanji, words, order };
}

// --- confusable kanji ---------------------------------------------------------------

/** Two written forms that differ in exactly one kanji: [right, other] or null. */
export function oneKanjiSwap(right, other) {
  const a = [...plain(right)];
  const b = [...plain(other)];
  if (a.length !== b.length || !a.length) return null;
  let swap = null;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === b[i]) continue;
    if (swap || !HAN.test(a[i]) || !HAN.test(b[i])) return null;
    swap = [a[i], b[i]];
  }
  return swap;
}

/** Kanji pairs the book's own kanji practice questions set side by side as options. */
export function bookDistractorPairs(contents) {
  const pairs = [];
  for (const content of contents || []) {
    for (const question of Array.isArray(content?.practice) ? content.practice : []) {
      const options = (Array.isArray(question?.options) ? question.options : []).map(plain);
      for (let i = 0; i < options.length; i += 1) {
        for (let j = i + 1; j < options.length; j += 1) {
          const swap = oneKanjiSwap(options[i], options[j]);
          if (swap) pairs.push(swap);
        }
      }
    }
  }
  return pairs;
}

/**
 * Kanji the learner picked in place of the right one, from their own answers: the latest
 * wrong choice on a record whose right form and chosen form differ in one kanji. A recall
 * card's right form is its front (the word); a book question's is its printed answer.
 * Returns [{ right, chosen, key, at }], newest first.
 */
export function learnerConfusions(reviews) {
  const found = [];
  for (const review of Array.isArray(reviews) ? reviews : []) {
    const chosen = plain(review?.selectedAnswer);
    if (!chosen || !HAN.test(chosen)) continue;
    const right = review.source === 'flashcard' ? plain(review.prompt).split('\n')[0] : plain(review.correctAnswer).split('\n')[0];
    const swap = oneKanjiSwap(right, chosen);
    if (swap) found.push({ right: swap[0], chosen: swap[1], key: review.key, at: review.lastReviewedAt || '' });
  }
  return found.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

const onReadings = (entry) => splitKanjiReadings(entry?.on)
  .map((reading) => toHiragana(reading.replace(/[・\-‐]/g, '')))
  .filter((reading) => /^[\u3041-\u3096ー]+$/u.test(reading));

/**
 * For each kanji of the index, the other book kanji it is easily confused with:
 * Map(char → [{ char, score, reasons: ['mine'|'book'|'shape'|'sound'|'hanviet'], shape }]),
 * strongest first, at most `limit` each. `similar` is data/kanji-similar.json's `similar`.
 */
export function findConfusables(index, { similar = {}, reviews = [], bookPairs = [], limit = 8 } = {}) {
  const kanji = index?.kanji instanceof Map ? index.kanji : new Map();
  const evidence = new Map();
  const note = (a, b, reason, shape = 0) => {
    if (a === b || !kanji.has(a) || !kanji.has(b)) return;
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!evidence.has(x)) evidence.set(x, new Map());
      const row = evidence.get(x);
      const pair = row.get(y) || { char: y, reasons: new Set(), shape: 0 };
      pair.reasons.add(reason);
      if (shape) pair.shape = Math.max(pair.shape, shape);
      row.set(y, pair);
    }
  };
  for (const [char, list] of Object.entries(similar || {})) {
    for (const [other, score] of Array.isArray(list) ? list : []) note(char, other, 'shape', Number(score) || 0);
  }
  const groups = (keyOf) => {
    const map = new Map();
    for (const entry of kanji.values()) {
      for (const key of keyOf(entry)) {
        if (!key) continue;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(entry.char);
      }
    }
    return map;
  };
  for (const chars of groups(onReadings).values()) {
    // A reading half the book shares (コウ, ショウ) says little on its own; it still adds
    // to shape or Hán Việt evidence, ranked below them.
    for (let i = 0; i < chars.length; i += 1) for (let j = i + 1; j < chars.length; j += 1) note(chars[i], chars[j], 'sound');
  }
  for (const chars of groups((entry) => [String(entry.hanviet || '').toLowerCase().trim()]).values()) {
    for (let i = 0; i < chars.length; i += 1) for (let j = i + 1; j < chars.length; j += 1) note(chars[i], chars[j], 'hanviet');
  }
  for (const [a, b] of bookPairs || []) note(a, b, 'book');
  for (const { right, chosen } of learnerConfusions(reviews)) note(right, chosen, 'mine');

  const result = new Map();
  for (const [char, row] of evidence) {
    const list = [...row.values()].map((pair) => {
      const reasons = [...pair.reasons].filter((reason) => reason !== 'shape' || pair.shape > 0);
      const score = reasons.reduce((sum, reason) => sum + (reason === 'shape' ? pair.shape * SHAPE_WEIGHT : REASON_WEIGHT[reason] || 0), 0);
      const order = ['mine', 'book', 'shape', 'sound', 'hanviet'];
      return { char: pair.char, score: Math.round(score * 100) / 100, shape: pair.shape, reasons: order.filter((reason) => reasons.includes(reason)) };
    }).filter((pair) => pair.score >= MIN_CONFUSION_SCORE)
      .sort((a, b) => b.score - a.score || a.char.localeCompare(b.char));
    if (list.length) result.set(char, list.slice(0, limit));
  }
  return result;
}

// --- randomness -----------------------------------------------------------------------

/** A small seeded generator (mulberry32), so a round is reproducible in tests. */
export function seededRandom(seed = 1) {
  let state = (typeof seed === 'number' ? seed : [...String(seed)].reduce((hash, ch) => Math.imul(hash ^ ch.codePointAt(0), 16777619), 2166136261)) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// --- reading distractors --------------------------------------------------------------

// ぢ and づ are left out: a reading with them as a trap looks made up rather than misread.
const VOICED = Object.freeze({
  か: 'が', き: 'ぎ', く: 'ぐ', け: 'げ', こ: 'ご', さ: 'ざ', し: 'じ', す: 'ず', せ: 'ぜ', そ: 'ぞ',
  た: 'だ', て: 'で', と: 'ど', は: 'ば', ひ: 'び', ふ: 'ぶ', へ: 'べ', ほ: 'ぼ',
});
const VOWELS = new Set([...'あいうえおー']);
const UNVOICED = Object.fromEntries(Object.entries(VOICED).map(([plainKana, voiced]) => [voiced, plainKana]));
const O_ROW = new Set([...'おこそとのほもよろごぞどぼぽょ']);
const U_ROW = new Set([...'うくすつぬふむゆるぐずづぶぷゅ']);
const E_ROW = new Set([...'えけせてねへめれげぜでべぺ']);
const GEMINATE_BEFORE = new Set([...'かきくけこさしすせそたちつてとぱぴぷぺぽ']);

/**
 * Readings a learner plausibly confuses with `reading` (the JLPT 漢字読み traps): a long
 * vowel added or dropped (ちゅうしゃ/ちゅしゃ), a small っ added or dropped, a voiced kana
 * made plain or the other way (きんし/ぎんし), ゅ and ょ swapped. Never the reading itself.
 */
export function readingVariants(reading) {
  const kana = [...toHiragana(reading)];
  const out = new Set();
  const add = (chars) => {
    const text = chars.join('');
    if (text && text !== kana.join('')) out.add(text);
  };
  kana.forEach((ch, i) => {
    const prev = kana[i - 1];
    const next = kana[i + 1];
    if (ch === 'う' && prev && (O_ROW.has(prev) || U_ROW.has(prev))) add([...kana.slice(0, i), ...kana.slice(i + 1)]);
    if (ch === 'い' && prev && E_ROW.has(prev)) add([...kana.slice(0, i), ...kana.slice(i + 1)]);
    if ((O_ROW.has(ch) || U_ROW.has(ch)) && !VOWELS.has(ch) && next !== 'う' && next !== 'ー' && i < kana.length - 1 && !/[ゃゅょっん]/u.test(next || '')) {
      add([...kana.slice(0, i + 1), 'う', ...kana.slice(i + 1)]);
    }
    if (ch === 'っ') add([...kana.slice(0, i), ...kana.slice(i + 1)]);
    if (i > 0 && GEMINATE_BEFORE.has(ch) && !/[っんー]/u.test(prev) && !VOWELS.has(prev)) add([...kana.slice(0, i), 'っ', ...kana.slice(i)]);
    if (VOICED[ch]) add([...kana.slice(0, i), VOICED[ch], ...kana.slice(i + 1)]);
    if (UNVOICED[ch]) add([...kana.slice(0, i), UNVOICED[ch], ...kana.slice(i + 1)]);
    if (ch === 'ゅ') add([...kana.slice(0, i), 'ょ', ...kana.slice(i + 1)]);
    if (ch === 'ょ') add([...kana.slice(0, i), 'ゅ', ...kana.slice(i + 1)]);
  });
  return [...out];
}

// --- the learner's records ------------------------------------------------------------

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Index of review records by key. */
export function reviewsByKey(reviews) {
  return new Map((Array.isArray(reviews) ? reviews : []).filter((review) => review?.key).map((review) => [review.key, review]));
}

/** Is a recall card of the kanji book (a kanji or one of its words) due by today's end? */
export function isDueKanjiCard(review, now = new Date()) {
  return review?.source === 'flashcard' && review.categoryId === 'kanji' && /:f:(?:word|kanji):/.test(review.key || '')
    && time(review.dueAt) > 0 && time(review.dueAt) <= dueCutoff(now);
}

// --- the daily session's step ------------------------------------------------------------

/**
 * The words the daily session's "Hán tự" step has counted, kept with the session that counted
 * them ({ since: its startedAt, keys }), so a reload asks none again and counts none twice,
 * even when an answer's record did not land (a full storage) or was rewritten elsewhere.
 * Account data: js/account-storage.js clears it with the session.
 */
export const KANJI_STEP_STORAGE_KEY = 'n2_kanji_step_v1';

function readLedger(storage) {
  try {
    const value = JSON.parse(storage?.getItem(KANJI_STEP_STORAGE_KEY) || 'null');
    return value && typeof value.since === 'string' && Array.isArray(value.keys) ? value : null;
  } catch {
    return null;
  }
}

/** The keys the step of the session started at `since` has counted. */
export function stepLedgerKeys(storage, since) {
  const ledger = readLedger(storage);
  return new Set(ledger && ledger.since === String(since || '') ? ledger.keys.filter((key) => typeof key === 'string') : []);
}

/** Notes an answer to `key`; true when it is the first for this session (count it), else false. */
export function noteStepAnswer(storage, since, key) {
  const keys = stepLedgerKeys(storage, since);
  if (keys.has(key)) return false;
  keys.add(String(key));
  try { storage?.setItem(KANJI_STEP_STORAGE_KEY, JSON.stringify({ since: String(since || ''), keys: [...keys] })); } catch { /* counted; the records still guard a reload */ }
  return true;
}

/** The kanji book's word cards due today that a drill can ask, from the records alone. */
export function dueKanjiWordReviews(reviews, now = new Date()) {
  return (Array.isArray(reviews) ? reviews : [])
    .filter((review) => isDueKanjiCard(review, now) && /:f:word:/.test(review.key))
    .filter((review) => cleanWord(review.prompt, String(review.correctAnswer || '').split(' · ')[0]))
    .sort((a, b) => Number(a.lastResult === 'correct') - Number(b.lastResult === 'correct') || time(a.dueAt) - time(b.dueAt));
}

/**
 * The words a round draws from, best first: due cards (mistakes first), words answered
 * wrong before, then words of lessons the learner has studied (done, or answered in),
 * least recently practised first. With nothing studied yet, the first week of the book.
 * `focus` (a kanji) puts its words and its look-alikes' words in front; `lesson` (a kanji
 * lesson id, from its end card) puts that lesson's words in front.
 */
export function pickPool(index, { reviews = [], progress = {}, now = new Date(), focus = '', lesson = '', confusables = null } = {}) {
  const byKey = reviewsByKey(reviews);
  const cutoff = dueCutoff(now);
  const studied = new Set(Object.entries(progress || {}).filter(([, done]) => done).map(([id]) => id));
  for (const review of byKey.values()) if (review.lessonId) studied.add(review.lessonId);
  const candidates = (index?.words || []).filter((word) => word.categoryId === 'kanji' && word.key);
  const focusSet = new Set(focus ? [focus, ...((confusables?.get(focus) || []).slice(0, 3).map((pair) => pair.char))] : []);
  const rank = (word) => {
    const review = byKey.get(word.key);
    const due = review && time(review.dueAt) <= cutoff;
    if (lesson && word.lessonId === lesson) return 0;
    if (focusSet.size && word.kanji.some((char) => focusSet.has(char))) return word.kanji.includes(focus) ? 0 : 1;
    if (due && review.lastResult !== 'correct') return 2;
    if (due) return 3;
    if (review && (Number(review.lapses) > 0 || review.lastResult === 'wrong')) return 4;
    if (!review && studied.has(word.lessonId)) return 5;
    if (review) return 6;
    return 7;
  };
  const ranked = candidates.map((word) => ({ word, rank: rank(word), seen: time(byKey.get(word.key)?.lastReviewedAt) }))
    .sort((a, b) => a.rank - b.rank || a.seen - b.seen);
  const useful = ranked.filter((entry) => entry.rank < 7);
  if (useful.length >= KANJI_ROUND_SIZE) return useful.map((entry) => entry.word);
  // Nothing (or little) studied: the book's first lessons, in order, after what there is.
  const firstLessons = new Set([...new Set(candidates.map((word) => word.lessonId))].slice(0, Math.max(2, studied.size + 1)));
  const fallback = ranked.filter((entry) => entry.rank === 7 && firstLessons.has(entry.word.lessonId));
  return [...useful, ...fallback].map((entry) => entry.word);
}

// --- rounds ---------------------------------------------------------------------------

const sameMeaning = (a, b) => Boolean(a.meaning && b.meaning && a.meaning === b.meaning)
  || Boolean(a.meaningEn && b.meaningEn && a.meaningEn === b.meaningEn);

function readingItem(word, index, random, mode) {
  if (mode === 'reading') return { mode, word, answer: word.reading };
  const own = toHiragana(word.reading);
  const realReadings = new Set((index.words || []).filter((other) => other.jp === word.jp).map((other) => toHiragana(other.reading)));
  const pool = shuffle(readingVariants(own).filter((variant) => !realReadings.has(variant)), random);
  if (pool.length < 3) {
    // Readings of words sharing a kanji and a similar length make up the rest.
    const related = (index.words || []).filter((other) => other.jp !== word.jp && other.kanji.some((char) => word.kanji.includes(char))
      && Math.abs(other.reading.length - word.reading.length) <= 1).map((other) => toHiragana(other.reading));
    for (const reading of shuffle([...new Set(related)], random)) if (!realReadings.has(reading) && !pool.includes(reading)) pool.push(reading);
  }
  const distractors = pool.slice(0, 3);
  if (distractors.length < 2) return null;
  const options = shuffle([own, ...distractors], random);
  return { mode, word, options, correctIndex: options.indexOf(own), answer: own };
}

function meaningItem(word, index, random) {
  if (!word.meaning && !word.meaningEn) return null;
  const words = (index.words || []).filter((other) => other.categoryId === 'kanji' && other.jp !== word.jp && !sameMeaning(other, word));
  // Look-alike traps first: words sharing a kanji, then words of the same lesson.
  const sharing = shuffle(words.filter((other) => other.kanji.some((char) => word.kanji.includes(char))), random);
  const sameLesson = shuffle(words.filter((other) => other.lessonId === word.lessonId), random);
  const rest = shuffle(words.filter((other) => Math.abs(other.jp.length - word.jp.length) <= 1), random).slice(0, 12);
  const picked = [];
  for (const other of [...sharing.slice(0, 2), ...sameLesson, ...rest]) {
    if (picked.length >= 3) break;
    if (!picked.some((entry) => entry.jp === other.jp)) picked.push(other);
  }
  if (picked.length < 2) return null;
  const options = shuffle([word, ...picked], random);
  return { mode: 'meaning', word, options: options.map((entry) => entry.jp), readings: options.map((entry) => entry.reading), correctIndex: options.indexOf(word), answer: word.jp };
}

/**
 * The right kanji for a word: its reading and meaning are given, the options are the word
 * written with one of its kanji swapped for a look-alike (the JLPT 漢字表記 trap).
 * A swapped form that is itself a book word with the same reading is left out unless the
 * meaning tells them apart.
 */
function confusableItem(word, index, confusables, random) {
  const bookForms = new Map((index.words || []).map((other) => [other.jp, other]));
  const chars = [...word.jp];
  const slots = chars.map((char, position) => ({ char, position, pairs: confusables.get(char) || [] }))
    .filter((slot) => slot.pairs.length);
  if (!slots.length) return null;
  const strength = (slot) => slot.pairs.slice(0, 3).reduce((sum, pair) => sum + pair.score + (pair.reasons.includes('mine') ? 10 : 0), 0);
  slots.sort((a, b) => strength(b) - strength(a));
  for (const slot of slots) {
    const options = [];
    const swaps = [];
    for (const pair of slot.pairs) {
      if (options.length >= 3) break;
      const form = [...chars.slice(0, slot.position), pair.char, ...chars.slice(slot.position + 1)].join('');
      const real = bookForms.get(form);
      if (real && toHiragana(real.reading) === toHiragana(word.reading) && (!word.meaning && !word.meaningEn || sameMeaning(real, word))) continue;
      if (form === word.jp || options.includes(form)) continue;
      options.push(form);
      swaps.push(pair);
    }
    if (options.length < 2) continue;
    const all = shuffle([word.jp, ...options], random);
    return { mode: 'confusable', word, options: all, correctIndex: all.indexOf(word.jp), answer: word.jp, focus: slot.char, swaps };
  }
  return null;
}

/**
 * One round of a drill: up to `size` items from `pool` (pickPool's order, so due and weak
 * words come first). Modes: 'reading' (type the reading), 'reading-pick' (pick it),
 * 'meaning' (meaning → word), 'confusable' (the right kanji), 'mixed' (the session step:
 * the right kanji where the word has a look-alike, its reading otherwise).
 */
export function buildRound(index, { mode = 'reading', pool = [], confusables = new Map(), size = KANJI_ROUND_SIZE, seed = 1 } = {}) {
  const random = seededRandom(seed);
  const items = [];
  const seen = new Set();
  for (const word of pool) {
    if (items.length >= size) break;
    if (seen.has(word.jp)) continue;
    let item = null;
    if (mode === 'reading' || mode === 'reading-pick') item = readingItem(word, index, random, mode);
    else if (mode === 'meaning') item = meaningItem(word, index, random);
    else if (mode === 'confusable') item = confusableItem(word, index, confusables, random);
    else if (mode === 'mixed') {
      item = (items.length % 2 === 1 && confusableItem(word, index, confusables, random)) || readingItem(word, index, random, 'reading');
    }
    if (!item) continue;
    seen.add(word.jp);
    items.push(item);
  }
  return items;
}

// --- answers --------------------------------------------------------------------------

/**
 * A typed reading, checked the Japanese way (js/jp-compare.js): kana of either script or
 * romaji, long vowels written ー or spelled out. Returns { status, score, units, issues }
 * where status is 'correct', 'near' (only small-kana or same-sound slips — still wrong for
 * a reading), 'wrong', 'kanji' (the IME turned it into kanji: ask again, no answer
 * recorded) or 'empty'.
 */
export function checkReading(reading, input, { others = [] } = {}) {
  const typed = normalizeInput(input);
  if (!typed.length) return { status: 'empty', score: 0, units: [], issues: [] };
  if (typed.some((ch) => HAN.test(ch))) return { status: 'kanji', score: 0, units: [], issues: [] };
  // Another reading the book gives the same written word (otherReadings): right when it means
  // the same (二十歳 はたち), otherwise 'other' (not a mistake: that reading is another word).
  for (const other of others) {
    const heard = compareDictation(other.reading, input, { readings: null });
    if (!heard.perfect || compareDictation(reading, input, { readings: null }).perfect) continue;
    if (other.same) return { status: 'correct', score: 100, units: heard.units, issues: [], via: other.reading };
    return { status: 'other', score: 0, units: [], issues: [], other };
  }
  const result = compareDictation(reading, input, { readings: null });
  if (result.perfect || result.score >= 100) return { status: 'correct', score: 100, units: result.units, issues: [] };
  const onlyNear = result.issues.length > 0 && result.issues.every((issue) => issue.kind === 'near');
  return { status: onlyNear ? 'near' : 'wrong', score: result.score, units: result.units, issues: result.issues };
}

/**
 * The other readings the book gives the same written word: [{ reading, meaning, same }], where
 * `same` is true when that word means the same (二十歳 にじゅっさい / はたち) and false when it is
 * another word written alike (表 ひょう "bảng" / おもて "mặt ngoài").
 */
export function otherReadings(index, word) {
  const own = toHiragana(word?.reading || '');
  const seen = new Set([own]);
  const out = [];
  for (const other of index?.words || []) {
    if (other === word || other.jp !== word?.jp) continue;
    const reading = toHiragana(other.reading);
    if (seen.has(reading)) continue;
    seen.add(reading);
    out.push({ reading, meaning: meaningOf(other), same: sameMeaning(other, word) });
  }
  return out;
}

const meaningOf = (word) => word.meaning || word.meaningEn || '';

/** Kana a learner typed as romaji, as it will be checked ('' when there is nothing to show). */
export function kanaPreview(input) {
  const text = String(input ?? '');
  if (!/[a-z]/i.test(text)) return '';
  return normalizeInput(text).join('');
}

/**
 * The record an answer writes, on the word's own recall card: picking from options is
 * recognition, so a right pick counts as Hard; a reading recalled and typed counts as Good.
 */
export function reviewInput(item, { correct, selectedAnswer = '', now = new Date() } = {}) {
  const word = item?.word || {};
  return {
    key: word.key,
    lessonId: word.lessonId,
    categoryId: 'kanji',
    prompt: word.prompt,
    correctAnswer: word.correctAnswer,
    correct: Boolean(correct),
    grade: correct ? (item.mode === 'reading' ? 'good' : 'hard') : 'again',
    source: 'flashcard',
    selectedAnswer: String(selectedAnswer || ''),
    now,
  };
}

/** A finished round: { total, correct, percent, missed: [item] }. */
export function summarizeRound(answers) {
  const list = Array.isArray(answers) ? answers.filter(Boolean) : [];
  const correct = list.filter((answer) => answer.correct).length;
  return {
    total: list.length,
    correct,
    percent: list.length ? Math.round((correct / list.length) * 100) : 0,
    missed: list.filter((answer) => !answer.correct).map((answer) => answer.item),
  };
}

// --- one kanji's state ----------------------------------------------------------------

function recordState(review, now) {
  if (!review || !(Number(review.attempts) > 0)) return null;
  const card = cardForReview(review);
  const recall = recallNow(review, now);
  return {
    attempts: Number(review.attempts) || 0,
    lapses: Number(review.lapses) || 0,
    lastResult: review.lastResult || '',
    lastReviewedAt: review.lastReviewedAt || '',
    dueAt: review.dueAt || '',
    due: time(review.dueAt) > 0 && time(review.dueAt) <= dueCutoff(now),
    stability: card ? Math.round(card.s * 10) / 10 : null,
    recall: Number.isFinite(recall) ? Math.round(recall * 100) : null,
    selectedAnswer: review.selectedAnswer || '',
  };
}

/**
 * What the learner's own records say about one kanji: its recall card, its words' cards,
 * the latest mistakes (wrong last, or forgotten before) and the kanji they confused it with.
 */
export function kanjiLearnerState(char, index, reviews, now = new Date()) {
  const entry = index?.kanji?.get(char);
  const byKey = reviewsByKey(reviews);
  const card = entry?.key ? recordState(byKey.get(entry.key), now) : null;
  const words = (entry?.words || []).filter((word) => word.key).map((word) => ({ word, state: recordState(byKey.get(word.key), now) }))
    .filter((row) => row.state);
  const mistakes = words.filter((row) => row.state.lastResult === 'wrong' || row.state.lapses > 0)
    .sort((a, b) => Number(b.state.lastResult === 'wrong') - Number(a.state.lastResult === 'wrong') || time(b.state.lastReviewedAt) - time(a.state.lastReviewedAt))
    .slice(0, 3);
  const confused = [...new Set(learnerConfusions(reviews).flatMap((pair) => (pair.right === char ? [pair.chosen] : pair.chosen === char ? [pair.right] : [])))];
  return {
    card,
    words,
    mistakes,
    confused,
    practised: Boolean(card) || words.length > 0,
    due: (card?.due ? 1 : 0) + words.filter((row) => row.state.due).length,
  };
}
