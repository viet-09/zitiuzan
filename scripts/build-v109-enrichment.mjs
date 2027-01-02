// scripts/build-v109-enrichment.mjs — v109 materialized enrichment (spec docs/V109_SPEC.md):
//   data/book/vocabulary.examples.json  example sentence per vocabulary entry (aligned)
//   data/book/kanji.examples.json       example sentence per kanji compound (aligned)
//   data/near-miss-index.json           book word index + look-alike kanji for derived hints
//
// Examples are only reused when certain: the form's surface occurs in the
// sentence and the furigana at that position confirms its reading (strict), or
// the sentence is a book practice question filled with that very answer
// (direct). Surface/stem-only matches are left out — they have real false
// positives and need human review. Run: node scripts/build-v109-enrichment.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVocabIndex, plain as vocabPlain, readingOfMarkup } from '../js/vocab-study.js';
import { buildKanjiIndex, cleanWord } from '../js/kanji-study.js';

const plain = (value) => String(value ?? '')
  .replace(/<s>[\s\S]*?<\/s>/g, '')
  .replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1')
  .replace(/<[^>]+>/g, '');
const hira = (value) => String(value ?? '')
  .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCodePoint(ch.codePointAt(0) - 0x60));
const HAN = /\p{Script=Han}/u;
const HIRA = /[\u3041-\u3096]/u;
const KATA = /[\u30a1-\u30faー]/u;

/** A clean, self-standing example sentence: 8–45 plain chars, no choice
 * symbols, no strange latin, no speaker prefix, no decoration. */
export function validExampleSentence(jp) {
  const p = plain(jp).trim();
  if (p.length < 8 || p.length > 45) return false;
  if (/[①-⑳❶-❿]/.test(p)) return false;
  if (/^\s*(?:[a-dA-D1-4][.)．、:]|[^。！？「」]{1,14}[：:])/.test(p)) return false;
  if (/[（(][\s　]*[)）]|＿|_{2,}|\[\s*\d?\s*\]/.test(p)) return false;
  const okLatin = new Set(['LDK', 'DK', 'CD', 'DVD', 'TV', 'PC', 'IT', 'AI', 'km', 'cm', 'mm', 'kg', 'OK']);
  const latin = p.match(/[A-Za-z]+/g) || [];
  if (latin.some((word) => word.length > 1 && !okLatin.has(word))) return false;
  if (/[=＝<>＊*★☆◆●○×△□■→⇒※]/.test(p)) return false;
  if (/語群|選びなさい|答えなさい|入れなさい|下の.*選/.test(p)) return false;
  if (/[A-ZＡ-Ｚ]「/.test(p)) return false;
  if ((p.match(/「/g) || []).length !== (p.match(/」/g) || []).length) return false;
  if (/[、：:・／/]$/.test(p) || /^[、：:・]/.test(p)) return false;
  return true;
}

function rubyTokens(jp) {
  const out = [];
  let last = 0;
  for (const match of String(jp).matchAll(/\{([^{}|]+)\|([^{}]*)\}/g)) {
    for (const ch of jp.slice(last, match.index)) out.push({ plain: ch, reading: ch, ruby: false });
    out.push({ plain: match[1], reading: match[2], ruby: true });
    last = match.index + match[0].length;
  }
  for (const ch of jp.slice(last)) out.push({ plain: ch, reading: ch, ruby: false });
  return out;
}

/** The reading the furigana gives the span [start, start+len), or null when it
 * cannot confirm it (kanji without ruby, or a ruby base only partly covered
 * whose remainder is not kana that splits uniquely). */
function readingAt(jp, start, len, form, reading) {
  let pos = 0;
  let out = '';
  for (const token of rubyTokens(jp)) {
    const end = pos + token.plain.length;
    if (end > start && pos < start + len) {
      if (token.ruby) {
        if (pos < start || end > start + len) {
          // Partial ruby base: certain only when the parts outside the form
          // are kana, so the reading segments in exactly one way
          // ({貯金して|ちょきんして} confirms 貯金 ちょきん).
          const pre = token.plain.slice(0, Math.max(0, start - pos));
          const post = token.plain.slice(Math.max(0, start - pos) + form.length);
          const kanaOnly = /^[\u3041-\u3096\u30a1-\u30faー]*$/u;
          if (!kanaOnly.test(pre) || !kanaOnly.test(post)) return null;
          return hira(token.reading) === hira(pre) + hira(reading) + hira(post) ? hira(reading) : null;
        }
        out += token.reading;
      } else {
        if (HAN.test(token.plain)) return null;
        out += token.plain;
      }
    }
    pos = end;
  }
  return hira(out);
}

function boundaryOk(p, at, form) {
  const prev = p[at - 1] || '';
  const next = p[at + form.length] || '';
  // A kana form inside a longer kana run is another word (ただ in していただけ,
  // しつけ in しつける); a katakana form inside a longer loanword likewise.
  if (HIRA.test(form[0]) && HIRA.test(prev)) return false;
  if (KATA.test(form[0]) && KATA.test(prev)) return false;
  if (KATA.test(form.at(-1)) && KATA.test(next)) return false;
  if (HIRA.test(form.at(-1)) && !HAN.test(form) && HIRA.test(next)
    && !'はがをにへとでもやかねよな'.includes(next)) return false;
  return true;
}

/** Strict: the surface occurs and the furigana there reads it as `reading`. */
export function strictExampleMatch(jp, form, reading) {
  if (!form || !reading) return false;
  if (form.length < 2 && !HAN.test(form)) return false;
  const p = plain(jp);
  let at = p.indexOf(form);
  while (at >= 0) {
    if (boundaryOk(p, at, form) && readingAt(jp, at, form.length, form, reading) === hira(reading)) return true;
    at = p.indexOf(form, at + 1);
  }
  return false;
}

/**
 * Authored examples (v112, data/book/vocabulary.examples.authored.json):
 * hand-written sentences keyed "<lessonId>:<index>", merged over the reused
 * enrichment. They only fill empty slots and must pass the same certainty
 * gates; a bad key, an occupied slot or a failing sentence is a build error,
 * never a silent overwrite. `formsByKey` maps the key to the entry's forms.
 */
export function applyAuthoredExamples(examples, authored, formsByKey) {
  for (const [key, entry] of Object.entries(authored || {})) {
    const forms = formsByKey.get(key);
    if (!forms) throw new Error(`authored example for unknown vocabulary entry ${key}`);
    const [lessonId, indexText] = key.split(':');
    const index = Number(indexText);
    const list = examples[lessonId] || [];
    if (list[index]) throw new Error(`authored example ${key} already has an example`);
    const [jp, vi] = Array.isArray(entry) ? entry : [];
    const valid = typeof jp === 'string' && typeof vi === 'string' && vi.trim().length >= 8
      && validExampleSentence(jp)
      && forms.some((form) => strictExampleMatch(jp, form.jp, form.reading));
    if (!valid) throw new Error(`invalid authored example ${key}: ${jp}`);
    list[index] = [jp, vi];
    examples[lessonId] = list;
  }
  return examples;
}

// --- sentence pool ----------------------------------------------------------

const SOURCE_RANK = {
  'content-vocab': 0, 'content-grammar': 1, confusable: 2, 'book-grammar': 3,
  'book-vocab-example': 4, 'content-reading': 5, 'content-listening': 6,
  'book-reading': 7, 'book-listening': 8, 'practice-vocabulary': 9,
  'practice-kanji': 9, 'practice-grammar': 9, 'practice-reading': 9,
  'practice-listening': 9, 'content-reading-q': 10, 'book-reading-q': 10,
  'book-listening-q': 10,
};

/** Split markup into sentences, keeping each piece's plain-text offset. */
function splitSentences(text) {
  const pieces = [];
  let cur = '';
  let curPlainAt = 0;
  let plainAt = 0;
  const push = () => { if (cur.trim()) pieces.push({ jp: cur, plainAt: curPlainAt }); cur = ''; };
  for (const ch of String(text ?? '')) {
    if (ch === '\n') { push(); plainAt += 1; curPlainAt = plainAt; continue; }
    if (!cur) curPlainAt = plainAt;
    cur += ch;
    plainAt += plain(ch).length;
    if ('。！？'.includes(ch)) { push(); curPlainAt = plainAt; }
  }
  push();
  return pieces;
}

function collectPool(root, readJson) {
  const pool = [];
  const add = (jp, vi, source, answer = null) => {
    if (!jp) return;
    const sentences = splitSentences(jp);
    for (const piece of sentences) {
      let sentence = piece.jp.trim();
      // A dialogue line keeps its sentence, not its speaker (男：…).
      sentence = sentence.replace(/^[^。！？「」]{1,14}[：:]\s*/, '');
      sentence = sentence.replace(/^[「『]/, '').replace(/[」』]$/, '');
      // Book practice prints spaces around the blank; they are not the sentence's.
      sentence = sentence.replace(/([^A-Za-z0-9])\s+(?=[^A-Za-z0-9])/g, '$1')
        .replace(/([^A-Za-z0-9])\s+$/g, '$1');
      const entry = {
        jp: sentence,
        vi: sentences.length === 1 ? String(vi || '').trim() : '',
        source,
        answer: null,
      };
      if (answer && piece.plainAt <= answer.at && answer.at + answer.plain.length <= piece.plainAt + plain(piece.jp).length) {
        entry.answer = answer;
      }
      if (validExampleSentence(entry.jp)) pool.push(entry);
    }
  };

  const contentDir = path.join(root, 'data/content');
  for (const file of fs.readdirSync(contentDir).sort()) {
    const data = readJson(`data/content/${file}`);
    for (const lesson of Object.values(data)) {
      if (file.startsWith('vocabulary')) {
        for (const item of lesson.items || []) add(item.example?.jp, item.example?.vi, 'content-vocab');
      } else if (file.startsWith('grammar')) {
        for (const example of lesson.examples || []) add(example.jp, example.vi, 'content-grammar');
      } else if (file.startsWith('reading')) {
        add(lesson.passage, '', 'content-reading');
        for (const q of lesson.questions || []) add(q.q, '', 'content-reading-q');
      } else if (file.startsWith('listening')) {
        add(lesson.transcript, '', 'content-listening');
        add(lesson.scenario, '', 'content-listening');
      }
    }
  }
  for (const pair of readJson('data/confusable-pairs.json').pairs || []) {
    add(pair.a?.example, '', 'confusable');
    add(pair.b?.example, '', 'confusable');
  }

  const book = {};
  for (const category of ['kanji', 'vocabulary', 'grammar', 'reading', 'listening']) {
    book[category] = readJson(`data/book/${category}.json`);
  }
  for (const lesson of Object.values(book.grammar)) {
    for (const pattern of lesson.patterns || []) {
      for (const example of pattern.examples || []) add(example.jp, '', 'book-grammar');
    }
  }
  for (const lesson of Object.values(book.reading)) {
    for (const passage of lesson.passages || []) {
      add(passage.text, '', 'book-reading');
      add(passage.heading, '', 'book-reading');
    }
  }
  for (const lesson of Object.values(book.listening)) add(lesson.script, '', 'book-listening');
  for (const category of ['reading', 'listening']) {
    for (const lesson of Object.values(book[category])) {
      for (const q of lesson.questions || []) add(q.prompt, '', `book-${category}-q`);
    }
  }
  for (const lesson of Object.values(book.vocabulary)) {
    for (const section of lesson.sections || []) {
      for (const word of section.words || []) {
        if (word.example) add(String(word.example).split('\n')[0], '', 'book-vocab-example');
      }
    }
  }

  // Book practice with the correct answer filled in (direct tier): the answer
  // surface and its plain offset in the filled sentence are remembered.
  const BLANK = /[（(][\s　]*[)）]|＿{2,}|_{2,}|\[\s*\]|\[\s*\d\s*\]/;
  for (const [category, lessons] of Object.entries(book)) {
    for (const lesson of Object.values(lessons)) {
      for (const q of lesson.practice || lesson.questions || []) {
        if (!Number.isInteger(q.answerIndex) || !q.options?.[q.answerIndex]) continue;
        const answerMarkup = String(q.options[q.answerIndex])
          .replace(/^\s*(?:[a-dA-D1-4①-⑳][.)．、:]?\s*)/, '').trim();
        let prompt = String(q.prompt || '').replace(/[(（]\s*a[.．][^()（）]*[)）]/, '（　）');
        const blank = BLANK.exec(prompt);
        if (!blank) continue;
        const before = prompt.slice(0, blank.index);
        const after = prompt.slice(blank.index + blank[0].length);
        if (BLANK.test(after)) continue;
        const answerPlain = plain(answerMarkup);
        prompt = before + answerMarkup + (answerPlain.endsWith('な') && after.startsWith('な') ? after.slice(1) : after);
        const answer = {
          plain: answerPlain,
          reading: hira(readingOfMarkup(answerMarkup)),
          at: plain(before).length,
        };
        add(prompt, '', `practice-${category}`, answer);
      }
    }
  }

  // One copy of each sentence: the best-ranked source, a Vietnamese gloss wins.
  const bySentence = new Map();
  for (const entry of pool) {
    const seen = bySentence.get(entry.jp);
    if (!seen) { bySentence.set(entry.jp, entry); continue; }
    // Keep the best source/gloss, but never lose a practice answer (direct tier).
    const better = (Boolean(entry.vi) && !seen.vi)
      || (Boolean(entry.vi) === Boolean(seen.vi)
        && (SOURCE_RANK[entry.source] ?? 99) < (SOURCE_RANK[seen.source] ?? 99));
    const kept = better ? entry : seen;
    kept.answer ||= (better ? seen : entry).answer;
    kept.vi ||= (better ? seen : entry).vi;
    bySentence.set(entry.jp, kept);
  }
  return [...bySentence.values()].map((entry) => ({ ...entry, p: plain(entry.jp) }));
}

function scoreOf(entry) {
  return (entry.vi ? 100 : 0) - (SOURCE_RANK[entry.source] ?? 99) * 4
    - Math.abs(entry.p.length - 20);
}

/** Pool sentences containing each surface, in one Aho-Corasick pass. */
function candidatesBySurface(pool, surfaces) {
  const nodes = [{ next: new Map(), fail: 0, out: [] }];
  for (const surface of surfaces) {
    let node = 0;
    for (const ch of surface) {
      if (!nodes[node].next.has(ch)) {
        nodes[node].next.set(ch, nodes.length);
        nodes.push({ next: new Map(), fail: 0, out: [] });
      }
      node = nodes[node].next.get(ch);
    }
    nodes[node].out.push(surface);
  }
  const queue = [...nodes[0].next.values()];
  while (queue.length) {
    const node = queue.shift();
    for (const [ch, child] of nodes[node].next) {
      let fail = nodes[node].fail;
      while (fail && !nodes[fail].next.has(ch)) fail = nodes[fail].fail;
      nodes[child].fail = nodes[fail].next.get(ch) || 0;
      nodes[child].out.push(...nodes[nodes[child].fail].out);
      queue.push(child);
    }
  }
  const bySurface = new Map();
  for (const entry of pool) {
    let node = 0;
    const seen = new Set();
    for (const ch of entry.p) {
      while (node && !nodes[node].next.has(ch)) node = nodes[node].fail;
      node = nodes[node].next.get(ch) || 0;
      for (const surface of nodes[node].out) {
        if (seen.has(surface)) continue;
        seen.add(surface);
        if (!bySurface.has(surface)) bySurface.set(surface, []);
        bySurface.get(surface).push(entry);
      }
    }
  }
  return bySurface;
}

/** The best certain example for one of `forms` ([{jp, reading, requires?}]). */
function findExample(candidates, forms) {
  let best = null;
  for (const form of forms) {
    for (const entry of candidates.get(form.jp) || []) {
      if (form.requires && !entry.p.includes(form.requires)) continue;
      const strict = strictExampleMatch(entry.jp, form.jp, form.reading);
      const direct = entry.answer && form.jp.length >= 2
        && entry.answer.plain === form.jp
        && (!entry.answer.reading || entry.answer.reading === hira(form.reading)
          || entry.answer.reading === hira(form.jp));
      if (!strict && !direct) continue;
      const score = scoreOf(entry);
      if (!best || score > best.score || (score === best.score && entry.jp < best.jp)) {
        best = { jp: entry.jp, vi: entry.vi, score };
      }
    }
  }
  return best ? (best.vi ? [best.jp, best.vi] : [best.jp]) : null;
}

// --- targets ----------------------------------------------------------------

function vocabForms(word) {
  const forms = word.forms.map((form) => ({ jp: form.jp, reading: form.reading }));
  // A phrase's tail counts only with its head keyword in the same sentence
  // (友達と付き合う for 友達に付き合う); the tail alone is too generic.
  for (const form of word.forms) {
    if (!form.tail) continue;
    const tail = vocabPlain(form.tail);
    const head = form.jp.slice(0, form.jp.length - tail.length).replace(/[をがにでへと]$/u, '');
    const keyword = head.split(/[をがにでへとの]/u).filter(Boolean).at(-1) || '';
    if (keyword.length >= 2) {
      forms.push({ jp: tail, reading: readingOfMarkup(form.tail), requires: keyword });
    }
  }
  return forms;
}

function kanjiForms(raw) {
  const split = (value) => String(value ?? '').split(/[／/]/).map((part) => part.trim()).filter(Boolean);
  const surfaces = split(raw?.jp);
  const readings = split(raw?.reading);
  const forms = [];
  surfaces.forEach((surface, i) => {
    const clean = cleanWord(surface, readings[i] || readings[0] || '');
    if (clean && !forms.some((form) => form.jp === clean.jp && form.reading === clean.reading)) {
      forms.push(clean);
    }
  });
  return forms;
}

export function buildV109Enrichment(root = fileURLToPath(new URL('..', import.meta.url))) {
  const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const lessons = readJson('data/lessons.json');
  const book = {};
  for (const category of ['kanji', 'vocabulary', 'grammar', 'reading', 'listening']) {
    book[category] = readJson(`data/book/${category}.json`);
  }
  const allBook = Object.assign({}, ...Object.values(book));
  const vi = {
    ...readJson('data/book/kanji.vietnamese.json'),
    ...readJson('data/book/vocabulary.vietnamese.json'),
    ...readJson('data/book/grammar.vietnamese.json'),
  };
  const kanjiWordVi = readJson('data/book/kanji-words.vietnamese.json');
  const pool = collectPool(root, readJson);

  const vocab = buildVocabIndex({
    lessons, getContent: (id) => allBook[id] || null,
    getVietnamese: (id, i) => vi[id]?.[i] || '',
  });
  const vocabTargets = vocab.words.map((word) => ({ word, forms: vocabForms(word) }));
  const kanjiTargets = [];
  for (const [lessonId, lesson] of Object.entries(book.kanji)) {
    for (const card of lesson.kanji || []) {
      for (const raw of card.words || []) kanjiTargets.push({ lessonId, forms: kanjiForms(raw) });
    }
  }
  const surfaces = new Set();
  for (const target of [...vocabTargets, ...kanjiTargets]) {
    for (const form of target.forms) if (form.jp) surfaces.add(form.jp);
  }
  const candidates = candidatesBySurface(pool, surfaces);
  const vocabExamples = {};
  for (const { word, forms } of vocabTargets) {
    vocabExamples[word.lessonId] ||= [];
    vocabExamples[word.lessonId][word.index] = findExample(candidates, forms);
  }
  for (const list of Object.values(vocabExamples)) {
    for (let i = 0; i < list.length; i += 1) list[i] ??= null;
  }
  // v112: hand-authored sentences fill the slots reuse could not, under the
  // same gates; the source file is optional so older trees still build.
  const authoredPath = path.join(root, 'data/book/vocabulary.examples.authored.json');
  if (fs.existsSync(authoredPath)) {
    const formsByKey = new Map(vocabTargets.map(({ word, forms }) => [`${word.lessonId}:${word.index}`, forms]));
    applyAuthoredExamples(vocabExamples, readJson('data/book/vocabulary.examples.authored.json'), formsByKey);
  }

  const kanjiExamples = {};
  for (const { lessonId, forms } of kanjiTargets) {
    kanjiExamples[lessonId] ||= [];
    kanjiExamples[lessonId].push(findExample(candidates, forms));
  }

  // Near-miss index: every book word surface with its reading and Vietnamese
  // gloss (vocabulary first, so its gloss wins a shared surface+reading),
  // plus look-alike kanji at similarity ≥ 0.5 as a secondary label.
  const kanji = buildKanjiIndex({
    lessons, getContent: (id) => allBook[id] || null,
    getVietnamese: (id, i) => vi[id]?.[i] || '',
    getKanjiWordVietnamese: (id, i) => kanjiWordVi[id]?.[i] || '',
  });
  const words = {};
  const addWord = (jp, reading, gloss) => {
    const surface = plain(jp).trim();
    const read = hira(plain(reading).trim());
    const meaning = String(gloss || '').trim();
    if (!surface || !read || !meaning) return;
    const list = words[surface] ||= [];
    if (!list.some(([r]) => r === read)) list.push([read, meaning]);
  };
  for (const word of vocab.words) {
    for (const form of word.forms) addWord(form.jp, form.reading, word.meaning);
  }
  for (const word of kanji.words) addWord(word.jp, word.reading, word.meaning);
  const similar = {};
  for (const [char, list] of Object.entries(readJson('data/kanji-similar.json').similar || {})) {
    const kept = (list || []).filter(([, score]) => score >= 0.5);
    if (kept.length) similar[char] = Object.fromEntries(kept);
  }
  const nearMissIndex = {
    version: 1,
    source: 'Chỉ mục từ của sách (từ vựng + hợp chất kanji) và kanji giống nhau ≥0,5. Tạo bằng scripts/build-v109-enrichment.mjs.',
    words: Object.fromEntries(Object.entries(words).sort(([a], [b]) => a.localeCompare(b, 'ja'))),
    similar,
  };
  return { vocabExamples, kanjiExamples, nearMissIndex };
}

/** One lesson/surface per line, so a book change shows as a small diff. */
export function serializeExamples(data) {
  const lines = Object.entries(data).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`);
  return `{\n${lines.join(',\n')}\n}\n`;
}

export function serializeNearMissIndex(data) {
  const words = Object.entries(data.words)
    .map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`);
  return `{"version":${data.version},"source":${JSON.stringify(data.source)},"words":{\n${words.join(',\n')}\n},"similar":${JSON.stringify(data.similar)}}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { vocabExamples, kanjiExamples, nearMissIndex } = buildV109Enrichment(root);
  const write = (file, text) => {
    fs.writeFileSync(path.join(root, file), text);
    console.log(`${file}: ${Buffer.byteLength(text)} bytes`);
  };
  write('data/book/vocabulary.examples.json', serializeExamples(vocabExamples));
  write('data/book/kanji.examples.json', serializeExamples(kanjiExamples));
  write('data/near-miss-index.json', serializeNearMissIndex(nearMissIndex));
  const count = (data) => Object.values(data).flat().filter(Boolean).length;
  const total = (data) => Object.values(data).flat().length;
  console.log(`vocab examples ${count(vocabExamples)}/${total(vocabExamples)}`
    + ` · kanji examples ${count(kanjiExamples)}/${total(kanjiExamples)}`
    + ` · near-miss surfaces ${Object.keys(nearMissIndex.words).length}`);
}
