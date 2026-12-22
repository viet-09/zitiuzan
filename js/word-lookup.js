// js/word-lookup.js — v87: a word tapped in a Japanese line of a lesson (a reading passage, an
// example sentence, a listening transcript) and what the book itself says about it: its
// dictionary form, reading and meaning, and the âm Hán Việt of its kanji. No AI is asked.
//
// The words of a line are its furigana groups. A group is only the kanji ({入|い}れた), so the
// entry is the book word whose printed and read forms both go on in the line from there, up to
// the ending that conjugation changes (入れる).

import { toHiragana } from './search-index.js';
import { formatHanViet } from './kanji-hanviet.js';
import { minedMessage, minedStore } from './mined-store.js';
import { escapeHtml } from './html.js';

const GROUPS = /\{([^{}|]+)\|([^{}|]+)\}/gu;
const HAN = /\p{Script=Han}/u;
/** The kana a verb or adjective ending can turn into. */
const ENDINGS = Object.freeze({
  う: 'わいえおっ', く: 'かきけこいっ', ぐ: 'がぎげごい', す: 'さしせそ', つ: 'たちてとっ', ぬ: 'なにねのん',
  ぶ: 'ばびべぼん', む: 'まみめもん', る: 'らりれろっ', い: 'くかけさそ',
});
/** る drops altogether after these sounds (入れる → 入れた, 見る → 見た). */
const ICHIDAN = /[いきぎしじちにひびみりえけげせぜてでねへべめれ]$/;
/** How many groups back a compound may start (取り扱い tapped on 扱). */
const LOOK_BACK = 2;
/** A verb of one kanji, and the kana that join the verb before it to it: 繰り|返す is not 返す. */
const SHORT_VERB = /^\p{Script=Han}\p{Script=Hiragana}*[うくぐすつぬぶむる]$/u;
const JOINTS = 'いきぎちりみびけげれえ';

const fold = (text) => toHiragana(String(text ?? '').normalize('NFKC'));

// --- the words of a line ---

/** A line without underlines, as printed and as read, and where each of its words starts in both. */
export function lineWords(markup) {
  const text = String(markup ?? '').replace(/[《》]|<\/?[us]>/g, '');
  const line = { text, printed: '', read: '', words: [] };
  let last = 0;
  const pass = (value) => { line.printed += fold(value); line.read += fold(value); };
  for (const { 0: whole, 1: surface, 2: furigana, index: from } of text.matchAll(GROUPS)) {
    pass(text.slice(last, from));
    const reading = furigana.replace(/\s+/g, '');
    const word = { surface, reading, from, at: line.printed.length, readAt: line.read.length };
    line.printed += fold(surface);
    line.read += fold(reading);
    line.words.push({ ...word, end: line.printed.length });
    last = from + whole.length;
  }
  pass(text.slice(last));
  return line;
}

/** The sentence of a line (often a whole paragraph) around its word at `position`, with its furigana. */
export function sentenceAt(markup, position) {
  const { text, words } = lineWords(markup);
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if ('「『（'.includes(text[i])) depth += 1;
    else if ('」』）'.includes(text[i])) depth = Math.max(0, depth - 1);
    else if (!depth && '。！？'.includes(text[i])) {
      if (i > words[position].from) return text.slice(start, i + 1).trim();
      start = i + 1;
    }
  }
  return text.slice(start).trim();
}

// --- its entry in the book ---

/** How much of `text` the dictionary form covers from its start; 0 when it is another word. */
function covered(text, form) {
  if (text.startsWith(form)) return form.length;
  const stem = form.slice(0, -1);
  const last = form.at(-1);
  if (!stem || !text.startsWith(stem)) return 0;
  const [next, after] = text.slice(stem.length);
  // 刺される comes from 刺す, not 刺さる: after an あ sound れ makes a passive, except in れば.
  if (last === 'る' && next === 'れ' && after !== 'ば' && /[わかがさただなばまら]$/.test(stem)) return 0;
  if (next && ENDINGS[last]?.includes(next)) return stem.length + 1;
  return last === 'る' && ICHIDAN.test(stem) ? stem.length : 0;
}

/** The book's words by their first character; one with する also without it. Built once per index. */
const tables = new WeakMap();
function tableOf(words) {
  if (tables.has(words)) return tables.get(words);
  const table = new Map();
  const add = (form, read, word) => {
    if (!table.has(form[0])) table.set(form[0], []);
    table.get(form[0]).push({ form, read, word });
  };
  for (const word of words) {
    const [form, read] = [fold(word.jp), fold(word.reading)];
    add(form, read, word);
    if (/..する$/.test(form) && read.endsWith('する')) add(form.slice(0, -2), read.slice(0, -2), word);
  }
  tables.set(words, table);
  return table;
}

/**
 * The longest entry among the book's `words` that covers the word at `position` of a line, or
 * null. One half of a compound verb the book does not list is no entry: it means something else.
 */
export function findEntry(words, line, position) {
  const { end } = line.words[position];
  let best = { word: null, length: 0 };
  for (let i = Math.max(0, position - LOOK_BACK); i <= position; i += 1) {
    const start = line.words[i];
    const [printed, read] = [line.printed.slice(start.at), line.read.slice(start.readAt)];
    const joined = line.words[i - 1]?.end === start.at - 1 && JOINTS.includes(line.printed[start.at - 1]);
    for (const { form, read: reading, word } of tableOf(words).get(printed[0]) || []) {
      const length = covered(printed, form);
      if (length <= best.length || start.at + length < end || !covered(read, reading)) continue;
      const runsOn = !printed.startsWith(form) && HAN.test(printed[length] || '');
      if (runsOn || (joined && SHORT_VERB.test(form))) continue;
      best = { word, length };
    }
  }
  return best.word;
}

const loadBook = () => import('./kanji-data.js').then((module) => module.loadKanjiIndex({ vocabulary: true }));

/** What the book says about the word at `position`: { entry, kanji, missing } (missing: its data did not all load). */
async function lookUp(markup, position) {
  const line = lineWords(markup);
  const { index, kanji, vocabulary } = await loadBook();
  const entry = findEntry(index.words, line, position);
  const chars = new Set((entry?.jp || line.words[position].surface).match(/\p{Script=Han}/gu));
  return { entry, kanji: [...chars].map((char) => index.kanji.get(char)).filter(Boolean), missing: kanji !== 'loaded' || vocabulary !== 'loaded' };
}

/** The book's entries for the words of a line, each once, as they come. */
export async function entriesIn(markup) {
  const line = lineWords(markup);
  const { index } = await loadBook();
  return [...new Set(line.words.map((_, position) => findEntry(index.words, line, position)))].filter(Boolean);
}

export const entryMeaning = (entry) => entry.meaning || entry.meaningEn;

// --- the popover ---

/** `book` is null while the book's data loads. */
function bookMarkup(book) {
  if (!book) return '<p class="lp-pop__meaning">Đang tra trong sách…</p>';
  const { entry, kanji, missing } = book;
  const unknown = missing ? 'Chưa tải được dữ liệu sách. Kiểm tra mạng rồi chạm lại từ này.' : 'Sách không có mục riêng cho từ này.';
  const chars = kanji.filter((item) => item.hanviet || (!entry && item.meaning)).map(({ char, hanviet, meaning }) => (
    `<span lang="ja">${escapeHtml(char)}</span> ${escapeHtml([formatHanViet(hanviet), !entry && meaning && `(${meaning})`].filter(Boolean).join(' '))}`));
  return `
    <p class="lp-pop__meaning">${escapeHtml(entry ? entryMeaning(entry) : unknown)}</p>
    ${chars.length ? `<p class="lp-pop__hanviet">Hán Việt: ${chars.join(' · ')}</p>` : ''}`;
}

/**
 * The word popover's markup. `book` (what lookUp gives, null while it loads) shows the entry's
 * dictionary form instead of the word as printed. `explain` adds the lesson page's AI buttons:
 * they carry the page's own data-actions, so js/lesson.js answers them.
 */
export function popoverMarkup({ word, reading, sentence = '', explain = false, id = 'lp-pop', book }) {
  const entry = book?.entry;
  const [jp, read] = entry ? [entry.jp, entry.reading] : [word, reading];
  const shown = read && read !== toHiragana(jp) ? read : '';
  const data = `data-word="${escapeHtml(jp)}" data-reading="${escapeHtml(shown)}"`;
  return `
    <div class="lp-pop" role="dialog" aria-labelledby="${id}-word" id="${id}" data-lp-pop>
      <div class="lp-pop__head">
        <p class="lp-pop__word" id="${id}-word" lang="ja">${escapeHtml(jp)}</p>
        ${shown ? `<p class="lp-pop__reading" lang="ja">${escapeHtml(shown)}</p>` : ''}
        <button type="button" class="lp-pop__close" data-lp-pop-close aria-label="Đóng"><span aria-hidden="true">×</span></button>
      </div>
      ${book === undefined ? '' : `<div role="status">${bookMarkup(book)}</div>`}
      <div class="lp-pop__actions">
        <button type="button" class="study-btn" data-lp-lookup="${escapeHtml(jp)}">Tra trong sách</button>
        <button type="button" class="study-btn" data-lp-mine-word ${data} data-meaning="${escapeHtml(entry ? entryMeaning(entry) : '')}">Lưu từ này</button>
        ${explain ? `<button type="button" class="study-btn" data-action="explain-word" ${data} data-context="${escapeHtml(sentence)}">Giải thích (AI)</button>
        <button type="button" class="study-btn" data-action="explain-sentence" data-jp="${escapeHtml(sentence)}">Dịch câu này (AI)</button>` : ''}
      </div>
    </div>`;
}

/** The popover as an element; what the book says is filled in when its data is there. */
export function wordPopover({ markup, position, ...options }) {
  const host = document.createElement('div');
  const draw = (book) => {
    host.innerHTML = popoverMarkup({ ...options, book });
    return host.firstElementChild;
  };
  const hasFurigana = position >= 0; // a katakana word of a transcript has no entry to look for
  const element = draw(hasFurigana ? null : undefined);
  const fill = (book) => {
    const focused = element.contains(document.activeElement);
    element.replaceChildren(...draw(book).childNodes);
    if (!focused) return;
    element.querySelector('[data-lp-lookup]').focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  };
  if (hasFurigana) void lookUp(markup, position).then(fill, () => fill({ entry: null, kanji: [], missing: true }));
  return element;
}

/** Room the popover needs over a word, with the lesson's sticky bar (px). */
const ROOM_ABOVE = 350;

/**
 * The popover of a word of a line of the lesson page: over the word, so the text still to read
 * stays in view. close() says whether it was still open; the page calls it on the next tap
 * outside the popover (js/lesson.js).
 */
export function openWordPanel(ruby, { lessonId, categoryId }) {
  const line = ruby.closest('.jp-text');
  const page = ruby.closest('.lesson-page');
  const markup = line.dataset.jp;
  const position = [...line.querySelectorAll('ruby')].indexOf(ruby);
  const { surface, reading } = lineWords(markup).words[position];
  const sentence = sentenceAt(markup, position);
  const element = wordPopover({ markup, position, word: surface, reading, sentence, explain: true, id: 'lesson-word' });
  // The text can still move under an open panel: its web font arrives late, the phone is turned.
  const follow = new ResizeObserver(() => place());
  const close = ({ restore = false } = {}) => {
    if (!element.isConnected) return false;
    follow.disconnect();
    element.remove();
    ruby.classList.remove('is-looked-up');
    if (restore) line.focus({ preventScroll: true });
    return true;
  };
  element.classList.add('lp-pop--over');
  element.addEventListener('keydown', (event) => { if (event.key === 'Escape') close({ restore: true }); });
  element.addEventListener('click', ({ target }) => {
    if (target.closest('[data-lp-pop-close]')) close({ restore: true });
    const search = target.closest('[data-lp-lookup]');
    if (search) void import('./learning-features.js').then((module) => module.openQuickSearch({ trigger: search, query: search.dataset.lpLookup }));
    const mine = target.closest('[data-lp-mine-word]');
    if (mine) {
      const { word, reading: read, meaning } = mine.dataset;
      const { status } = minedStore.add({ kind: 'word', text: sentence, word, reading: read, meaning, lessonId, categoryId });
      mine.textContent = status === 'added' || status === 'duplicate' ? 'Đã lưu ✓' : minedMessage(status);
    }
  });
  ruby.classList.add('is-looked-up');
  page.append(element);
  const above = ruby.getBoundingClientRect().top > ROOM_ABOVE;
  element.classList.toggle('is-above', above);
  const place = () => {
    const [at, box] = [ruby.getBoundingClientRect(), page.getBoundingClientRect()];
    element.style.top = `${(above ? at.top - 16 : at.bottom + 6) - box.top}px`;
    element.style.left = `${Math.max(0, Math.min(at.left - box.left, box.width - element.offsetWidth))}px`;
  };
  place();
  follow.observe(page);
  element.querySelector('[data-lp-lookup]').focus({ preventScroll: true });
  element.scrollIntoView({ block: 'nearest' });
  return { ruby, close };
}
