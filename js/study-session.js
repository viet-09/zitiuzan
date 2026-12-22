// Guided daily session: one start button runs a warm-up, the due reviews (mistakes first,
// ordering, choose-all and written questions in their printed form), due recall cards,
// lessons that need their passage or audio, the next lessons of the plan, then a summary. Every step comes from the learner's own records or the
// curriculum; a step with nothing behind it is left out, never padded.
import { buildDailyPlan, buildMiniTest, getDueReviews, isPracticeForm, isRecallCard, isRetentionEvidence, reviewRequiresLesson } from './learning-engine.js';
import { RECENT_MISTAKE_DAYS, newLessonAllowance, planReviewLoad, visibleReviews } from './review-load.js';
import { dueKanjiWordReviews } from './kanji-due.js';
import { dueGrammarReviews } from './grammar-due.js';
import { dueVocabReviews } from './vocab-due.js';
import { diagnosticsStore } from './learning-diagnostics.js';

export const SESSION_STORAGE_KEY = 'n2_study_session_v1';
const WARMUP_SIZE = 3;
const CONTEXT_LESSONS = 2;
const PHASE_MINUTES_PER_ITEM = { warmup: 0.5, review: 1, recall: 0.5 };

/** v57: a mistake this recent comes back even when the daily limit spreads the backlog (v58: planReviewLoad's own rule). */
export { RECENT_MISTAKE_DAYS };

/**
 * The records a session may use today: what the daily load plan offers (js/review-load.js
 * visibleReviews). v58: the plan itself never defers a mistake of the last RECENT_MISTAKE_DAYS
 * days, so the v57 top-up here is gone.
 */
export function sessionReviews(allReviews, loadPlan) {
  return visibleReviews(allReviews, loadPlan);
}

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
  const reviews = sessionReviews(allReviews, loadPlan);
  const newAllowed = newLessonAllowance({ settings: scheduler, lessonsToday });
  const due = buildMiniTest(reviews, { now, limit: 500, includeRetention: true, includeForms: true });
  const known = due.filter((item) => item.lastResult === 'correct');
  const mistakes = due.filter((item) => item.lastResult !== 'correct');
  const reviewCap = Math.max(3, Math.floor(budget / 3));
  const dueRecords = getDueReviews((reviews || []).filter(isRetentionEvidence), now);
  // v57: a card missed last time first (then the longest overdue), so a mistake comes back
  // the next day even when more cards are due than the session can ask.
  const cards = dueRecords.filter((review) => isRecallCard(review) && review.prompt && review.correctAnswer)
    .sort((a, b) => Number(a.lastResult === 'correct') - Number(b.lastResult === 'correct'))
    .slice(0, Math.max(5, Math.round(budget / 2)))
    .map((review) => ({ reviewKey: review.key, lessonId: review.lessonId, categoryId: review.categoryId, prompt: review.prompt, correctAnswer: review.correctAnswer, lastResult: review.lastResult === 'correct' ? 'correct' : 'wrong' }));
  // v58: a lesson holding a question missed last time first (then the longest overdue), so a
  // reading or listening mistake does not wait behind a stream of older due questions (the
  // 60-day simulation showed one waiting 13–17 days at 90 minutes).
  const contextLessons = [...new Set(dueRecords
    .filter((review) => review.source === 'lesson-book' && reviewRequiresLesson(review) && !isPracticeForm(review))
    .sort((a, b) => Number(a.lastResult === 'correct') - Number(b.lastResult === 'correct'))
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
/** Every due step (Hán tự, Ngữ pháp, Từ vựng) takes about 3 minutes. */
const OPTIONAL_STEP_MINUTES = 3;

/**
 * Adds a 3-minute "Hán tự" step (js/kanji-drills.js mountKanjiStep) when at least
 * KANJI_STEP_MIN word cards of the kanji book are due: those words are asked as readings
 * and look-alike kanji instead of plain recall cards, so they leave the recall step (a
 * recall step left empty goes). Placed after the recall step, before the lessons. Due
 * cards are taken from the same capped view of the day's reviews the plan used.
 */
export function addKanjiStep(plan, { reviews = [], now = new Date(), scheduler = null } = {}) {
  return addDueStep(plan, { kind: 'kanji', title: 'Hán tự', min: KANJI_STEP_MIN, max: KANJI_STEP_MAX, due: dueKanjiWordReviews }, { reviews, now, scheduler });
}

/**
 * A 3-minute step that asks due recall cards in drills of their own (Hán tự, Ngữ pháp, Từ
 * vựng): those cards leave the recall step (a recall step left empty goes); the step goes
 * after the recall cards (or the reviews), before any lesson, the dictation and the summary.
 * Due cards are taken from the same capped view of the day's reviews the plan used. The
 * plan is returned as it is when the step is there already or fewer than `min` cards are due.
 */
function addDueStep(plan, { kind, title, min, max, due }, { reviews = [], now = new Date(), scheduler = null } = {}) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.some((step) => step.kind === kind)) return plan;
  const visible = sessionReviews(reviews, planReviewLoad(reviews, { now, settings: scheduler }));
  const cards = due(visible, now).slice(0, max);
  if (cards.length < min) return plan;
  return insertDueStep(plan, { kind, phase: kind, title, minutes: OPTIONAL_STEP_MINUTES, keys: cards.map((review) => review.key) });
}

function insertDueStep(plan, step) {
  const taken = new Set(step.keys || []);
  const steps = plan.steps.map((entry) => (entry.kind === 'cards'
    ? { ...entry, items: entry.items.filter((item) => !taken.has(item.reviewKey)) }
    : entry)).filter((entry) => entry.kind !== 'cards' || entry.items.length)
    .map((entry) => (entry.kind === 'cards' ? { ...entry, minutes: Math.max(1, Math.ceil(entry.items.length * PHASE_MINUTES_PER_ITEM.recall)) } : entry));
  // After the recall cards (or the reviews), before any lesson and the summary.
  const firstLater = steps.findIndex((entry) => ['lesson', 'dictation', 'summary'].includes(entry.kind));
  steps.splice(firstLater < 0 ? steps.length : firstLater, 0, step);
  return { ...plan, steps };
}

/** v55: the session's "Ngữ pháp" step asks at least this many due patterns, at most GRAMMAR_STEP_MAX. */
export const GRAMMAR_STEP_MIN = 2;
export const GRAMMAR_STEP_MAX = 6;

/**
 * Adds a 3-minute "Ngữ pháp" step (js/grammar-drills.js mountGrammarStep) when at least
 * GRAMMAR_STEP_MIN grammar recall cards are due: those patterns are asked in a sentence (a
 * blank, an ordering, a connection) instead of as plain recall cards, so they leave the
 * recall step (a recall step left empty goes). Placed after the recall step and the "Hán tự"
 * step, before the lessons, like addKanjiStep.
 */
export function addGrammarStep(plan, { reviews = [], now = new Date(), scheduler = null } = {}) {
  return addDueStep(plan, { kind: 'grammar', title: 'Ngữ pháp', min: GRAMMAR_STEP_MIN, max: GRAMMAR_STEP_MAX, due: dueGrammarReviews }, { reviews, now, scheduler });
}

/** v56: the session's "Từ vựng" step asks at least this many due words, at most VOCAB_STEP_MAX. */
export const VOCAB_STEP_MIN = 3;
export const VOCAB_STEP_MAX = 8;

/**
 * Adds a 3-minute "Từ vựng" step (js/vocab-drills.js mountVocabStep) when at least
 * VOCAB_STEP_MIN word cards of the vocabulary book are due: those words are heard, typed
 * and put back in their sentences instead of turned as plain recall cards. Placed like
 * addKanjiStep.
 */
export function addVocabStep(plan, { reviews = [], now = new Date(), scheduler = null } = {}) {
  return addDueStep(plan, { kind: 'vocab', title: 'Từ vựng', min: VOCAB_STEP_MIN, max: VOCAB_STEP_MAX, due: dueVocabReviews }, { reviews, now, scheduler });
}

// --- v56: the optional steps, together ---

/** The short steps a session may add to its plan, in the order they take turns. */
const TURN_KINDS = ['vocab', 'kanji', 'grammar', 'dictation'];
/** v84: real exam questions take nobody's turn: they come by need, a set every few days. */
export const OPTIONAL_STEP_KINDS = Object.freeze([...TURN_KINDS, 'exam']);
/** How strongly the "Nghe chép" step asks for a place: it has no due cards behind it. */
export const DICTATION_NEED = 0.45;
const STEP_MAX = { vocab: VOCAB_STEP_MAX, kanji: KANJI_STEP_MAX, grammar: GRAMMAR_STEP_MAX };
const MIN_LESSON_MINUTES = 4;

/** How many optional steps a session of `minutes` holds: 1 in 15 minutes, up to 4 in 90. */
export function optionalStepCap(minutes) {
  const budget = Number(minutes) || 30;
  return budget <= 15 ? 1 : budget <= 30 ? 2 : budget <= 60 ? 3 : 4;
}

function dayNumber(day) {
  const parsed = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(parsed) ? Math.floor(parsed / 86400000) : 0;
}

/**
 * How much each optional step is needed today: a due step by its share of a full step (each
 * of its `mistakes` counts half again), the dictation at DICTATION_NEED, the exam questions at the
 * need they come with; plus a small turn of the day
 * (at most 0.3) so that steps needed alike take turns from one day to the next.
 */
export function stepScore(step, day = '', mistakes = 0) {
  const kindIndex = TURN_KINDS.indexOf(step.kind);
  const need = step.kind === 'dictation' ? DICTATION_NEED : step.kind === 'exam' ? step.need
    : ((step.keys?.length || 0) + 0.5 * mistakes) / (STEP_MAX[step.kind] || 8);
  const turn = kindIndex < 0 ? 0 : ((kindIndex + dayNumber(day)) % TURN_KINDS.length) / (TURN_KINDS.length - 1);
  return Math.round((need + 0.3 * turn) * 1000) / 1000;
}

/**
 * v56: the day's optional steps (Từ vựng, Hán tự, Ngữ pháp, Nghe chép, v84 Đề thật) chosen
 * together, so a session never grows by twelve minutes because everything is due at once:
 *   · each step that applies is a candidate (the due steps as addVocabStep/addKanjiStep/
 *     addGrammarStep build them; `dictation` is the step js/dictation-records.js
 *     addDictationStep made and `exam` the one js/session-plan.js examStep made, or null);
 *   · the highest stepScore go first, at most optionalStepCap(plan.minutes), each only while
 *     the session keeps its length with MIN_LESSON_MINUTES for every lesson (a due step's
 *     cards leave the recall step, which gives some of its time back);
 *   · v57: a turn of the day takes the first place (see below), so no step waits for ever;
 *   · v57: the first step is made room for when it does not fit: known questions and recall
 *     cards wait for tomorrow (mistakes never do), then the last new lessons; a step that
 *     still does not fit waits; v84: room is made for the exam questions too, or their longer
 *     step would never fit second (a 60-day simulation at 30 minutes: 2 days in 54);
 *   · a due step that is left out leaves its cards in the recall step, so nothing due is lost;
 *   · lesson minutes are worked out again for the time that is left.
 * The plan carries `optional: { cap, chosen: [kind], held: [kind], room: { questions, cards, lessons } }`.
 */
export function withOptionalSteps(plan, { reviews = [], now = new Date(), scheduler = null, dictation = null, exam = null } = {}) {
  if (!plan || !Array.isArray(plan.steps)) return plan;
  const base = { ...plan, steps: plan.steps.filter((step) => !OPTIONAL_STEP_KINDS.includes(step.kind)) };
  const options = { reviews, now, scheduler };
  const candidates = [
    addVocabStep(base, options), addKanjiStep(base, options), addGrammarStep(base, options),
  ].map((probe, i) => probe.steps.find((step) => step.kind === ['vocab', 'kanji', 'grammar'][i])).filter(Boolean);
  if (dictation?.kind === 'dictation') candidates.push(dictation);
  if (exam?.kind === 'exam') candidates.push(exam);
  const wrong = new Set((Array.isArray(reviews) ? reviews : []).filter((review) => review?.lastResult && review.lastResult !== 'correct').map((review) => review.key));
  const ranked = candidates.map((step) => ({ step, score: stepScore(step, plan.day, (step.keys || []).filter((key) => wrong.has(key)).length) }))
    .sort((a, b) => b.score - a.score || OPTIONAL_STEP_KINDS.indexOf(a.step.kind) - OPTIONAL_STEP_KINDS.indexOf(b.step.kind));
  const cap = optionalStepCap(plan.minutes);
  const budget = Number(plan.minutes) || 30;
  const chosen = [];
  const room = { questions: 0, cards: 0, lessons: [] };
  let next = base;
  // v57: a turn of the day, so no step waits for ever behind steps with more due cards (a
  // 60-day simulation saw Nghe chép chosen once in 58 days of 30 minutes): the candidates take
  // turns for the first place — every day in a session of two places or more, every other day
  // in one of 15 minutes. The other places go by need.
  const day = dayNumber(plan.day);
  // v58: the turn goes round the fixed list of kinds (a kind not offered today hands it to the
  // next one), so a day with fewer candidates does not shift whose turn it is.
  const turn = cap >= 2 ? day : day % 2 ? Math.floor(day / 2) : -1;
  const offeredKinds = new Set(candidates.map((step) => step.kind));
  const turnKind = turn < 0 ? '' : TURN_KINDS.map((_, i) => TURN_KINDS[(turn + i) % TURN_KINDS.length]).find((kind) => offeredKinds.has(kind)) || '';
  const byNeed = ranked.map((entry) => entry.step);
  const turnStep = byNeed.find((step) => step.kind === turnKind);
  const queue = turnStep ? [turnStep, ...byNeed.filter((step) => step !== turnStep)] : byNeed;
  for (const step of queue) {
    if (chosen.length >= cap) break;
    let trial = placeOptionalStep(next, step);
    const made = { questions: 0, cards: 0, lessons: [] };
    if ((!chosen.length || step.kind === 'exam') && overBudget(trial, budget) > 0) trial = makeRoom(trial, budget, made);
    if (overBudget(trial, budget) > 0) continue;
    next = trial;
    chosen.push(step);
    Object.assign(room, { questions: room.questions + made.questions, cards: (room.cards || 0) + made.cards, lessons: [...room.lessons, ...made.lessons] });
  }
  const lessons = next.steps.filter((step) => step.kind === 'lesson').length;
  if (lessons) {
    const each = Math.max(MIN_LESSON_MINUTES, Math.floor((budget - fixedMinutes(next.steps)) / lessons));
    next = { ...next, steps: next.steps.map((step) => (step.kind === 'lesson' ? { ...step, minutes: each } : step)) };
  }
  return {
    ...next,
    optional: { cap, chosen: chosen.map((step) => step.kind), held: ranked.map((entry) => entry.step.kind).filter((kind) => !chosen.some((step) => step.kind === kind)), room },
  };
}

/** Minutes of every step but the lessons, whose time is what is left. */
const fixedMinutes = (steps) => steps.filter((step) => step.kind !== 'lesson').reduce((sum, step) => sum + (Number(step.minutes) || 0), 0);

/** By how many minutes a plan runs past `budget` with MIN_LESSON_MINUTES for each lesson. */
function overBudget(plan, budget) {
  const lessons = plan.steps.filter((step) => step.kind === 'lesson').length;
  return fixedMinutes(plan.steps) + lessons * MIN_LESSON_MINUTES - budget;
}

/** A due step after the recall cards (before the lessons); the dictation before the summary. */
function placeOptionalStep(plan, step) {
  if (step.kind !== 'dictation') return insertDueStep(plan, step);
  const steps = [...plan.steps];
  const summaryAt = steps.findIndex((entry) => entry.kind === 'summary');
  steps.splice(summaryAt < 0 ? steps.length : summaryAt, 0, step);
  return { ...plan, steps };
}

/**
 * Room for the first optional step of a full session: the known questions at the end of the
 * review step wait for another day (they stay due; mistakes are always asked), then the
 * last new lessons (tomorrow's plan offers them again), then (v58) all but one lesson review in
 * context.
 */
function makeRoom(plan, budget, room) {
  let steps = plan.steps.map((step) => (Array.isArray(step.items) ? { ...step, items: [...step.items] } : step));
  const over = () => overBudget({ steps }, budget);
  // Known items wait, mistakes never: the review's known questions, then the warm-up's, then
  // the recall cards answered right last time.
  for (const phase of ['review', 'warmup', 'recall']) {
    const step = steps.find((entry) => entry.phase === phase);
    while (step && step.items.length && over() > 0) {
      const at = step.items.findLastIndex((item) => item.lastResult === 'correct');
      if (at < 0) break;
      step.items.splice(at, 1);
      step.minutes = Math.max(1, Math.ceil(step.items.length * PHASE_MINUTES_PER_ITEM[phase]));
      if (phase === 'recall') room.cards += 1;
      else room.questions += 1;
    }
  }
  steps = steps.filter((step) => !Array.isArray(step.items) || step.items.length);
  while (over() > 0) {
    const at = steps.findLastIndex((step) => step.kind === 'lesson' && step.phase === 'new');
    if (at < 0) break;
    room.lessons.push(steps[at].lessonId);
    steps.splice(at, 1);
  }
  // v58: then a second lesson review in context (its questions stay due, a lesson with a
  // mistake first tomorrow), so a 15-minute day of two context lessons still has a turn.
  while (over() > 0 && steps.filter((step) => step.kind === 'lesson').length > 1) {
    const at = steps.findLastIndex((step) => step.kind === 'lesson' && step.phase === 'context');
    if (at < 0) break;
    room.lessons.push(steps[at].lessonId);
    steps.splice(at, 1);
  }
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
      diagnosticsStore.recordSession({ kind: 'study', phase: 'started' });
      return write({ ...plan, stepIndex: 0, itemIndex: 0, results: emptyResults(), startedAt: new Date(now).toISOString() });
    },
    update(patch) {
      const session = read();
      return session ? write({ ...session, ...patch }) : null;
    },
    finish(now = new Date()) {
      const session = read();
      if (session && !session.finishedAt) diagnosticsStore.recordSession({ kind: 'study', phase: 'completed' });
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
