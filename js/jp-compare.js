// js/jp-compare.js — how close a dictation is to the transcript, for Japanese.
// Pure module (no DOM): js/dictation.js and js/listening-practice.js build on it.
//
// What counts as the same thing heard:
//   · kana or kanji: a word printed with furigana ({漢字|かんじ}) may be typed as its
//     kanji, its kana or a common spelling with other okurigana (引越し for 引っ越し);
//   · katakana and hiragana, full and half width (ｶﾀｶﾅ, ３), letter case;
//   · punctuation and spaces are ignored; 々 repeats the kanji before it;
//   · a long vowel written ー or as its vowel (コーヒー / こうひい, せんせい / せんせー);
//   · romaji when no Japanese keyboard is at hand (kyou → きょう), if the line has no Latin;
//   · numbers: a figure as kanji (二十, 千五百) or as it is read (にじゅう, じゅっぷん), ヶ as か;
//   · any kanji the book reads that way (v55): a word printed in kana typed with the IME's
//     kanji (わかんない → 分かんない, じけん → 事件), a homophone (会う → 合う), or a kanji printed
//     without furigana typed in kana. The readings come from the book's own furigana
//     (data/jp-readings.json, scripts/build-jp-readings.mjs), fetched by loadReadings() only
//     when a line is checked; until it arrives (or offline) the rules above still apply.
// Near misses, half an error each: a small kana written big (っ/つ, ゃ/や…), じ/ぢ and ず/づ,
// and the particles は/わ, へ/え, を/お. Anything else is an error: a kana heard wrong, left
// out, or added. The score is the share of the line's reading that was heard right.

import { romajiToKana, toHiragana } from './search-index.js';

const KANJI_DIGIT = Object.freeze({ 〇: '0', 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9' });
const COMPARABLE = /[\p{L}\p{N}ー]/u;
const HAN = /\p{Script=Han}/u;
const KANA = /[\u3041-\u3096ー]/u;
const MARKUP = /\{([^{}|]+)\|([^{}|]+)\}|《([^《》]+)》/g;
/** How a digit standing alone may be heard and typed in kana. */
const DIGIT_READINGS = Object.freeze({
  0: ['ぜろ', 'れい'], 1: ['いち'], 2: ['に'], 3: ['さん'], 4: ['よん', 'し'], 5: ['ご'], 6: ['ろく'], 7: ['なな', 'しち'], 8: ['はち'], 9: ['きゅう', 'く'],
});

/** How each digit is read in a place of a number (the ones place: alone). Rendaku included. */
const ONES = Object.freeze({ 1: ['いち'], 2: ['に'], 3: ['さん'], 4: ['よん', 'し'], 5: ['ご'], 6: ['ろく'], 7: ['なな', 'しち'], 8: ['はち'], 9: ['きゅう', 'く'] });
const TENS = Object.freeze({ 1: ['じゅう'], 2: ['にじゅう'], 3: ['さんじゅう'], 4: ['よんじゅう', 'しじゅう'], 5: ['ごじゅう'], 6: ['ろくじゅう'], 7: ['ななじゅう', 'しちじゅう'], 8: ['はちじゅう'], 9: ['きゅうじゅう'] });
const HUNDREDS = Object.freeze({ 1: ['ひゃく'], 2: ['にひゃく'], 3: ['さんびゃく'], 4: ['よんひゃく'], 5: ['ごひゃく'], 6: ['ろっぴゃく'], 7: ['ななひゃく'], 8: ['はっぴゃく'], 9: ['きゅうひゃく'] });
const THOUSANDS = Object.freeze({ 1: ['せん', 'いっせん'], 2: ['にせん'], 3: ['さんぜん'], 4: ['よんせん'], 5: ['ごせん'], 6: ['ろくせん'], 7: ['ななせん'], 8: ['はっせん'], 9: ['きゅうせん'] });
/** The last sound of a number may close up before a counter (じゅっぷん, いっぽん, ろっかい). */
const CLOSED = Object.freeze([['いち', 'いっ'], ['はち', 'はっ'], ['ろく', 'ろっ'], ['じゅう', 'じゅっ'], ['じゅう', 'じっ'], ['ひゃく', 'ひゃっ']]);

/** The ways a number of 2 to 4 digits (10–9999) is read aloud, or [] for any other figure. */
export function numberReadings(digits) {
  const text = String(digits ?? '');
  if (!/^[1-9][0-9]{1,3}$/.test(text)) return [];
  const places = [THOUSANDS, HUNDREDS, TENS, ONES].slice(4 - text.length);
  let readings = [''];
  [...text].forEach((digit, index) => {
    if (digit === '0') return;
    const options = places[index][digit];
    readings = readings.flatMap((before) => options.map((option) => before + option));
  });
  const closed = readings.flatMap((reading) => CLOSED.filter(([end]) => reading.endsWith(end)).map(([end, short]) => reading.slice(0, -end.length) + short));
  return [...new Set([...readings, ...closed])];
}

const KANJI_NUMERAL_VALUE = Object.freeze({ 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 });
const KANJI_UNIT_VALUE = Object.freeze({ 十: 10, 百: 100, 千: 1000 });
/** 二十 → 20, 千五百 → 1500, 十 → 10; null when the run is not a number written that way. */
export function kanjiNumberValue(run) {
  let total = 0;
  let digit = null;
  let lastUnit = Infinity;
  for (const ch of String(run ?? '')) {
    if (ch in KANJI_NUMERAL_VALUE) {
      if (digit !== null) return null;
      digit = KANJI_NUMERAL_VALUE[ch];
    } else if (ch in KANJI_UNIT_VALUE) {
      const unit = KANJI_UNIT_VALUE[ch];
      if (unit >= lastUnit || digit === 0) return null;
      total += (digit ?? 1) * unit;
      digit = null;
      lastUnit = unit;
    } else return null;
  }
  return total + (digit ?? 0);
}

// --- readings of kanji runs, from the book ---

export const READINGS_URL = 'data/jp-readings.json';
let loadedReadings = null;
let readingsPromise = null;

/** data/jp-readings.json as { map: Map(key → [[kana…]…]), longest }, or null when unusable. */
export function readingsFromJson(json) {
  const words = json && typeof json === 'object' && json.words && typeof json.words === 'object' ? json.words : null;
  if (!words) return null;
  const map = new Map();
  let longest = 0;
  for (const [key, value] of Object.entries(words)) {
    if (typeof value !== 'string' || !key) continue;
    const options = value.split('|').filter(Boolean).map((reading) => [...reading]);
    if (!options.length) continue;
    map.set(key, options);
    longest = Math.max(longest, [...key].length);
  }
  return map.size ? { map, longest } : null;
}

/**
 * Fetches the readings once (later calls share the request). Resolves to the dictionary, or
 * null when it cannot be had (offline): the next call tries again. `fresh` drops what was
 * loaded (tests).
 */
export function loadReadings({ fetch = globalThis.fetch, fresh = false } = {}) {
  if (fresh) {
    loadedReadings = null;
    readingsPromise = null;
  }
  if (loadedReadings) return Promise.resolve(loadedReadings);
  if (!readingsPromise) {
    readingsPromise = Promise.resolve()
      // The literal path keeps tests/vercelignore.test.mjs aware the file is loaded (= READINGS_URL).
      .then(() => fetch('data/jp-readings.json'))
      .then((response) => (response?.ok ? response.json() : null))
      .then((json) => {
        loadedReadings = readingsFromJson(json);
        if (!loadedReadings) readingsPromise = null;
        return loadedReadings;
      })
      .catch(() => {
        readingsPromise = null;
        return null;
      });
  }
  return readingsPromise;
}

/** For each position of `chars`, the dictionary keys that start there: [{ size, options }]. */
function keysAt(chars, readings) {
  const found = chars.map(() => null);
  if (!readings) return found;
  for (let at = 0; at < chars.length; at += 1) {
    if (!HAN.test(chars[at]) && !/[0-9]/.test(chars[at])) continue;
    let key = '';
    for (let size = 1; size <= readings.longest && at + size <= chars.length; size += 1) {
      key += chars[at + size - 1];
      const options = readings.map.get(key);
      if (options) (found[at] ||= []).push({ size, options });
    }
  }
  return found;
}

const startsWith = (chars, at, part) => at + part.length <= chars.length && part.every((ch, offset) => chars[at + offset] === ch);

/** Small kana and the big kana they are mistaken for. */
const SMALL_PAIRS = Object.freeze({ ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ', ゕ: 'か', ゖ: 'け' });
/** Kana that sound the same (or are the same particle), written differently. */
const SAME_SOUND = Object.freeze([['じ', 'ぢ'], ['ず', 'づ'], ['は', 'わ'], ['へ', 'え'], ['を', 'お']]);
export const NEAR_COST = 0.5;

const VOWEL_OF = (() => {
  const rows = {
    あ: 'あかさたなはまやらわがざだばぱぁゃゎ', い: 'いきしちにひみりぎじぢびぴぃ', う: 'うくすつぬふむゆるぐずづぶぷぅゅゔ',
    え: 'えけせてねへめれげぜでべぺぇ', お: 'おこそとのほもよろをごぞどぼぽぉょ',
  };
  const map = {};
  for (const [vowel, chars] of Object.entries(rows)) for (const ch of chars) map[ch] = vowel;
  return map;
})();

/** The vowels a long vowel after `previous` may be written with (ー too). */
function longVowelSpellings(previous) {
  const vowel = VOWEL_OF[previous];
  if (!vowel) return [];
  if (vowel === 'お') return ['お', 'う'];
  if (vowel === 'え') return ['え', 'い'];
  return [vowel];
}

/**
 * Text as it is compared, character by character: NFKC (full/half width), lower case,
 * katakana as hiragana, kanji digits as digits, dashes as ー, 々 as the kanji before it.
 * Characters that are not letters or digits are kept here; isComparable() drops them.
 */
export function foldText(text) {
  const folded = toHiragana(String(text ?? '').normalize('NFKC').toLowerCase())
    // A number written with 十百千 (二十, 千五百) as its figure; the counter-like ヶ as か.
    .replace(/[〇一二三四五六七八九十百千]+/g, (run) => {
      if (!/[十百千]/.test(run)) return run;
      const value = kanjiNumberValue(run);
      return value === null ? run : String(value);
    })
    .replace(/[ヶヵゖゕ]/g, 'か')
    .replace(/[〇一二三四五六七八九]/g, (digit) => KANJI_DIGIT[digit])
    .replace(/[-‐‑‒–—―－─━]/g, 'ー');
  let out = '';
  for (const ch of folded) out += ch === '々' && out ? [...out].at(-1) : ch;
  return out;
}

export const isComparable = (ch) => COMPARABLE.test(ch);

/** The comparable characters of a text, folded. */
export function comparableChars(text) {
  return [...foldText(text)].filter(isComparable);
}

/**
 * A transcript line in furigana markup as units: each {漢字|かな} group is one unit
 * (surface and reading), every other character its own unit. `skip` units (punctuation,
 * spaces) are shown but not compared. Underline marks 《》 are dropped.
 */
export function parseTarget(markup) {
  const text = String(markup ?? '');
  const units = [];
  const plainUnits = (chunk) => {
    for (const ch of chunk) {
      const chars = comparableChars(ch);
      units.push(chars.length ? { surface: ch, reading: chars.join(''), ruby: false } : { surface: ch, reading: '', ruby: false, skip: true });
    }
  };
  let last = 0;
  for (const match of text.matchAll(MARKUP)) {
    plainUnits(text.slice(last, match.index));
    const [, base, reading, underlined] = match;
    if (underlined !== undefined) units.push(...parseTarget(underlined));
    else {
      const readingChars = comparableChars(reading);
      if (readingChars.length) units.push({ surface: base, reading: readingChars.join(''), ruby: true, surfaceKey: comparableChars(base).join('') });
      else plainUnits(base);
    }
    last = match.index + match[0].length;
  }
  plainUnits(text.slice(last));
  // A figure printed in digits may also be typed as it is read: a single digit, or a number
  // of 2–4 digits (its digits become one unit, so the reading can stand for all of them).
  const merged = [];
  for (const unit of units) {
    const previous = merged.at(-1);
    const isDigit = (other) => Boolean(other) && !other.skip && !other.ruby && /^[0-9]+$/.test(other.reading);
    if (isDigit(unit) && isDigit(previous)) merged[merged.length - 1] = { ...previous, surface: previous.surface + unit.surface, reading: previous.reading + unit.reading };
    else merged.push(unit);
  }
  for (const unit of merged) {
    if (unit.skip || unit.ruby || !/^[0-9]+$/.test(unit.reading)) continue;
    if (unit.reading.length === 1) unit.alts = DIGIT_READINGS[unit.reading];
    else if (numberReadings(unit.reading).length) unit.alts = numberReadings(unit.reading);
  }
  return merged;
}

/** A line read aloud: every furigana group replaced by its reading. */
export const readingOf = (markup) => String(markup ?? '').replace(/\{[^{}|]+\|([^{}|]+)\}/g, '$1').replace(/[《》]/g, '');

/**
 * What the learner typed, as comparable characters. Latin letters are read as romaji when
 * the line itself has none (so "kyou" is きょう, but an English word in a line stays itself).
 */
export function normalizeInput(input, { romaji = true } = {}) {
  let text = String(input ?? '').normalize('NFKC');
  if (romaji && /[a-z]/i.test(text)) {
    text = text.replace(/[a-z'-]+/gi, (run) => {
      const { kana, rest } = romajiToKana(run.toLowerCase());
      return kana + rest;
    });
  }
  return comparableChars(text);
}

function charCost(expected, typed, previousExpected) {
  if (expected === typed) return { cost: 0, kind: 'ok' };
  // A long vowel, written either way.
  if (expected === 'ー' && longVowelSpellings(previousExpected).includes(typed)) return { cost: 0, kind: 'ok' };
  if (typed === 'ー' && longVowelSpellings(previousExpected).includes(expected)) return { cost: 0, kind: 'ok' };
  if (SMALL_PAIRS[expected] === typed || SMALL_PAIRS[typed] === expected) return { cost: NEAR_COST, kind: 'near' };
  if (SAME_SOUND.some(([a, b]) => (a === expected && b === typed) || (b === expected && a === typed))) return { cost: NEAR_COST, kind: 'near' };
  return { cost: 1, kind: 'wrong' };
}

const kanaOnly = (chars) => chars.filter((ch) => KANA.test(ch)).join('');
const kanjiOnly = (chars) => chars.filter((ch) => HAN.test(ch)).join('');

/** True when `chars` is in kana a subsequence of `of` (okurigana dropped, never invented). */
function isKanaSubsequence(chars, of) {
  let at = 0;
  for (const ch of chars) {
    at = of.indexOf(ch, at);
    if (at < 0) return false;
    at += 1;
  }
  return true;
}

/** A kanji word written half in kanji, half in kana, both ways round (memoised per word). */
const mixedCache = new Map();
function mixedForms(surface, reading) {
  const key = `${surface.join('')}|${reading.join('')}`;
  if (mixedCache.has(key)) return mixedCache.get(key);
  const forms = [];
  if (surface.length >= 2 && surface.length <= 8) {
    for (let cut = 1; cut < surface.length; cut += 1) {
      for (let at = cut; at <= reading.length - (surface.length - cut); at += 1) {
        forms.push([...surface.slice(0, cut), ...reading.slice(at)], [...reading.slice(0, at), ...surface.slice(cut)]);
      }
    }
  }
  if (mixedCache.size > 2000) mixedCache.clear();
  mixedCache.set(key, forms);
  return forms;
}

/**
 * A written form of a kanji word other than the printed one: the same kanji in the same
 * order, and only okurigana the printed form has (引越し for 引っ越し, 申込 for 申し込み).
 */
function isSpellingVariant(typed, surfaceChars) {
  const skeleton = kanjiOnly(surfaceChars);
  if (!skeleton || kanjiOnly(typed) !== skeleton) return false;
  if (typed.some((ch) => !HAN.test(ch) && !KANA.test(ch))) return false;
  return isKanaSubsequence(kanaOnly(typed), kanaOnly(surfaceChars));
}

/**
 * Compares a dictation with its line.
 * Returns {
 *   score: 0–100, cost, length (kana of the line's reading),
 *   units: [{ surface, reading, ruby, skip, status: 'ok'|'near'|'wrong'|'missed', via: 'surface'|'reading',
 *             chars: [{ ch, status, typed }], extraBefore: '' }],
 *   extraAfter: '', issues: [{ expected, typed, kind }], perfect, empty
 * }.
 */
export function compareDictation(targetMarkup, input, { readings = loadedReadings } = {}) {
  const units = parseTarget(targetMarkup);
  const hasLatin = units.some((unit) => !unit.skip && /[a-z]/.test(unit.reading));
  const typed = normalizeInput(input, { romaji: !hasLatin });
  // The line's reading as positions, each pointing at its unit.
  const target = [];
  const starts = new Map();
  units.forEach((unit, index) => {
    if (unit.skip) return;
    starts.set(target.length, index);
    for (const ch of unit.reading) target.push({ ch, unit: index });
  });
  const n = target.length;
  const m = typed.length;
  // Kanji runs the book reads: typed in place of their reading, or printed and typed in kana.
  const typedKeys = keysAt(typed, readings);
  const targetChars = target.map((entry) => entry.ch);
  const targetKeys = keysAt(targetChars, readings);
  const width = m + 1;
  const cost = new Float64Array((n + 1) * width).fill(Infinity);
  const from = new Int32Array((n + 1) * width).fill(-1);
  const op = new Array((n + 1) * width);
  cost[0] = 0;
  const relax = (i, j, ni, nj, value, kind, extra = null) => {
    const at = ni * width + nj;
    // Ties favour a match over an edit, so the marks fall where a reader expects them.
    if (value < cost[at] - 1e-9) {
      cost[at] = value;
      from[at] = i * width + j;
      op[at] = extra ? { kind, ...extra } : kind;
    }
  };
  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= m; j += 1) {
      const here = cost[i * width + j];
      if (here === Infinity) continue;
      const unitIndex = starts.get(i);
      const unit = unitIndex === undefined ? null : units[unitIndex];
      if (unit?.ruby && unit.surfaceKey && unit.surfaceKey !== unit.reading) {
        const surface = [...unit.surfaceKey];
        const end = i + unit.reading.length;
        if (typed.slice(j, j + surface.length).join('') === unit.surfaceKey) relax(i, j, end, j + surface.length, here, 'surface');
        // Part in kanji, part in kana (さい以上 for 歳以上): any split that leaves each kanji
        // at least one kana of the reading.
        for (const alt of mixedForms(surface, [...unit.reading])) {
          if (typed.slice(j, j + alt.length).join('') === alt.join('')) relax(i, j, end, j + alt.length, here, 'surface');
        }
        // Another spelling of the same kanji word.
        const skeleton = kanjiOnly(surface).length;
        for (let size = Math.max(1, skeleton); size <= surface.length + 1 && j + size <= m; size += 1) {
          const slice = typed.slice(j, j + size);
          if (slice.join('') !== unit.surfaceKey && isSpellingVariant(slice, surface)) relax(i, j, end, j + size, here, 'surface');
        }
      }
      for (const { size, options } of (j < m && typedKeys[j]) || []) {
        for (const reading of options) {
          if (startsWith(targetChars, i, reading)) relax(i, j, i + reading.length, j + size, here, 'surface');
        }
      }
      for (const { size, options } of (i < n && targetKeys[i]) || []) {
        for (const reading of options) {
          if (startsWith(typed, j, reading)) relax(i, j, i + size, j + reading.length, here, 'surface');
        }
      }
      for (const alt of unit?.alts || []) {
        if (typed.slice(j, j + alt.length).join('') === alt) relax(i, j, i + unit.reading.length, j + alt.length, here, 'surface');
      }
      if (i < n && j < m) {
        const { cost: step, kind } = charCost(target[i].ch, typed[j], target[i - 1]?.ch);
        relax(i, j, i + 1, j + 1, here + step, kind, { typed: typed[j] });
      }
      if (i < n) relax(i, j, i + 1, j, here + 1, 'missed');
      if (j < m) relax(i, j, i, j + 1, here + 1, 'extra', { typed: typed[j] });
    }
  }

  // Walk back from the end to label every position.
  const status = Array.from({ length: n }, () => ({ status: 'ok', typed: '' }));
  const extras = Array.from({ length: n + 1 }, () => '');
  const viaSurface = new Set();
  let at = n * width + m;
  while (at > 0 && from[at] >= 0) {
    const previous = from[at];
    const i = Math.floor(previous / width);
    const ni = Math.floor(at / width);
    const step = op[at];
    const kind = typeof step === 'string' ? step : step.kind;
    if (kind === 'surface') viaSurface.add(target[i].unit);
    else if (kind === 'extra') extras[i] = step.typed + extras[i];
    else if (kind === 'missed') status[i] = { status: 'missed', typed: '' };
    else if (ni === i + 1) status[i] = { status: kind, typed: step.typed || '' };
    at = previous;
  }

  let position = 0;
  const shaped = units.map((unit, index) => {
    if (unit.skip) return { ...unit, status: 'ok', chars: [], extraBefore: '' };
    const span = [...unit.reading];
    const chars = span.map((ch, offset) => ({ ch, ...status[position + offset] }));
    const extraBefore = extras[position];
    position += span.length;
    if (viaSurface.has(index)) return { ...unit, status: 'ok', via: 'surface', chars: chars.map((entry) => ({ ...entry, status: 'ok', typed: '' })), extraBefore };
    const statuses = chars.map((entry) => entry.status);
    let overall = 'ok';
    if (statuses.every((value) => value === 'missed')) overall = 'missed';
    else if (statuses.some((value) => value === 'wrong' || value === 'missed')) overall = 'wrong';
    else if (statuses.includes('near')) overall = 'near';
    return { ...unit, status: overall, via: 'reading', chars, extraBefore };
  });
  const total = cost[n * width + m];
  const score = !m || !n ? 0 : Math.round(Math.max(0, 1 - total / n) * 100);
  return {
    score,
    cost: total,
    length: n,
    units: shaped,
    extraAfter: extras[n],
    issues: collectIssues(shaped, extras[n]),
    perfect: Boolean(m) && total === 0,
    empty: !m,
  };
}

/**
 * The misheard parts in reading order: each run of wrong, missing or near characters (and
 * what was typed there, added characters included) as { expected, typed, kind }.
 */
export function collectIssues(units, extraAfter = '') {
  const issues = [];
  let run = null;
  const close = () => {
    if (run && (run.expected || run.typed)) issues.push(run);
    run = null;
  };
  for (const unit of units) {
    if (unit.skip) continue;
    unit.chars.forEach((entry, offset) => {
      const extra = offset === 0 ? unit.extraBefore : '';
      if (extra) {
        run ||= { expected: '', typed: '', kind: 'extra' };
        run.typed += extra;
      }
      if (entry.status === 'ok') {
        close();
        return;
      }
      if (!run) run = { expected: '', typed: '', kind: entry.status };
      else if (run.kind !== entry.status) run.kind = run.kind === 'near' && entry.status === 'near' ? 'near' : 'wrong';
      run.expected += entry.ch;
      run.typed += entry.typed || '';
    });
  }
  if (extraAfter) {
    run ||= { expected: '', typed: '', kind: 'extra' };
    run.typed += extraAfter;
  }
  close();
  return issues;
}

/** A word for the score. */
export function scoreLabel(score) {
  if (score >= 100) return 'Chính xác tuyệt đối';
  if (score >= 90) return 'Rất tốt';
  if (score >= 70) return 'Gần đúng';
  if (score >= 40) return 'Nghe lại đoạn khó';
  return 'Nghe lại từng đoạn ngắn';
}

/** A dictation this good counts as heard right (js/mistake-notebook.js listening marks). */
export const HEARD_RIGHT = 90;

/** Grade a dialogue: align typed lines to turns; total weighted by length. */
export function compareDialogue(turns, input, { readings } = {}) {
  const list = Array.isArray(turns) ? turns : [];
  const speakers = [...new Set(list.map((turn) => turn?.speaker).filter(Boolean))];
  let rows = String(input ?? '').split(/\r\n|\r|\n/);
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
  rows = rows.map((row) => {
    let text = row.trim().replace(/^[①-⑳]\s*/, '').replace(/^\d+\s*[.)]\s*/, '');
    for (const speaker of speakers) {
      if (text.startsWith(`${speaker}：`) || text.startsWith(`${speaker}:`)) {
        text = text.slice(speaker.length + 1).trim();
        break;
      }
    }
    return text;
  });
  const pairCache = new Map();
  const pair = (i, j) => {
    const key = `${i}:${j}`;
    if (!pairCache.has(key)) pairCache.set(key, compareDictation(list[i].text, rows[j], { readings }));
    return pairCache.get(key);
  };
  const blank = list.map((turn) => compareDictation(turn.text, '', { readings }));
  const extraCost = rows.map((row) => compareDictation('', row, { readings }).cost);
  // Align match/skip/extra; equal counts stay direct (blank = that turn).
  const aligned = new Array(list.length).fill(-1);
  let extraRows = 0;
  if (rows.length === list.length) {
    rows.forEach((_, i) => { aligned[i] = i; });
  } else {
    const dp = Array.from({ length: list.length + 1 }, () => new Array(rows.length + 1).fill(Infinity));
    const move = Array.from({ length: list.length + 1 }, () => new Array(rows.length + 1).fill(''));
    dp[0][0] = 0;
    for (let i = 0; i <= list.length; i += 1) {
      for (let j = 0; j <= rows.length; j += 1) {
        if (!Number.isFinite(dp[i][j])) continue;
        const relax = (ni, nj, cost, kind) => {
          if (cost < dp[ni][nj]) { dp[ni][nj] = cost; move[ni][nj] = kind; }
        };
        if (i < list.length && j < rows.length) relax(i + 1, j + 1, dp[i][j] + pair(i, j).cost, 'match');
        if (i < list.length) relax(i + 1, j, dp[i][j] + blank[i].cost + 0.01, 'skip');
        if (j < rows.length) relax(i, j + 1, dp[i][j] + extraCost[j] + 0.01, 'extra');
      }
    }
    let i = list.length;
    let j = rows.length;
    while (i > 0 || j > 0) {
      const kind = move[i][j];
      if (kind === 'match') { aligned[i - 1] = j - 1; i -= 1; j -= 1; }
      else if (kind === 'skip') i -= 1;
      else if (kind === 'extra') { extraRows += 1; j -= 1; }
      else break;
    }
  }
  const turnResults = list.map((turn, i) => {
    const result = aligned[i] >= 0 ? pair(i, aligned[i]) : blank[i];
    return {
      turn, input: aligned[i] >= 0 ? rows[aligned[i]] : '', result,
      correct: Math.max(0, result.length - result.cost), length: result.length,
    };
  });
  const length = turnResults.reduce((sum, entry) => sum + entry.length, 0);
  const alignedRows = new Set(aligned.filter((row) => row >= 0));
  const strayCost = rows.reduce((sum, _row, j) => sum + (alignedRows.has(j) ? 0 : extraCost[j]), 0);
  if (rows.length === list.length) extraRows = 0;
  else extraRows = rows.length - alignedRows.size;
  const cost = turnResults.reduce((sum, entry) => sum + entry.result.cost, 0) + strayCost;
  return {
    score: length ? Math.round(Math.max(0, 1 - cost / length) * 100) : 0,
    cost, length, correct: Math.max(0, length - cost),
    perfect: cost === 0 && length > 0,
    empty: rows.every((row) => !row),
    heardRight: turnResults.filter((entry) => entry.result.score >= HEARD_RIGHT).length,
    totalTurns: list.length, enteredRows: rows.filter(Boolean).length,
    missingTurns: turnResults.flatMap((entry, i) => (entry.input ? [] : [i])),
    extraRows, turns: turnResults,
  };
}
