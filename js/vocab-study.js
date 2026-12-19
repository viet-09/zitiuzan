// js/vocab-study.js — the model behind the vocabulary drills (js/vocab-drills.js).
// Pure module (no DOM, no storage).
//
// Everything comes from the book's vocabulary lessons (data/book/vocabulary.json, its
// Vietnamese glosses and its 練習) and the learner's own answers. Five drills, each the way
// a vocabulary app or the JLPT 文字・語彙 section asks:
//   · listen    Nghe → chọn nghĩa: the device reads the word (js/speech.js), pick its meaning;
//   · type      Nghĩa → gõ từ: the meaning is given, type the word in kana, kanji or romaji
//               (checked with js/jp-compare.js; the book's alternative forms count, and a
//               phrase "Nを V" asks only for its last word);
//   · meaning   Từ → chọn nghĩa;
//   · reading   Chọn cách đọc (問題1 漢字読み): traps of a long vowel, っ, a voiced kana;
//   · cloze     Điền từ vào câu (問題3/4 文脈規定): the book's own 練習 sentences with a blank,
//               and the word blanked in its example sentence.
// Wrong options are drawn from the same lesson first (the book groups words by topic), then
// the same week and the same part of speech, never a word glossed the same.
// Every answer goes to the word's own recall card (js/knowledge-items.js), so it lands in the
// FSRS schedule, the Sổ lỗi sai and the cloud like any recall card.

import { buildKnowledgeItems } from './knowledge-items.js';
import { dueCutoff } from './learning-engine.js';
import { buildFuriganaMarkup } from './furigana.js';
import { compareDictation, normalizeInput } from './jp-compare.js';
import { cleanWord, readingVariants, seededRandom } from './kanji-study.js';
import { toHiragana } from './search-index.js';

export { dueVocabReviews, isDueVocabCard } from './vocab-due.js';
export { seededRandom };

export const VOCAB_ROUND_SIZE = 10;
export const VOCAB_MODES = Object.freeze(['listen', 'type', 'meaning', 'reading', 'cloze']);
export const MODE_LABEL = Object.freeze({
  listen: 'Nghe → chọn nghĩa',
  type: 'Nghĩa → gõ từ',
  meaning: 'Từ → chọn nghĩa',
  reading: 'Chọn cách đọc',
  cloze: 'Điền từ vào câu',
  mixed: 'Từ vựng',
});
export const MODE_JLPT = Object.freeze({ listen: '聴解', type: '書き取り', meaning: '意味', reading: '漢字読み', cloze: '文脈規定' });

const RUBY = /\{([^{}|]+)\|([^{}|]+)\}/g;
const HAN = /[\p{Script=Han}々]/u;
const KANA_ONLY = /^[\u3041-\u3096\u30A1-\u30FAー]+$/u;
const WORD_CHARS = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]+$/u;
const OPEN = '(（[［';
const CLOSE = ')）]］';
const MAX_WORD = 14;

/**
 * v57: headwords whose data was mistyped, read as the book prints them (each checked on the
 * page scan named). Applied to what the drills ask only: the recall card keeps the book data's
 * face, so answers still land on the same card. To be moved into data/book/vocabulary.json.
 */
export const READING_ERRATA = Object.freeze({
  'v1d1:15': { jp: '広々としている／広々している', reading: 'ひろびろとしている／ひろびろしている', page: 'p.12' },
  'v1d1:18': { jp: '人通りが多い', reading: 'ひとどおりがおおい', page: 'p.12' },
  'v1d1:32': { jp: '真ん前', reading: 'まんまえ', page: 'p.13' },
  'v2d2:26': { jp: '仕事を怠ける／仕事をサボる', reading: 'しごとをなまける／しごとをサボる', page: 'p.31' },
  'v2d6:6': { jp: '標準サイズの用紙', reading: 'ひょうじゅんサイズのようし', page: 'p.38' },
  'v3d2:14': { jp: '等しい／長さが等しい', reading: 'ひとしい／ながさがひとしい', page: 'p.46' },
  'v4d5:4': { jp: '一度に／いっぺんに', reading: 'いちどに／いっぺんに', page: 'p.68' },
  'v5d5:0': { jp: '手当て(する)', reading: 'てあて', page: 'p.84' },
  'v5d5:6': { jp: '話し手', reading: 'はなして', page: 'p.84' },
  'v5d5:7': { jp: '聞き手', reading: 'ききて', page: 'p.84' },
  'v5d5:15': { jp: '合図(する)', reading: 'あいず', page: 'p.84' },
  'v6d5:12': { jp: '無理に引っ張る', reading: 'むりにひっぱる', page: 'p.100' },
});

/** Readings people really say that a 漢字読み trap would otherwise offer as wrong. */
const ALSO_READ = Object.freeze({ 面倒くさい: ['めんどくさい'] });

/** Markup without furigana: {漢字|かんじ} → 漢字. */
export const plain = (value) => String(value ?? '').replace(RUBY, '$1').replace(/<\/?s>/g, '');
/** Markup read aloud: {漢字|かんじ} → かんじ. */
export const readingOfMarkup = (value) => String(value ?? '').replace(RUBY, '$2');
const firstGloss = (value) => String(value ?? '').split('\n')[0].replace(/^★\s*/, '').trim();
const glossNote = (value) => String(value ?? '').split('\n').slice(1).join(' ').replace(/^★\s*/, '').trim();
const hira = (value) => toHiragana(String(value ?? '').normalize('NFKC'));

// --- the book's headwords -------------------------------------------------------------

/** Splits on ／ and / (and line breaks) outside brackets. */
export function alternatives(value) {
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

/** Every han character of a markup sits inside a furigana group. */
function fullyRead(markup) {
  return !HAN.test(String(markup).replace(RUBY, ''));
}

/** The word's own kana (okurigana, katakana) appear in its reading, in order. */
function kanaInReading(word, reading) {
  const own = hira([...word].filter((ch) => !HAN.test(ch)).join(''));
  const read = hira(reading);
  let at = 0;
  for (const ch of own) {
    at = read.indexOf(ch, at);
    if (at < 0) return false;
    at += 1;
  }
  return true;
}

/**
 * One written form of a headword as { jp, reading, markup }: the book's notation taken out
 * (a grammatical tail 安静(な), a usage prefix (～に)関する, affix marks 〜付き) by
 * js/kanji-study.js's cleanWord, or — when the book prints only the kanji's readings
 * (神に祈る / かみ いの, 落ち込む / お こ) — the reading rebuilt around the word's own kana
 * (js/furigana.js aligns it). A form with nothing but kana is its own reading. null when no
 * reliable reading comes out, or the form is not a word (a sentence, a number, a bare affix).
 */
// The book's notes inside a headword: (N) for a noun, (=…) a paraphrase, (⇔…) an opposite, 〈俗語〉.
const NOTATION = /[(（]\s*[NＮ]\s*[)）]|[(（]\s*[=＝⇔↔][^()（）]*[)）]|[〈<＜][^〈〉<>＜＞]*[〉>＞]/gu;
const KANJI_RUN = /[\p{Script=Han}々]+/gu;

/**
 * The headword and its reading without the book's notes. When the reading lists the kanji
 * runs one by one (軽い（⇔重い）けが / かる おも), the runs inside a note lose theirs too.
 */
export function stripNotation(jp, reading = '') {
  const text = String(jp ?? '');
  const read = String(reading ?? '');
  const notes = [...text.matchAll(NOTATION)].map((match) => [match.index, match.index + match[0].length]);
  const tokens = read.replace(NOTATION, (note) => (/[\u3041-\u3096]/u.test(note) ? ` ${note} ` : note)).split(/[ \u3000]+/u).filter(Boolean);
  const runs = [...text.matchAll(KANJI_RUN)];
  let cleanReading = read.replace(NOTATION, '');
  if (notes.length && tokens.length > 1 && tokens.length === runs.length) {
    cleanReading = tokens.filter((token, i) => !notes.some(([from, to]) => runs[i].index >= from && runs[i].index < to)).join(' ');
  }
  return { jp: text.replace(NOTATION, '').trim(), reading: cleanReading.replace(NOTATION, '').trim() };
}

const FRAME = /^([^〜～~()（）]+?)[〜～~]([^〜～~]+)$/u;

/**
 * v57: a reading as long as a word can be: a kana a kanji at least (聞き手 is not きて), the
 * word's own kana, and no more than five kana a kanji.
 */
function plausibleReading(word, reading) {
  const kanji = [...word].filter((ch) => HAN.test(ch)).length;
  const own = [...word].length - kanji;
  const length = [...reading].length;
  return length >= kanji + own && length <= own + kanji * 5;
}

export function cleanForm(jp, reading = '') {
  const stripped = stripNotation(plain(jp).normalize('NFC'), reading);
  const raw = stripped.jp;
  reading = stripped.reading;
  if (!raw || raw.length > MAX_WORD + 6) return null;
  // v57: a frame with 〜 inside (別に～ない, 果たして～だろうか) is its word, shown as the frame.
  const frame = raw.match(FRAME);
  if (frame) {
    const word = cleanForm(frame[1], String(reading).split(/[〜～~]/u)[0].trim());
    return word && { ...word, frame: `${word.markup}〜${frame[2]}` };
  }
  if (/[。！？!?「」『』…、，,＊*※⇒→=＝<>＜＞\d０-９A-Za-zＡ-Ｚａ-ｚ]/u.test(raw)) return null;
  const kanaForm = raw.replace(/[(（][^()（）]*[)）]/gu, '').replace(/[〜～~\s・]/gu, '');
  if (!HAN.test(raw)) {
    if (!kanaForm || !KANA_ONLY.test(kanaForm) || kanaForm.length < 2 || kanaForm.length > MAX_WORD) return null;
    // An affix printed alone (〜ごと, 〜たて) is a usage, not a word to drill.
    if (/^[〜～~]/u.test(raw) && kanaForm.length <= 3) return null;
    return { jp: kanaForm, reading: kanaForm, markup: kanaForm };
  }
  const clean = cleanWord(raw, reading);
  if (clean && clean.jp.length <= MAX_WORD) {
    if (!plausibleReading(clean.jp, clean.reading)) return null;
    const markup = buildFuriganaMarkup(clean.jp, clean.reading);
    return { jp: clean.jp, reading: clean.reading, markup: fullyRead(markup) ? markup : `{${clean.jp}|${clean.reading}}` };
  }
  // The book prints the kanji's readings only: rebuild the word's reading from them.
  if (/^[(（〜～~]/u.test(raw) || /[ \u3000]/u.test(raw)) return null;
  const word = kanaForm;
  if (!word || !WORD_CHARS.test(word) || word.length > MAX_WORD) return null;
  const read = String(reading ?? '').replace(/[(（][^()（）]*[)）]/gu, '').replace(/[〜～~]/gu, '').trim();
  if (!read || !/^[\u3041-\u3096\u30A1-\u30FAー\s]+$/u.test(read)) return null;
  // The readings are those of the word's kanji runs, one each, or one reading of the whole word.
  const tokens = read.split(/\s+/u).filter(Boolean);
  // One reading that ends like the word does was meant as the whole reading, and it did not fit.
  const lastKana = word.slice(-1);
  if (tokens.length === 1 && !HAN.test(lastKana) && hira(tokens[0]).endsWith(hira(lastKana))) return null;
  const runs = word.match(KANJI_RUN) || [];
  if (tokens.length > 1 && tokens.length !== runs.length) return null;
  // One reading over several kanji runs holds the kana between them (真っ先 / まっさき); else it
  // is one run's reading alone (手ごろな価格 / かかく).
  if (tokens.length === 1 && runs.length > 1) {
    const between = word.slice(word.indexOf(runs[0]) + runs[0].length, word.lastIndexOf(runs.at(-1))).split(KANJI_RUN).filter(Boolean);
    let at = 0;
    for (const kana of between) {
      at = hira(tokens[0]).indexOf(hira(kana), at);
      if (at < 0) return null;
      at += kana.length;
    }
  }
  let turn = 0;
  const markup = tokens.length > 1 ? word.replace(KANJI_RUN, (run) => `{${run}|${tokens[turn++]}}`) : buildFuriganaMarkup(word, read);
  if (!markup.includes('{') || !fullyRead(markup) || plain(markup) !== word) return null;
  const full = readingOfMarkup(markup);
  if (!KANA_ONLY.test(full) || !kanaInReading(word, full) || !plausibleReading(word, full)) return null;
  // Each kanji is read with at least one kana, and no group swallows more than five a kanji.
  for (const match of markup.matchAll(RUBY)) {
    const chars = [...match[1]].filter((ch) => HAN.test(ch)).length;
    if (match[2].length < chars || match[2].length > chars * 5) return null;
  }
  return { jp: word, reading: full, markup };
}

/** The kanji words of a line as the book's furigana groups them: runs joined by っ (真っ先). */
const kanjiWords = (text) => String(text).match(/[\p{Script=Han}々]+(?:っ[\p{Script=Han}々]+)*/gu) || [];

/**
 * A headword printed with its example after a space (ふり 寝たふりをする, あらゆる あらゆる場合)
 * is the word alone, with the reading's first part; other spaces only separate words of
 * one phrase (アドレスを 入力する) and go.
 */
export function headword(jp, reading = '') {
  const text = String(jp ?? '').trim();
  const read = String(reading ?? '').trim();
  const parts = text.split(/[ \u3000]+/u).filter(Boolean);
  const readings = read.split(/[ \u3000]+/u).filter(Boolean);
  const own = () => {
    if (!HAN.test(parts[0])) return parts[0];
    // v57: the book's readings are those of the line's kanji words in order (真っ先 one word):
    // the headword's come first, or — its own furigana left out — where it comes again.
    const mine = kanjiWords(parts[0].replace(/[(（][^()（）]*[)）]/gu, ''));
    const rest = kanjiWords(parts.slice(1).join(' '));
    // (Only when the readings are not simply one a part: 追いかける 犬を追いかける / おいかける いぬをおいかける.)
    if (readings.length === parts.length) return readings[0];
    if (mine.length && readings.length === mine.length + rest.length) return readings.slice(0, mine.length).join(' ');
    if (mine.length === 1 && readings.length === rest.length && rest.includes(mine[0])) return readings[rest.indexOf(mine[0])];
    // The headword's reading comes again where the example uses it (案外 … 案外難しい).
    if (mine.length === 1 && readings.indexOf(readings[0], 1) > 0) return readings[0];
    // As many reading parts as the parts of the line share out evenly, else its first one.
    const each = readings.length % parts.length === 0 ? readings.length / parts.length : 1;
    return readings.slice(0, each).join(' ');
  };
  // The word again inside the example after it (当てはめる 自分に当てはめて考える, 高等(な) 高等教育).
  const base = parts[0]?.replace(/[(（][^()（）]*[)）]/gu, '') || '';
  const stem = base.length >= 3 ? base.slice(0, -1) : base;
  if (parts.length > 1 && stem && parts.slice(1).some((part) => part.includes(stem))) return { jp: parts[0], reading: own() };
  // Two phrases side by side (大変な目にあう 危険な目にあう): the first.
  if (parts.length === 2 && parts.every((part) => part.length >= 4) && parts[0].slice(-2) === parts[1].slice(-2)) return { jp: parts[0], reading: own() };
  return { jp: text, reading: read };
}

/**
 * A word printed on its first line with the reading of its kanji on the next (思わず / おも,
 * the furigana of the book's page) as { jp, reading }; any other entry as it is.
 */
export function wordOverReading(jp, reading = '') {
  const lines = String(jp ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
  // A kana line that ends like the word (一度に / いっぺんに) is another spelling, not furigana.
  const ending = lines[0]?.match(/[\u3041-\u3096]+$/u)?.[0] || '';
  if (lines.length === 2 && HAN.test(lines[0]) && KANA_ONLY.test(lines[1]) && lines[1].length <= 6 && !(ending && lines[1].endsWith(ending))) return { jp: lines[0], reading: lines[1] };
  return { jp: String(jp ?? ''), reading: String(reading ?? '') };
}

/**
 * A phrase "Nを V" (ペットボトルをすすぐ, 子どもを甘やかす) as { head, tail } in markup: the
 * typing drill shows the head and asks for the tail. null for a word that is not such a
 * phrase. The cut is on a を or が (に only after a kanji or katakana), never inside a ruby.
 */
export function splitPhrase(markup) {
  const text = String(markup ?? '');
  const tokens = [];
  let last = 0;
  for (const match of text.matchAll(RUBY)) {
    for (const ch of text.slice(last, match.index)) tokens.push({ markup: ch, plain: ch });
    tokens.push({ markup: match[0], plain: match[1] });
    last = match.index + match[0].length;
  }
  for (const ch of text.slice(last)) tokens.push({ markup: ch, plain: ch });
  for (let i = tokens.length - 2; i >= 1; i -= 1) {
    const particle = tokens[i].plain;
    if (!['を', 'が', 'に'].includes(particle)) continue;
    // が and に are inside many words (あこがれる, すでに): a particle only after a kanji or katakana.
    const before = tokens[i - 1].plain.slice(-1);
    if (particle !== 'を' && !(HAN.test(before) || /[\u30A1-\u30FAー]/u.test(before))) continue;
    const head = tokens.slice(0, i + 1);
    const tail = tokens.slice(i + 1);
    const tailPlain = tail.map((token) => token.plain).join('');
    // A tail of two kana (つく, ない) is no word to ask for alone.
    if (tailPlain.length < 2 || /[をが]/u.test(tailPlain) || (tailPlain.length < 3 && !HAN.test(tailPlain))) continue;
    // A tail that opens with a particle (をも確かめる) is not a word of its own.
    if (/^[もはのにでとへや]\p{Script=Han}/u.test(tailPlain)) continue;
    if (!head.slice(0, -1).length) continue;
    return { head: head.map((token) => token.markup).join(''), tail: tail.map((token) => token.markup).join('') };
  }
  return null;
}

const ARTICLE = /^(?:a|an|the|one's|your|my)\s/i;

/**
 * A rough part of speech from the written form (and the English gloss's article), enough to
 * keep wrong options of one kind: 'suru' (〜する), 'verb', 'i-adj', 'na-adj', 'noun'.
 */
export function partOfSpeech(jp, meaningEn = '') {
  const word = plain(jp).replace(/[(（]な[)）]$/u, 'な');
  const en = String(meaningEn ?? '').trim();
  if (/する$/u.test(word)) return 'suru';
  // v57: いっそう is an adverb, not 〜そう; a word in kana glossed by a whole sentence (the
  // book's adverbs: なるべく, あいにく) is no verb either.
  if (/そう$/u.test(word) && !/^[\u3041-\u3096]*っそう$/u.test(word)) return 'na-adj';
  if (!HAN.test(word) && /^[A-Z].*[.!?)]$/u.test(en) && /\s/u.test(en)) return 'noun';
  if (/な$/u.test(word) && word.length >= 2) return 'na-adj';
  if (ARTICLE.test(en)) return 'noun';
  if (/(?:しい|[かさたなわらぽ]い)$/u.test(word) && !/(?:合い|違い|祝い|願い|扱い|払い|住まい|会い)$/u.test(word) && word.length >= 3) return 'i-adj';
  if (/[\p{Script=Han}]い$/u.test(word) && word.length <= 3 && /^(?:[a-z-]+ly\s)?[a-z-]+$/i.test(en) && !/(?:tion|ment|ness|ance|ence|ing)$/i.test(en)) return 'i-adj';
  if (/[うくぐすつぬぶむる]$/u.test(word) && (HAN.test(word) || /^(?:be|get|go|make|do|take|have|put|feel|stay|to)\b/i.test(en) || word.length >= 3)) {
    // A kana noun ending in u-row kana (ぜいたく, いたずら…) has an article or no verb gloss.
    if (!HAN.test(word) && /(?:ness|tion|ment|ity|ance)\b/i.test(en)) return 'noun';
    return 'verb';
  }
  return 'noun';
}

/** The book's example sentence of a word, as { markup, plain, en } (its first line), or null. */
function exampleOf(raw) {
  const line = String(raw?.example ?? '').split('\n').map((entry) => entry.replace(/^[→⇒・\s]+/u, '').trim()).find(Boolean);
  if (!line || plain(line).length < 4) return null;
  const en = String(raw?.en ?? '').split('\n')[0].trim();
  return { markup: line, plain: plain(line), en: /[a-z]/i.test(en) && /[.!?]$/.test(en) ? en : '' };
}

/** The recall card of each word of a lesson, found by its front and back. */
function cardFinder(lessonId, content, getVietnamese) {
  const items = buildKnowledgeItems(lessonId, 'vocabulary', content, (index) => getVietnamese(lessonId, index));
  const byFace = new Map(items.map((item) => [`${item.prompt}\u0000${item.correctAnswer}`, item]));
  return (raw, meaning) => byFace.get(`${plain(raw.jp).trim()}\u0000${[raw.reading, meaning || raw.en].filter(Boolean).join(' · ').trim()}`) || null;
}

function lessonRows(lessons) {
  const rows = [];
  for (const category of lessons?.categories || []) {
    if (category?.id !== 'vocabulary') continue;
    for (const week of category?.weeks || []) {
      for (const lesson of week?.lessons || []) rows.push({ lessonId: lesson.id, week: week.week, day: lesson.day, title: lesson.title || '' });
    }
  }
  return rows;
}

// --- the book's 練習 with a blank -------------------------------------------------------

const BLANK = /[（(][\s\u3000]*[)）]/gu;
// The instruction a 問題 opens with: kept out only when it asks to fill the brackets.
const INSTRUCTION = /^問題\s*\d+\s*[^。]*?[（(][\s\u3000]*[)）]に入れる[^。]*。\s*/u;
const INLINE = /[（(]\s*a[.．][^()（）]*[)）]/u;
const OPTION_MARK = /^\s*(?:[a-dａ-ｄ][.．]|[1-4１-４][.．)）]?)\s*/u;

/** An option of the book without its mark: "a. 建て" → 建て, "1 暮らした" → 暮らした. */
export const optionText = (value) => String(value ?? '').replace(OPTION_MARK, '').trim();

/**
 * A 練習 question of the vocabulary book as a sentence with one blank: { before, after,
 * options: [text], correctIndex } in markup, or null when its prompt holds no blank (a
 * paraphrase question) or more than one. The blank is printed （　） or as the options
 * themselves in brackets ((a. 案 b. メモ)).
 */
export function bookBlank(question) {
  const options = (Array.isArray(question?.options) ? question.options : []).map(optionText);
  const correctIndex = Number(question?.answerIndex);
  if (options.length < 2 || options.some((option) => !option) || !Number.isInteger(correctIndex) || !options[correctIndex]) return null;
  let line = String(question?.prompt ?? '').split('\n')[0].replace(INSTRUCTION, '').trim();
  if (/^問題\s*\d/u.test(line)) return null;
  line = line.replace(/^[①-⑳]\s*/u, '').replace(/^\d+(?:[.)．]\s*|\s+)/u, '').trim();
  const inline = line.match(INLINE);
  if (inline) line = line.replace(INLINE, '（　）');
  const parts = line.split(BLANK);
  if (parts.length !== 2) return null;
  const before = parts[0].replace(/[\s\u3000]+$/u, '');
  const after = parts[1].replace(/^[\s\u3000]+/u, '');
  if (plain(before + after).length < 3) return null;
  if (new Set(options).size !== options.length) return null;
  return { before, after, options, correctIndex };
}

const matchKeys = new WeakMap();

/** The kana an inflected form may go on with after a verb's or an adjective's stem (書く → 書か/書き/書い…). */
const ENDINGS = {
  う: 'わいうえおっ', く: 'かきくけこい', ぐ: 'がぎぐげごい', す: 'さしすせそ', つ: 'たちつてとっ', ぬ: 'なにぬねのん', ぶ: 'ばびぶべぼん', む: 'まみむめもん',
  る: 'らりるれろっ', い: 'くかけさそ',
};
const ICHIDAN_ENDING = 'るらりれろなまたてよずさち';
const E_OR_I_ROW = /[いきぎしじちぢにひびぴみりえけげせぜてでねへべぺめれ]$/u;

/** Could `ending` follow the stem of `surface` in one of its own forms (組む → 組んで, not つかまる → つかまえる)? */
function endsLike(surface, ending) {
  if (!ending) return true;
  if (/する$/u.test(surface)) return /^[しすさせ]/u.test(ending);
  const last = surface.slice(-1);
  const stem = surface.slice(0, -1);
  if (last === 'る' && (E_OR_I_ROW.test(stem) || /\p{Script=Han}$/u.test(stem)) && ICHIDAN_ENDING.includes(ending[0])) return true;
  return Boolean(ENDINGS[last]?.includes(ending[0]));
}

function stemOf(surface) {
  const stem = /する$/u.test(surface) ? surface.slice(0, -2) : /[うくぐすつぬぶむるい]$/u.test(surface) ? surface.slice(0, -1) : '';
  return stem && (HAN.test(stem) || stem.length >= 2) ? stem : '';
}

/** What an option is compared with, per word (worked out once): its forms and its phrase tails, apart. */
function keysOf(word) {
  let keys = matchKeys.get(word);
  if (keys) return keys;
  const empty = () => ({ surfaces: new Set(), readings: new Set(), stems: [] });
  keys = { whole: empty(), tail: empty(), heads: [] };
  const add = (bucket, surface, reading) => {
    bucket.surfaces.add(surface);
    const stem = stemOf(surface);
    if (stem) bucket.stems.push({ stem, surface });
    if (reading) bucket.readings.add(hira(reading));
  };
  for (const form of word.forms) {
    add(keys.whole, form.jp, form.reading);
    if (!form.tail) continue;
    add(keys.tail, plain(form.tail), readingOfMarkup(form.tail));
    // The phrase's first words, by their last word (集まりに顔を出す: 顔).
    const head = form.jp.slice(0, form.jp.length - plain(form.tail).length).replace(/[をがにで]$/u, '').split(/[をがにでのへと]/u).filter(Boolean).at(-1);
    if (head) keys.heads.push(head);
  }
  matchKeys.set(word, keys);
  return keys;
}

/** 3 as written or read, 2 its stem with a kana ending of one of its own forms, else 0. */
function matchIn(bucket, text, kana) {
  if (bucket.surfaces.has(text) || bucket.readings.has(kana)) return 3;
  for (const { stem, surface } of bucket.stems) {
    if (!text.startsWith(stem)) continue;
    const ending = text.slice(stem.length);
    if (ending.length <= 4 && /^[\u3041-\u3096]*$/u.test(ending) && endsLike(surface, ending)) return 2;
  }
  return 0;
}

/**
 * How sure it is that the answer of a book question (as printed in an option: `text`, and
 * `kana` in hiragana, in a sentence `before`…`after`) is a form of `word`: { score, tail }.
 * v57: a match on a phrase's last word alone (電池が切れる for しびれが切れた) counts only when
 * the sentence holds the phrase's first words, or the last word is long and no other word
 * of the week ends with it; a word that runs on past the blank (軽い気持ち) counts most.
 */
function answerMatch(word, text, kana, { before = '', after = '' } = {}) {
  const keys = keysOf(word);
  // A word that runs on past the blank (軽い気持ち for 軽い).
  if (word.jp.length > text.length && ((text + after).startsWith(word.jp) || (before + text).endsWith(word.jp))) return { score: 4.5, exact: false, tail: false };
  const whole = matchIn(keys.whole, text, kana);
  if (whole) return { score: whole, exact: whole >= 3, tail: false };
  const tail = matchIn(keys.tail, text, kana);
  if (!tail) return { score: 0, exact: false, tail: false };
  const sentence = before + after;
  return { score: tail + (keys.heads.some((head) => sentence.includes(head)) ? 1.5 : 0), exact: tail >= 3, tail: true, surfaces: [...keys.tail.surfaces] };
}

/**
 * v57: alternatives that share the last one's tail (休み / 休暇 を取る is 休みを取る or
 * 休暇を取る): the tail, after a space and a particle, goes on each bare alternative.
 */
function sharedTail(jpParts, readingParts) {
  const tail = jpParts.at(-1)?.match(/^(\S+)[ \u3000]+([をがにで]\S+)$/u);
  const readTail = readingParts.at(-1)?.match(/^(\S+)[ \u3000]+([をがにで].+)$/u);
  if (jpParts.length < 2 || !tail || readingParts.length !== jpParts.length || !readTail) return { jpParts, readingParts };
  const bare = (part) => !/[ \u3000をがにで]/u.test(part);
  if (!jpParts.slice(0, -1).every(bare)) return { jpParts, readingParts };
  const readTailText = readTail[2].replace(/[ \u3000]+/gu, '');
  return {
    jpParts: [...jpParts.slice(0, -1).map((part) => `${part}${tail[2]}`), `${tail[1]}${tail[2]}`],
    readingParts: [...readingParts.slice(0, -1).map((part) => `${part}${readTailText}`), `${readTail[1]}${readTailText}`],
  };
}

/**
 * v57: in a lesson of one kanji's words (第5週: 大, 中, 間…) a phrase is glossed by its word
 * with that kanji (大半が賛成する: "phần lớn, đa số"): { before, markup, after, jp, reading }
 * of that word in the phrase's markup, or null (the whole headword is that word, or the
 * kanji is in no word of two kanji or more).
 */
function focusOf(form, heading) {
  if (!/^\p{Script=Han}$/u.test(heading) || !form.jp.includes(heading)) return null;
  const list = tokens(form.markup);
  const words = (form.jp.match(KANJI_RUN) || []).filter((run) => run.length >= 2 && run.includes(heading));
  if (words.length !== 1 || words[0] === form.jp) return null;
  const at = form.jp.indexOf(words[0]);
  let pos = 0;
  let first = -1;
  let last = -1;
  for (const [i, token] of list.entries()) {
    const from = pos;
    pos += token.plain.length;
    if (from === at) first = i;
    if (pos === at + words[0].length) last = i;
  }
  if (first < 0 || last < first) return null;
  const markup = list.slice(first, last + 1).map((token) => token.markup).join('');
  return {
    before: list.slice(0, first).map((token) => token.markup).join(''), markup,
    after: list.slice(last + 1).map((token) => token.markup).join(''), jp: words[0], reading: readingOfMarkup(markup),
  };
}

// --- the index ----------------------------------------------------------------------------

/**
 * The vocabulary index: { words: [word], byId: Map, byKey: Map(recall key → word),
 *   lessons: [lessonId], blanks: [blank] }.
 *   word  = { id, lessonId, week, day, index, section, rawJp, rawReading, jp, reading, markup,
 *             forms: [{ jp, reading, markup, tail }], kana, phrase: { head, tail } | null,
 *             pos, meaning, note, meaningEn, example, key, prompt, correctAnswer, say }
 *   blank = { lessonId, question, before, after, options, correctIndex, word, exact }
 * A word whose headword gives no reliable written form (a sentence, a usage note) keeps
 * jp '' and is used only where a drill needs its meaning alone.
 * `getContent(lessonId)` is null for a lesson not loaded yet (skipped); `getVietnamese(lessonId,
 * index)` gives the Vietnamese gloss (first line) and its usage note (★, next line).
 */
export function buildVocabIndex({ lessons, getContent, getVietnamese = () => '' }) {
  const words = [];
  const byId = new Map();
  const byKey = new Map();
  const lessonIds = [];
  const blanks = [];
  for (const row of lessonRows(lessons)) {
    const content = getContent(row.lessonId);
    if (!content || typeof content !== 'object' || !Array.isArray(content.sections)) continue;
    lessonIds.push(row.lessonId);
    const find = cardFinder(row.lessonId, content, getVietnamese);
    let index = 0;
    for (const section of content.sections) {
      for (const raw of Array.isArray(section?.words) ? section.words : []) {
        const position = index;
        index += 1;
        const gloss = getVietnamese(row.lessonId, position) || '';
        const card = find(raw, gloss);
        const errata = READING_ERRATA[`${row.lessonId}:${position}`];
        const entry = errata || wordOverReading(raw?.jp, raw?.reading);
        const { jpParts, readingParts } = sharedTail(alternatives(entry.jp), alternatives(entry.reading));
        const forms = [];
        jpParts.forEach((part, i) => {
          const reading = readingParts.length === jpParts.length ? readingParts[i] : readingParts.length === 1 ? readingParts[0] : '';
          const head = headword(part, reading);
          const form = cleanForm(head.jp, head.reading);
          if (form && !forms.some((entry) => entry.jp === form.jp)) forms.push({ ...form, first: i === 0 });
        });
        for (const form of forms) form.tail = splitPhrase(form.markup)?.tail || '';
        // The headword is its first form: a later one alone (an example, an alias) never stands in for it.
        const main = forms[0]?.first ? forms[0] : null;
        const meaning = firstGloss(gloss);
        const meaningEn = String(raw?.en ?? '').split('\n')[0].trim();
        const word = {
          id: `${row.lessonId}:${position}`, lessonId: row.lessonId, week: row.week, day: row.day, index: position,
          section: plain(section?.heading || ''), rawJp: String(raw?.jp ?? ''), rawReading: String(raw?.reading ?? ''),
          jp: main?.jp || '', reading: main?.reading || '', markup: main?.markup || '', frame: main?.frame || '', forms,
          focus: main ? focusOf(main, plain(section?.heading || '')) : null,
          kana: Boolean(main) && !HAN.test(main.jp), phrase: main ? splitPhrase(main.markup) : null,
          pos: main?.tail ? partOfSpeech(main.tail, '') : partOfSpeech(main?.jp || raw?.jp, meaningEn), meaning, note: glossNote(gloss), meaningEn,
          example: exampleOf(raw), key: card?.key || '', prompt: card?.prompt || '', correctAnswer: card?.correctAnswer || '',
          say: main ? main.reading : '',
        };
        words.push(word);
        byId.set(word.id, word);
        if (word.key && !byKey.has(word.key)) byKey.set(word.key, word);
      }
    }
    // The lesson's 練習 with a blank, tied to the word it asks for (this lesson's first, then its week's).
    const near = words.filter((word) => word.week === row.week && word.forms.length);
    (Array.isArray(content.practice) ? content.practice : []).forEach((question, questionIndex) => {
      const blank = bookBlank(question);
      if (!blank) return;
      const answer = plain(blank.options[blank.correctIndex]);
      const kana = hira(answer);
      const context = { before: plain(blank.before), after: plain(blank.after) };
      const matched = near.map((word) => ({ word, ...answerMatch(word, answer, kana, context) })).filter((entry) => entry.score >= 2);
      // A last word several phrases end with, and no first words in the sentence: no one's question.
      // (A last word of two kanji or more, 節約する or 登録する, has one sense: it keeps its question.)
      const sharedTailOnly = (entry) => entry.tail && entry.score < 3.5 && !entry.surfaces.some((surface) => (surface.match(/\p{Script=Han}/gu) || []).length >= 2)
        && (answer.length <= 2 || matched.some((other) => other !== entry && other.tail && other.word.jp !== entry.word.jp)
          || near.some((other) => other !== entry.word && other.jp !== entry.word.jp && entry.surfaces.some((surface) => other.jp.includes(surface))));
      const scored = matched.filter((entry) => !sharedTailOnly(entry))
        .map((entry) => ({ ...entry, score: entry.score + (entry.word.lessonId === row.lessonId ? 0.5 : 0) }))
        .sort((a, b) => b.score - a.score);
      const owner = scored[0]?.word;
      if (!owner?.key) return;
      blanks.push({ lessonId: row.lessonId, question: questionIndex, ...blank, word: owner, exact: scored[0].exact });
    });
  }
  return { words, byId, byKey, lessons: lessonIds, blanks };
}

// --- randomness ---------------------------------------------------------------------------

export function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// --- what each drill can use --------------------------------------------------------------

const hasMeaning = (word) => Boolean(word.meaning || word.meaningEn);
const meaningOf = (word) => word.meaning || word.meaningEn || '';
const foldMeaning = (value) => String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();

/** Words the book teaches side by side as near-synonyms outside its 意味が似ている lessons. */
const NEAR_SYNONYMS = Object.freeze([['ゆっくりする', 'のんびりする', 'くつろぐ'], ['すでに', 'とっくに'], ['日中', '昼間'], ['ほぼ', 'おおよそ', 'およそ'], ['下線をつける', 'アンダーラインをつける']]);
const segments = (gloss) => String(gloss ?? '').split(/[,;/]|\bhoặc\b/u).map(foldMeaning).filter(Boolean);

/**
 * Two words a learner could not tell apart by meaning: the same gloss, one inside the other,
 * v57: a part of the gloss in common (tất cả, toàn bộ / tất cả, mọi), or a pair the book
 * teaches as near-synonyms (ゆっくりする / のんびりする).
 */
export function sameMeaning(a, b) {
  const x = foldMeaning(a.meaning);
  const y = foldMeaning(b.meaning);
  if (x && y && (x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x))))) return true;
  if (x && y) {
    const parts = new Set(segments(a.meaning));
    if (segments(b.meaning).some((part) => part.length >= 3 && parts.has(part))) return true;
  }
  if (NEAR_SYNONYMS.some((pair) => pair.includes(a.jp) && pair.includes(b.jp))) return true;
  const ex = foldMeaning(a.meaningEn);
  const ey = foldMeaning(b.meaningEn);
  return Boolean(ex && ey && ex === ey);
}

/** A kanji word short enough to ask its reading (no katakana: the options are in hiragana). */
const readable = (word) => !word.kana && !word.phrase && Boolean(word.reading) && word.jp.length <= 6 && !/[\u30A1-\u30FA]/u.test(word.jp);

const readingChecked = new WeakMap();

/** Can `word` be asked in `mode`? (listen needs a voice, which the caller checks.) */
export function eligible(word, mode, index = null) {
  if (!word?.key || !word.jp) return false;
  if (mode === 'meaning' || mode === 'listen') return hasMeaning(word) && word.jp.length <= 12;
  if (mode === 'type') return hasMeaning(word) && Boolean(word.reading) && plain(word.focus?.markup || word.phrase?.tail || word.markup).length <= 8;
  if (mode === 'reading') {
    if (!readable(word)) return false;
    // Worked out once per word and index: the traps need a look over every word of the book.
    let known = readingChecked.get(word);
    if (!known || known.index !== index) {
      known = { index, ok: readingOptions(word, index, seededRandom(1)).length >= 2 };
      readingChecked.set(word, known);
    }
    return known.ok;
  }
  if (mode === 'cloze') return Boolean(index && clozeSources(index, word).length);
  return false;
}

// --- distractors -------------------------------------------------------------------------

/**
 * Words to stand beside `word` as wrong options, strongest first: the same lesson (the book
 * groups words by topic), then the same week, then the weeks around it, of the same part of
 * speech where it can be; never a word glossed the same, never the same written word.
 * `ok(other)` narrows further; `count` options at most.
 */
export function neighbours(index, word, { count = 3, random = Math.random, ok = () => true, samePos = true } = {}) {
  // v57: the book's lessons of words alike in meaning (意味が似ている言葉) pair near-synonyms: none stands for another.
  const alike = (other) => other.lessonId === word.lessonId && /意味が似ている/u.test(word.section) && other.section === word.section;
  const pool = (index?.words || []).filter((other) => other !== word && other.jp && other.jp !== word.jp && hasMeaning(other)
    && !sameMeaning(other, word) && !alike(other) && ok(other));
  const pos = (other) => !samePos || other.pos === word.pos;
  const tiers = [
    pool.filter((other) => other.lessonId === word.lessonId && pos(other)),
    pool.filter((other) => other.lessonId !== word.lessonId && other.week === word.week && pos(other)),
    pool.filter((other) => Math.abs(other.week - word.week) === 1 && pos(other)),
    pool.filter((other) => other.lessonId === word.lessonId),
    pool.filter((other) => Math.abs(other.week - word.week) > 1 && pos(other)),
  ];
  const picked = [];
  for (const tier of tiers) {
    for (const other of shuffle(tier, random)) {
      if (picked.length >= count) return picked;
      if (picked.includes(other) || picked.some((entry) => entry.jp === other.jp || sameMeaning(entry, other))) continue;
      picked.push(other);
    }
  }
  return picked;
}

/**
 * Wrong readings for a kanji word (the JLPT 漢字読み traps): its reading with a long vowel,
 * a small っ or a voiced kana changed, then the readings of book words that share a kanji
 * and are about as long. Never a reading the book gives this written word.
 */
export function readingOptions(word, index, random) {
  const own = hira(word.reading);
  const real = new Set((index?.words || []).filter((other) => other.jp === word.jp).map((other) => hira(other.reading)));
  real.add(own);
  for (const reading of ALSO_READ[word.jp] || []) real.add(reading);
  // A trap changes how the kanji are read, never the word's own kana (する, okurigana).
  const lead = hira(word.jp.match(/^[^\p{Script=Han}々]+/u)?.[0] || '');
  const tail = hira(word.jp.match(/[^\p{Script=Han}々]+$/u)?.[0] || '');
  const middle = own.slice(lead.length, own.length - tail.length);
  const keepsKana = (variant) => variant.startsWith(lead) && variant.endsWith(tail) && kanaInReading(word.jp, variant)
    // No sound slipped in between the word's own kana and its kanji (この|うあたり).
    && !(/^[うっ]/u.test(variant.slice(lead.length)) && !/^[うっ]/u.test(middle));
  const pool = shuffle(readingVariants(own).filter((variant) => !real.has(variant) && keepsKana(variant)), random);
  if (pool.length < 3) {
    const kanji = [...word.jp].filter((ch) => HAN.test(ch));
    const related = (index?.words || []).filter((other) => other.jp !== word.jp && other.reading && !other.kana
      && [...other.jp].some((ch) => kanji.includes(ch)) && Math.abs(other.reading.length - word.reading.length) <= 1)
      .map((other) => hira(other.reading));
    for (const reading of shuffle([...new Set(related)], random)) if (!real.has(reading) && !pool.includes(reading) && keepsKana(reading)) pool.push(reading);
  }
  return pool.slice(0, 3);
}

// --- cloze sources --------------------------------------------------------------------------

function tokens(markup) {
  const text = String(markup ?? '');
  const list = [];
  let last = 0;
  for (const match of text.matchAll(RUBY)) {
    for (const ch of text.slice(last, match.index)) list.push({ markup: ch, plain: ch });
    list.push({ markup: match[0], plain: match[1] });
    last = match.index + match[0].length;
  }
  for (const ch of text.slice(last)) list.push({ markup: ch, plain: ch });
  return list;
}

/**
 * `surface` blanked in a sentence's markup, on token boundaries (a ruby word is never cut):
 * { before, after, answer } in markup, or null when it is not there exactly once.
 */
export function blankWord(markup, surface) {
  const list = tokens(markup);
  const text = list.map((token) => token.plain).join('');
  const at = text.indexOf(surface);
  if (!surface || at < 0 || text.indexOf(surface, at + 1) >= 0) return null;
  let pos = 0;
  let first = -1;
  let last = -1;
  let aligned = true;
  list.forEach((token, i) => {
    const from = pos;
    pos += token.plain.length;
    if (pos <= at || from >= at + surface.length) return;
    if (from < at || pos > at + surface.length) aligned = false;
    if (first < 0) first = i;
    last = i;
  });
  if (!aligned || first < 0) return null;
  return {
    before: list.slice(0, first).map((token) => token.markup).join(''),
    answer: list.slice(first, last + 1).map((token) => token.markup).join(''),
    after: list.slice(last + 1).map((token) => token.markup).join(''),
  };
}

/**
 * The sentences that can ask for `word` with a blank: the book's 練習 questions that print
 * it as their answer ('book'), then its own example sentence ('example'), the word found
 * there as printed (an inflected use is left to the book's questions).
 */
export function clozeSources(index, word) {
  const own = (index?.blanks || []).filter((blank) => blank.word === word).map((blank) => ({ source: 'book', blank }));
  // v57: the book's paraphrase (＝できるだけ) and an optional part (も) after the blank give the answer away.
  const sentence = word.example?.markup.replace(/[(（]\s*[=＝][^()（）]*[)）]/gu, '') || '';
  const example = sentence && word.jp ? blankWord(sentence, word.jp) : null;
  if (example) example.after = example.after.replace(/^[(（][^()（）]*[)）]/u, '');
  if (example && !/^[／/]/u.test(example.after) && plain(example.before + example.after).replace(/[。、！？\s]/gu, '').length >= 3) own.push({ source: 'example', blank: example });
  return own;
}

// --- items ------------------------------------------------------------------------------------

function meaningItem(word, index, random, mode) {
  const others = neighbours(index, word, { random, ok: (other) => other.jp.length <= 14 });
  if (others.length < 2) return null;
  const options = shuffle([word, ...others], random);
  return {
    mode, word, options: options.map(meaningOf), optionWords: options,
    correctIndex: options.indexOf(word), answer: meaningOf(word),
  };
}

function readingItem(word, index, random) {
  const distractors = readingOptions(word, index, random);
  if (distractors.length < 2) return null;
  const own = hira(word.reading);
  const options = shuffle([own, ...distractors], random);
  return { mode: 'reading', word, options, correctIndex: options.indexOf(own), answer: own };
}

function typeItem(word) {
  // v57: a phrase of a kanji lesson asks for the word its gloss is about, the rest shown around it.
  if (word.focus) {
    return { mode: 'type', word, head: word.focus.before, target: word.focus.markup, after: word.focus.after, focus: true, answer: word.focus.jp };
  }
  const phrase = word.phrase;
  return {
    mode: 'type', word, head: phrase?.head || '', target: phrase?.tail || word.markup, after: '',
    answer: plain(phrase?.tail || word.markup),
  };
}

function clozeItem(word, index, random, turn = 0) {
  const sources = clozeSources(index, word);
  if (!sources.length) return null;
  const { source, blank } = sources[turn % sources.length];
  if (source === 'book') {
    let options = blank.options.map((text) => ({ text, word: text === blank.options[blank.correctIndex] ? word : null }));
    // The book gives two options for some questions: an uninflected answer gets two more of its kind.
    if (options.length < 4 && blank.exact) {
      const answerText = blank.options[blank.correctIndex];
      const style = HAN.test(answerText);
      const extra = neighbours(index, word, { count: 4 - options.length, random,
        ok: (other) => !options.some((option) => option.text === other.jp) && HAN.test(other.jp) === style && !other.phrase && other.jp.length <= answerText.length + 3 });
      options = [...options, ...extra.map((other) => ({ text: other.jp, word: other }))];
    }
    const shown = shuffle(options, random);
    return {
      mode: 'cloze', source, word, before: blank.before, after: blank.after,
      options: shown.map((option) => option.text), optionWords: shown.map((option) => option.word),
      correctIndex: shown.findIndex((option) => option.text === blank.options[blank.correctIndex]),
      answer: blank.options[blank.correctIndex], question: { lessonId: blank.lessonId, index: blank.question },
    };
  }
  const style = HAN.test(word.jp);
  // v57: never a word inside the other (つい / ついに, 確か / 確かに): in the book's own sentence both can read right.
  const others = neighbours(index, word, { random, ok: (other) => HAN.test(other.jp) === style && !other.phrase && Math.abs(other.jp.length - word.jp.length) <= 2
    && !other.jp.includes(word.jp) && !word.jp.includes(other.jp) });
  if (others.length < 2) return null;
  const shown = shuffle([word, ...others], random);
  return {
    mode: 'cloze', source, word, before: blank.before, after: blank.after, answerMarkup: blank.answer,
    options: shown.map((entry) => entry.jp), optionWords: shown, correctIndex: shown.indexOf(word), answer: word.jp,
    sentenceEn: word.example?.en || '',
  };
}

/**
 * One round: up to `size` items from `pool` (pickPool's order). Modes: listen, type, meaning,
 * reading, cloze, and 'mixed' (the session step: a sentence where the word has one, its
 * meaning typed, its meaning picked or heard, in turn, each falling back to the others).
 * `voice` says whether the device can read Japanese (listen items only then).
 */
export function buildRound(index, { mode = 'meaning', pool = [], size = VOCAB_ROUND_SIZE, seed = 1, voice = false } = {}) {
  const random = seededRandom(seed);
  const items = [];
  const seen = new Set();
  const turn = Math.floor(random() * 3);
  for (const word of pool) {
    if (items.length >= size) break;
    if (!word?.key || !word.jp || seen.has(word.jp)) continue;
    let item = null;
    if (mode === 'listen') item = voice && eligible(word, 'listen') ? meaningItem(word, index, random, 'listen') : null;
    else if (mode === 'meaning') item = eligible(word, 'meaning') ? meaningItem(word, index, random, 'meaning') : null;
    else if (mode === 'type') item = eligible(word, 'type') ? typeItem(word) : null;
    else if (mode === 'reading') item = readable(word) ? readingItem(word, index, random) : null;
    else if (mode === 'cloze') item = clozeItem(word, index, random, turn);
    else if (mode === 'mixed') {
      const kinds = [['cloze', 'type', 'meaning'], ['type', 'listen', 'meaning'], [voice ? 'listen' : 'meaning', 'cloze', 'type']][items.length % 3];
      for (const kind of [...kinds, 'meaning']) {
        if (kind === 'cloze') item = clozeItem(word, index, random, turn);
        else if (kind === 'type') item = eligible(word, 'type') ? typeItem(word) : null;
        else if (kind === 'listen') item = voice && eligible(word, 'listen') ? meaningItem(word, index, random, 'listen') : null;
        else item = eligible(word, 'meaning') ? meaningItem(word, index, random, 'meaning') : null;
        if (item) break;
      }
    }
    if (!item) continue;
    seen.add(word.jp);
    items.push(item);
  }
  return items;
}

// --- answers ------------------------------------------------------------------------------

/**
 * A typed word, checked the Japanese way (js/jp-compare.js): kana of either script, romaji,
 * the kanji form, a kanji form with other okurigana (引越し), half kanji half kana. Any of
 * the book's alternative forms counts (無料／ただ). With the readings dictionary, kanji the
 * IME chose that the book reads the same way (合う for 会う) count too, with a note.
 * Returns { status: 'correct'|'near'|'wrong'|'kanji'|'empty', via: the form matched,
 * homophone, units, issues, score } — 'near' is a small-kana or same-sound slip (still
 * wrong); 'kanji' a word the book prints in kana typed in kanji (asked again, not graded).
 */
export function checkTyped(item, input, { readings = null } = {}) {
  const typed = normalizeInput(input);
  if (!typed.length) return { status: 'empty', score: 0, units: [], issues: [] };
  const targets = (item.focus ? [item.target]
    : item.head ? [item.target, ...item.word.forms.slice(1).map((form) => form.tail).filter(Boolean)]
      : item.word.forms.map((form) => form.markup)).map(wholeWord);
  let best = null;
  for (const target of targets) {
    const strict = compareDictation(target, input, { readings: null });
    if (strict.perfect) return { status: 'correct', via: plain(target), homophone: false, score: 100, units: strict.units, issues: [] };
    if (readings) {
      const loose = compareDictation(target, input, { readings });
      if (loose.perfect) return { status: 'correct', via: plain(target), homophone: true, score: 100, units: loose.units, issues: [] };
    }
    if (!best || strict.score > best.result.score) best = { target, result: strict };
  }
  const { result, target } = best;
  // A word the book prints in kana, typed with the IME's kanji: ask for it in kana, grade nothing.
  if (!HAN.test(plain(target)) && typed.some((ch) => HAN.test(ch))) return { status: 'kanji', via: plain(target), score: 0, units: [], issues: [] };
  const onlyNear = result.issues.length > 0 && result.issues.every((issue) => issue.kind === 'near');
  return { status: onlyNear ? 'near' : 'wrong', via: plain(target), homophone: false, score: result.score, units: result.units, issues: result.issues };
}

/**
 * A word's markup as one furigana group ({買い換える|かいかえる}), so a typed form with other
 * okurigana (買換える) or half in kana is compared with the whole word, not kanji by kanji.
 * A word in kana alone stays as it is.
 */
function wholeWord(markup) {
  const text = plain(markup);
  return HAN.test(text) ? `{${text}|${readingOfMarkup(markup)}}` : text;
}

/**
 * The record an answer writes, on the word's own recall card: picking from options is
 * recognition (a right pick counts as Hard); a word recalled and typed counts as Good.
 */
export function reviewInput(item, { correct, selectedAnswer = '', now = new Date() } = {}) {
  const word = item?.word || {};
  return {
    key: word.key,
    lessonId: word.lessonId,
    categoryId: 'vocabulary',
    prompt: word.prompt,
    correctAnswer: word.correctAnswer,
    correct: Boolean(correct),
    grade: correct ? (item.mode === 'type' ? 'good' : 'hard') : 'again',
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

// --- the learner's records --------------------------------------------------------------------

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function reviewsByKey(reviews) {
  return new Map((Array.isArray(reviews) ? reviews : []).filter((review) => review?.key).map((review) => [review.key, review]));
}

/**
 * The words a round draws from, best first: a focus (one word, or a lesson) first, then due
 * cards (mistakes first), words answered wrong before, words of lessons studied (done, or
 * answered in) not practised yet, then the rest practised, least recently first. With nothing
 * studied, the book's first lessons. `mode` keeps only the words that drill can ask.
 */
export function pickPool(index, { reviews = [], progress = {}, now = new Date(), focus = '', lesson = '', mode = '', voice = false } = {}) {
  const byKey = reviewsByKey(reviews);
  const cutoff = dueCutoff(now);
  const studied = new Set(Object.entries(progress || {}).filter(([, done]) => done).map(([id]) => id));
  for (const review of byKey.values()) if (review.categoryId === 'vocabulary' && review.lessonId) studied.add(review.lessonId);
  const focusWord = focus ? index?.byId?.get(focus) : null;
  const usable = (word) => {
    if (!word.key || !word.jp) return false;
    if (!mode || mode === 'mixed') return eligible(word, 'meaning') || eligible(word, 'type') || eligible(word, 'cloze', index);
    if (mode === 'listen' && !voice) return false;
    return eligible(word, mode, index);
  };
  const rank = (word) => {
    const review = byKey.get(word.key);
    const due = review && time(review.dueAt) <= cutoff;
    if (focusWord && word === focusWord) return 0;
    if (focusWord && word.lessonId === focusWord.lessonId) return 1;
    if (lesson && word.lessonId === lesson) return 0;
    if (due && review.lastResult !== 'correct') return 2;
    if (due) return 3;
    if (review && (Number(review.lapses) > 0 || review.lastResult === 'wrong')) return 4;
    if (!review && studied.has(word.lessonId)) return 5;
    if (review) return 6;
    return 7;
  };
  const ranked = (index?.words || []).filter(usable)
    .map((word) => ({ word, rank: rank(word), seen: time(byKey.get(word.key)?.lastReviewedAt) }))
    .sort((a, b) => a.rank - b.rank || a.seen - b.seen);
  const useful = ranked.filter((entry) => entry.rank < 7);
  if (useful.length >= VOCAB_ROUND_SIZE * 2) return useful.map((entry) => entry.word);
  // Little studied yet: the book's first lessons, in order, after what there is.
  const first = new Set((index?.lessons || []).slice(0, Math.max(2, studied.size + 1)));
  const fallback = ranked.filter((entry) => entry.rank === 7 && first.has(entry.word.lessonId));
  return [...useful, ...fallback].map((entry) => entry.word);
}

/** How many words each drill can ask, over the whole index (for the hub and the tests). */
export function coverage(index) {
  const words = index?.words || [];
  const count = (mode) => words.filter((word) => eligible(word, mode, index)).length;
  return {
    words: words.length,
    clean: words.filter((word) => word.jp).length,
    withCard: words.filter((word) => word.key).length,
    meaning: count('meaning'), type: count('type'), reading: count('reading'), cloze: count('cloze'),
    blanks: (index?.blanks || []).length,
  };
}
