// js/study-stats.js — aggregations behind the stats page (pure, no DOM).
// Inputs are the per-day activity log (js/activity-log.js) and the review
// records (js/learning-state.js). Days before the log existed are estimated
// from each review's latest answer, so a learner who studied before this page
// shipped still sees their history; those days are flagged `estimated`.

import { addDays, dayKey, diffDays, isDayKey, weekStart } from './local-days.js';
import { normalizeDay } from './activity-log.js';
import { dueCutoff, isRetentionEvidence } from './learning-engine.js';

export const HEATMAP_WEEKS = 16;
export const TREND_WEEKS = 8;
export const FORECAST_DAYS = 7;
export const SKILL_ORDER = Object.freeze(['kanji', 'vocabulary', 'grammar', 'reading', 'listening']);

/** Per-day entries derived from review records, for days before `beforeDay`. */
export function estimateDaysFromReviews(reviews, beforeDay) {
  const days = {};
  for (const review of Array.isArray(reviews) ? reviews : []) {
    const at = Date.parse(review?.lastReviewedAt);
    if (!Number.isFinite(at) || !(Number(review.attempts) > 0)) continue;
    const key = dayKey(new Date(at));
    if (!key || (beforeDay && key >= beforeDay)) continue;
    const day = days[key] ||= normalizeDay(null);
    const category = review.categoryId || 'other';
    const correct = review.lastResult === 'correct';
    day.a += 1;
    day.n[category] = (day.n[category] || 0) + 1;
    if (correct) day.c += 1;
    else day.w[category] = (day.w[category] || 0) + 1;
  }
  return days;
}

/**
 * One entry per day for the `days` days ending today (oldest first):
 * { day, seconds, minutes, lessons, answered, correct, answeredBy, wrongBy, estimated }.
 */
export function dailySeries(log, reviews = [], { now = new Date(), days = HEATMAP_WEEKS * 7 } = {}) {
  const today = dayKey(now);
  const since = isDayKey(log?.since) ? log.since : today;
  const estimated = estimateDaysFromReviews(reviews, since);
  const series = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const key = addDays(today, -offset);
    const isEstimate = key < since;
    const entry = normalizeDay(isEstimate ? estimated[key] : log?.days?.[key]);
    series.push({
      day: key,
      seconds: entry.s,
      minutes: Math.floor(entry.s / 60),
      lessons: entry.l.length,
      answered: entry.a,
      correct: entry.c,
      answeredBy: entry.n,
      wrongBy: entry.w,
      estimated: isEstimate && entry.a > 0,
    });
  }
  return series;
}

/** Activity points for a day: a minute is 1, a finished lesson 5, an answer ½. */
export function activityPoints(day) {
  return (day?.minutes || 0) + (day?.lessons || 0) * 5 + (day?.answered || 0) / 2;
}

/** Heatmap shade 0–4 on fixed thresholds, so a level means the same thing every week. */
export function activityLevel(day) {
  const points = activityPoints(day);
  if (points <= 0) return 0;
  if (points < 10) return 1;
  if (points < 25) return 2;
  if (points < 45) return 3;
  return 4;
}

/**
 * Columns of Monday-first weeks, the last one holding today. Days after today
 * are present with `future: true` so every column has seven rows.
 */
export function buildHeatmap(series, { now = new Date(), weeks = HEATMAP_WEEKS } = {}) {
  const today = dayKey(now);
  const byDay = new Map((series || []).map((day) => [day.day, day]));
  const lastMonday = weekStart(today);
  const columns = [];
  const totals = { activeDays: 0, minutes: 0, lessons: 0, answered: 0, days: 0 };
  for (let w = weeks - 1; w >= 0; w -= 1) {
    const start = addDays(lastMonday, -7 * w);
    const cells = [];
    for (let d = 0; d < 7; d += 1) {
      const key = addDays(start, d);
      if (key > today) { cells.push({ day: key, future: true, level: 0 }); continue; }
      const day = byDay.get(key) || { day: key, minutes: 0, lessons: 0, answered: 0, correct: 0 };
      const level = activityLevel(day);
      totals.days += 1;
      if (level) totals.activeDays += 1;
      totals.minutes += day.minutes || 0;
      totals.lessons += day.lessons || 0;
      totals.answered += day.answered || 0;
      cells.push({ ...day, future: false, level });
    }
    columns.push({ start, cells });
  }
  return { columns, totals };
}

/** Consecutive active days ending today (or yesterday, so an unfinished today does not break it). */
export function activeStreak(series, now = new Date()) {
  const active = new Set((series || []).filter((day) => activityLevel(day) > 0).map((day) => day.day));
  let key = dayKey(now);
  if (!active.has(key)) key = addDays(key, -1);
  let streak = 0;
  while (active.has(key)) { streak += 1; key = addDays(key, -1); }
  return streak;
}

/** Monday-first weekly totals for the last `weeks` weeks (oldest first). */
export function weeklyBuckets(series, { now = new Date(), weeks = TREND_WEEKS } = {}) {
  const currentWeek = weekStart(dayKey(now));
  const buckets = [];
  for (let w = weeks - 1; w >= 0; w -= 1) {
    const start = addDays(currentWeek, -7 * w);
    buckets.push({ start, end: addDays(start, 6), answered: 0, correct: 0, wrong: 0, wrongBy: {}, minutes: 0, lessons: 0, estimated: false });
  }
  for (const day of series || []) {
    const index = Math.floor(diffDays(buckets[0].start, day.day) / 7);
    const bucket = buckets[index];
    if (!bucket) continue;
    bucket.answered += day.answered || 0;
    bucket.correct += day.correct || 0;
    bucket.minutes += day.minutes || 0;
    bucket.lessons += day.lessons || 0;
    if (day.estimated) bucket.estimated = true;
    for (const [category, count] of Object.entries(day.wrongBy || {})) {
      bucket.wrongBy[category] = (bucket.wrongBy[category] || 0) + count;
      bucket.wrong += count;
    }
  }
  for (const bucket of buckets) bucket.accuracy = bucket.answered ? Math.round((bucket.correct / bucket.answered) * 100) : null;
  return buckets;
}

/**
 * Review items falling due on each of the next `days` days. Today's count
 * includes everything overdue — that is what the review queue shows today.
 */
export function reviewForecast(reviews, { now = new Date(), days = FORECAST_DAYS } = {}) {
  const today = dayKey(now);
  const counts = Array.from({ length: days }, (_, offset) => ({ day: addDays(today, offset), count: 0 }));
  const todayCutoff = dueCutoff(now);
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!isRetentionEvidence(review)) continue;
    const due = Date.parse(review.dueAt);
    if (!Number.isFinite(due)) continue;
    const offset = due <= todayCutoff ? 0 : diffDays(today, dayKey(new Date(due)));
    if (offset >= 0 && offset < days) counts[offset].count += 1;
  }
  return counts;
}

/** Answers and accuracy over the last `days` days, for the summary row. */
export function recentAccuracy(series, days = 30) {
  const recent = (series || []).slice(-days);
  const answered = recent.reduce((sum, day) => sum + (day.answered || 0), 0);
  const correct = recent.reduce((sum, day) => sum + (day.correct || 0), 0);
  return { answered, correct, accuracy: answered ? Math.round((correct / answered) * 100) : null };
}
