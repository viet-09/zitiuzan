// js/review-load.js — scheduler settings and the daily review load (pure, no DOM).
//
// Settings live in the account-scoped settings (n2_settings_v2) as
//   scheduler: { fsrs, retention, reviewsPerDay, newLessonsPerDay, spreadBacklog, backlogDays }
// and are read through normalizeScheduler, so a missing or damaged value means the defaults.
//
// The load plan never changes a due date. It only decides which due items today's session
// offers: today's own reviews first, and — after a long break — an even share of the
// overdue backlog, so 300 overdue items become ~43 a day for a week instead of one wall.
// Mistakes made today always come back the same day and are never counted against the cap;
// v58: so do the mistakes of the last RECENT_MISTAKE_DAYS days, which a spread backlog would
// otherwise push back (a 60-day simulation showed one waiting 20 days).

import { addDays, dayKey, parseDayKey } from './local-days.js';
import { dueCutoff, getDueReviews, isRetentionEvidence } from './learning-engine.js';
import { DEFAULT_RETENTION, MAX_RETENTION, MIN_RETENTION, clampRetention, recallNow } from './fsrs.js';

export const REVIEW_CAP_OPTIONS = Object.freeze([30, 50, 100, 200, 500]);
export const NEW_LESSON_OPTIONS = Object.freeze([1, 2, 3, 5, 8]);
export const BACKLOG_DAY_OPTIONS = Object.freeze([3, 5, 7, 14]);
export const RETENTION_OPTIONS = Object.freeze([0.8, 0.85, 0.9, 0.95]);
/** A mistake answered this recently (rolling days) is never deferred and never charged to the cap. */
export const RECENT_MISTAKE_DAYS = 2;
/** A backlog smaller than this is simply done today. */
export const BACKLOG_TRIGGER = 30;

export const SCHEDULER_DEFAULTS = Object.freeze({
  fsrs: true,
  retention: DEFAULT_RETENTION,
  reviewsPerDay: 100,
  newLessonsPerDay: 3,
  spreadBacklog: true,
  backlogDays: 7,
});

const pick = (value, options, fallback) => (options.includes(Number(value)) ? Number(value) : fallback);

export function normalizeScheduler(value) {
  const source = value && typeof value === 'object' ? value : {};
  const retention = Number(source.retention);
  return {
    fsrs: source.fsrs !== false,
    retention: Number.isFinite(retention) && retention >= MIN_RETENTION && retention <= MAX_RETENTION ? clampRetention(retention) : DEFAULT_RETENTION,
    reviewsPerDay: pick(source.reviewsPerDay, REVIEW_CAP_OPTIONS, SCHEDULER_DEFAULTS.reviewsPerDay),
    newLessonsPerDay: pick(source.newLessonsPerDay, NEW_LESSON_OPTIONS, SCHEDULER_DEFAULTS.newLessonsPerDay),
    spreadBacklog: source.spreadBacklog !== false,
    backlogDays: pick(source.backlogDays, BACKLOG_DAY_OPTIONS, SCHEDULER_DEFAULTS.backlogDays),
  };
}

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : NaN;
};

/**
 * When today's own reviews fill the cap, the backlog still gets this share of what is left,
 * so a long-overdue item cannot wait behind a steady stream of new due dates for ever.
 */
export const BACKLOG_RESERVE = 0.25;

/** Higher first: wrong last time, then the items most likely still remembered (cheapest to save). */
function backlogOrder(now) {
  const score = (review) => (review.lastResult === 'wrong' ? 2 : 0) + (recallNow(review, now) ?? 0);
  return (a, b) => score(b) - score(a) || time(a.dueAt) - time(b.dueAt) || String(a.key).localeCompare(String(b.key));
}

/**
 * Today's review load.
 * @returns {{ total: number, quota: number, remaining: number, doneToday: number, backlog: number,
 *   spread: boolean, perDay: number, daysToClear: number, offered: object[], deferred: object[], deferredKeys: Set<string> }}
 *   `offered` is what a session may ask today (mistakes of the last RECENT_MISTAKE_DAYS days first,
 *   on top of the cap), `deferred` waits for a later day.
 */
export function planReviewLoad(reviews, { now = new Date(), settings } = {}) {
  const s = normalizeScheduler(settings);
  const today = dayKey(now);
  const startOfToday = parseDayKey(today).getTime();
  const evidence = (Array.isArray(reviews) ? reviews : []).filter(isRetentionEvidence);
  const due = getDueReviews(evidence, now);
  const answeredToday = (review) => time(review.lastReviewedAt) >= startOfToday;
  const todayMistakes = due.filter((review) => review.lastResult === 'wrong' && answeredToday(review));
  const mistakeKeys = new Set(todayMistakes.map((review) => review.key));
  const scheduled = due.filter((review) => !mistakeKeys.has(review.key));
  const overdue = scheduled.filter((review) => time(review.dueAt) < startOfToday);
  const fresh = scheduled.filter((review) => time(review.dueAt) >= startOfToday);
  // Reviews already done today: records that were due by today before this answer (not first
  // answers, and not items re-answered early in a lesson, which no plan asked for).
  const endOfToday = dueCutoff(now);
  const done = evidence.filter((review) => answeredToday(review) && Number(review.attempts) > 1
    && Number.isFinite(time(review.prevDueAt)) && time(review.prevDueAt) <= endOfToday);
  const doneOverdue = done.filter((review) => time(review.prevDueAt) < startOfToday).length;
  const backlog = overdue.length + doneOverdue;
  const spread = s.spreadBacklog && backlog >= BACKLOG_TRIGGER;
  const perDay = spread ? Math.ceil(backlog / s.backlogDays) : backlog;
  const quota = Math.min(s.reviewsPerDay, fresh.length + (done.length - doneOverdue) + perDay);
  const remaining = Math.max(0, quota - done.length);
  // Today's own reviews first, then the backlog's share. When today's own reviews alone fill
  // the cap, the backlog keeps a quarter of it, so nothing overdue waits for ever.
  const backlogWant = Math.max(0, Math.min(overdue.length, perDay - doneOverdue));
  let backlogTake = Math.min(backlogWant, remaining);
  if (fresh.length + backlogTake > remaining) {
    backlogTake = Math.min(backlogWant, Math.max(remaining - fresh.length, Math.ceil(remaining * BACKLOG_RESERVE)));
  }
  const freshSorted = fresh.sort((a, b) => time(a.dueAt) - time(b.dueAt));
  const freshTake = Math.min(freshSorted.length, remaining - backlogTake);
  // The backlog's share: mostly the items most worth saving, and a quarter (at least one)
  // from the longest-waiting end, so a weak item is never pushed back day after day.
  const byWorth = [...overdue].sort(backlogOrder(now));
  const oldestCount = backlogTake >= 2 ? Math.max(1, Math.floor(backlogTake / 4)) : 0;
  const worthPicks = byWorth.slice(0, backlogTake - oldestCount);
  const picked = new Set(worthPicks.map((review) => review.key));
  const oldestPicks = byWorth.filter((review) => !picked.has(review.key))
    .sort((a, b) => time(a.dueAt) - time(b.dueAt) || String(a.key).localeCompare(String(b.key)))
    .slice(0, oldestCount);
  for (const review of oldestPicks) picked.add(review.key);
  const offeredScheduled = [...freshSorted.slice(0, freshTake), ...worthPicks, ...oldestPicks];
  const held = [...freshSorted.slice(freshTake), ...byWorth.filter((review) => !picked.has(review.key))];
  // v58: a mistake of the last RECENT_MISTAKE_DAYS days that the cap or the spread would hold
  // back comes today anyway, on top of the cap, after today's own mistakes.
  const recentSince = new Date(now).getTime() - RECENT_MISTAKE_DAYS * 86_400_000;
  const isRecentMistake = (review) => review.lastResult === 'wrong' && time(review.lastReviewedAt) >= recentSince;
  const recentMistakes = held.filter(isRecentMistake);
  const deferred = held.filter((review) => !isRecentMistake(review));
  const leftAfterToday = Math.max(0, backlog - Math.min(backlog, perDay));
  return {
    total: due.length,
    quota,
    remaining,
    doneToday: done.length,
    backlog,
    spread,
    perDay,
    daysToClear: backlog ? Math.ceil(backlog / Math.max(1, Math.min(perDay, s.reviewsPerDay))) : 0,
    leftAfterToday,
    offered: [...todayMistakes, ...recentMistakes, ...offeredScheduled],
    deferred,
    deferredKeys: new Set(deferred.map((review) => review.key)),
  };
}

/** The records a session may use today: everything except the due items the plan defers. */
export function visibleReviews(reviews, plan) {
  if (!plan?.deferredKeys?.size) return Array.isArray(reviews) ? reviews : [];
  return (Array.isArray(reviews) ? reviews : []).filter((review) => !plan.deferredKeys.has(review.key));
}

/**
 * New lessons the session may still start today. A backlog does not stop new lessons:
 * reading and listening coverage matters for the exam (see studyPriorities), and the
 * backlog is already capped by its daily share.
 */
export function newLessonAllowance({ settings, lessonsToday = 0 } = {}) {
  const s = normalizeScheduler(settings);
  return Math.max(0, s.newLessonsPerDay - Math.max(0, Number(lessonsToday) || 0));
}

/**
 * Planned reviews for each of the next `days` days: items falling due that day plus the
 * backlog's share, never more than the daily cap (what does not fit moves to the next day).
 * Items are counted once, on the day FSRS (or the old scheduler) set; answering them will
 * schedule them again, which a forecast cannot know yet.
 */
export function plannedForecast(reviews, { now = new Date(), settings, days = 7 } = {}) {
  const s = normalizeScheduler(settings);
  const plan = planReviewLoad(reviews, { now, settings: s });
  const today = dayKey(now);
  const startOfToday = parseDayKey(today).getTime();
  const incoming = Array.from({ length: days }, () => 0);
  for (const review of (Array.isArray(reviews) ? reviews : []).filter(isRetentionEvidence)) {
    const due = time(review.dueAt);
    if (!Number.isFinite(due) || due < startOfToday) continue;
    const offset = Math.round((parseDayKey(dayKey(new Date(due))).getTime() - startOfToday) / 86_400_000);
    if (offset >= 0 && offset < days) incoming[offset] += 1;
  }
  // Today: what is left of today's plan (today's mistakes included).
  incoming[0] = 0;
  let backlog = plan.backlog - Math.min(plan.backlog, plan.perDay);
  let carry = plan.deferred.length - backlog > 0 ? plan.deferred.length - backlog : 0;
  const result = [{ day: today, count: plan.offered.length, deferred: plan.deferred.length }];
  for (let offset = 1; offset < days; offset += 1) {
    const share = plan.spread ? Math.min(backlog, plan.perDay) : backlog;
    const wanted = incoming[offset] + carry + share;
    const count = Math.min(s.reviewsPerDay, wanted);
    backlog -= share;
    carry = wanted - count;
    result.push({ day: addDays(today, offset), count, deferred: carry + backlog });
  }
  return result;
}

/** Mean predicted recall over every graded item now (null with none): the FSRS view of "how much is still there". */
export function averageRecall(reviews, now = new Date()) {
  let sum = 0;
  let count = 0;
  for (const review of (Array.isArray(reviews) ? reviews : []).filter(isRetentionEvidence)) {
    const recall = recallNow(review, now);
    if (recall == null) continue;
    sum += recall;
    count += 1;
  }
  return count ? sum / count : null;
}
