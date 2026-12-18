// Rules for the "Ôn lại" set, shared by the Edge Function that generates it
// and by the tests that pin its behaviour.
//
// Plain JavaScript on purpose: Deno bundles it for the function, and Node
// imports the very same file from tests/lesson-review.test.mjs, so the dedup
// and validation the server actually runs are what the tests exercise.

/** The brief asks for at least ten; more when the lesson carries more. */
export const MIN_QUESTIONS = 10;
export const MAX_QUESTIONS = 20;

/**
 * Compare prompts the way a learner would: two items that differ only in
 * furigana markup, numbering, punctuation or spacing are the same question.
 */
export function normalisePrompt(value) {
  return String(value ?? '')
    .replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1')
    .replace(/[\s　]+/g, '')
    .replace(/[①-⑳()（）.、。,·「」『』"'']/g, '')
    .toLowerCase();
}

/**
 * Keep only well-formed questions that repeat neither the book nor each other.
 * @param {unknown} raw whatever the model returned
 * @param {string[]} existing prompts already printed in the lesson
 * @returns {{prompt: string, options: string[], answerIndex: number, note: string}[]}
 */
export function sanitiseQuestions(raw, existing) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set((existing || []).map(normalisePrompt));
  const out = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const prompt = typeof entry.prompt === 'string' ? entry.prompt.trim() : '';
    const options = Array.isArray(entry.options)
      ? entry.options.filter((o) => typeof o === 'string').map((o) => o.trim()).filter(Boolean)
      : [];
    const answerIndex = Math.trunc(Number(entry.answerIndex));
    const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, 300) : '';

    if (prompt.length < 4 || prompt.length > 400) continue;
    if (options.length < 2 || options.length > 4) continue;
    if (new Set(options).size !== options.length) continue;
    if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= options.length) continue;

    const key = normalisePrompt(prompt);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ prompt, options, answerIndex, note });
    if (out.length >= MAX_QUESTIONS) break;
  }
  return out;
}

/** How many questions this lesson's volume of material justifies. */
export function targetQuestionCount(existingCount) {
  const scaled = Math.round((Number(existingCount) || 0) * 0.9);
  return Math.min(MAX_QUESTIONS, Math.max(MIN_QUESTIONS, scaled));
}

/** How many printed prompts are listed as "do not repeat", and how long each may be. */
export const MAX_EXISTING_PROMPTS = 120;
export const MAX_PROMPT_CHARS = 400;

/** Default per-lesson cooldown before the shared set may be replaced again. */
export const DEFAULT_REFRESH_COOLDOWN_MINUTES = 360;

const cleanPrompts = (list) => (Array.isArray(list) ? list : [])
  .map((value) => (typeof value === 'string' ? value.trim().slice(0, MAX_PROMPT_CHARS) : ''))
  .filter(Boolean);

/**
 * The prompts printed in one book lesson, read from the server's own copy of
 * the book: its 練習 practice and, for reading/listening, its questions.
 * @param {unknown} lesson one entry of data/book/<category>.json
 * @returns {string[]}
 */
export function bookPrompts(lesson) {
  if (!lesson || typeof lesson !== 'object') return [];
  const questions = [
    ...(Array.isArray(lesson.practice) ? lesson.practice : []),
    ...(Array.isArray(lesson.questions) ? lesson.questions : []),
  ];
  return cleanPrompts(questions.map((q) => (q && typeof q === 'object' ? q.prompt : ''))).slice(0, MAX_EXISTING_PROMPTS);
}

/**
 * Which prompts the generator is told not to repeat.
 *
 * When the result is published to the table every learner reads, nothing the
 * caller sent may shape it: the list comes from the server's copy of the book
 * plus the set being replaced. Only a private, unpublished generation (no
 * server corpus configured) still uses the prompts the client listed.
 *
 * @param {{ publish: boolean, serverPrompts?: string[], clientPrompts?: unknown, previousPrompts?: string[] }} input
 * @returns {{ fromBook: string[], existing: string[] }}
 */
export function promptsForGeneration({ publish, serverPrompts = [], clientPrompts = [], previousPrompts = [] }) {
  const fromBook = publish ? cleanPrompts(serverPrompts) : cleanPrompts(clientPrompts);
  const limited = fromBook.slice(0, MAX_EXISTING_PROMPTS);
  return { fromBook: limited, existing: [...limited, ...cleanPrompts(previousPrompts)] };
}

/**
 * The refresh cooldown from the LESSON_REVIEW_REFRESH_COOLDOWN_MINUTES secret,
 * in seconds. Missing or invalid values fall back to the default; the
 * database never accepts less than a minute.
 * @param {unknown} raw
 * @returns {number}
 */
export function refreshCooldownSeconds(raw) {
  const minutes = Number(String(raw ?? '').trim());
  const value = Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_REFRESH_COOLDOWN_MINUTES;
  return Math.max(60, Math.round(Math.min(value, 30 * 24 * 60) * 60));
}
