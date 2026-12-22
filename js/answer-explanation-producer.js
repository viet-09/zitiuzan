// js/answer-explanation-producer.js — for one book question, the explanation the
// book already contains: authored note, knowledge item, evidence line, or a
// plainly-labelled locator. Pure/deterministic (no network/AI/state); returns
// null rather than guess: a strong match must be unique and touch the correct
// answer, and a locator never carries a gloss/highlight (it is not proof).
// explainBookQuestion({categoryId, lessonId, questionIndex, question, content,
// weekContents, getVietnamese, getKanjiWordVietnamese, block, authoredExplanation})
// -> null | {source, tier, explanation?, knowledge?, evidence?} (v61/v70 contract).
// Glosses ride as content/weekContents arrays or getVietnamese(index, lessonId)
// (store order accepted); indexes are the book's own. Day-7 may use weekContents;
// unverified keys are never explained.
import { listeningBlocks, readingBlocks } from './book-layout.js';

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => String(value ?? '');
const KANJI = /[㐀-鿿々]/;
const KANA = /^[ぁ-んー]+$/;

/* ---------- text normalization ---------- */

// {漢字|かんじ} as its base, or as its reading; struck-through <s>…</s> is deleted
// text in the book ("A<s>い</s>げ" = Aげ), other markup keeps its words.
const furigana = (value, reading = false) =>
  text(value)
    .replace(/<s>[\s\S]*?<\/s>/g, '')
    .replace(/\{([^{}|]+)\|([^{}]+)\}/g, reading ? '$2' : '$1')
    .replace(/<[^>]+>/g, '');
const plain = (value) => furigana(value).trim();

const foldKana = (value) => value.replace(/[ァ-ヶ]/g, (ch) => String.fromCodePoint(ch.codePointAt(0) - 0x60));

/**
 * The comparison form of a string: NFKC, katakana folded to hiragana, punctuation and
 * spacing gone. Digit runs become one slot by default, so the book's 築10年 is the item
 * a 築20年 question tests; evidence anchoring asks for the digits themselves.
 */
function normalize(value, { reading = false, digits = 'slot' } = {}) {
  let out = foldKana(furigana(value, reading).normalize('NFKC'))
    .toLowerCase()
    .replace(/[①-⑳❶-❿⓵-⓾]/g, '');
  if (digits === 'slot') out = out.replace(/[0-9]+/g, '#');
  return out.replace(/[^\p{L}\p{N}#]/gu, '');
}

/** normalize() of already-plain text, with the plain index each kept character came from. */
function normalizeMapped(value) {
  const chars = [];
  const map = [];
  [...text(value)].forEach((ch, index) => {
    const folded = foldKana(ch.normalize('NFKC')).toLowerCase();
    for (const kept of folded.replace(/[^\p{L}\p{N}]/gu, '')) {
      chars.push(kept);
      map.push(index);
    }
  });
  return { text: chars.join(''), map };
}

// "a. 家賃", "1 をめぐる", "①…", "2. …" — but never the 10 of 10階建て.
const withoutLabel = (value) =>
  text(value)
    .trim()
    .replace(/^[①-⑳]\s*/, '')
    .replace(/^[a-dA-D][.．、)]\s*/, '')
    .replace(/^[\d０-９]{1,2}(?:[.．、)]\s*|\s+)/, '');

/* ---------- what the correct answer is, and where it sits ---------- */

// "(a. たっぷり b. めっきり)" printed inside the sentence, sometimes as the only
// place the bare a/b options are spelled out.
function inlineGroups(prompt) {
  const groups = [];
  const pattern = /[(（]\s*a[.．]\s*([\s\S]*?)\s+b[.．]\s*([\s\S]*?)(?:\s+c[.．]\s*([\s\S]*?))?[)）]/g;
  for (const match of text(prompt).matchAll(pattern)) {
    groups.push({
      start: match.index,
      end: match.index + match[0].length,
      texts: match
        .slice(1)
        .filter((part) => part !== undefined)
        .map((part) => part.trim()),
    });
  }
  return groups;
}

const BLANK = /\[[　\s]*\]|\[\s*\d\s*\]|[(（][\s　]*[)）]|＿{2,}|_{2,}/g;
const BRACKET_BLANK = /\[[　\s]*\]|\[\s*\d\s*\]/;
const isBlankish = (value) =>
  /^[\s　①-⑳0-9]*[(（][\s　]*[)）][\s　]*$/.test(text(value)) || inlineGroups(value).length > 0;

/**
 * A focus is a sentence split around the part an explanation must touch: the filled
 * blank, the target, the <u>…</u> word, or the correct answer on its own.
 * Normalizing the three parts separately keeps the span exact.
 */
function focusOf(before, span, after = '') {
  return [false, true]
    .map((reading) => {
      const head = normalize(before, { reading });
      const middle = normalize(span, { reading });
      return {
        text: head + middle + normalize(after, { reading }),
        start: head.length,
        end: head.length + middle.length,
      };
    })
    .filter((focus, index, all) => focus.end > focus.start && (index === 0 || focus.text !== all[0].text));
}

/** Other blanks and other a/b groups in a split question are not this question's answer.
 * ゐ is the plug: a letter normalization keeps, so the words either side never fuse. */
function blankOtherSites(value) {
  let out = text(value);
  for (const group of inlineGroups(out).reverse()) out = `${out.slice(0, group.start)}ゐ${out.slice(group.end)}`;
  return out.replace(BLANK, 'ゐ').replace(/【[^】]*】/g, 'ゐ');
}

function questionShape(question) {
  const prompt = text(question.prompt);
  const options = list(question.options).map(text);
  const groups = inlineGroups(prompt);
  const marked = /【([^】]*)】/.exec(prompt);
  const markedGroup =
    marked && groups.find((group) => group.start >= marked.index && group.end <= marked.index + marked[0].length);
  // Bare "a"/"b" options are spelled out in the (marked, else only) inline group.
  const spelled = (option, index) =>
    /^[a-d]$/i.test(option.trim()) ? ((markedGroup || groups[0])?.texts[index] ?? option) : option;
  const optionText = (index) => {
    const raw = spelled(options[index] ?? '', index);
    const underlined = /<u>([\s\S]*?)<\/u>/.exec(raw);
    return withoutLabel(underlined ? underlined[1] : raw);
  };

  let cores = [];
  let order = null;
  if (list(question.answerOrder).length) {
    order = question.answerOrder.map((index) => withoutLabel(spelled(options[index] ?? '', index)));
    cores = [order.join('')];
  } else if (list(question.answerIndices).length) {
    cores = question.answerIndices.map(optionText);
  } else if (text(question.answerText).trim()) {
    cores = [text(question.answerText).trim()];
  } else if (Number.isInteger(question.answerIndex) && options[question.answerIndex] !== undefined) {
    cores = [optionText(question.answerIndex)];
  }
  cores = cores.filter((core) => core.trim());
  if (!cores.length) return null;
  // ○/×: a × sentence is the wrong one, so only an authored note explains it. A ○
  // sentence is correct as printed, and its pattern may be pointed at.
  const ox = cores.every((core) => /^[×✕]$/.test(core.trim()));
  const circle = cores.every((core) => /^[○◯〇Oo]$/.test(core.trim()));

  // The answer site: a marked blank, an inline a/b group, a run of blanks, one blank.
  const body = order ? prompt.split(/\n(?=\s*1[\s.．])/)[0] : prompt;
  let site = null;
  let target = '';
  if (marked && isBlankish(marked[1])) {
    site = { start: marked.index, end: marked.index + marked[0].length };
  } else if (marked) {
    target = marked[1];
  }
  if (!site && !target && groups.length) site = groups[0];
  if (!site && !target && !circle) {
    // Order questions split into one question per slot mark the slot itself:
    // "[　]", "[ 2 ]", or "(3つ目の空欄)" beside the other blanks.
    const bracket = BRACKET_BLANK.exec(body);
    const blanks = [...body.matchAll(BLANK)];
    const nth = /(\d+)つ目の空欄/.exec(body);
    if (bracket) site = { start: bracket.index, end: bracket.index + bracket[0].length };
    else if (blanks.length) {
      const first = (nth && blanks[Number(nth[1]) - 1]) || blanks[0];
      const last = order && !nth ? blanks.at(-1) : first;
      site = { start: first.index, end: last.index + last[0].length };
    }
  }

  const underlined = /<u>([\s\S]*?)<\/u>/.exec(prompt);
  if (!target && underlined) target = underlined[1];
  // 使い方 questions print the word itself as the prompt, after any instruction.
  if (!target && !site && options.some((option) => /<u>/.test(option))) {
    const tail = prompt.split('。').at(-1).trim();
    if (tail && normalize(tail).length <= 16) target = tail;
  }

  const stages = [];
  let completed = null;
  if (site && !ox) {
    const before = blankOtherSites(body.slice(0, site.start));
    const after = blankOtherSites(body.slice(site.end));
    completed = cores.map((core) => focusOf(before, core, after)).flat();
    stages.push(completed);
  }
  if (!ox && !circle) stages.push(cores.flatMap((core) => focusOf('', core)));
  if (circle) stages.push(focusOf('', prompt.replace(/[(（][\s　]*[)）]/g, '')));
  if (target && !ox) {
    const at = prompt.indexOf(target);
    stages.push(
      at >= 0
        ? focusOf(blankOtherSites(prompt.slice(0, at)), target, blankOtherSites(prompt.slice(at + target.length)))
        : focusOf('', target),
    );
  }
  // No blank and no target (a sign to paraphrase): the quoted sign, or a prompt that
  // is only a word, is the last place a unique item may be found. A whole sentence is
  // not: the item it happens to contain need not be the one the answer reads.
  if (!site && !target && !ox && !circle && !order) {
    const quoted = [...prompt.matchAll(/「([^」]+)」/g)]
      .map((match) => match[1])
      .filter((part) => normalize(part).length >= 2);
    const parts = quoted.length ? quoted : normalize(prompt).length <= 12 ? [prompt] : [];
    // 材料をよく混ぜます。 asks for まぜます: 材料 is in it, but does not read like the answer.
    const reads = !quoted.length && /[。、？！]/.test(prompt) ? normalize(cores[0]) : '';
    if (parts.length) stages.push(parts.flatMap((part) => focusOf('', part)).map((focus) => ({ ...focus, reads })));
  }
  return {
    cores,
    target,
    ox,
    order: Boolean(order),
    multi: list(question.answerIndices).length > 1,
    stages: stages.filter((stage) => stage.length),
    completed,
  };
}

/* ---------- knowledge items ---------- */

// The same identity knowledge-items.js gives a recall card, so an explanation can
// point at the card the learner already has.
function identifier(value) {
  const source = plain(value).normalize('NFC');
  let hash = 2166136261;
  for (const ch of source) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

// "チラシ／びら", "静か(な)", "(～に)関する", "余計(に)": every printed alternative,
// with and without its parenthetical.
function variantsOf(value) {
  const out = new Set();
  for (const reading of [false, true]) {
    for (const part of furigana(value, reading).split(/\s*[／/]\s*/)) {
      if (!part.trim()) continue;
      out.add(normalize(part));
      out.add(normalize(part.replace(/[(（][^)）]*[)）]/g, '')));
      out.add(normalize(part.replace(/[(（][^)）]*[)）]/g, (match) => match.slice(1, -1))));
    }
  }
  return [...out].filter(Boolean);
}

const GODAN = {
  う: [
    'って',
    'った',
    'わない',
    'わなかった',
    'い',
    'います',
    'われる',
    'われた',
    'え',
    'える',
    'おう',
    'えば',
    'いたい',
  ],
  く: ['いて', 'いた', 'かない', 'き', 'きます', 'かれる', 'かれた', 'け', 'ける', 'こう', 'けば', 'って', 'った'],
  ぐ: ['いで', 'いだ', 'がない', 'ぎ', 'ぎます', 'がれる', 'げ', 'げる', 'ごう'],
  す: ['して', 'した', 'さない', 'さなかった', 'し', 'します', 'される', 'された', 'せ', 'せる', 'そう', 'せば'],
  つ: ['って', 'った', 'たない', 'ち', 'ちます', 'たれる', 'て', 'てる', 'とう'],
  ぬ: ['んで', 'んだ', 'なない', 'に', 'なれる', 'ね'],
  ぶ: ['んで', 'んだ', 'ばない', 'び', 'びます', 'ばれる', 'べ', 'べる', 'ぼう'],
  む: ['んで', 'んだ', 'まない', 'み', 'みます', 'まれる', 'め', 'める', 'もう', 'めば'],
  る: ['って', 'った', 'らない', 'らなかった', 'り', 'ります', 'られる', 'られた', 'れ', 'れる', 'ろう', 'れば'],
};
const ICHIDAN = [
  '',
  'て',
  'た',
  'ない',
  'なかった',
  'ます',
  'ました',
  'られる',
  'られた',
  'られ',
  'させる',
  'させ',
  'よう',
  'れば',
  'たい',
  'たく',
  'なさい',
  'ろ',
];

/**
 * The surface forms a dictionary form can appear in. Generating them (rather than
 * chopping endings off both sides) is what keeps 折って with 折る and away from 折れる,
 * and 汗をかいた with 汗をかく. Class is unknown for る, so both classes are generated;
 * the forms that do not exist simply never occur.
 */
function surfacesOf(variant) {
  const out = new Set();
  const add = (stem, endings) =>
    endings.forEach((ending) => {
      out.add(stem + ending);
      // 刺されて is 刺す as much as 刺された is, and not the 刺さる printed beside it.
      if (/.れる$/.test(ending)) out.add(`${stem}${ending.slice(0, -1)}て`);
    });
  if (variant.endsWith('する') && variant.length > 2) {
    const stem = variant.slice(0, -2);
    out.add(stem);
    add(stem, [
      'し',
      'して',
      'した',
      'しない',
      'しなかった',
      'します',
      'しました',
      'される',
      'された',
      'させ',
      'しよう',
      'すれば',
      'でき',
      'できる',
    ]);
  } else if (variant.endsWith('ない') && variant.length > 2) {
    add(variant.slice(0, -2), ['なかった', 'なく', 'なくて', 'なければ', 'ないで', 'なさ']);
  } else if (variant.endsWith('る') && variant.length >= 2) {
    add(variant.slice(0, -1), ICHIDAN);
    add(variant.slice(0, -1), GODAN['る']);
  } else if (GODAN[variant.at(-1)] && variant.length >= 2) {
    add(variant.slice(0, -1), GODAN[variant.at(-1)]);
  }
  if (variant.endsWith('い') && variant.length >= 3 && !variant.endsWith('ない')) {
    add(variant.slice(0, -1), ['く', 'くて', 'かった', 'くない', 'くなかった', 'さ', 'ければ', 'そう']);
  }
  if (variant.endsWith('だ') && variant.length >= 2)
    add(variant.slice(0, -1), ['で', 'だった', 'な', 'に', 'です', 'でした', 'だろう', 'なら']);
  if (variant.endsWith('です')) add(variant.slice(0, -2), ['でした', 'だ', 'だった']);
  if (variant.endsWith('ます')) add(variant.slice(0, -2), ['ました', 'ません', 'て', 'た']);
  out.delete(variant);
  return [...out].filter((surface) => surface.length >= 2);
}

/** One matchable item: its printed forms, their inflections, and what to show. */
function item({ id, type, title, reading = '', meaningVi = '', connection = '', forms, kind = 'word', candidates }) {
  const exact =
    candidates ||
    [...new Set(forms.flatMap(variantsOf))]
      .filter((variant) => variant.length >= 2 || KANJI.test(variant))
      .map((variant) => ({ text: variant, penalty: 0 }));
  const stems = exact.flatMap(({ text: variant, penalty }) =>
    surfacesOf(variant).map((surface) => ({ text: surface, penalty })),
  );
  return { id, type, title, reading, meaningVi: text(meaningVi).trim(), connection, kind, exact, stems };
}

const publicKnowledge = ({ id, type, title, reading, meaningVi, connection }) => ({
  id,
  type,
  title,
  reading,
  meaningVi,
  connection,
});

function glossFrom(arrays, fns, index, lessonId) {
  for (const array of arrays) if (Array.isArray(array) && text(array[index]).trim()) return text(array[index]);
  for (const fn of fns) {
    if (typeof fn !== 'function') continue;
    // Documented order first; the store's (lessonId, index) still works, because a
    // number is never a lesson id.
    const value = text(fn(index, lessonId)).trim() || text(fn(lessonId, index)).trim();
    if (value) return value;
  }
  return '';
}

function wordItems(categoryId, lessonId, content, entry, fns) {
  const items = [];
  const vi = (index) => glossFrom([entry?.vietnamese, content?.vietnamese], [fns.getVietnamese], index, lessonId);
  if (categoryId === 'kanji') {
    let wordIndex = 0;
    const cards = [
      ...list(content?.kanji).map((card, index) => ({ card, index, glossed: true })),
      ...list(content?.reviewKanji).map((card) => ({ card, index: -1, glossed: false })),
    ];
    for (const { card, index, glossed } of cards) {
      if (!card?.char) continue;
      const readings = [card.on, card.kun].map((value) => text(value).trim()).filter(Boolean);
      items.push(
        item({
          id: `${lessonId}:f:kanji:${identifier(card.char)}`,
          type: 'kanji',
          title: plain(card.char),
          reading: readings.join(' · '),
          meaningVi: glossed ? vi(index) : '',
          kind: 'card',
          // A card's readings are only worth matching when they are not one kana long.
          forms: [
            card.char,
            ...readings.flatMap((value) => value.split(/[、・,]/)).filter((part) => normalize(part).length >= 2),
          ],
        }),
      );
      for (const word of list(card.words)) {
        const at = glossed ? wordIndex++ : -1;
        if (!word?.jp) continue;
        items.push(
          item({
            id: `${lessonId}:f:word:${identifier(word.cardIdentity || `${word.jp}|${word.reading || ''}`)}`,
            type: 'kanji',
            title: plain(word.jp),
            reading: plain(word.reading),
            meaningVi:
              at >= 0
                ? glossFrom(
                    [entry?.kanjiWordVietnamese, content?.kanjiWordVietnamese],
                    [fns.getKanjiWordVietnamese],
                    at,
                    lessonId,
                  )
                : '',
            forms: [word.jp, word.reading],
          }),
        );
      }
    }
  } else if (categoryId === 'vocabulary') {
    let index = 0;
    for (const section of list(content?.sections)) {
      for (const word of list(section?.words)) {
        const at = index++;
        if (!word?.jp) continue;
        items.push(
          item({
            id: `${lessonId}:f:word:${identifier(word.cardIdentity || `${word.jp}|${word.reading || ''}`)}`,
            type: 'vocabulary',
            title: plain(word.jp),
            reading: plain(word.reading),
            meaningVi: vi(at),
            forms: [word.jp, word.reading],
          }),
        );
      }
    }
  }
  return items;
}

/* ---------- grammar patterns ---------- */

// Fragments every sentence contains; a pattern is never identified by one of these.
const GENERIC = new Set([
  'の',
  'に',
  'は',
  'が',
  'を',
  'て',
  'た',
  'い',
  'な',
  'だ',
  'で',
  'も',
  'と',
  'か',
  'へ',
  'る',
  'う',
  'さ',
  'もの',
  'こと',
  'です',
  'ます',
  'である',
  'ではない',
  'じゃない',
  'だった',
  'ている',
  'ていた',
  'ない',
  'たい',
  'よう',
  'から',
  'まで',
  'ので',
  'のに',
  'けど',
  'けれど',
  'くて',
  'なの',
  'のだ',
  'んだ',
  'する',
  'した',
  'して',
  'なる',
  'なった',
  'ある',
  'いる',
  'れる',
  'られる',
  'させる',
  'ください',
  'とき',
  'あと',
  'まえ',
  'ため',
  'ほう',
  'くらい',
  'ぐらい',
]);

// "Vたところ", "Nに限り", "A<s>い</s>げ", "Vます -かける": what is left once the slot
// the learner fills (and the form it must be in) is taken off the front.
const SLOT =
  /^(?:ければ|なら|たら|ても|ている|ていた|である|られる|れる|です|ます|よう|[vannap]|na|普|形|る|た|て|い|な|だ|ば|の)+/;

function grammarCandidates(pattern) {
  const found = new Map();
  const keep = (value, penalty) => {
    const candidate = text(value).replace(/[a-z]/g, '');
    if (!candidate || candidate.length > 14 || GENERIC.has(candidate)) return;
    if (candidate.length === 1 && (penalty || (KANA.test(candidate) && candidate !== 'げ'))) return;
    if (!found.has(candidate) || found.get(candidate) > penalty) found.set(candidate, penalty);
  };
  const segments = (value) =>
    text(value)
      .replace(/〈[^〉]*〉|<[^>]*>|\([^)]*[=＝][^)]*\)|（[^）]*[=＝][^）]*）/g, ' ')
      .split(/[\n／/+＋\-－。、・…]+|\s{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);

  for (const reading of [false, true]) {
    // The connection lines name the suffix itself, until the notes and examples start.
    let notes = false;
    for (const line of text(pattern.connection).split('\n')) {
      if (/^\s*(?:◆|\[れい\]|!|！|\*)/.test(line)) {
        notes = true;
        continue;
      }
      if (notes || /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(line) || /使う|表す|換える|あげる/.test(plain(line))) continue;
      for (const segment of segments(furigana(line, reading))) {
        const normalized = normalize(segment.replace(/[(（][^)）]*[)）]/g, (match) => match.slice(1, -1)));
        keep(normalized.replace(SLOT, ''), 0);
        keep(normalize(segment.replace(/[(（][^)）]*[)）]/g, '')).replace(SLOT, ''), 0);
      }
    }
    // The form is often the pattern ("Nを問わず", "a。しかも b。") and often an example
    // of it ("仕事どころではない"), whose tails still name the suffix — at a penalty,
    // so a suffix the book spells out always beats a tail that merely ends the same way.
    for (const segment of segments(furigana(pattern.form, reading))) {
      const whole = normalize(segment.replace(/[(（][^)）]*[)）]/g, (match) => match.slice(1, -1))).replace(
        /[a-z]/g,
        '',
      );
      keep(whole.replace(SLOT, ''), 0);
      keep(whole, 2);
      for (let at = 1; at <= whole.length - 2; at += 1) keep(whole.slice(at), 12);
    }
  }
  return [...found].map(([candidate, penalty]) => ({ text: candidate, penalty }));
}

function grammarItems(lessonId, content, entry, fns) {
  return list(content?.patterns)
    .map((pattern, index) => {
      if (!pattern?.form) return null;
      const connection = text(pattern.connection)
        .split('\n')
        .filter((line) => line.trim() && !/^\s*(?:◆|\[れい\]|!|！)/.test(line))
        .map((line) => plain(line))
        .filter(Boolean)
        .join(' ／ ')
        .slice(0, 140);
      const reading = furigana(pattern.form, true).trim();
      return item({
        id: `${lessonId}:f:grammar:${identifier(pattern.form)}`,
        type: 'grammar',
        title: plain(pattern.form),
        reading: reading === plain(pattern.form) ? '' : reading,
        meaningVi: glossFrom([entry?.vietnamese, content?.vietnamese], [fns.getVietnamese], index, lessonId),
        connection,
        kind: 'grammar',
        candidates: grammarCandidates(pattern),
      });
    })
    .filter(Boolean);
}

/**
 * The same item taught twice is one item. When the two printings gloss it differently
 * the item is still shown, without a gloss: picking a sense would be a guess.
 */
function merged(items) {
  const byKey = new Map();
  for (const entry of items) {
    const key = `${entry.type}|${entry.kind === 'grammar' ? entry.id : `${entry.title}|${entry.reading}`}`;
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, entry);
      continue;
    }
    if (seen.meaningVi && entry.meaningVi && seen.meaningVi !== entry.meaningVi) seen.meaningVi = '';
    else seen.meaningVi = seen.meaningVi || entry.meaningVi;
  }
  return [...byKey.values()];
}

/* ---------- matching ---------- */

/** Is a kana form at `at` the answer's own beginning (or right after its お/ご)? きゅう inside とっきゅう is not 旧. */
const opensAnswer = (answer, at) => at <= 0 || (at === 1 && /^[おご]/.test(answer));

function bestMatch(entry, focuses, { grammar = false } = {}) {
  let best = null;
  for (const focus of focuses) {
    if (focus.reads && !entry.exact.some(({ text: form }) => KANA.test(form) && focus.reads.startsWith(form))) continue;
    const span = focus.text.slice(focus.start, focus.end);
    for (const [forms, tier] of [
      [entry.exact, 'exact'],
      [entry.stems, 'stem'],
    ]) {
      for (const { text: form, penalty } of forms) {
        if (!form || form.length > focus.text.length) continue;
        for (let at = focus.text.indexOf(form); at >= 0; at = focus.text.indexOf(form, at + 1)) {
          const end = at + form.length;
          if (end <= focus.start || at >= focus.end) continue; // must touch the answer
          if (!grammar) {
            // One kanji, or a reading of a kana or two, only counts when it is the
            // answer itself: けん inside たんけん is not 軒, 的 inside 的確な is not 〜的.
            if (form.length === 1 && form !== span) continue;
            if (KANA.test(form) && form.length <= 2 && !(tier === 'exact' ? form === span : at === focus.start))
              continue;
            // 対し inside 反対している and 舞い inside 暑中見舞い are not 対する or 舞う.
            if (KANJI.test(form[0]) && /[ぁ-ん]/.test(form) && KANJI.test(focus.text[at - 1] || '')) continue;
            // いけれ across 悪い|けれど is two words, not いける.
            if (KANA.test(form) && end > focus.end && at > focus.start) continue;
            if (KANA.test(form) && !opensAnswer(span, at - focus.start)) continue;
          }
          const score =
            form.length * 10 -
            penalty +
            (tier === 'exact' ? 3 : 0) +
            (form === span ? 2 : 0) +
            (entry.kind === 'card' ? 0 : 1);
          if (!best || score > best.score) best = { entry, tier, score, form };
        }
      }
    }
  }
  return best;
}

/** The unique best item of a stage, or the tied items that make it unusable. */
function matchStage(items, focuses, options) {
  const matches = items
    .map((entry) => bestMatch(entry, focuses, options))
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
  if (!matches.length) return { matches };
  const top = matches.filter((match) => match.score === matches[0].score);
  return { matches, unique: top.length === 1 ? top[0] : null, tied: top };
}

// A head word of a phrase item (ながめ for ながめがいい), a phrase the answer sits
// inside, a pattern printed in the sentence: worth pointing at, not worth claiming.
function weakCandidates(items, shape) {
  const cores = [
    ...new Set(
      [...shape.cores, shape.target]
        .filter(Boolean)
        .flatMap((core) => [normalize(core), normalize(core, { reading: true })]),
    ),
  ].filter((core) => core.length >= 2);
  const found = [];
  for (const entry of items) {
    let closest = Infinity;
    for (const { text: form } of [...entry.exact, ...entry.stems]) {
      if (form.length < 2) continue;
      for (const core of cores) {
        // けん is not inside たんけん and ける is not every verb that can end in it:
        // a short kana answer only points at a form it begins or ends.
        const inside =
          form.includes(core) &&
          (KANJI.test(core) ||
            core.length >= 4 ||
            (core.length === 3 && (form.startsWith(core) || form.endsWith(core))));
        const around = KANA.test(form) ? form.length >= 3 && core.includes(form) && opensAnswer(core, core.indexOf(form))
          : core.includes(form) && (form.length >= 3 || KANJI.test(form));
        if (inside || around) closest = Math.min(closest, Math.abs(form.length - core.length));
      }
    }
    if (closest < Infinity) found.push({ entry, closest });
  }
  return found.sort((a, b) => a.closest - b.closest).map(({ entry }) => entry);
}

function locatorOf(entries) {
  const titles = [...new Set(entries.map((entry) => entry.title).filter(Boolean))].slice(0, 4);
  if (!titles.length) return null;
  return {
    source: 'locator',
    tier: 'locator',
    evidence: { text: titles.join(' ／ '), highlight: '', lang: 'ja', kind: 'locator' },
  };
}

function explainKnowledge(items, shape, grammar) {
  if (!items.length || shape.ox) return null;
  const tied = [];
  for (const focuses of shape.stages) {
    const { unique, tied: stageTied } = matchStage(items, focuses, { grammar });
    if (unique) return { source: 'derived', tier: unique.tier, knowledge: publicKnowledge(unique.entry) };
    if (stageTied) tied.push(...stageTied.map((match) => match.entry));
  }
  // Grammar alone may sit beside the blank instead of in it ("忘れ（　）っぽくなった"
  // tests っぽい, "考えさせられる（　）ものがある" tests ものがある): the pattern
  // touching the blank, other sites blanked, still has to be unique.
  if (grammar && shape.completed) {
    const near = shape.completed.map((focus) => ({
      ...focus,
      start: Math.max(0, focus.start - 2),
      end: Math.min(focus.text.length, focus.end + 2),
    }));
    const { unique, tied: stageTied } = matchStage(items, near, { grammar });
    if (unique) return { source: 'derived', tier: unique.tier, knowledge: publicKnowledge(unique.entry) };
    if (stageTied) tied.push(...stageTied.map((match) => match.entry));
  }
  return locatorOf(tied.length ? tied : weakCandidates(items, shape));
}

/* ---------- reading and listening evidence ---------- */

const DEMONSTRATIVE =
  /^(これ|それ|あれ|ここ|そこ|あそこ|この|その|あの|こう|そう|ああ|こちら|そちら|あちら|こんな|そんな|あんな|これら|それら|あれら|かれ|かのじょ|彼|彼女|自分|私|僕|あなた|こと|もの|ところ|ため|よう|はず|わけ|つもり)$/;
const NUMBER_UNIT =
  /[0-9]+年[0-9]+月[0-9]+日|[0-9]+月[0-9]+日|[0-9]+時[0-9]+分|[0-9]+分の[0-9]+|[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:万円|千円|円|時間|週間|か月|ヶ月|ケ月|年|月|日|時|分|秒|人|名|回|階|本|枚|匹|個|歳|才|割|点|番|号|台|冊|度|倍|％|%|キロ|メートル|グラム|リットル|つ|軒|頭|羽|足|着|杯|泊|限|位|社|校|匹)/g;

function linesOf(sources) {
  return sources
    .flatMap((source) => text(source).split('\n'))
    .map((line) => plain(line))
    .filter(Boolean)
    .flatMap((line) =>
      line.length <= 240
        ? [line]
        : line
            .split(/(?<=[。！？!?])/)
            .map((part) => part.trim())
            .filter(Boolean),
    )
    .filter((line) => line.length <= 240);
}

function anchorIn(lines, needle) {
  const wanted = normalize(needle, { digits: 'keep' });
  if (wanted.length < 2) return null;
  const hits = lines
    .map((line) => ({ line, mapped: normalizeMapped(line) }))
    .map(({ line, mapped }) => ({ line, mapped, at: mapped.text.indexOf(wanted) }))
    .filter(({ at }) => at >= 0);
  if (hits.length !== 1) return null;
  const { line, mapped, at } = hits[0];
  const highlight = line.slice(mapped.map[at], (mapped.map[at + wanted.length - 1] ?? line.length - 1) + 1);
  return { text: line, highlight, lang: 'ja', kind: 'anchor' };
}

function longestShared(a, b) {
  let best = '';
  for (let start = 0; start < a.length; start += 1) {
    for (let end = start + best.length + 1; end <= a.length; end += 1) {
      if (!b.includes(a.slice(start, end))) break;
      best = a.slice(start, end);
    }
  }
  return best;
}

/**
 * An anchor is a line the question itself points at: the 《…》 it quotes, the figure
 * the correct answer names, or eight characters the answer copies word for word —
 * and only when exactly one line qualifies.
 */
function evidenceOf(sources, question, shape) {
  const lines = linesOf(sources);
  if (!lines.length) return null;
  // Several correct statements have several lines between them; none is "the" evidence.
  if (!shape.multi) {
    for (const match of text(question.prompt).matchAll(/《([^》]+)》/g)) {
      const term = plain(match[1]).replace(/^[①-⑳]\s*/, '');
      if (DEMONSTRATIVE.test(normalize(term, { digits: 'keep' })) || normalize(term).length < 2) continue;
      const anchor = anchorIn(lines, term);
      if (anchor) return { source: 'derived', tier: 'anchor', evidence: anchor };
    }
    for (const core of shape.cores) {
      for (const figure of plain(core).matchAll(NUMBER_UNIT)) {
        const anchor = anchorIn(lines, figure[0]);
        if (anchor) return { source: 'derived', tier: 'anchor', evidence: anchor };
      }
    }
    for (const core of shape.cores) {
      const wanted = normalize(withoutLabel(core), { digits: 'keep' });
      if (wanted.length < 8) continue;
      const shared = lines
        .map((line) => ({ line, part: longestShared(wanted, normalizeMapped(line).text) }))
        .filter(({ part }) => part.length >= 8);
      if (shared.length !== 1) continue;
      const anchor = anchorIn([shared[0].line], shared[0].part);
      if (anchor) return { source: 'derived', tier: 'anchor', evidence: anchor };
    }
  }
  // Locator: the passage or transcript this question belongs to, windowed around the
  // line closest to the question when it is long. No highlight, no claim of proof.
  const whole = sources
    .map((source) =>
      text(source)
        .split('\n')
        .map((line) => plain(line))
        .filter(Boolean)
        .join('\n'),
    )
    .filter(Boolean)
    .join('\n');
  if (!whole) return null;
  let window = whole;
  if (whole.length > 1200) {
    const probe = normalize(`${question.prompt}${shape.cores.join('')}`, { digits: 'keep' });
    const closest = lines
      .map((line) => ({ line, score: longestShared(normalizeMapped(line).text.slice(0, 120), probe).length }))
      .sort((a, b) => b.score - a.score)[0];
    const at = Math.max(0, whole.indexOf(closest?.line || ''));
    const start = Math.max(0, Math.min(at - 300, whole.length - 1200));
    window = whole.slice(start, start + 1200);
  }
  return {
    source: 'locator',
    tier: 'locator',
    evidence: { text: window, highlight: '', lang: 'ja', kind: 'locator' },
  };
}

function blockFor(categoryId, lessonId, content, question, questionIndex, block) {
  if (block) return block;
  if (!content || !lessonId) return null;
  const blocks = categoryId === 'reading' ? readingBlocks(lessonId, content) : listeningBlocks(lessonId, content);
  return (
    blocks.find((entry) =>
      list(entry.questions).some((candidate) =>
        Number.isInteger(questionIndex)
          ? candidate._originalIndex === questionIndex
          : candidate.prompt === question.prompt,
      ),
    ) || null
  );
}

function explainEvidence(categoryId, lessonId, content, question, questionIndex, block, shape) {
  const found = blockFor(categoryId, lessonId, content, question, questionIndex, block);
  if (categoryId === 'listening') {
    const transcript = list(found?.transcript).filter(Boolean);
    // A booklet page number is not a transcript, and no transcript is no explanation.
    if (!transcript.length) return null;
    return evidenceOf([transcript.join('\n')], question, shape);
  }
  const laid = list(found?.questions).find((candidate) =>
    Number.isInteger(questionIndex)
      ? candidate._originalIndex === questionIndex
      : candidate.prompt === question.prompt,
  );
  const passages = list(found?.passages)
    .map((passage) => [passage?.title, passage?.text].filter(Boolean).join('\n'))
    .filter(Boolean);
  const conversation = [...list(laid?.conversation), ...list(laid?.leftPage), ...list(found?.conversation)];
  const sources = passages.length ? passages : conversation.length ? [conversation.join('\n')] : [];
  if (!sources.length) return null;
  return evidenceOf(sources, question, shape);
}

/* ---------- entry point ---------- */

const CATEGORY_OF = { k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' };
const cache = new WeakMap();

/** The matchable items of a lesson (its week, on day 7), cached on the content object. */
export function buildExplanationIndex({
  categoryId,
  lessonId,
  content,
  weekContents,
  getVietnamese,
  getKanjiWordVietnamese,
} = {}) {
  const category = categoryId === 'vocab' ? 'vocabulary' : categoryId || CATEGORY_OF[text(lessonId)[0]];
  if (!content || !['kanji', 'vocabulary', 'grammar'].includes(category)) return [];
  const day7 = /d7$/.test(text(lessonId));
  const week = day7 ? list(weekContents).filter((entry) => entry?.content && entry.lessonId !== lessonId) : [];
  // Gloss closures are not part of the key: callers build a fresh one per question,
  // and a category's glosses land with its body. An index built before they did
  // (not one gloss in it) is rebuilt instead of being kept.
  const key = [category, lessonId, week.map((entry) => entry.lessonId).join(',')].join('|');
  let byKey = cache.get(content);
  if (!byKey) cache.set(content, (byKey = new Map()));
  const cached = byKey.get(key);
  if (cached && (!cached.length || cached.some((entry) => entry.meaningVi))) return cached;
  const fns = { getVietnamese, getKanjiWordVietnamese };
  const build = (id, lesson, entry) =>
    category === 'grammar' ? grammarItems(id, lesson, entry, fns) : wordItems(category, id, lesson, entry, fns);
  const items = merged([
    ...build(lessonId, content, null),
    ...week.flatMap((entry) => build(entry.lessonId, entry.content, entry)),
  ]);
  byKey.set(key, items);
  return items;
}

export function explainBookQuestion(input = {}) {
  const { lessonId, questionIndex, content, weekContents, getVietnamese, getKanjiWordVietnamese, block } = input;
  const categoryId = input.categoryId === 'vocab' ? 'vocabulary' : input.categoryId || CATEGORY_OF[text(lessonId)[0]];
  const question =
    input.question ||
    (Number.isInteger(questionIndex)
      ? list(content?.practice)[questionIndex] || list(content?.questions)[questionIndex]
      : null);
  if (!question || !categoryId || question.answerSource === 'unverified') return null;
  const authored = text(question.explanation).trim() || text(input.authoredExplanation).trim();
  const shape = questionShape(question);
  if (categoryId === 'reading' || categoryId === 'listening') {
    const found = shape ? explainEvidence(categoryId, lessonId, content, question, questionIndex, block, shape) : null;
    // v70: authored reasoning first, the passage/transcript evidence stays below it.
    if (authored) return { source: 'authored', tier: 'authored', explanation: authored, ...(found?.evidence ? { evidence: found.evidence } : {}) };
    return found;
  }
  if (authored) return { source: 'authored', tier: 'authored', explanation: authored };
  if (!shape) return null;
  const items = buildExplanationIndex({
    categoryId,
    lessonId,
    content,
    weekContents,
    getVietnamese,
    getKanjiWordVietnamese,
  });
  return explainKnowledge(items, shape, categoryId === 'grammar');
}
