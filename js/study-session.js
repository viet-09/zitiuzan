// Guided daily session: one start button runs a warm-up, the due reviews (mistakes first,
// ordering, choose-all and written questions in their printed form), due recall cards,
// lessons that need their passage or audio, the next lessons of the plan, then a summary. Every step comes from the learner's own records or the
// curriculum; a step with nothing behind it is left out, never padded.
import { buildDailyPlan, buildMiniTest, getDueReviews, isPracticeForm, isRetentionEvidence, reviewRequiresLesson } from './learning-engine.js';
import { newLessonAllowance, planReviewLoad, visibleReviews } from './review-load.js';
import { dueKanjiWordReviews } from './kanji-study.js';
import { dueGrammarReviews } from './grammar-due.js';

export const SESSION_STORAGE_KEY = 'n2_study_session_v1';
const WARMUP_SIZE = 3;
const CONTEXT_LESSONS = 2;
const PHASE_MINUTES_PER_ITEM = { warmup: 0.5, review: 1, recall: 0.5 };

/** The learner's local calendar day, which is what a "today" session belongs to. */
export function localDay(now = new Date()) {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const questionStep = (phase, title, items) => items.length && { kind: 'questions', phase, title, items };

/**
 * The steps of today's session. `minutes` is the planned length (15/30/60/90); a
 * step's `minutes` is an estimate for display only. `scheduler` (Cài đặt) caps the day's
 * reviews and new lessons and spreads a backlog (js/review-load.js); `lessonsToday` is how
 * many lessons were already finished today. The session's `load` says what was held back.
 */
export function buildStudySession({ lessons, progress = {}, reviews: allReviews = [], minutes = 30, focus = '', startWeeks = {}, examHistory = [], now = new Date(), scheduler = null, lessonsToday = 0 }) {
  const budget = [15, 30, 60, 90].includes(Number(minutes)) ? Number(minutes) : 30;
  const loadPlan = planReviewLoad(allReviews, { now, settings: scheduler });
  const reviews = visibleReviews(allReviews, loadPlan);
  const newAllowed = newLessonAllowance({ settings: scheduler, lessonsToday });
  const due = buildMiniTest(reviews, { now, limit: 500, includeRetention: true, includeForms: true });
  const known = due.filter((item) => item.lastResult === 'correct');
  const mistakes = due.filter((item) => item.lastResult !== 'correct');
  const reviewCap = Math.max(3, Math.floor(budget / 3));
  const dueRecords = getDueReviews((reviews || []).filter(isRetentionEvidence), now);
  const cards = dueRecords.filter((review) => review.source === 'flashcard' && review.prompt && review.correctAnswer)
    .slice(0, Math.max(5, Math.round(budget / 2)))
    .map((review) => ({ reviewKey: review.key, lessonId: review.lessonId, categoryId: review.categoryId, prompt: review.prompt, correctAnswer: review.correctAnswer }));
  const contextLessons = [...new Set(dueRecords
    .filter((review) => review.source === 'lesson-book' && reviewRequiresLesson(review) && !isPracticeForm(review))
    .map((review) => review.lessonId))].slice(0, CONTEXT_LESSONS);
  const newLessons = buildDailyPlan({ lessons, progress, reviews, now, minutes: budget, focus, startWeeks, examHistory, maxItems: 3 })
    .filter((item) => item.type === 'lesson' && !contextLessons.includes(item.lessonId))
    .slice(0, newAllowed);

  // Reserve time for new work and the summary even after a long absence.
  const summaryMinutes = 2;
  const lessonCount = Math.min(contextLessons.length + newLessons.length, Math.floor((budget - summaryMinutes - 3) / 4));
  let practiceMinutes = budget - summaryMinutes - lessonCount * 4;
  const allocate = (items, cost, limit) => {
    const slice = items.slice(0, Math.min(limit, Math.floor(practiceMinutes / cost)));
    practiceMinutes -= Math.ceil(slice.length * cost);
    return slice;
  };
  const missed = allocate(mistakes, 1, reviewCap);
  // The warm-up is quick single choices; ordering and written questions wait for the review step.
  const warmup = allocate(known.filter((item) => !item.isForm), 0.5, WARMUP_SIZE);
  const recall = allocate(cards, 0.5, cards.length);
  const other = allocate(known.filter((item) => !warmup.includes(item)), 1, reviewCap - missed.length);

  const steps = [
    questionStep('warmup', 'Khởi động', warmup),
    questionStep('review', 'Ôn tập thông minh', [...missed, ...other]),
    recall.length && { kind: 'cards', phase: 'recall', title: 'Gợi nhớ chủ động', items: recall },
    ...contextLessons.slice(0, lessonCount).map((lessonId) => ({ kind: 'lesson', phase: 'context', title: 'Ôn trong bài gốc', lessonId })),
    ...newLessons.slice(0, Math.max(0, lessonCount - contextLessons.length)).map((item) => ({ kind: 'lesson', phase: 'new', title: 'Kiến thức mới', lessonId: item.lessonId, categoryId: item.categoryId, lessonTitle: item.title })),
  ].filter(Boolean);
  const fixedMinutes = steps.reduce((sum, step) => sum + Math.ceil((step.items?.length || 0) * (PHASE_MINUTES_PER_ITEM[step.phase] || 0)), 0);
  const lessonSteps = steps.filter((step) => step.kind === 'lesson');
  const lessonMinutes = lessonSteps.length ? Math.floor((budget - fixedMinutes - summaryMinutes) / lessonSteps.length) : 0;
  for (const step of steps) step.minutes = step.kind === 'lesson' ? lessonMinutes : Math.max(1, Math.ceil(step.items.length * PHASE_MINUTES_PER_ITEM[step.phase]));
  const load = { deferred: loadPlan.deferred.length, spread: loadPlan.spread, perDay: loadPlan.perDay, daysToClear: loadPlan.daysToClear, newAllowed };
  return { day: localDay(now), minutes: budget, load, steps: [...steps, { kind: 'summary', phase: 'summary', title: 'Tổng kết', minutes: summaryMinutes }] };
}

/** v54: the session's "Hán tự" step asks at least this many due words, at most KANJI_STEP_MAX. */
export const KANJI_STEP_MIN = 3;
export const KANJI_STEP_MAX = 8;
const KANJI_STEP_MINUTES = 3;

/**
 * Adds a 3-minute "Hán tự" step (js/kanji-drills.js mountKanjiStep) when at least
 * KANJI_STEP_MIN word cards of the kanji book are due: those words are asked as readings
 * and look-alike kanji instead of plain recall cards, so they leave the recall step (a
 * recall step left empty goes). Placed after the recall step, before the lessons. Due
 * cards are taken from the same capped view of the day's reviews the plan used.
 */
export function addKanjiStep(plan, { reviews = [], now = new Date(), scheduler = null } = {}) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.some((step) => step.kind === 'kanji')) return plan;
  const visible = visibleReviews(reviews, planReviewLoad(reviews, { now, settings: scheduler }));
  const due = dueKanjiWordReviews(visible, now).slice(0, KANJI_STEP_MAX);
  if (due.length < KANJI_STEP_MIN) return plan;
  const keys = due.map((review) => review.key);
  const taken = new Set(keys);
  const steps = plan.steps.map((step) => (step.kind === 'cards'
    ? { ...step, items: step.items.filter((item) => !taken.has(item.reviewKey)) }
    : step)).filter((step) => step.kind !== 'cards' || step.items.length)
    .map((step) => (step.kind === 'cards' ? { ...step, minutes: Math.max(1, Math.ceil(step.items.length * PHASE_MINUTES_PER_ITEM.recall)) } : step));
  const step = { kind: 'kanji', phase: 'kanji', title: 'Hán tự', minutes: KANJI_STEP_MINUTES, keys };
  // After the recall cards (or the reviews), before any lesson and the summary.
  const firstLater = steps.findIndex((entry) => ['lesson', 'dictation', 'summary'].includes(entry.kind));
  steps.splice(firstLater < 0 ? steps.length : firstLater, 0, step);
  return { ...plan, steps };
}

/** v55: the session's "Ngữ pháp" step asks at least this many due patterns, at most GRAMMAR_STEP_MAX. */
export const GRAMMAR_STEP_MIN = 2;
export const GRAMMAR_STEP_MAX = 6;
const GRAMMAR_STEP_MINUTES = 3;

/**
 * Adds a 3-minute "Ngữ pháp" step (js/grammar-drills.js mountGrammarStep) when at least
 * GRAMMAR_STEP_MIN grammar recall cards are due: those patterns are asked in a sentence (a
 * blank, an ordering, a connection) instead of as plain recall cards, so they leave the
 * recall step (a recall step left empty goes). Placed after the recall step and the "Hán tự"
 * step, before the lessons, like addKanjiStep.
 */
export function addGrammarStep(plan, { reviews = [], now = new Date(), scheduler = null } = {}) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.some((step) => step.kind === 'grammar')) return plan;
  const visible = visibleReviews(reviews, planReviewLoad(reviews, { now, settings: scheduler }));
  const due = dueGrammarReviews(visible, now).slice(0, GRAMMAR_STEP_MAX);
  if (due.length < GRAMMAR_STEP_MIN) return plan;
  const keys = due.map((review) => review.key);
  const taken = new Set(keys);
  const steps = plan.steps.map((step) => (step.kind === 'cards'
    ? { ...step, items: step.items.filter((item) => !taken.has(item.reviewKey)) }
    : step)).filter((step) => step.kind !== 'cards' || step.items.length)
    .map((step) => (step.kind === 'cards' ? { ...step, minutes: Math.max(1, Math.ceil(step.items.length * PHASE_MINUTES_PER_ITEM.recall)) } : step));
  const step = { kind: 'grammar', phase: 'grammar', title: 'Ngữ pháp', minutes: GRAMMAR_STEP_MINUTES, keys };
  const firstLater = steps.findIndex((entry) => ['lesson', 'dictation', 'summary'].includes(entry.kind));
  steps.splice(firstLater < 0 ? steps.length : firstLater, 0, step);
  return { ...plan, steps };
}

const emptyResults = () => ({ answered: 0, correct: 0, cards: 0, remembered: 0, mistakes: [], lessons: [] });

/** Today's session in progress, kept per account (js/account-storage.js clears it on sign-out). */
export function createSessionStore(storage = globalThis.localStorage) {
  const read = () => {
    try {
      const value = JSON.parse(storage?.getItem(SESSION_STORAGE_KEY) || 'null');
      return value && Array.isArray(value.steps) ? value : null;
    } catch {
      return null;
    }
  };
  const write = (session) => {
    try { storage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(session)); } catch { /* storage full or blocked: the session lives for this page only */ }
    return session;
  };
  return {
    /** The session if it was started today and is not finished, else null. */
    active(now = new Date()) {
      const session = read();
      return session && session.day === localDay(now) && !session.finishedAt ? session : null;
    },
    start(plan, now = new Date()) {
      return write({ ...plan, stepIndex: 0, itemIndex: 0, results: emptyResults(), startedAt: new Date(now).toISOString() });
    },
    update(patch) {
      const session = read();
      return session ? write({ ...session, ...patch }) : null;
    },
    finish(now = new Date()) {
      const session = read();
      return session ? write({ ...session, finishedAt: new Date(now).toISOString() }) : null;
    },
    last() { return read(); },
    clear() { try { storage?.removeItem(SESSION_STORAGE_KEY); } catch { /* blocked storage holds nothing to clear */ } },
  };
}

/** One answered question or card folded into the session results (returns a new object). */
export function addResult(results, { kind, correct, prompt = '', correctAnswer = '', lessonId = '' }) {
  const next = { ...emptyResults(), ...results };
  if (kind === 'card') return { ...next, cards: next.cards + 1, remembered: next.remembered + (correct ? 1 : 0) };
  const mistakes = correct ? next.mistakes : [...next.mistakes, { prompt, correctAnswer, lessonId }].slice(-20);
  return { ...next, answered: next.answered + 1, correct: next.correct + (correct ? 1 : 0), mistakes };
}

/** How many verified items fall due tomorrow, so the summary can say what comes next. */
export function dueTomorrow(reviews, now = new Date()) {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const today = new Set(getDueReviews((reviews || []).filter(isRetentionEvidence), now).map((review) => review.key));
  return getDueReviews((reviews || []).filter(isRetentionEvidence), tomorrow).filter((review) => !today.has(review.key)).length;
}

/**
 * Reviews today's plan still holds once a session is over (today's own, the backlog's share
 * and today's mistakes; items the plan moved to later days are not counted).
 */
export function dueLeftToday(reviews, { now = new Date(), scheduler = null } = {}) {
  return planReviewLoad(reviews || [], { now, settings: scheduler }).offered.length;
}

export const sessionStore = createSessionStore();
