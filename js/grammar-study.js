// js/grammar-study.js — the model behind the grammar drills (js/grammar-drills.js).
// Pure module (no DOM, no storage).
//
// Everything comes from the book (data/book/grammar.json and its Vietnamese glosses) and
// the learner's own answers. Three drills, each built the way the JLPT 文法 section asks:
//   · 並べ替え ★ (問題8): an example sentence of the book cut into four chunks on
//     bunsetsu-like boundaries read from its furigana markup; put the chunks in order, or
//     say which chunk lands on ★. Sentences that do not cut cleanly are left out.
//   · 文の文法1 (問題7): the pattern blanked in its own example sentence; the wrong options
//     are other patterns the book teaches beside it (same lesson), look-alikes and patterns
//     whose 接続 cannot follow what precedes the blank — never a pattern a native reader
//     would accept in its place (js/grammar-meta.js INTERCHANGEABLE).
//   · 接続: which form goes before the pattern, from the book's connection notes.
// Every answer goes to the pattern's own recall card (js/knowledge-items.js), so it lands in
// the FSRS schedule, the Sổ lỗi sai and the cloud like any recall card.

import { buildKnowledgeItems } from './knowledge-items.js';
import { dueCutoff } from './learning-engine.js';
import { CONTEXT_FITS, INTERCHANGEABLE, PATTERN_META, SKIP_EXAMPLES, TAG_LABEL } from './grammar-meta.js';

export { dueGrammarReviews, isDueGrammarCard } from './grammar-due.js';

export const GRAMMAR_ROUND_SIZE = 10;
export const GRAMMAR_MODES = Object.freeze(['cloze', 'order', 'connect']);
export const MODE_LABEL = Object.freeze({
  cloze: 'Chọn mẫu đúng',
  order: 'Sắp xếp câu ★',
  connect: 'Cách nối',
  mixed: 'Ngữ pháp',
});
export const MODE_JLPT = Object.freeze({ cloze: '文の文法1', order: '並べ替え', connect: '接続' });
export { TAG_LABEL };

const RUBY = /\{([^{}|]+)\|([^{}|]+)\}/g;
const HAN = /[\p{Script=Han}々〆]/u;
const HIRA = /[\u3041-\u3096\u309D\u309E]/u;
const KATA = /[\u30A1-\u30FA\u30FC\u30FD\u30FE\uFF66-\uFF9F]/u;
const LATIN = /[A-Za-z]/;
const SENTENCE_END = /[。！？!?」』]$/u;

/** Markup without furigana: {漢字|かんじ} → 漢字. */
export const plain = (value) => String(value ?? '').replace(RUBY, '$1').replace(/<\/?s>/g, '');

const toHira = (text) => String(text ?? '').replace(/[\u30A1-\u30F6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));

/**
 * Mends a furigana slip of the source: a ruby base that ends in kana its reading does not
 * cover, `{忘れ|わす}れっぽい` (shown 忘れれっぽい) → `{忘|わす}れっぽい`, `{疲れ|つか}ている`
 * → `{疲|つか}れている`. A base whose reading does cover its kana is left alone.
 */
export function fixRuby(markup) {
  const text = String(markup ?? '');
  let out = '';
  let last = 0;
  for (const match of text.matchAll(RUBY)) {
    const [whole, base, reading] = match;
    out += text.slice(last, match.index);
    last = match.index + whole.length;
    const tail = base.match(/[\u3041-\u3096]+$/u)?.[0] || '';
    const head = base.slice(0, base.length - tail.length);
    if (!tail || !head || !HAN.test(head) || toHira(reading).endsWith(tail)) {
      out += whole;
      continue;
    }
    out += `{${head}|${reading}}`;
    // The kana the base held is printed again right after it: keep one copy.
    if (!text.startsWith(tail, last)) out += tail;
  }
  return out + text.slice(last);
}

// --- example sentences ------------------------------------------------------------------

const isLatinLine = (line) => {
  const text = plain(line).replace(/\s+/g, '');
  if (!text) return false;
  const latin = [...text].filter((ch) => LATIN.test(ch)).length;
  return latin / text.length > 0.5;
};

const PARAPHRASE = /[（(]\s*[=＝]/u;
const OPTIONAL = /[（(][^()（）=＝]*[)）]/gu;
const PAGE_REF = /[（(]p\.\s*\d+[)）]/giu;

/**
 * One example of the book as a drillable sentence:
 *   { jp, plain, paraphrase, en, lines } — jp is furigana markup with the book's paraphrase
 *   ((=さびしそうな)), page references and optional parts ((を), (なん)) taken out, its lines
 *   joined where the print broke a sentence; lines > 1 for a dialogue.
 * null when nothing Japanese is left or the example lists alternatives (A／B).
 */
export function cleanExample(example) {
  const raw = fixRuby(String(example?.jp ?? '')).replace(/\r\n?/g, '\n');
  const paraphrases = [];
  const english = [];
  const lines = [];
  for (let line of raw.split('\n')) {
    line = line.trim();
    if (!line) continue;
    if (isLatinLine(line)) {
      english.push(plain(line).trim());
      continue;
    }
    line = line.replace(PAGE_REF, '');
    const at = line.search(PARAPHRASE);
    if (at >= 0) {
      const note = line.slice(at).replace(/^[（(]\s*[=＝]\s*/u, '').replace(/[)）]\s*[。]?$/u, '').trim();
      if (note) paraphrases.push(note);
      line = line.slice(0, at).trim();
    }
    // Spaces only ever separate words of a Latin phrase.
    line = line.replace(OPTIONAL, '').replace(/[ \u3000]+(?=[^\x20-\x7E])|(?<=[^\x20-\x7E])[ \u3000]+/gu, '').replace(/。。+/g, '。').trim();
    if (!line) continue;
    const previous = lines[lines.length - 1];
    // A sentence the print broke over two lines is one line again.
    if (previous && !SENTENCE_END.test(plain(previous))) lines[lines.length - 1] = previous + line;
    else lines.push(line);
  }
  if (!lines.length || lines.some((line) => /[／/…]/u.test(plain(line)))) return null;
  const jp = lines.join('\n');
  return {
    jp,
    plain: plain(jp),
    paraphrase: paraphrases.map(plain).join('；'),
    paraphraseMarkup: paraphrases.join('；'),
    en: [String(example?.en ?? '').trim(), ...english].filter(Boolean)[0] || '',
    lines: lines.length,
  };
}

// --- tokens and chunks ------------------------------------------------------------------

const charClass = (ch) => {
  if (HAN.test(ch)) return 'K';
  if (HIRA.test(ch)) return 'H';
  if (KATA.test(ch) || /[A-Za-z0-9０-９Ａ-Ｚａ-ｚ％%]/u.test(ch)) return 'T';
  if (ch === '、' || ch === '，' || ch === ',') return 'C';
  if (/[。！？!?]/u.test(ch)) return 'E';
  if (/[「」『』]/u.test(ch)) return 'Q';
  if (/\s/u.test(ch)) return 'S';
  return 'O';
};

/** Markup as tokens: a ruby word whole ({漢字|かんじ}), then one character at a time. */
export function tokenize(markup) {
  const text = String(markup ?? '');
  const tokens = [];
  let last = 0;
  const pushChars = (chunk) => {
    for (const ch of chunk) tokens.push({ markup: ch, plain: ch, cls: charClass(ch) });
  };
  for (const match of text.matchAll(RUBY)) {
    pushChars(text.slice(last, match.index));
    tokens.push({ markup: match[0], plain: match[1], cls: HAN.test(match[1]) ? 'K' : 'T' });
    last = match.index + match[0].length;
  }
  pushChars(text.slice(last));
  return tokens;
}

const CONTENT = new Set(['K', 'T']);
// Formal nouns that open a bunsetsu of their own after a verb or adjective (する｜わけ).
const FORMAL_NOUNS = ['こと', 'もの', 'ところ', 'わけ', 'はず', 'ため', 'とき', 'よう'];
// Kana after which a hiragana word that follows a particle is a word of its own.
const BOUND_AFTER = { が: /^[ちたいっ]/u, も: /^[のっ]/u, に: /^[もはてつ]/u, で: /^[もはすあ]/u, と: /^[もはか]/u, の: /^[にではみもかよだ]/u };
const DEMONSTRATIVE = /^(?:この|その|あの|どの|こんな|そんな|あんな|ただ|もう|まだ|また|よく|すぐ|ほとんど|あまり|とても|きっと|ますます)/u;

/** Where a hiragana run that follows a content word may be cut: before index `i` of `tokens`. */
function kanaCut(tokens, i) {
  const prev = tokens[i - 1];
  const before = tokens[i - 2];
  if (!prev || prev.cls !== 'H' || tokens[i].cls !== 'H') return false;
  const rest = tokens.slice(i, i + 6).map((token) => token.plain).join('');
  // A particle right after a content word: を always, は/が/も/に/で/と/の unless the kana
  // after it binds to it (がち, にも, のに…).
  if (CONTENT.has(before?.cls)) {
    if (prev.plain === 'を') return true;
    if (prev.plain === 'は') return true;
    const bound = BOUND_AFTER[prev.plain];
    if (bound && !bound.test(rest) && rest.length >= 2) return true;
  }
  if (prev.plain === 'を') return true;
  // この/その/あの… and adverbs (ただ, もう…) open a bunsetsu after a word that has ended (通じて｜その).
  if (DEMONSTRATIVE.test(rest) && /[てでたるいにをはがもと]/u.test(prev.plain)) return true;
  // A formal noun after a verb or adjective ending: する｜わけ, した｜ものの.
  return /[うくぐすつぬぶむるたいだ]/u.test(prev.plain) && FORMAL_NOUNS.some((noun) => rest.startsWith(noun));
}

const PARTICLES = new Set([...'のをはがにでへともや']);
// Second halves of compound verbs: 読み｜切る is one word, not two units.
const COMPOUND_TAIL = /^[切抜込出合始続終直返過掛付取上下回払]/u;

/**
 * Does a kanji word stay joined to the kana before it? Yes inside a compound: one kana
 * that is not a particle between two kanji words (見た目, 問い合わせ, 酔っ払う), or a verb
 * stem before the second half of a compound verb (やり抜く, 読み切る).
 */
function compoundJoin(run, afterContent, token) {
  if (afterContent && run.length === 1 && !PARTICLES.has(run)) return true;
  if (/[りきしちみびいぎにえけせてねべめれげ]$/u.test(run) && run.length <= 2 && !PARTICLES.has(run.slice(-1)) && COMPOUND_TAIL.test(token.plain)) return true;
  return false;
}

/**
 * Bunsetsu-like units of a one-line sentence: a unit starts at a kanji or katakana word that
 * follows kana (the classic "content word, then its okurigana and particles" cut), after a
 * comma or a full stop, after a particle that closes a content word (を, a topic は, が/も/に/
 * で/と/の unless what follows binds to it), and at a formal noun after a verb (する｜わけ).
 * Returns [{ markup, plain, end }] where `end` is 'comma' | 'stop' | '' (the punctuation the
 * unit is); punctuation is a unit of its own.
 */
export function bunsetsu(markup) {
  const tokens = tokenize(markup).filter((token) => token.cls !== 'S');
  const units = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    const text = current.map((token) => token.markup).join('');
    const flat = current.map((token) => token.plain).join('');
    const cls = current[0].cls;
    units.push({ markup: text, plain: flat, end: cls === 'C' ? 'comma' : cls === 'E' ? 'stop' : '' });
    current = [];
  };
  // The kana since the last content word (a word's okurigana and particles).
  let run = '';
  let runAfterContent = false;
  tokens.forEach((token, i) => {
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    if (current.length) {
      const prevCls = prev?.cls;
      const honorific = (token.plain === 'お' || token.plain === 'ご') && CONTENT.has(next?.cls) && prevCls === 'H';
      if (token.cls === 'C' || token.cls === 'E' || prevCls === 'C' || prevCls === 'E') flush();
      else if (honorific) flush();
      else if (CONTENT.has(token.cls) && (prevCls === 'O' || prevCls === 'Q')) flush();
      else if (CONTENT.has(token.cls) && prevCls === 'H' && !(prev.plain === 'お' || prev.plain === 'ご') && !compoundJoin(run, runAfterContent, token)) flush();
      else if (token.cls === 'Q' && /[「『]/u.test(token.plain)) flush();
      else if (kanaCut(tokens, i)) flush();
    }
    if (token.cls === 'H') run += token.plain;
    else {
      runAfterContent = CONTENT.has(token.cls);
      run = '';
    }
    if (!current.length || current.length === 1) {
      // A unit that starts with kana starts a run of its own.
      if (current.length === 0 && token.cls === 'H') runAfterContent = false;
    }
    current.push(token);
  });
  flush();
  return units;
}

const PARTICLE_END = /[はがをにでへともやか]$/u;
// A chunk that modifies a noun (の, な, この…): two of them could trade nouns.
const MODIFIER = (chunk) => /[のな]$/u.test(chunk.plain) || /^(?:この|その|あの|どの|こんな|そんな|あんな)$/u.test(chunk.plain);
// Words that move freely in a Japanese sentence: a chunk that is one of them could go elsewhere.
const FREE_WORDS = new Set(['もう', 'また', 'まだ', 'よく', 'ますます', 'ほとんど', 'あまり', 'すぐ', 'すぐに', '決して', 'とても', 'きっと',
  '必ず', 'もっと', 'ずっと', 'ただ', '本当に', '少し', '何か', 'だれでも', '絶対に', '最近', '今', '今日', '明日', '昨日', '毎日', '全部',
  'いつも', 'まるで', 'さらに', 'ぜひ', 'どうにか', 'なんとか', '一度も', '二度と', '一日で', 'みんなで', '先に', '早く', '楽しく', '元気に']);
const MIN_CHUNK = 2;
const MAX_CHUNK = 10;

// Surfaces that close a phrase a sentence can move as a whole (経験に基づき, 年齢を問わず,
// 友人を通じて): the continuative ends of the patterns that take a noun.
const ADVERBIAL_CORES = [...new Set(Object.values(PATTERN_META)
  .filter((meta) => (meta.takes || []).includes('N'))
  .flatMap((meta) => meta.core || [])
  .filter((core) => core.length >= 2 && /[てでずきりにしばらくも]$/u.test(core)))];
const isAdverbial = (chunk) => ADVERBIAL_CORES.some((core) => chunk.plain.length > core.length && chunk.plain.endsWith(core));
const DEMONSTRATIVES = ['この', 'その', 'あの', 'どの', 'こんな', 'そんな', 'あんな'];
/** A chunk that ends in a word belonging to the next one (ようにとただ｜祈る, 子は｜この). */
const endsOpen = (chunk) => [...FREE_WORDS, ...DEMONSTRATIVES].some((word) => chunk.plain.length > word.length && chunk.plain.endsWith(word));

/** A chunk that could trade places with another: a particle phrase, a free word or a whole adverbial phrase. */
const isFree = (chunk) => PARTICLE_END.test(chunk.plain) || FREE_WORDS.has(chunk.plain) || isAdverbial(chunk);

const windowOk = (chunks) => {
  if (chunks.some((chunk) => chunk.plain.length < MIN_CHUNK || chunk.plain.length > MAX_CHUNK)) return false;
  if (chunks.some((chunk) => /[、，。！？「」『』]/u.test(chunk.plain))) return false;
  if (new Set(chunks.map((chunk) => chunk.plain)).size !== chunks.length) return false;
  // Two phrases closed by a case particle (or a free word) can usually trade places: one at most.
  if (chunks.filter(isFree).length > 1) return false;
  if (chunks.filter(MODIFIER).length > 1) return false;
  if (chunks.some(endsOpen)) return false;
  // A chunk that starts with small kana or is a bare particle is not a unit a learner can place.
  if (chunks.some((chunk) => /^[ぁぃぅぇぉっゃゅょゎー]/u.test(chunk.plain))) return false;
  return true;
};

/**
 * Does a cut split the pattern right after its opening particle and before kana (目的と｜して,
 * 点に｜おいて)? JLPT keeps such a pattern whole; 経験に｜基づき, before a kanji, reads fine.
 * `offsets` are where the chunks start in the sentence.
 */
function splitsCoreKana(chunks, offsets, coreSpans) {
  return chunks.some((chunk, i) => i > 0 && coreSpans.some(({ at, length, lead }) => offsets[i] === at + 1 && length > 1 && /[にをと]/u.test(lead) && HIRA.test(chunk.plain[0])));
}

/**
 * A sentence as a JLPT 並べ替え: { prefix, chunks: [4 × { markup, plain }], suffix } with the
 * pattern (any of `cores`) inside the chunks, or null when the sentence does not cut cleanly
 * (a dialogue, fewer than four units around the pattern, chunks too short or too long, two
 * particle phrases that could trade places). `random` picks between equally good cuts.
 */
export function orderPuzzle(markup, cores = [], random = Math.random) {
  if (!markup || String(markup).includes('\n')) return null;
  const units = bunsetsu(markup);
  if (units.length < 4) return null;
  const fullPlain = units.map((unit) => unit.plain).join('');
  if (!SENTENCE_END.test(fullPlain) || /[「」『』]/u.test(fullPlain)) return null;
  // Where the pattern sits, in units: it must be inside the four chunks.
  let coreStart = -1;
  let coreEnd = -1;
  for (const core of [...cores].sort((a, b) => b.length - a.length)) {
    const at = fullPlain.indexOf(core);
    if (at < 0) continue;
    let pos = 0;
    units.forEach((unit, i) => {
      const from = pos;
      pos += unit.plain.length;
      if (at < pos && at + core.length > from) {
        if (coreStart < 0) coreStart = i;
        coreEnd = i;
      }
    });
    break;
  }
  if (coreStart < 0) return null;
  // Where each surface of the pattern sits in the sentence, for splitsCoreKana.
  const coreSpans = [];
  for (const core of cores) for (let at = fullPlain.indexOf(core); core && at >= 0; at = fullPlain.indexOf(core, at + 1)) coreSpans.push({ at, length: core.length, lead: core[0] });
  const candidates = [];
  const n = units.length;
  for (let start = 0; start < n; start += 1) {
    for (let end = start + 4; end <= n; end += 1) {
      if (start > coreStart || end <= coreEnd) continue;
      const span = units.slice(start, end);
      const spanFrom = units.slice(0, start).reduce((sum, unit) => sum + unit.plain.length, 0);
      // Punctuation stays outside the chunks: a comma inside them makes free order.
      if (span.some((unit) => unit.end)) continue;
      // Split the span into exactly four chunks of consecutive units.
      const count = span.length;
      for (let a = 1; a < count; a += 1) {
        for (let b = a + 1; b < count; b += 1) {
          for (let c = b + 1; c < count; c += 1) {
            const cuts = [[0, a], [a, b], [b, c], [c, count]];
            const chunks = cuts.map(([from, to]) => {
              const part = span.slice(from, to);
              return { markup: part.map((unit) => unit.markup).join(''), plain: part.map((unit) => unit.plain).join('') };
            });
            if (!windowOk(chunks)) continue;
            if (splitsCoreKana(chunks, cuts.map(([from]) => spanFrom + span.slice(0, from).reduce((sum, unit) => sum + unit.plain.length, 0)), coreSpans)) continue;
            const prefix = units.slice(0, start).map((unit) => unit.plain).join('');
            const suffix = units.slice(end).map((unit) => unit.plain).join('');
            // JLPT keeps a few words on each side; even chunk sizes read best.
            const lengths = chunks.map((chunk) => chunk.plain.length);
            const spread = Math.max(...lengths) - Math.min(...lengths);
            const score = (prefix ? 2 : 0) + (suffix.replace(/[。！？]/gu, '') ? 2 : 0) - spread * 0.3 - Math.abs(count - 5) * 0.2;
            candidates.push({ start, end, chunks, score });
          }
        }
      }
    }
  }
  if (!candidates.length) return null;
  const best = Math.max(...candidates.map((entry) => entry.score));
  const top = candidates.filter((entry) => entry.score >= best - 0.25);
  const pick = top[Math.floor(random() * top.length) % top.length];
  return {
    prefix: units.slice(0, pick.start).map((unit) => unit.markup).join(''),
    prefixPlain: units.slice(0, pick.start).map((unit) => unit.plain).join(''),
    chunks: pick.chunks,
    suffix: units.slice(pick.end).map((unit) => unit.markup).join(''),
    suffixPlain: units.slice(pick.end).map((unit) => unit.plain).join(''),
  };
}

// --- blanks -----------------------------------------------------------------------------

/**
 * The pattern blanked in a one-line sentence: { before, after, answer } in markup, the blank
 * covering the longest of `cores` found once, on token boundaries (a ruby word is never cut).
 * null when no surface is found, it occurs twice (the second copy would give it away), or it
 * would cut a ruby word.
 */
export function blankSentence(markup, cores = []) {
  if (!markup || String(markup).includes('\n')) return null;
  const tokens = tokenize(markup);
  const text = tokens.map((token) => token.plain).join('');
  for (const core of [...cores].filter(Boolean).sort((a, b) => b.length - a.length)) {
    const at = text.indexOf(core);
    if (at < 0) continue;
    if (text.indexOf(core, at + 1) >= 0) return null;
    let pos = 0;
    let first = -1;
    let last = -1;
    let aligned = true;
    tokens.forEach((token, i) => {
      const from = pos;
      pos += token.plain.length;
      if (pos <= at || from >= at + core.length) return;
      if (from < at || pos > at + core.length) aligned = false;
      if (first < 0) first = i;
      last = i;
    });
    if (!aligned || first < 0) return null;
    return {
      before: tokens.slice(0, first).map((token) => token.markup).join(''),
      answer: tokens.slice(first, last + 1).map((token) => token.markup).join(''),
      answerPlain: core,
      after: tokens.slice(last + 1).map((token) => token.markup).join(''),
    };
  }
  return null;
}

// --- the book's own ordering questions -----------------------------------------------------

const BLANK = /[＿_]{2,}/gu;

/**
 * A 並べ替え question of the book's 練習 ({ type: 'order', prompt, options, answerOrder }) as a
 * puzzle like orderPuzzle's, { prefix, chunks, suffix }, or null when its prompt does not hold
 * exactly four blanks in a row. The book wrote these to have one order only.
 */
export function bookOrderPuzzle(question) {
  if (question?.type !== 'order' || !Array.isArray(question.options) || question.options.length !== 4) return null;
  const order = Array.isArray(question.answerOrder) ? question.answerOrder : [];
  if (order.length !== 4 || new Set(order).size !== 4 || order.some((i) => !Number.isInteger(i) || i < 0 || i > 3)) return null;
  // The prompt's first line, without its number (⑥) or the options printed under it.
  const line = fixRuby(String(question.prompt ?? '')).split('\n')[0].replace(/^[①-⑳]\s*/u, '').trim();
  const parts = line.split(BLANK);
  if (parts.length !== 5 || parts.slice(1, 4).some((part) => part.trim())) return null;
  const prefix = parts[0].replace(/[\s\u3000]+$/u, '');
  const suffix = parts[4].replace(/^[\s\u3000]+/u, '');
  const chunks = order.map((i) => {
    const markup = fixRuby(String(question.options[i] ?? '')).trim();
    return { markup, plain: plain(markup) };
  });
  if (chunks.some((chunk) => !chunk.plain)) return null;
  return { prefix, prefixPlain: plain(prefix), chunks, suffix, suffixPlain: plain(suffix) };
}

// --- the index ----------------------------------------------------------------------------

function lessonRows(lessons) {
  const rows = [];
  for (const category of lessons?.categories || []) {
    if (category?.id !== 'grammar') continue;
    for (const week of category?.weeks || []) {
      for (const lesson of week?.lessons || []) rows.push({ lessonId: lesson.id, week: week.week, day: lesson.day, title: lesson.title || '' });
    }
  }
  return rows;
}

const firstGloss = (value) => String(value ?? '').split('\n')[0].trim();

/**
 * The grammar index: { patterns: [pattern], byKey: Map(key → pattern), lessons: [lessonId] }.
 *   pattern = { key, lessonId, index, week, day, form, label, meaningEn, meaningVi,
 *               connection, examples: [cleanExample + { index, skip }], core, takes, tail,
 *               connector, recall: { key, prompt, correctAnswer } }
 * `getContent(lessonId)` is null for a lesson not loaded yet (skipped); `getVietnamese(lessonId,
 * index)` gives the pattern's Vietnamese explanation.
 */
export function buildGrammarIndex({ lessons, getContent, getVietnamese = () => '' }) {
  const patterns = [];
  const byKey = new Map();
  const lessonIds = [];
  const skip = new Set(SKIP_EXAMPLES);
  for (const row of lessonRows(lessons)) {
    const content = getContent(row.lessonId);
    if (!content || typeof content !== 'object' || !Array.isArray(content.patterns) || !content.patterns.length) continue;
    lessonIds.push(row.lessonId);
    const cards = buildKnowledgeItems(row.lessonId, 'grammar', content, (index) => getVietnamese(row.lessonId, index));
    const cardByPrompt = new Map(cards.map((card) => [card.prompt, card]));
    content.patterns.forEach((raw, index) => {
      const key = `${row.lessonId}:${index}`;
      const meta = PATTERN_META[key] || { label: plain(raw?.form).split('\n')[0], core: [], takes: [] };
      const recall = cardByPrompt.get(plain(raw?.form).trim()) || null;
      const examples = (Array.isArray(raw?.examples) ? raw.examples : []).map((example, exampleIndex) => {
        const clean = cleanExample(example);
        return clean ? { ...clean, index: exampleIndex, skip: skip.has(`${key}:${exampleIndex}`) } : null;
      }).filter(Boolean);
      const pattern = {
        key, lessonId: row.lessonId, index, week: row.week, day: row.day,
        form: String(raw?.form ?? ''), label: meta.label, meaningEn: String(raw?.meaningEn ?? '').split('\n')[0].trim(),
        meaningVi: firstGloss(getVietnamese(row.lessonId, index)),
        connection: String(raw?.connection ?? ''),
        examples, core: [...(meta.core || [])], takes: [...(meta.takes || [])], not: [...(meta.not || [])], tail: meta.tail || meta.core?.[0] || '',
        connector: /^g8/.test(row.lessonId), bookOrders: [],
        recall: recall ? { key: recall.key, prompt: recall.prompt, correctAnswer: recall.correctAnswer } : null,
      };
      patterns.push(pattern);
      byKey.set(key, pattern);
    });
    // The book's own ordering questions go to the pattern whose surface they print.
    const lessonPatterns = patterns.filter((pattern) => pattern.lessonId === row.lessonId);
    (Array.isArray(content.practice) ? content.practice : []).forEach((question, questionIndex) => {
      const puzzle = bookOrderPuzzle(question);
      if (!puzzle) return;
      const sentence = puzzle.prefixPlain + puzzle.chunks.map((chunk) => chunk.plain).join('') + puzzle.suffixPlain;
      const inChunks = puzzle.chunks.map((chunk) => chunk.plain).join('');
      const score = (pattern) => Math.max(0, ...pattern.core.map((core) => (inChunks.includes(core) ? core.length + 10 : sentence.includes(core) ? core.length : 0)));
      const owner = lessonPatterns.filter((pattern) => pattern.recall).map((pattern) => ({ pattern, score: score(pattern) }))
        .sort((a, b) => b.score - a.score)[0];
      if (!owner?.score) return;
      owner.pattern.bookOrders.push({ ...puzzle, question: questionIndex });
    });
  }
  return { patterns, byKey, lessons: lessonIds };
}

// --- relations between patterns -----------------------------------------------------------

const interchangeGroups = new Map();
for (const group of INTERCHANGEABLE) for (const key of group) interchangeGroups.set(key, [...(interchangeGroups.get(key) || []), ...group.filter((other) => other !== key)]);

/** Would a native reader accept `b` in `a`'s place in many sentences (js/grammar-meta.js)? */
export function interchangeable(a, b) {
  const keyA = typeof a === 'string' ? a : a?.key;
  const keyB = typeof b === 'string' ? b : b?.key;
  return keyA === keyB || Boolean(interchangeGroups.get(keyA)?.includes(keyB));
}

/**
 * Does the sentence around a blank let `other` in as well (js/grammar-meta.js CONTEXT_FITS)?
 * `before` and `after` are the blank's surroundings, markup or plain.
 */
export function contextFits(other, { before = '', after = '' } = {}) {
  const key = typeof other === 'string' ? other : other?.key;
  const left = plain(before);
  const right = plain(after);
  return CONTEXT_FITS.some((rule) => rule.keys.includes(key)
    && (!rule.before || rule.before.test(left)) && (!rule.after || rule.after.test(right)));
}

// One surface in its plain and polite dress, colloquial or written: 次第です = 次第だ,
// てはなりません = てはならない, ものですから = ものだから, もん = もの.
const POLITE = [[/ではありません$/u, 'ではない'], [/じゃない/gu, 'ではない'], [/じゃ$/u, 'では'], [/なりません$/u, 'ならない'],
  [/ありません$/u, 'ない'], [/でした$/u, 'だった'], [/ですから$/u, 'だから'], [/です$/u, 'だ'], [/ます$/u, 'る'], [/もん/gu, 'もの']];
const dress = (text) => POLITE.reduce((value, [pattern, plainForm]) => value.replace(pattern, plainForm), String(text ?? ''));

/** Are two option texts one surface, said more or less politely? */
export function sameSurface(a, b) {
  return dress(a) === dress(b);
}

const PLAIN_TAGS = ['Vru', 'Vta', 'Vnai', 'Ai', 'nana'];

/** The connection tags a pattern takes, with the plain family filled in (and Vている with it). */
export function takesClosure(takes) {
  const set = new Set(takes || []);
  if (PLAIN_TAGS.some((tag) => set.has(tag)) && ['Vru', 'Vta'].every((tag) => set.has(tag))) for (const tag of PLAIN_TAGS) set.add(tag);
  if (set.has('Vru') || set.has('Vta')) set.add('Vteiru');
  return set;
}

/**
 * True when nothing that can stand before `a` can stand before `b`: `b` is then surely wrong in
 * `a`'s blank. What can stand before a pattern is its 接続 and the forms everyday Japanese adds
 * (meta `not`): 雨にしろ is fine though the book's 接続 for にしろ lists no bare noun.
 */
export function connectionClash(a, b) {
  if (!a?.takes?.length || !b?.takes?.length) return false;
  const left = new Set([...takesClosure(a.takes), ...(a.not || [])]);
  const right = new Set([...takesClosure(b.takes), ...(b.not || [])]);
  // Bare nouns and nouns with の reach many patterns through other routes: they clash only both ways.
  return ![...left].some((tag) => right.has(tag));
}

const kanaOf = (text) => [...String(text ?? '')].filter((ch) => HIRA.test(ch)).join('');

function sharedRun(a, b, min = 2) {
  const x = String(a ?? '');
  const y = String(b ?? '');
  for (let len = Math.min(x.length, y.length); len >= min; len -= 1) {
    for (let i = 0; i + len <= x.length; i += 1) if (y.includes(x.slice(i, i + len))) return x.slice(i, i + len);
  }
  return '';
}

// Words several patterns are built on (ばかりか/ばかりに, 上に/上は, からこそ/からには).
const CORE_WORDS = ['ばかり', 'もの', 'わけ', 'こと', 'ところ', 'どころ', '限', '上', '次第', '一方', 'ほか', 'まま', 'とおり', 'きり', 'ながら', 'つつ', 'から', 'として', 'にしても', 'うち', 'かね'];

/**
 * Pattern pairs worth setting side by side (the "so sánh" card): the patterns a native
 * reader confuses (INTERCHANGEABLE), and patterns sharing a core — in the same lesson
 * (≥ 3 kana: わけだ/わけではない, にあたって/にわたって) or across lessons (the same core word: ばかりか/ばかりに,
 * ものの/ものなら, 上に/上は). Map(key → [{ key, reason: 'same'|'core', shared }]).
 */
export function comparePairs(index) {
  const result = new Map();
  const add = (a, b, reason, shared = '') => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!result.has(x.key)) result.set(x.key, []);
      const list = result.get(x.key);
      if (!list.some((entry) => entry.key === y.key)) list.push({ key: y.key, reason, shared });
    }
  };
  const patterns = (index?.patterns || []).filter((pattern) => pattern.core.length);
  for (let i = 0; i < patterns.length; i += 1) {
    for (let j = i + 1; j < patterns.length; j += 1) {
      const a = patterns[i];
      const b = patterns[j];
      if (a.core[0] === b.core[0] && a.lessonId === b.lessonId) continue; // one pattern, two uses
      if (interchangeable(a, b)) {
        add(a, b, 'same');
        continue;
      }
      if (a.connector !== b.connector) continue;
      // The labels name the pattern itself (だけあって, not the だけのことはある it also prints).
      const wordShared = CORE_WORDS.find((word) => plain(a.label).includes(word) && plain(b.label).includes(word));
      const shared = a.lessonId === b.lessonId ? sharedRun(kanaOf(a.core[0]), kanaOf(b.core[0]), 3) : '';
      if (shared || wordShared) add(a, b, 'core', wordShared || shared);
    }
  }
  // Patterns a reader mixes up first, then the book's own lesson-mates, then the rest in book order.
  const position = new Map(patterns.map((entry, i) => [entry.key, i]));
  for (const [key, list] of result) {
    const lesson = key.split(':')[0];
    list.sort((x, y) => Number(y.reason === 'same') - Number(x.reason === 'same')
      || Number(y.key.startsWith(`${lesson}:`)) - Number(x.key.startsWith(`${lesson}:`))
      || position.get(x.key) - position.get(y.key));
  }
  return result;
}

// --- randomness ---------------------------------------------------------------------------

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

export function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// --- items ------------------------------------------------------------------------------------

/** The examples of a pattern a drill may use: one line, not skipped. */
const usable = (pattern) => (pattern?.examples || []).filter((example) => example.lines === 1 && !example.skip);

/**
 * Every 並べ替え puzzle of a pattern (seeded), [{ example, puzzle, source }]: the book's own
 * ordering questions ('book', example null) first, then its example sentences ('example').
 */
export function orderPuzzles(pattern, random = seededRandom(1)) {
  const own = (pattern?.bookOrders || []).map((puzzle) => ({ example: null, puzzle, source: 'book' }));
  const derived = usable(pattern).map((example) => ({ example, puzzle: orderPuzzle(example.jp, pattern.core, random), source: 'example' })).filter((entry) => entry.puzzle);
  return [...own, ...derived];
}

/** Every blank a pattern's examples make, [{ example, blank }]. */
export function clozeBlanks(pattern) {
  return usable(pattern).filter((example) => example.plain.length >= 6 && SENTENCE_END.test(example.plain))
    .map((example) => ({ example, blank: blankSentence(example.jp, pattern.core) })).filter((entry) => entry.blank);
}

/**
 * The option a distractor pattern offers in a blank: its surface shaped like the answer
 * where it has one (the same last kana), else its first surface.
 */
function surfaceFor(pattern, answer) {
  const last = answer.slice(-1);
  return pattern.core.find((core) => core.slice(-1) === last) || pattern.core[0];
}

const startsWithParticle = (text) => /^[にをとでのはがもへ]/u.test(text);

/**
 * Wrong options for a blank of `pattern` answered by `answer` (a surface): up to `count`
 * [{ key, text }], strongest first, never the answer, never twice the same text, never a
 * text inside the answer or holding it, never a pattern interchangeable with this one or
 * glossed the same. Tiers: (1) the book's own lesson-mates, (2) look-alikes sharing a kana
 * core whose connection cannot follow the blank, (3) patterns of the same week, then any
 * pattern, whose connection cannot follow it. Connectors (第8週) only meet connectors.
 */
export function clozeDistractors(index, pattern, answer, { count = 3, random = Math.random, before = '', after = '' } = {}) {
  const own = new Set(pattern.core);
  const picked = [];
  const texts = new Set([answer]);
  const okText = (text) => text && ![...texts].some((taken) => sameSurface(taken, text)) && ![...own].some((core) => sameSurface(core, text))
    && !text.includes(answer) && !answer.includes(text) && !dress(text).includes(dress(answer)) && !dress(answer).includes(dress(text));
  const okPattern = (other) => other.key !== pattern.key && other.core.length && other.connector === pattern.connector
    && !interchangeable(pattern, other) && !contextFits(other, { before, after })
    && !(pattern.meaningEn && other.meaningEn && pattern.meaningEn === other.meaningEn)
    && !(pattern.meaningVi && other.meaningVi && pattern.meaningVi === other.meaningVi);
  const take = (list) => {
    for (const other of list) {
      if (picked.length >= count) return;
      if (!okPattern(other)) continue;
      const text = surfaceFor(other, answer);
      if (!okText(text) || picked.some((entry) => entry.key === other.key)) continue;
      // Two options of one sense would leave one of them right as well.
      if (picked.some((entry) => interchangeable(entry.key, other.key))) continue;
      // Options that all open alike (次第, 次第で, 次第です) only make sense beside an answer that does too.
      if (picked.some((entry) => entry.text.slice(0, 2) === text.slice(0, 2)) && answer.slice(0, 2) !== text.slice(0, 2)) continue;
      texts.add(text);
      picked.push({ key: other.key, text });
    }
  };
  const all = index?.patterns || [];
  // Outside its lesson a pattern is wrong for sure only when its connection clashes.
  const sure = (other) => pattern.connector || connectionClash(pattern, other);
  // Lesson-mates that clash with fewer of the others go first, so one that reads like two of
  // them (がち beside っぽい and 気味) does not crowd both out (v56).
  const mates = shuffle(all.filter((other) => other.lessonId === pattern.lessonId && okPattern(other)), random);
  const clashes = (other) => mates.filter((mate) => mate !== other && interchangeable(mate, other)).length;
  take(mates.map((other, i) => ({ other, i, n: clashes(other) })).sort((a, b) => a.n - b.n || a.i - b.i).map((entry) => entry.other));
  const answerKana = kanaOf(answer);
  take(shuffle(all.filter((other) => other.lessonId !== pattern.lessonId && sure(other)
    && sharedRun(answerKana, kanaOf(other.core[0]), 2)), random));
  const shape = (other) => startsWithParticle(other.core[0]) === startsWithParticle(answer);
  take(shuffle(all.filter((other) => other.week === pattern.week && other.lessonId !== pattern.lessonId && sure(other) && shape(other)), random));
  take(shuffle(all.filter((other) => other.week !== pattern.week && sure(other) && shape(other)), random));
  take(shuffle(all.filter((other) => other.lessonId !== pattern.lessonId && sure(other)), random));
  return picked;
}

function clozeItem(index, pattern, random, exampleTurn = 0) {
  const blanks = clozeBlanks(pattern);
  if (!blanks.length) return null;
  const { example, blank } = blanks[exampleTurn % blanks.length];
  const distractors = clozeDistractors(index, pattern, blank.answerPlain, { random, before: blank.before, after: blank.after });
  if (distractors.length < 2) return null;
  const options = shuffle([{ key: pattern.key, text: blank.answerPlain }, ...distractors], random);
  return {
    mode: 'cloze', pattern, example, before: blank.before, after: blank.after, answerMarkup: blank.answer,
    options: options.map((option) => option.text), optionKeys: options.map((option) => option.key),
    correctIndex: options.findIndex((option) => option.key === pattern.key), answer: blank.answerPlain,
  };
}

function orderItem(pattern, random, exampleTurn = 0, ask = 'star') {
  const puzzles = orderPuzzles(pattern, random);
  if (!puzzles.length) return null;
  const { example, puzzle, source } = puzzles[exampleTurn % puzzles.length];
  // Shown in an order that is never the answer itself.
  let order = shuffle([0, 1, 2, 3], random);
  if (order.every((value, i) => value === i)) order = [1, 0, 3, 2];
  // JLPT puts ★ on the second or third blank most often, never on the first.
  const star = 1 + Math.floor(random() * 3);
  return {
    mode: 'order', ask, pattern, example, source, prefix: puzzle.prefix, suffix: puzzle.suffix,
    chunks: puzzle.chunks, shown: order, star, answer: puzzle.chunks.map((chunk) => chunk.plain).join(''),
  };
}

/** Distractor tags for the connection drill: the forms nothing of the pattern's 接続 allows. */
const CONNECT_POOL = ['Vru', 'Vta', 'Vnai', 'Vte', 'Vmasu', 'Vba', 'Vyou', 'VnaiStem', 'N', 'Nno', 'Ai', 'Astem', 'Akute', 'nana'];

/**
 * The connection drill for one pattern: { options: [4 tags], correctIndex, answer, allowed }.
 * The wrong options are forms nothing allows before the pattern: not its own 接続, not what
 * another pattern printed the same way takes (〜ところ after Aい and after Vた), not a form
 * everyday Japanese allows (meta `not`). `index` (optional) supplies those other patterns.
 */
export function connectItem(pattern, random, index = null) {
  if (!pattern?.takes?.length || !pattern.tail) return null;
  const allowed = takesClosure(pattern.takes);
  for (const tag of pattern.not || []) allowed.add(tag);
  for (const other of index?.patterns || []) {
    if (other === pattern || !other.tail) continue;
    if (other.tail.startsWith(pattern.tail) || pattern.tail.startsWith(other.tail)) for (const tag of takesClosure(other.takes)) allowed.add(tag);
  }
  const answers = pattern.takes.filter((tag) => CONNECT_POOL.includes(tag));
  if (!answers.length) return null;
  const answer = answers[Math.floor(random() * answers.length)];
  // A pattern that takes plain forms reads bare nouns another way (雨とか, 子どもにしても).
  const plainish = ['Vru', 'Vta', 'Vnai', 'Ai'].some((tag) => takesClosure(pattern.takes).has(tag));
  const banned = new Set([...allowed, ...(plainish ? ['N', 'Nno'] : []), ...(allowed.has('Vmasu') ? ['VnaiStem'] : []), ...(allowed.has('VnaiStem') ? ['Vmasu'] : [])]);
  // Same word class first (a verb pattern asks between verb forms), then the rest.
  const family = (tag) => tag[0] === 'V' ? 'V' : tag[0] === 'N' ? 'N' : 'A';
  const pool = CONNECT_POOL.filter((tag) => !banned.has(tag));
  const near = shuffle(pool.filter((tag) => family(tag) === family(answer)), random);
  const far = shuffle(pool.filter((tag) => family(tag) !== family(answer)), random);
  const distractors = [...near.slice(0, 2), ...far, ...near.slice(2)].slice(0, 3);
  if (distractors.length < 3) return null;
  const options = shuffle([answer, ...distractors], random);
  return { mode: 'connect', pattern, options, correctIndex: options.indexOf(answer), answer, allowed: pattern.takes.filter((tag) => TAG_LABEL[tag]) };
}

/**
 * One round: up to `size` items from `pool` (pickPool's order). Modes: 'cloze', 'order'
 * ('star' and 'full' turns alternate), 'connect', and 'mixed' (the session step: a blank,
 * an ordering, a connection, in turn, each falling back to the others).
 */
export function buildRound(index, { mode = 'cloze', pool = [], size = GRAMMAR_ROUND_SIZE, seed = 1 } = {}) {
  const random = seededRandom(seed);
  const items = [];
  const seen = new Map();
  const turn = Math.floor(random() * 4);
  for (const pattern of pool) {
    if (items.length >= size) break;
    const used = seen.get(pattern.key) || 0;
    if (used >= 1) continue;
    let item = null;
    const asks = items.length % 2 ? 'full' : 'star';
    if (mode === 'cloze') item = clozeItem(index, pattern, random, turn);
    else if (mode === 'order') item = orderItem(pattern, random, turn, asks);
    else if (mode === 'connect') item = connectItem(pattern, random, index);
    else if (mode === 'mixed') {
      const order = [['cloze', 'order', 'connect'], ['order', 'cloze', 'connect'], ['connect', 'cloze', 'order']][items.length % 3];
      for (const kind of order) {
        item = kind === 'cloze' ? clozeItem(index, pattern, random, turn) : kind === 'order' ? orderItem(pattern, random, turn, 'star') : connectItem(pattern, random, index);
        if (item) break;
      }
    }
    if (!item) continue;
    seen.set(pattern.key, used + 1);
    items.push(item);
  }
  return items;
}

// --- the learner's records ------------------------------------------------------------------

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function reviewsByKey(reviews) {
  return new Map((Array.isArray(reviews) ? reviews : []).filter((review) => review?.key).map((review) => [review.key, review]));
}

/**
 * The patterns a round draws from, best first: a focus (one pattern, or a lesson) first,
 * then due cards (mistakes first), patterns answered wrong before, patterns of lessons
 * studied (done, or answered in) not practised yet, then the rest practised, least recently
 * first. With nothing studied, the book's first lessons.
 */
export function pickPool(index, { reviews = [], progress = {}, now = new Date(), focus = '', lesson = '' } = {}) {
  const byKey = reviewsByKey(reviews);
  const cutoff = dueCutoff(now);
  const studied = new Set(Object.entries(progress || {}).filter(([, done]) => done).map(([id]) => id));
  for (const review of byKey.values()) if (review.categoryId === 'grammar' && review.lessonId) studied.add(review.lessonId);
  const focusPattern = focus ? index?.byKey?.get(focus) : null;
  const near = new Set(focusPattern ? [focusPattern.key, ...(comparePairs(index).get(focusPattern.key) || []).slice(0, 3).map((entry) => entry.key)] : []);
  const rank = (pattern) => {
    const review = pattern.recall ? byKey.get(pattern.recall.key) : null;
    const due = review && time(review.dueAt) <= cutoff;
    if (focusPattern) {
      if (pattern.key === focusPattern.key) return 0;
      if (near.has(pattern.key)) return 1;
    }
    if (lesson && pattern.lessonId === lesson) return 0;
    if (due && review.lastResult !== 'correct') return 2;
    if (due) return 3;
    if (review && (Number(review.lapses) > 0 || review.lastResult === 'wrong')) return 4;
    if (!review && studied.has(pattern.lessonId)) return 5;
    if (review) return 6;
    return 7;
  };
  const ranked = (index?.patterns || []).filter((pattern) => pattern.recall)
    .map((pattern) => ({ pattern, rank: rank(pattern), seen: time(byKey.get(pattern.recall.key)?.lastReviewedAt) }))
    .sort((a, b) => a.rank - b.rank || a.seen - b.seen);
  const useful = ranked.filter((entry) => entry.rank < 7);
  if (useful.length >= GRAMMAR_ROUND_SIZE * 2) return useful.map((entry) => entry.pattern);
  const lessonsInOrder = index?.lessons || [];
  const firstLessons = new Set(lessonsInOrder.slice(0, Math.max(3, studied.size + 2)));
  const fallback = ranked.filter((entry) => entry.rank === 7 && firstLessons.has(entry.pattern.lessonId));
  const rest = ranked.filter((entry) => entry.rank === 7 && !firstLessons.has(entry.pattern.lessonId));
  return [...useful, ...fallback, ...rest].map((entry) => entry.pattern);
}

// --- answers --------------------------------------------------------------------------------

/** An ordering answer: `placed` are chunk indexes in the learner's order. Right when the sentence reads the same. */
export function checkOrder(item, placed) {
  const chosen = (placed || []).map((position) => item.chunks[position]?.plain ?? '');
  const sentence = chosen.join('');
  const slots = item.chunks.map((chunk, i) => chosen[i] === chunk.plain);
  return {
    correct: sentence === item.answer,
    starRight: chosen[item.star] === item.chunks[item.star].plain,
    slotsRight: slots.filter(Boolean).length,
    slots,
  };
}

/**
 * The record an answer writes, on the pattern's own recall card: picking from options is
 * recognition (a right pick counts as Hard); a whole sentence put in order counts as Good.
 */
export function reviewInput(item, { correct, selectedAnswer = '', now = new Date() } = {}) {
  const recall = item?.pattern?.recall || {};
  const built = item?.mode === 'order' && item.ask === 'full';
  return {
    key: recall.key,
    lessonId: item?.pattern?.lessonId,
    categoryId: 'grammar',
    prompt: recall.prompt,
    correctAnswer: recall.correctAnswer,
    correct: Boolean(correct),
    grade: correct ? (built ? 'good' : 'hard') : 'again',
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

/** How many examples each drill can use, over the whole index (for the hub and the tests). */
export function coverage(index) {
  const patterns = index?.patterns || [];
  const examples = patterns.reduce((sum, pattern) => sum + pattern.examples.length, 0);
  let orderable = 0;
  let bookOrders = 0;
  let blankable = 0;
  for (const pattern of patterns) {
    bookOrders += pattern.bookOrders.length;
    orderable += orderPuzzles(pattern).filter((entry) => entry.source === 'example').length;
    blankable += clozeBlanks(pattern).length;
  }
  return {
    patterns: patterns.length, examples, orderable, bookOrders, blankable,
    connectable: patterns.filter((pattern) => connectItem(pattern, seededRandom(pattern.key), index)).length,
  };
}
