// js/search-index.js — the item index behind the quick search (Ctrl/⌘ K).
// Every kanji, every word (in the vocabulary lessons and under each kanji) and every
// grammar pattern of the book, with its reading, âm Hán Việt and meaning, findable by
// what a learner is likely to type: the word itself, its reading in kana or in romaji,
// the Vietnamese meaning with or without diacritics, or the English gloss.
// Pure module: the caller hands in the lesson list and getters for the book content.

const KANA_SHIFT = 0x60;

/** カタカナ → ひらがな (ー and the rare ヷ-ヺ stay). */
export function toHiragana(text) {
  return String(text ?? '').replace(/[\u30A1-\u30F6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - KANA_SHIFT));
}

// Romaji (Hepburn, with the common Kunrei and IME spellings) to hiragana.
const ROMAJI = {
  a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お',
  ka: 'か', ki: 'き', ku: 'く', ke: 'け', ko: 'こ', ga: 'が', gi: 'ぎ', gu: 'ぐ', ge: 'げ', go: 'ご',
  sa: 'さ', si: 'し', shi: 'し', su: 'す', se: 'せ', so: 'そ', za: 'ざ', zi: 'じ', ji: 'じ', zu: 'ず', ze: 'ぜ', zo: 'ぞ',
  ta: 'た', ti: 'ち', chi: 'ち', tu: 'つ', tsu: 'つ', te: 'て', to: 'と', da: 'だ', di: 'ぢ', du: 'づ', de: 'で', do: 'ど',
  na: 'な', ni: 'に', nu: 'ぬ', ne: 'ね', no: 'の',
  ha: 'は', hi: 'ひ', hu: 'ふ', fu: 'ふ', he: 'へ', ho: 'ほ', ba: 'ば', bi: 'び', bu: 'ぶ', be: 'べ', bo: 'ぼ',
  pa: 'ぱ', pi: 'ぴ', pu: 'ぷ', pe: 'ぺ', po: 'ぽ',
  ma: 'ま', mi: 'み', mu: 'む', me: 'め', mo: 'も',
  ya: 'や', yu: 'ゆ', yo: 'よ',
  ra: 'ら', ri: 'り', ru: 'る', re: 'れ', ro: 'ろ', la: 'ら', li: 'り', lu: 'る', le: 'れ', lo: 'ろ',
  wa: 'わ', wo: 'を', we: 'うぇ', wi: 'うぃ', nn: 'ん', "n'": 'ん',
  fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ', va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
  she: 'しぇ', che: 'ちぇ', je: 'じぇ', thi: 'てぃ', dhi: 'でぃ', tsa: 'つぁ',
  sha: 'しゃ', shu: 'しゅ', sho: 'しょ', cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ', ja: 'じゃ', ju: 'じゅ', jo: 'じょ',
  jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ', zya: 'じゃ', zyu: 'じゅ', zyo: 'じょ', sya: 'しゃ', syu: 'しゅ', syo: 'しょ',
  tya: 'ちゃ', tyu: 'ちゅ', tyo: 'ちょ', cya: 'ちゃ', cyu: 'ちゅ', cyo: 'ちょ',
  xa: 'ぁ', xi: 'ぃ', xu: 'ぅ', xe: 'ぇ', xo: 'ぉ', xya: 'ゃ', xyu: 'ゅ', xyo: 'ょ', xtu: 'っ', xtsu: 'っ',
  '-': 'ー',
};
for (const [consonant, kana] of Object.entries({ k: 'き', g: 'ぎ', n: 'に', h: 'ひ', b: 'び', p: 'ぴ', m: 'み', r: 'り', d: 'ぢ' })) {
  ROMAJI[`${consonant}ya`] = `${kana}ゃ`;
  ROMAJI[`${consonant}yu`] = `${kana}ゅ`;
  ROMAJI[`${consonant}yo`] = `${kana}ょ`;
}
const ROMAJI_MAX = 4;

/**
 * Romaji to hiragana. Returns { kana, rest }: `rest` is what could not be read yet,
 * such as the consonant of a syllable still being typed ("tab" → { kana: 'た', rest: 'b' }).
 */
export function romajiToKana(input) {
  const text = String(input ?? '').toLowerCase();
  let kana = '';
  let index = 0;
  while (index < text.length) {
    const ch = text[index];
    const next = text[index + 1];
    // A doubled consonant is a small っ ("kitte"), except nn.
    if (ch === next && /[bcdfghjklmpqrstvwxyz]/.test(ch) && ch !== 'n') {
      kana += 'っ';
      index += 1;
      continue;
    }
    // "tch" (matcha) is っち.
    if (ch === 't' && next === 'c' && text[index + 2] === 'h') {
      kana += 'っ';
      index += 1;
      continue;
    }
    // n before a consonant other than y is ん, and so is the first n of "nn" before a vowel (konnichiha).
    if (ch === 'n' && next && (/[bcdfghjklmpqrstvwxz]/.test(next) || (next === 'n' && /[aiueoy]/.test(text[index + 2] || '')))) {
      kana += 'ん';
      index += 1;
      continue;
    }
    let matched = false;
    for (let size = ROMAJI_MAX; size >= 1; size -= 1) {
      const chunk = text.slice(index, index + size);
      if (chunk.length === size && ROMAJI[chunk]) {
        kana += ROMAJI[chunk];
        index += size;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (ch === ' ') {
      kana += ' ';
      index += 1;
      continue;
    }
    return { kana, rest: text.slice(index) };
  }
  return { kana, rest: '' };
}

/**
 * Furigana markup {漢字|かな} becomes both its printed and its read form. The book's
 * strikethrough notation (V<s>ます</s>がち: drop ます) is read both with and without the struck part.
 */
function expandMarkup(value) {
  const raw = String(value ?? '');
  const forms = new Set([raw.replace(/<\/?s>/g, ''), raw.replace(/<s>[^<]*<\/s>/g, '')]);
  const output = [];
  for (const text of forms) {
    if (!/\{[^{}|]+\|[^{}]+\}/.test(text)) output.push(text);
    else output.push(text.replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1'), text.replace(/\{[^{}|]+\|([^{}]+)\}/g, '$1'));
  }
  return output;
}

/**
 * Text as it is compared: full-width forms folded (NFKC), lower case, katakana as
 * hiragana, and punctuation as single spaces. `keepMarks` keeps Vietnamese diacritics.
 */
export function normalizeQuery(value, { keepMarks = false } = {}) {
  let text = String(value ?? '').normalize('NFKC').toLowerCase();
  if (!keepMarks) {
    text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').normalize('NFC');
  }
  return toHiragana(text)
    .replace(/[〜~～]/g, '')
    .replace(/[^\p{L}\p{N}ー]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A gloss as it is compared: like normalizeQuery, but its list separators survive as commas. */
function normalizeGloss(value, options) {
  return String(value ?? '').split(/[,;/、；，]|\s+(?:hoặc|or)\s+/i)
    .map((part) => normalizeQuery(part, options)).filter(Boolean).join(', ');
}

/**
 * The forms a Japanese headword is found by: as printed, as read, and without a
 * parenthetical. The whole entry comes first (it names the item); then, when the
 * book prints a headword with its example on the next line ("学者\n言語学者") or
 * alternatives side by side ("同僚 / 仕事仲間"), each line and alternative alone.
 */
function japaneseKeys(...values) {
  const keys = new Set();
  const add = (text) => {
    for (const variant of [text, text.replace(/[（(][^）)]*[）)]/g, '')]) {
      const key = normalizeQuery(variant).replace(/\s+/g, '');
      if (key) keys.add(key);
    }
  };
  for (const value of values) {
    for (const form of expandMarkup(value)) {
      add(form);
      const parts = form.split(/\n|\s*[/／]\s*/);
      if (parts.length > 1) parts.forEach(add);
    }
  }
  return [...keys];
}

/** The Vietnamese gloss's first line, without the usage note the enrichment adds after ★. */
export function glossLine(value) {
  return String(value ?? '').split('\n')[0].replace(/^★\s*/, '').trim();
}

function lessonRows(lessons) {
  const rows = new Map();
  for (const category of lessons?.categories || []) {
    for (const week of category?.weeks || []) {
      for (const lesson of week?.lessons || []) {
        rows.set(lesson.id, { categoryId: category.id, week: week.week, day: lesson.day, lessonTitle: lesson.title || '' });
      }
    }
  }
  return rows;
}

function entry(base, fields) {
  const meaning = glossLine(fields.meaning);
  const meaningEn = String(fields.meaningEn || '').trim();
  return {
    ...base,
    ...fields,
    meaning,
    meaningEn,
    keys: {
      jp: japaneseKeys(fields.jp),
      reading: japaneseKeys(fields.reading),
      extra: japaneseKeys(...(fields.extra || [])),
      hanviet: fields.hanviet ? [normalizeQuery(fields.hanviet, { keepMarks: true }), normalizeQuery(fields.hanviet)] : [],
      meaning: [normalizeGloss(meaning, { keepMarks: true }), normalizeGloss(meaning)],
      meaningEn: normalizeGloss(meaningEn).split(', ').map((part) => part.replace(/^(?:a|an|the|to) /, '')).join(', '),
    },
  };
}

/**
 * Builds the index. `getContent(lessonId)` returns the book content (or null when its
 * category is not loaded), `getVietnamese(lessonId, index)` and `getKanjiWordVietnamese(lessonId, index)`
 * the glosses, `hanViet(char)` the âm Hán Việt ('' when unknown).
 */
export function buildItemIndex({ lessons, getContent, getVietnamese = () => '', getKanjiWordVietnamese = () => '', hanViet = () => '' }) {
  const items = [];
  for (const [lessonId, meta] of lessonRows(lessons)) {
    const content = getContent(lessonId);
    if (!content || typeof content !== 'object') continue;
    const base = { lessonId, ...meta };
    if (meta.categoryId === 'kanji') {
      let wordIndex = 0;
      (Array.isArray(content.kanji) ? content.kanji : []).forEach((card, index) => {
        const char = String(card?.char || '');
        if (!char) return;
        const readings = [card.on, card.kun].filter(Boolean).join('、');
        items.push(entry(base, {
          id: `${lessonId}:kanji:${index}`, type: 'kanji', target: { kind: 'kanji', index },
          jp: char, reading: readings, on: String(card.on || ''), kun: String(card.kun || ''),
          hanviet: hanViet(char) || '', meaning: getVietnamese(lessonId, index) || '',
          extra: [card.on, card.kun].flatMap((value) => String(value || '').split(/[、・,，\s]+/)).filter(Boolean),
        }));
        (Array.isArray(card.words) ? card.words : []).forEach((word, sub) => {
          const gloss = getKanjiWordVietnamese(lessonId, wordIndex);
          wordIndex += 1;
          if (!word?.jp) return;
          items.push(entry(base, {
            id: `${lessonId}:kanji-word:${index}:${sub}`, type: 'word', target: { kind: 'kanji-word', index, sub },
            jp: word.jp, reading: word.reading || '', meaning: gloss || '', meaningEn: word.en || '',
          }));
        });
      });
    } else if (meta.categoryId === 'vocabulary') {
      let index = 0;
      for (const section of Array.isArray(content.sections) ? content.sections : []) {
        for (const word of Array.isArray(section?.words) ? section.words : []) {
          const position = index;
          index += 1;
          if (!word?.jp) continue;
          items.push(entry(base, {
            id: `${lessonId}:vocab:${position}`, type: 'word', target: { kind: 'vocab', index: position },
            jp: word.jp, reading: word.reading || '', meaning: getVietnamese(lessonId, position) || '', meaningEn: word.en || '',
          }));
        }
      }
    } else if (meta.categoryId === 'grammar') {
      (Array.isArray(content.patterns) ? content.patterns : []).forEach((pattern, index) => {
        if (!pattern?.form) return;
        items.push(entry(base, {
          id: `${lessonId}:grammar:${index}`, type: 'grammar', target: { kind: 'grammar', index },
          jp: pattern.form, reading: '', connection: String(pattern.connection || ''),
          meaning: getVietnamese(lessonId, index) || '', meaningEn: pattern.meaningEn || '',
          extra: [pattern.connection].filter(Boolean).flatMap((value) => String(value).split(/[[\]/／\n]+/)),
        }));
      });
    }
  }
  return items;
}

function japaneseScore(keys, query, { exact, prefix, contains }) {
  let best = 0;
  for (const key of keys) {
    if (key === query) return exact;
    if (key.startsWith(query)) best = Math.max(best, prefix);
    else if (contains && key.includes(query)) best = Math.max(best, contains);
  }
  return best;
}

/** Word-boundary aware match in a gloss: the whole gloss, a gloss that starts with it, a word or phrase in it. */
function meaningScore(text, query, weight) {
  if (!text || !query) return 0;
  if (text === query) return weight;
  const parts = text.split(', ');
  if (parts.includes(query)) return weight - 5;
  const words = ` ${parts.join(' ')} `;
  if (parts.some((part) => part.startsWith(`${query} `))) return weight - 15;
  if (words.includes(` ${query} `)) return weight - 25;
  return query.length >= 3 && words.includes(query) ? weight - 45 : 0;
}

function scoreItem(item, variants) {
  let best = 0;
  for (const variant of variants) {
    const score = scoreVariant(item, variant) * (variant.weight || 1);
    if (score > best) best = score;
  }
  return Math.round(best);
}

function scoreVariant(item, { text, marked, kana }) {
  let best = 0;
  const compact = text.replace(/\s+/g, '');
  if (kana || /[\p{Script=Han}\p{Script=Hiragana}]/u.test(compact)) {
    const query = kana || compact;
    const short = query.length < 2;
    best = Math.max(best,
      japaneseScore(item.keys.jp, query, { exact: 100, prefix: 72, contains: short && item.type !== 'kanji' ? 38 : 45 }),
      japaneseScore(item.keys.reading, query, { exact: 92, prefix: 66, contains: short ? 0 : 30 }),
      japaneseScore(item.keys.extra, query, { exact: 80, prefix: 55, contains: short ? 0 : 25 }));
  } else if (compact) best = japaneseScore(item.keys.jp, compact, { exact: 100, prefix: 72 }); // 1DK, Tシャツ
  if (!kana && text) {
    if (item.keys.hanviet.length) {
      // Typed exactly as written, diacritics included (or the reading has none): the best match there is.
      if (item.keys.hanviet[0] === (marked || text)) best = Math.max(best, 96);
      else if (item.keys.hanviet[1] === text) best = Math.max(best, 84);
    }
    best = Math.max(best,
      marked ? meaningScore(item.keys.meaning[0], marked, 90) : 0,
      meaningScore(item.keys.meaning[1], text, 82),
      meaningScore(item.keys.meaningEn, text.replace(/^(?:a|an|the|to) /, ''), 70));
  }
  return best;
}

/** The query forms worth trying: as typed (with and without diacritics) and, for Latin letters, as kana. */
export function queryVariants(query) {
  const text = normalizeQuery(query);
  if (!text) return [];
  const marked = normalizeQuery(query, { keepMarks: true });
  const variants = [{ text, marked: marked !== text ? marked : '', kana: '' }];
  if (/^[a-z' -]+$/.test(String(query).trim().toLowerCase())) {
    const { kana, rest } = romajiToKana(String(query).trim().replace(/\s+/g, ''));
    // A final n may be ん ("hon") or the start of な… still being typed: try both.
    if (kana && rest === 'n') variants.push({ text: '', marked: '', kana: `${kana}ん` });
    // Romaji still being typed reads as kana so far, ranked below a complete reading.
    if (kana && (!rest || /^[bcdfghjklmnpqrstvwxyz]$/.test(rest))) variants.push({ text: '', marked: '', kana, weight: rest ? 0.8 : 1 });
  }
  return variants;
}

/**
 * Ranked matches. `type` limits to 'kanji' | 'word' | 'grammar'. Items with the same
 * headword and reading in more than one lesson are shown once (the first lesson), with
 * `alsoIn` naming the others.
 */
export function searchItems(index, query, { type = '', limit = 40 } = {}) {
  const variants = queryVariants(query);
  if (!variants.length) return [];
  const scored = [];
  for (const item of index || []) {
    if (type && item.type !== type) continue;
    const score = scoreItem(item, variants);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score
    || (b.item.type === 'kanji') - (a.item.type === 'kanji')
    || a.item.jp.length - b.item.jp.length
    || a.item.lessonId.localeCompare(b.item.lessonId, 'en', { numeric: true })
    || a.item.id.localeCompare(b.item.id, 'en', { numeric: true }));
  const byHeadword = new Map();
  const results = [];
  for (const { item, score } of scored) {
    const identity = `${item.type}|${item.keys.jp[0] || item.jp}|${item.keys.reading[0] || ''}`;
    const first = byHeadword.get(identity);
    if (first) {
      first.alsoIn.push(item.lessonId);
      continue;
    }
    const result = { ...item, score, alsoIn: [] };
    byHeadword.set(identity, result);
    results.push(result);
  }
  return results.slice(0, Math.max(1, limit));
}
