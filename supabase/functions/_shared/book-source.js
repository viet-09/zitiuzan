// supabase/functions/_shared/book-source.js
// The book, read by the server for the AI tutor (gemini-proxy).
//
// v58: the tutor's prompt is built here, on the server, from ids the browser
// sends (a lesson id, a question key). The book content behind those ids comes
// from the deployed site's own static data (/data/book/*.json) — the same files
// the app reads — so a request can name a lesson but can never choose what the
// server says that lesson contains.
//
// Where the data lives: TUTOR_BOOK_BASE_URL, else LESSON_CORPUS_BASE_URL (the
// lesson-review-quiz setting), else the production site. Each file is fetched
// at most once per isolate per BOOK_CACHE_MS; a failed fetch is remembered
// briefly so an outage costs one timeout, not one per request. When the book
// cannot be read the tutor still answers, from the learner's question alone.
//
// Plain JavaScript so Deno bundles it and Node tests import the very same file
// (tests/tutor-modes.test.mjs runs the digests against the real book data).

import { PRODUCTION_ORIGIN } from './http.js';

export const BOOK_CACHE_MS = 6 * 60 * 60_000;
const BOOK_FAILURE_CACHE_MS = 60_000;
const BOOK_FETCH_TIMEOUT_MS = 6_000;

/** Upper bound of a lesson digest in the prompt, in characters. */
export const LESSON_DIGEST_MAX_CHARS = 5_000;

export const LESSON_ID = /^[kvgrl][1-9]\d?d[1-9]\d?$/;
const CATEGORY_BY_PREFIX = Object.freeze({ k: 'kanji', v: 'vocabulary', g: 'grammar', r: 'reading', l: 'listening' });
/** Vietnamese glosses the digest uses, by category (data/book/<category>.vietnamese.json). */
const GLOSS_FILE = Object.freeze({ grammar: 'grammar.vietnamese.json', kanji: 'kanji.vietnamese.json' });

/** The base URL the book is read from, for this function's environment. */
export function bookBaseUrl(env = /** @type {any} */ (globalThis).Deno?.env) {
  const pick = (name) => String(env?.get?.(name) ?? '').trim();
  const raw = pick('TUTOR_BOOK_BASE_URL') || pick('LESSON_CORPUS_BASE_URL') || PRODUCTION_ORIGIN;
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?(\/[\w./-]*)?$/i.test(raw) ? raw.replace(/\/+$/, '') : PRODUCTION_ORIGIN;
}

const fileCache = new Map();

/** Test hook: forget every cached file. */
export function clearBookCache() {
  fileCache.clear();
}

async function fetchJson(url, now) {
  const hit = fileCache.get(url);
  if (hit && now - hit.at < (hit.value ? BOOK_CACHE_MS : BOOK_FAILURE_CACHE_MS)) return hit.value;
  let value = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(BOOK_FETCH_TIMEOUT_MS) });
    if (res.ok) value = await res.json();
  } catch {
    value = null;
  }
  fileCache.set(url, { at: now, value: value && typeof value === 'object' ? value : null });
  return fileCache.get(url).value;
}

/**
 * One lesson of the book, with the Vietnamese glosses that go with it.
 * @returns {Promise<{ lessonId: string, category: string, lesson: object, gloss: unknown[] } | null>}
 */
export async function loadLesson(lessonId, { base = bookBaseUrl(), now = Date.now() } = {}) {
  if (!LESSON_ID.test(String(lessonId || ''))) return null;
  const category = CATEGORY_BY_PREFIX[lessonId[0]];
  // Both files at once: an outage then costs one timeout, not two in a row.
  const [book, glosses] = await Promise.all([
    fetchJson(`${base}/data/book/${category}.json`, now),
    GLOSS_FILE[category] ? fetchJson(`${base}/data/book/${GLOSS_FILE[category]}`, now) : null,
  ]);
  const lesson = book?.[lessonId];
  if (!lesson || typeof lesson !== 'object') return null;
  const gloss = Array.isArray(glosses?.[lessonId]) ? glosses[lessonId] : [];
  return { lessonId, category, lesson, gloss };
}

const str = (value, max) => String(value ?? '').replace(/<\/?s>/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const firstLine = (value, max) => str(String(value ?? '').split('\n')[0], max);

function capLines(lines, max = LESSON_DIGEST_MAX_CHARS) {
  const kept = [];
  let size = 0;
  for (const line of lines) {
    if (!line) continue;
    if (size + line.length + 1 > max) break;
    kept.push(line);
    size += line.length + 1;
  }
  return kept.join('\n');
}

/**
 * A bounded digest of one lesson: what the tutor needs to keep its questions
 * and examples inside the lesson (patterns, words, kanji, the questions).
 * @param {{ category: string, lesson: any, gloss?: unknown[] }} entry
 * @returns {string}
 */
export function lessonDigest(entry) {
  if (!entry?.lesson) return '';
  const { category, lesson, gloss = [] } = entry;
  const lines = [`Bài: ${str(lesson.title, 120)}${lesson.titleEn ? ` (${str(lesson.titleEn, 120)})` : ''}`];
  if (category === 'grammar') {
    (lesson.patterns || []).forEach((pattern, index) => {
      const example = pattern?.examples?.[0]?.jp;
      lines.push(`- Mẫu ${str(pattern?.form, 60)}: ${str(gloss[index] || pattern?.meaningEn, 200)}${pattern?.connection ? ` | Nối: ${str(pattern.connection, 120)}` : ''}${example ? ` | Ví dụ: ${str(example, 160)}` : ''}`);
    });
  } else if (category === 'vocabulary') {
    for (const section of lesson.sections || []) {
      lines.push(`- ${str(section?.heading, 80)}: ${(section?.words || []).slice(0, 30).map((word) => `${str(word?.jp, 30)}（${str(word?.reading, 30)}）${word?.en ? ` ${str(word.en, 40)}` : ''}`).join('; ')}`);
    }
  } else if (category === 'kanji') {
    (lesson.kanji || []).forEach((card, index) => {
      const words = (card?.words || []).slice(0, 3).map((word) => `${str(word?.jp, 20)}（${str(word?.reading, 20)}）`).join(', ');
      lines.push(`- ${str(card?.char, 4)} On: ${str(card?.on, 30) || '—'} Kun: ${str(card?.kun, 30) || '—'} · ${firstLine(gloss[index], 80)}${words ? ` · ${words}` : ''}`);
    });
    if (Array.isArray(lesson.reviewKanji) && lesson.reviewKanji.length) lines.push(`- Ôn lại: ${lesson.reviewKanji.slice(0, 40).map((card) => str(card?.char ?? card, 4)).join(' ')}`);
  } else {
    if (lesson.intro) lines.push(`Giới thiệu: ${str(lesson.intro, 400)}`);
  }
  const questions = Array.isArray(lesson.practice) ? lesson.practice : Array.isArray(lesson.questions) ? lesson.questions : [];
  questions.slice(0, 12).forEach((question, index) => {
    lines.push(`Câu ${index + 1}: ${str(question?.prompt, 160)}`);
  });
  return capLines(lines);
}

/** The book's questions of a lesson, in the index order the app's review keys use. */
function lessonQuestions(lesson) {
  if (Array.isArray(lesson?.practice)) return lesson.practice;
  if (Array.isArray(lesson?.questions)) return lesson.questions;
  return [];
}

/**
 * A book question named by the app's review key `<lessonId>:q<index>`, with
 * its printed answer. Only answers the book prints ("book-key") are given as
 * the answer; anything else is returned without one.
 * @returns {{ prompt: string, options: string[], answer: string, explanation: string } | null}
 */
export function resolveBookQuestion(entry, key) {
  const match = /^([kvgrl][1-9]\d?d[1-9]\d?):q(\d{1,3})$/.exec(String(key || ''));
  if (!match || !entry?.lesson || match[1] !== entry.lessonId) return null;
  const question = lessonQuestions(entry.lesson)[Number(match[2])];
  if (!question || typeof question.prompt !== 'string') return null;
  const options = Array.isArray(question.options) ? question.options.map((option) => String(option ?? '')).slice(0, 6) : [];
  const pick = (list) => (Array.isArray(list) ? list.map((index) => options[index]).filter(Boolean) : []);
  // The same answer shapes the app grades (js/quiz-items.js quizItemKind): order, several, written, one.
  const keyed = question.type === 'order' ? pick(question.answerOrder).join(' → ')
    : question.type === 'multi' ? pick(question.answerIndices).join(' / ')
      : question.type === 'written' ? String(question.answerText ?? '')
        : Number.isInteger(question.answerIndex) ? options[question.answerIndex] || '' : '';
  const printed = question.answerSource === 'book-key' ? keyed.slice(0, 300) : '';
  return {
    prompt: question.prompt.slice(0, 600),
    options,
    answer: printed,
    explanation: typeof question.explanation === 'string' ? question.explanation.slice(0, 600) : '',
  };
}
