// js/fsrs.js — FSRS-5 memory model (pure, no DOM, no storage).
//
// FSRS models each item with a stability S (days until recall probability falls to 90%)
// and a difficulty D (1–10). After every answer it predicts how likely the learner was
// to remember (retrievability R), updates S and D, and schedules the next review for the
// day R is expected to fall to the target retention. Formulas and default weights are the
// published FSRS-5 ones (open-spaced-repetition/fsrs4anki, "The Algorithm", FSRS-5):
//   R(t, S)     = (1 + F·t/S)^C            F = 19/81, C = −0.5
//   I(r, S)     = S/F · (r^(1/C) − 1)      (I = S when r = 0.9)
//   S0(G)       = w[G−1]
//   D0(G)       = w4 − e^(w5·(G−1)) + 1
//   D'(D, G)    = w7·D0(4) + (1 − w7)·(D − w6·(G−3)·(10 − D)/9)
//   S'r         = S·(e^w8·(11 − D)·S^−w9·(e^(w10·(1−R)) − 1)·hard·easy + 1)
//   S'f         = min(w11·D^−w12·((S+1)^w13 − 1)·e^(w14·(1−R)), S / e^(w17·w18))
//   S'short     = S·e^(w17·(G − 3 + w18))           (same-day review)
//
// The app asks questions, not timed flashcards, so it adds three rules of its own:
//   * a wrong answer is due again at once (it joins today's mistakes, as before);
//   * a second right answer within a day of the last one never moves an item that is not
//     due yet sooner or later — re-answering the same question in one sitting is not
//     spacing. An item that IS due today always moves on after a right answer, even when
//     the last answer was less than 24 hours ago (an evening fix reviewed the next
//     morning), or it would stay due for good;
//   * a right answer never brings the due date forward.
// A card also counts `run`, the right answers in a row since the last wrong one, which the
// mistake notebook (js/mistake-notebook.js) reads on a device that did not see them.

export const FSRS_WEIGHTS = Object.freeze([
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
]);
export const DECAY = -0.5;
export const FACTOR = 19 / 81;
export const RATING = Object.freeze({ again: 1, hard: 2, good: 3, easy: 4 });
export const STATES = Object.freeze(['new', 'learning', 'review', 'relearning']);
export const DEFAULT_RETENTION = 0.9;
export const MIN_RETENTION = 0.8;
export const MAX_RETENTION = 0.95;
/** No item waits longer than a year: the JLPT is at most a few months away for most learners. */
export const MAX_INTERVAL_DAYS = 365;
const MIN_STABILITY = 0.01;
const MAX_STABILITY = 36500;
const DAY_MS = 86_400_000;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

export function clampRetention(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_RETENTION;
  return Math.round(clamp(number, MIN_RETENTION, MAX_RETENTION) * 100) / 100;
}

/** 'again'|'hard'|'good'|'easy' or 1–4 → 1–4 (anything else is Good). */
export function toRating(grade) {
  if (typeof grade === 'number' && grade >= 1 && grade <= 4) return Math.round(grade);
  return RATING[String(grade || '').toLowerCase()] || RATING.good;
}

/** Probability of recall after `elapsedDays` for an item of stability `stability`. */
export function retrievability(elapsedDays, stability) {
  const t = Math.max(0, Number(elapsedDays) || 0);
  const s = Math.max(MIN_STABILITY, Number(stability) || MIN_STABILITY);
  return (1 + (FACTOR * t) / s) ** DECAY;
}

/** Days from the review until recall probability reaches `retention` (unrounded). */
export function rawInterval(stability, retention = DEFAULT_RETENTION) {
  const r = clampRetention(retention);
  return (Math.max(MIN_STABILITY, stability) / FACTOR) * (r ** (1 / DECAY) - 1);
}

/** Whole days to the next review, at least 1 and at most `maxInterval`. */
export function nextInterval(stability, retention = DEFAULT_RETENTION, maxInterval = MAX_INTERVAL_DAYS) {
  return clamp(Math.round(rawInterval(stability, retention)), 1, Math.max(1, maxInterval));
}

export function initStability(rating, w = FSRS_WEIGHTS) {
  return Math.max(MIN_STABILITY, w[toRating(rating) - 1]);
}

export function initDifficulty(rating, w = FSRS_WEIGHTS) {
  return clamp(w[4] - Math.exp(w[5] * (toRating(rating) - 1)) + 1, 1, 10);
}

export function nextDifficulty(difficulty, rating, w = FSRS_WEIGHTS) {
  const g = toRating(rating);
  const delta = -w[6] * (g - 3);
  const damped = difficulty + (delta * (10 - difficulty)) / 9;
  // Mean reversion towards the difficulty of a first "Easy" keeps D from sticking at 10.
  const unclamped = w[7] * initDifficulty(RATING.easy, w) + (1 - w[7]) * damped;
  return clamp(unclamped, 1, 10);
}

export function nextRecallStability(difficulty, stability, recall, rating, w = FSRS_WEIGHTS) {
  const g = toRating(rating);
  const hardPenalty = g === RATING.hard ? w[15] : 1;
  const easyBonus = g === RATING.easy ? w[16] : 1;
  return clamp(stability * (
    Math.exp(w[8]) * (11 - difficulty) * stability ** -w[9] * (Math.exp(w[10] * (1 - recall)) - 1) * hardPenalty * easyBonus + 1
  ), MIN_STABILITY, MAX_STABILITY);
}

export function nextForgetStability(difficulty, stability, recall, w = FSRS_WEIGHTS) {
  const longTerm = w[11] * difficulty ** -w[12] * ((stability + 1) ** w[13] - 1) * Math.exp(w[14] * (1 - recall));
  const shortTerm = stability / Math.exp(w[17] * w[18]);
  return clamp(Math.min(longTerm, shortTerm), MIN_STABILITY, MAX_STABILITY);
}

export function shortTermStability(stability, rating, w = FSRS_WEIGHTS) {
  return clamp(stability * Math.exp(w[17] * (toRating(rating) - 3 + w[18])), MIN_STABILITY, MAX_STABILITY);
}

/** A stored card made safe, or null when it is not a usable card. */
export function normalizeCard(card) {
  if (!card || typeof card !== 'object') return null;
  const { s, d } = card;
  const at = Date.parse(card.at);
  if (!finite(s) || !finite(d) || !Number.isFinite(at) || s <= 0 || d < 1 || d > 10) return null;
  const state = STATES.includes(card.state) && card.state !== 'new' ? card.state : 'review';
  return {
    s: clamp(s, MIN_STABILITY, MAX_STABILITY),
    d: clamp(d, 1, 10),
    reps: Math.max(1, Math.floor(Number(card.reps) || 1)),
    lapses: Math.max(0, Math.floor(Number(card.lapses) || 0)),
    run: Math.max(0, Math.min(999, Math.floor(Number(card.run) || 0))),
    state,
    at: new Date(at).toISOString(),
  };
}

/** Rounded for storage: four significant decimals is far more than the model's precision. */
export function compactCard(card) {
  const round = (value) => Math.round(value * 10000) / 10000;
  return { s: round(card.s), d: round(card.d), reps: card.reps, lapses: card.lapses, run: card.run || 0, state: card.state, at: card.at };
}

/** FNV-1a: a stable, cheap hash (the fuzz below, js/data-transfer.js). */
export function hash(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

/**
 * Spreads intervals of a week or more by up to ±5% (at least ±1 day), the same way for the same
 * item and review count, so items learned together do not all fall due on one day.
 */
export function fuzzInterval(interval, seed, maxInterval = MAX_INTERVAL_DAYS) {
  if (!seed || interval < 7) return interval;
  const spread = Math.max(1, Math.round(interval * 0.05));
  const offset = (hash(String(seed)) % (2 * spread + 1)) - spread;
  return clamp(interval + offset, 6, Math.max(6, maxInterval));
}

/**
 * Applies one answer to a card.
 * @param {object|null} card  normalized card, or null for an item answered for the first time
 * @param {number|string} grade  1–4 or 'again'|'hard'|'good'|'easy'
 * @param {{ now?: Date, retention?: number, weights?: number[], maxInterval?: number,
 *           previousDueAt?: string, fuzzSeed?: string, dayStart?: number, dayEnd?: number }} options
 *   `dayStart`/`dayEnd` bound the learner's local calendar day (ms); without them the day is
 *   taken as "the 24 hours since the last answer" and "due" as "due by now".
 * @returns {{ card: object, intervalDays: number, dueAt: string, recall: number|null, sameDay: boolean }}
 */
export function reviewCard(card, grade, {
  now = new Date(), retention = DEFAULT_RETENTION, weights = FSRS_WEIGHTS, maxInterval = MAX_INTERVAL_DAYS,
  previousDueAt = '', fuzzSeed = '', dayStart, dayEnd,
} = {}) {
  const w = weights;
  const g = toRating(grade);
  const nowTime = (now instanceof Date ? now : new Date(now)).getTime();
  const at = new Date(nowTime).toISOString();
  const current = normalizeCard(card);
  let next;
  let recall = null;
  let sameDay = false;
  let keepSchedule = false;
  const previousDue = Date.parse(previousDueAt);
  const endOfDay = finite(dayEnd) ? dayEnd : nowTime;
  // Was the item due today before this answer? (No due date known: treat it as not due.)
  const wasDue = Number.isFinite(previousDue) && previousDue <= endOfDay;

  if (!current) {
    next = {
      s: initStability(g, w), d: initDifficulty(g, w), reps: 1, lapses: 0, run: g === RATING.again ? 0 : 1,
      state: g === RATING.again ? 'learning' : 'review', at,
    };
  } else {
    const elapsed = Math.max(0, (nowTime - Date.parse(current.at)) / DAY_MS);
    recall = retrievability(elapsed, current.s);
    sameDay = elapsed < 1;
    const sameCalendarDay = finite(dayStart) ? Date.parse(current.at) >= dayStart : sameDay;
    const learning = current.state === 'learning' || current.state === 'relearning';
    let s;
    let d = nextDifficulty(current.d, g, w);
    let state = 'review';
    let lapses = current.lapses;
    if (g === RATING.again) {
      s = sameDay && learning ? shortTermStability(current.s, g, w) : nextForgetStability(current.d, current.s, recall, w);
      if (current.state === 'review') lapses += 1;
      state = current.state === 'review' || current.state === 'relearning' ? 'relearning' : 'learning';
    } else if (sameDay && learning) {
      s = shortTermStability(current.s, g, w);
    } else if (sameDay && !wasDue) {
      // Re-answering a scheduled item within the day: memory has not been spaced, so nothing moves.
      s = current.s;
      d = current.d;
      keepSchedule = true;
    } else if (sameCalendarDay) {
      // A due review item answered again on the day of its last answer: FSRS-5's same-day rule.
      s = shortTermStability(current.s, g, w);
    } else {
      s = nextRecallStability(current.d, current.s, recall, g, w);
    }
    next = { s, d, reps: current.reps + 1, lapses, run: g === RATING.again ? 0 : current.run + 1, state, at };
  }

  let intervalDays;
  let dueTime;
  if (g === RATING.again) {
    intervalDays = 0;
    dueTime = nowTime;
  } else if (keepSchedule && Number.isFinite(previousDue)) {
    intervalDays = Math.max(0, Math.round((previousDue - Date.parse(current.at)) / DAY_MS));
    dueTime = previousDue;
  } else {
    intervalDays = fuzzInterval(nextInterval(next.s, retention, maxInterval), fuzzSeed && `${fuzzSeed}:${next.reps}`, maxInterval);
    dueTime = nowTime + intervalDays * DAY_MS;
    // A right answer never brings an item forward.
    if (Number.isFinite(previousDue) && previousDue > dueTime) {
      dueTime = previousDue;
      intervalDays = Math.round((previousDue - nowTime) / DAY_MS);
    }
  }
  return { card: compactCard(next), intervalDays, dueAt: new Date(dueTime).toISOString(), recall, sameDay };
}

/**
 * A card for a record scheduled by the old multiplier scheduler (×2.2 on a right answer,
 * capped at 60 days; 0 after a wrong one). The record's due date is NOT changed: the card
 * only says how strong the memory is, so the queue looks the same the day FSRS is turned on.
 *   S = the interval the old scheduler gave after the last right answer (at 90% retention
 *       FSRS waits exactly S days, so the next review continues the old rhythm), or the
 *       first-"Again" stability after a wrong one.
 *   D = first-"Good" difficulty moved by the item's smoothed error rate.
 * Returns null for a record with no graded answer.
 */
export function cardFromLegacy(review, w = FSRS_WEIGHTS) {
  const attempts = Math.max(0, Math.floor(Number(review?.attempts) || 0));
  const interval = Math.max(0, Number(review?.intervalDays) || 0);
  // Very old records may lack the answer time: the old scheduler set due = answer + interval.
  const at = Date.parse(review?.lastReviewedAt) || (Date.parse(review?.dueAt) - interval * DAY_MS);
  if (!attempts || !Number.isFinite(at) || at <= 0) return null;
  const lapses = Math.min(attempts, Math.max(0, Math.floor(Number(review?.lapses) || 0)));
  const correct = Math.min(attempts, Math.max(0, Math.floor(Number(review?.correctAttempts) || 0)));
  const right = review?.lastResult === 'correct';
  const errorRate = (lapses + 1) / (attempts + 4); // a 25% prior, so one answer says little
  const d = clamp(initDifficulty(RATING.good, w) + (errorRate - 0.25) * 10, 1, 10);
  let s;
  let state;
  if (right && interval > 0) {
    s = interval;
    state = 'review';
  } else if (right) {
    // Right, but reset to "due now" (an answer-key fix): treat it like a first right answer.
    s = initStability(RATING.good, w);
    state = 'review';
  } else {
    s = initStability(RATING.again, w);
    state = correct > 0 ? 'relearning' : 'learning';
  }
    // Right answers in a row since the last wrong one, as the old intervals imply (1 → 3 → 7 days).
  const run = !right ? 0 : interval >= 7 ? 3 : interval >= 3 ? 2 : 1;
  return compactCard({ s, d, reps: attempts, lapses, run, state, at: new Date(at).toISOString() });
}

/** The record's card if it belongs to its latest answer, else one derived from the legacy fields. */
export function cardForReview(review, w = FSRS_WEIGHTS) {
  const stored = normalizeCard(review?.fsrs);
  const at = Date.parse(review?.lastReviewedAt);
  if (stored && Number.isFinite(at) && Date.parse(stored.at) === at) return stored;
  return cardFromLegacy(review, w);
}

/** Probability the learner still remembers the item now (null when it has no answer yet). */
export function recallNow(review, now = new Date()) {
  const card = cardForReview(review);
  if (!card) return null;
  const nowTime = (now instanceof Date ? now : new Date(now)).getTime();
  return retrievability(Math.max(0, (nowTime - Date.parse(card.at)) / DAY_MS), card.s);
}
