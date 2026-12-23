// js/tutor-context.js — what the AI tutor knows about, and how the app hands it over (v58).
//
// Since v58 the browser never writes the tutor's prompt: gemini-proxy builds it from a
// mode and the structured context made here (supabase/functions/_shared/tutor-modes.js
// bounds every field again). This module:
//   - turns a review entry, a notebook entry, an exam row or a drill item into a "focus"
//     (the question, the learner's answer, the right answer, the book's explanation and
//     the Vietnamese gloss);
//   - builds the request context from the stored tutor context, the learner's recent
//     mistakes, their memory note and their preferences, within the server's bounds;
//   - describes that context for the "Gia sư đang xem: …" chip and removes a part of it;
//   - checks generated practice questions (the server checks them first; this is the
//     same rule again, in the browser);
//   - opens the tutor on an item from anywhere: a "Hỏi gia sư về lỗi này" button carries
//     its focus in data-tutor-link, and one delegated listener opens the tutor in a sheet
//     over the current page, so a drill or an exam result is not left behind.

import { clearTutorHistory, setTutorContext } from './store.js';

/** The server's bounds (tutor-modes.js sanitizeContext), applied here first so nothing is cut there. */
export const CONTEXT_LIMITS = Object.freeze({
  key: 100, prompt: 500, option: 120, options: 6, chosen: 160, answer: 200, explanation: 600, gloss: 300, passage: 1600, evidence: 400,
  mistakes: 5, mistakePrompt: 160, mistakeAnswer: 120, memory: 600, title: 120,
});

const KEY = /^[\w:.|\-]{1,100}$/;
/** v59: how many different practice sets "Tạo 3 câu khác" cycles through (tutor-modes.js PRACTICE_ROUNDS). */
export const PRACTICE_ROUNDS = 6;
const LESSON_ID = /^[kvgrl][1-9]\d?d[1-9]\d?$/;
const SOURCES = new Set(['book', 'exam', 'drill', 'ai', 'unverified']);

/** Furigana markup {漢字|かんじ} read as its base text. */
export const plainText = (text) => String(text ?? '').replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1');

/** Trimmed, whitespace runs shortened, cut to `max`. */
export function clip(value, max) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

const firstLine = (text) => String(text ?? '').split('\n')[0];

/**
 * A focus item, bounded. Returns null when there is nothing to ask about.
 * @param {{ key?: string, kind?: string, prompt?: string, options?: unknown[], chosen?: string,
 *   answer?: string, explanation?: string, gloss?: string, source?: string, lessonId?: string, label?: string }} raw
 */
export function normalizeFocus(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const focus = {
    key: typeof raw.key === 'string' && KEY.test(raw.key) ? raw.key : '',
    kind: clip(raw.kind, 24),
    prompt: clip(raw.prompt, CONTEXT_LIMITS.prompt),
    options: (Array.isArray(raw.options) ? raw.options : []).map((option) => clip(option, CONTEXT_LIMITS.option)).filter(Boolean).slice(0, CONTEXT_LIMITS.options),
    chosen: clip(raw.chosen, CONTEXT_LIMITS.chosen),
    answer: clip(raw.answer, CONTEXT_LIMITS.answer),
    explanation: clip(raw.explanation, CONTEXT_LIMITS.explanation),
    gloss: clip(raw.gloss, CONTEXT_LIMITS.gloss),
    source: SOURCES.has(raw.source) ? raw.source : '',
  };
  if (raw.outcome === 'correct' || raw.outcome === 'wrong') focus.outcome = raw.outcome;
  const passage = clip(raw.passage, CONTEXT_LIMITS.passage);
  if (passage) focus.passage = passage;
  const evidence = clip(raw.evidence, CONTEXT_LIMITS.evidence);
  if (evidence) focus.evidence = evidence;
  if (!focus.prompt && !focus.key) return null;
  const label = clip(raw.label, 80);
  if (label) focus.label = label;
  if (typeof raw.lessonId === 'string' && LESSON_ID.test(raw.lessonId)) focus.lessonId = raw.lessonId;
  return focus;
}

const answerSource = (review) => (review?.source === 'lesson-book' ? 'book' : '');

/** A review entry (learningState) as a focus. */
export function focusFromReview(review, { explanation = '', gloss = '' } = {}) {
  if (!review || typeof review !== 'object') return null;
  return normalizeFocus({
    key: review.key,
    kind: review.source === 'flashcard' && !review.options?.length ? 'card' : 'choice',
    prompt: review.prompt,
    options: review.options,
    chosen: review.lastResult === 'wrong' || review.selectedAnswer ? review.selectedAnswer : '',
    answer: review.correctAnswer,
    explanation,
    gloss,
    source: answerSource(review),
    lessonId: review.lessonId,
    outcome: review.lastResult === 'correct' ? 'correct' : review.lastResult === 'wrong' ? 'wrong' : '',
    passage: review.passage || review.context || '',
    evidence: review.evidence?.highlight || review.evidence?.text || '',
  });
}

/**
 * A wrong answer of a mock exam as a focus. `question` is the sitting's question (prompt,
 * options) when it is loaded; `where` names it ("言語知識 問題1 · câu 3").
 */
export function focusFromExamRow(row, question = null, where = '') {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.question_id ?? '').replace(/[^\w:.|\-]/g, '-').slice(0, 90);
  return normalizeFocus({
    key: id ? `exam:${id}` : '',
    kind: 'exam',
    prompt: question?.prompt || where || 'Câu trong đề thi thử',
    options: question?.audioOnly ? [] : question?.options,
    chosen: row.user_answer,
    answer: row.correct_answer,
    explanation: row.explanation,
    gloss: row.remediation_rule,
    source: row.correct_answer ? 'exam' : '',
    label: where,
    outcome: row.is_correct === true ? 'correct' : row.is_correct === false ? 'wrong' : '',
    passage: question?.passage || question?.context || '',
    evidence: row.evidence?.highlight || row.evidence?.text || '',
  });
}

/** A notebook entry (js/mistake-notebook.js) as one of the tutor's "recent mistakes". */
export function mistakeFromEntry(entry) {
  const review = entry?.review || entry;
  if (!review?.prompt) return null;
  return {
    key: typeof review.key === 'string' && KEY.test(review.key) ? review.key : '',
    category: clip(entry?.categoryId || review.categoryId, 20),
    prompt: clip(firstLine(review.prompt), CONTEXT_LIMITS.mistakePrompt),
    answer: clip(firstLine(review.correctAnswer), CONTEXT_LIMITS.mistakeAnswer),
    times: Math.max(1, Math.min(99, Math.trunc(Number(entry?.wrongTimes ?? review.lapses) || 1))),
  };
}

// ── Preferences ─────────────────────────────────────────────────────────────

const PREFS_KEY = 'n2_tutor_prefs_v1';
export const DEFAULT_TUTOR_PREFS = Object.freeze({ lang: 'vi', socratic: false });

export function readTutorPrefs(storage = globalThis.localStorage) {
  try {
    const stored = JSON.parse(storage?.getItem(PREFS_KEY) || 'null') || {};
    return { lang: stored.lang === 'ja' ? 'ja' : 'vi', socratic: stored.socratic === true };
  } catch {
    return { ...DEFAULT_TUTOR_PREFS };
  }
}

export function writeTutorPrefs(prefs, storage = globalThis.localStorage) {
  const next = { lang: prefs?.lang === 'ja' ? 'ja' : 'vi', socratic: prefs?.socratic === true };
  try { storage?.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  return next;
}

// ── The stored context and the request built from it ───────────────────────

/**
 * The stored tutor context (store.js getTutorContext) in its v58 shape:
 * { lessonId, title, focus, mistakes, origin, socratic, removed: [] }. A v57 context
 * (category/title/content/focusedQuestion) is read too.
 */
export function readStoredContext(stored) {
  if (!stored || typeof stored !== 'object') return null;
  const focus = normalizeFocus(stored.focus) || (stored.focusedQuestion ? normalizeFocus({
    key: stored.focusedQuestion.key,
    prompt: stored.focusedQuestion.prompt,
    options: stored.focusedQuestion.options,
    chosen: stored.focusedQuestion.selectedAnswer,
    answer: stored.focusedQuestion.correctAnswer,
    explanation: stored.focusedQuestion.explanation,
    source: stored.focusedQuestion.source === 'book-key' ? 'book' : stored.focusedQuestion.source === 'ai-reference' ? 'ai' : '',
  }) : null);
  const mistakes = (Array.isArray(stored.mistakes) ? stored.mistakes : []).map((item) => mistakeFromEntry(item?.review ? item : { review: item, wrongTimes: item?.times })).filter(Boolean).slice(0, CONTEXT_LIMITS.mistakes);
  return {
    lessonId: typeof stored.lessonId === 'string' && LESSON_ID.test(stored.lessonId) ? stored.lessonId : (focus?.lessonId || ''),
    title: clip(plainText(stored.title), CONTEXT_LIMITS.title),
    category: clip(stored.category, 60),
    focus,
    mistakes,
    origin: clip(stored.origin, 20),
    socratic: stored.socratic === true,
    removed: Array.isArray(stored.removed) ? stored.removed.filter((part) => ['lesson', 'focus', 'mistakes', 'memory'].includes(part)) : [],
    // v57 lesson JSON, used only for a server not updated yet.
    content: typeof stored.content === 'string' ? stored.content : '',
  };
}

/**
 * The `context` of a gemini-proxy request: ids and bounded items, never a prompt.
 * @param {ReturnType<typeof readStoredContext>} stored
 * @param {{ weakness?: object[], memory?: string, prefs?: { lang?: string, socratic?: boolean }, detail?: 'short'|'long', level?: string }} [extra]
 */
export function buildRequestContext(stored, { weakness = [], memory = '', prefs = DEFAULT_TUTOR_PREFS, detail = 'short', level = 'N2' } = {}) {
  const removed = new Set(stored?.removed || []);
  const context = {
    level,
    lang: prefs?.lang === 'ja' ? 'ja' : 'vi',
    detail: detail === 'long' ? 'long' : 'short',
    socratic: Boolean(prefs?.socratic) && Boolean(stored?.focus) && !removed.has('focus'),
  };
  if (stored?.lessonId && !removed.has('lesson')) {
    context.lessonId = stored.lessonId;
    if (stored.title) context.lessonTitle = stored.title;
  }
  if (stored?.focus && !removed.has('focus')) {
    const { label, lessonId, ...focus } = stored.focus;
    context.focus = focus;
  }
  if (!removed.has('mistakes')) {
    const mistakes = stored?.mistakes?.length ? stored.mistakes : (weakness || []).map((review) => mistakeFromEntry({ review, wrongTimes: review.lapses, categoryId: review.categoryId })).filter(Boolean);
    const list = mistakes.filter((item) => !context.focus || item.key !== context.focus.key).slice(0, CONTEXT_LIMITS.mistakes);
    if (list.length) context.mistakes = list;
  }
  const note = clip(memory, CONTEXT_LIMITS.memory);
  if (note && !removed.has('memory')) context.memory = note;
  return context;
}

/**
 * The parts of a request context, as the chip lists them. Each part can be removed.
 * @returns {Array<{ part: 'focus'|'lesson'|'mistakes'|'memory', label: string, detail: string }>}
 */
export function contextParts(context, stored = null) {
  const parts = [];
  if (context?.focus) {
    const name = stored?.focus?.label || plainText(firstLine(context.focus.prompt)).slice(0, 60) || 'Câu bạn làm sai';
    parts.push({ part: 'focus', label: 'Câu bạn hỏi', detail: name });
  }
  if (context?.lessonId) parts.push({ part: 'lesson', label: 'Bài học', detail: context.lessonTitle || context.lessonId });
  if (context?.mistakes?.length) parts.push({ part: 'mistakes', label: 'Lỗi gần đây', detail: `${context.mistakes.length} câu` });
  if (context?.memory) parts.push({ part: 'memory', label: 'Ghi chú về cách bạn học', detail: 'tóm tắt từ các buổi trước' });
  return parts;
}

/** One line for the chip's summary: "Gia sư đang xem: Câu bạn hỏi · Bài học +1". */
export function contextSummary(parts) {
  if (!parts.length) return 'Gia sư chưa xem gì của bạn';
  const [first, ...rest] = parts;
  return `${first.label}: ${first.detail}${rest.length ? ` · +${rest.length}` : ''}`;
}

/** The stored context with one part removed (kept removed for this conversation). */
export function withoutPart(stored, part) {
  const base = stored && typeof stored === 'object' ? stored : {};
  const removed = new Set(Array.isArray(base.removed) ? base.removed : []);
  removed.add(part);
  return { ...base, removed: [...removed] };
}

// ── Generated practice ──────────────────────────────────────────────────────

const normOption = (text) => plainText(text).replace(/^\s*(?:[a-dA-D1-4①-④][.)．、:]\s*)/, '').replace(/\s+/g, '').normalize('NFKC');

/**
 * The generated practice questions that are well formed: a prompt, 3–4 distinct options,
 * exactly one answer index inside them, a short explanation. At most 3. The same rule as
 * the server's (supabase/functions/_shared/tutor-modes.js validatePracticeItems).
 */
export function validatePracticeItems(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : [];
  const seen = new Set();
  const valid = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const prompt = clip(item.prompt, 400);
    const options = Array.isArray(item.options) ? item.options.map((option) => clip(option, 120)) : [];
    if (!prompt || options.length < 3 || options.length > 4 || options.some((option) => !option)) continue;
    if (!Number.isInteger(item.answerIndex) || item.answerIndex < 0 || item.answerIndex >= options.length) continue;
    if (new Set(options.map(normOption)).size !== options.length) continue;
    const promptKey = normOption(prompt);
    if (seen.has(promptKey)) continue;
    seen.add(promptKey);
    valid.push({ prompt, options, answerIndex: item.answerIndex, explanationVi: clip(item.explanationVi, 400) });
    if (valid.length === 3) break;
  }
  return valid;
}

// ── Opening the tutor on an item, from anywhere ─────────────────────────────

const escapeAttr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A "Hỏi gia sư về lỗi này" button carrying what the tutor should look at.
 * @param {{ focus?: object, lessonId?: string, title?: string, mistakes?: object[], origin?: string, socratic?: boolean }} payload
 */
export function tutorLinkMarkup(payload, label = 'Hỏi gia sư về lỗi này', className = 'learn-link tutor-link') {
  const context = {
    focus: normalizeFocus(payload?.focus),
    lessonId: payload?.lessonId || payload?.focus?.lessonId || '',
    title: clip(plainText(payload?.title), CONTEXT_LIMITS.title),
    mistakes: (payload?.mistakes || []).map(mistakeFromEntry).filter(Boolean).slice(0, CONTEXT_LIMITS.mistakes),
    origin: clip(payload?.origin, 20),
    socratic: payload?.socratic === true,
  };
  return `<button type="button" class="${escapeAttr(className)}" data-tutor-link="${escapeAttr(JSON.stringify(context))}">${label}</button>`;
}

let sheet = null;

/** Closes the tutor sheet, if one is open. */
export function closeTutorSheet() {
  sheet?.close();
}

/**
 * Opens the tutor in a sheet over the current page, on a fresh conversation about `context`.
 * @param {object} context the stored-context shape (see readStoredContext)
 */
export async function openTutorSheet(context, { trigger = null } = {}) {
  if (typeof document === 'undefined') return null;
  closeTutorSheet();
  clearTutorHistory();
  setTutorContext({ ...context, v: 2 });
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active tutor-modal-overlay';
  overlay.innerHTML = `
    <div class="modal-card tutor-modal-card" role="dialog" aria-modal="true" aria-labelledby="tutor-sheet-title">
      <div class="modal-header">
        <h3 id="tutor-sheet-title">🎓 Hỏi gia sư AI</h3>
        <button type="button" class="modal-close" data-tutor-sheet-close aria-label="Đóng gia sư AI">×</button>
      </div>
      <div class="modal-body tutor-modal-body" role="status" aria-live="polite">Đang mở gia sư…</div>
    </div>`;
  document.body.appendChild(overlay);
  let controller = null;
  let dialog = null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    globalThis.removeEventListener?.('hashchange', close);
    controller?.cleanup?.();
    dialog?.release?.();
    overlay.remove();
    if (sheet?.overlay === overlay) sheet = null;
  };
  sheet = { overlay, close };
  // The sheet belongs to the page it opened over: leaving that page closes it.
  globalThis.addEventListener?.('hashchange', close);
  overlay.querySelector('[data-tutor-sheet-close]')?.addEventListener('click', close);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
  const [{ activateModalDialog }, { renderTutor }] = await Promise.all([import('./modal-dialog.js'), import('./tutor.js')]);
  if (closed) return null;
  dialog = activateModalDialog(overlay, { trigger, initialFocus: overlay.querySelector('[data-tutor-sheet-close]'), onEscape: close });
  const body = overlay.querySelector('.tutor-modal-body');
  body.removeAttribute('role');
  body.removeAttribute('aria-live');
  controller = renderTutor(body);
  return sheet;
}

let installed = false;

/** One delegated listener for every [data-tutor-link] button in the app. Idempotent. */
export function installTutorLinks(root = typeof document !== 'undefined' ? document : null) {
  if (installed || !root) return;
  installed = true;
  root.addEventListener('click', (event) => {
    const button = event.target?.closest?.('[data-tutor-link]');
    if (!button) return;
    event.preventDefault();
    let context = null;
    try { context = JSON.parse(button.dataset.tutorLink || 'null'); } catch { context = null; }
    if (context) void openTutorSheet(context, { trigger: button });
  });
}


/**
 * Inline explanation context (v93): the question alone — no memory, no
 * mistake history, nothing personal rides along with an automatic call.
 */
export function buildTutorContext(raw) {
  const focus = normalizeFocus(raw);
  return focus ? { level: 'N2', lang: 'vi', detail: 'short', focus } : null;
}
