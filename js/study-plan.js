// js/study-plan.js — exam-date study plan (pure logic, no DOM).
// From the target exam date and the lessons left in each skill this works out
// the countdown, the pace needed, whether recent completions keep up with it
// and a suggested split for the coming week. js/feature-panels.js renders it.

import { addDays, dayKey, diffDays, isDayKey, parseDayKey } from './local-days.js';

export const SESSION_MINUTE_OPTIONS = Object.freeze([15, 30, 60, 90]);
/** How far back "recent pace" looks. */
export const RECENT_WINDOW_DAYS = 14;
/** Fewer measured days than this and the pace is still being learned. */
export const MIN_MEASURED_DAYS = 5;
/** More lessons a day than this is not a plan, it is cramming. */
export const CRUNCH_LESSONS_PER_DAY = 6;

/** The first Sunday of `monthIndex` (0-based) in `year`, as a local Date. */
export function firstSunday(year, monthIndex) {
  const first = new Date(year, monthIndex, 1);
  return new Date(year, monthIndex, 1 + ((7 - first.getDay()) % 7));
}

/**
 * JLPT is held on the first Sunday of July and of December. Returns the next
 * `count` exam days strictly after today (an exam that is today is no longer
 * something to plan for), as YYYY-MM-DD, rolling over into later years.
 */
export function upcomingJlptDates(now = new Date(), count = 2) {
  const today = dayKey(now);
  const startYear = Number(today.slice(0, 4));
  const dates = [];
  for (let year = startYear; dates.length < count && year <= startYear + 2; year += 1) {
    for (const month of [6, 11]) {
      const key = dayKey(firstSunday(year, month));
      if (key > today && dates.length < count) dates.push(key);
    }
  }
  return dates;
}

/**
 * Lessons per skill: total, done, skipped by the placement check (lessons
 * before the start week it suggested, still unfinished) and remaining.
 */
export function remainingByCategory(lessons, progress = {}, startWeeks = {}) {
  return (lessons?.categories || []).map((category) => {
    const row = { id: category.id, name: category.name || category.id, total: 0, done: 0, skipped: 0, remaining: 0 };
    const startWeek = Number(startWeeks?.[category.id]) || 1;
    for (const week of category.weeks || []) {
      for (const lesson of week.lessons || []) {
        if (!lesson?.id) continue;
        row.total += 1;
        if (progress[lesson.id]) row.done += 1;
        else if (Number(week.week) < startWeek) row.skipped += 1;
        else row.remaining += 1;
      }
    }
    return row;
  });
}

/** Days kept free before the exam for whole-book review and mock exams. */
export function reserveDays(daysLeft) {
  if (daysLeft >= 60) return 14;
  if (daysLeft >= 30) return 7;
  return 0;
}

/** Session length (one of 15/30/60/90) that fits `perDay` new lessons plus reviews. */
export function suggestedSessionMinutes(perDay) {
  const needed = 10 + Math.max(0, Number(perDay) || 0) * 15;
  return SESSION_MINUTE_OPTIONS.find((minutes) => minutes >= needed) || SESSION_MINUTE_OPTIONS.at(-1);
}

/**
 * Split `target` lessons across skills in proportion to what each has left
 * (largest-remainder rounding, never more than a skill has left, ties go to
 * the skill with more left, then to curriculum order).
 */
export function splitWeek(categories, target) {
  const rows = (categories || []).map((row, order) => ({ id: row.id, name: row.name, remaining: Math.max(0, row.remaining | 0), order }));
  const left = rows.reduce((sum, row) => sum + row.remaining, 0);
  const total = Math.max(0, Math.min(left, Math.round(Number(target) || 0)));
  if (!total) return rows.map(({ id, name }) => ({ id, name, count: 0 }));
  const shares = rows.map((row) => {
    const exact = (row.remaining / left) * total;
    return { ...row, count: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  let assigned = shares.reduce((sum, row) => sum + row.count, 0);
  const order = [...shares].sort((a, b) => b.fraction - a.fraction || b.remaining - a.remaining || a.order - b.order);
  for (let i = 0; assigned < total && i < order.length * 2; i += 1) {
    const row = order[i % order.length];
    if (row.count < row.remaining) { row.count += 1; assigned += 1; }
  }
  return shares.map(({ id, name, count }) => ({ id, name, count }));
}

/**
 * Lessons completed in the recent window, from the per-day activity log
 * (js/activity-log.js). `since` is the first day the log covers, so a log that
 * started three days ago measures three days, not fourteen.
 */
export function recentPace({ days = {}, since = '' } = {}, now = new Date(), windowDays = RECENT_WINDOW_DAYS) {
  const today = dayKey(now);
  const start = addDays(today, -(windowDays - 1));
  const firstDay = isDayKey(since) && since > start ? since : start;
  const measuredDays = Math.max(0, diffDays(firstDay, today) + 1);
  const lessons = new Set();
  for (const [key, entry] of Object.entries(days || {})) {
    if (key < firstDay || key > today) continue;
    for (const id of Array.isArray(entry?.l) ? entry.l : []) lessons.add(id);
  }
  return { lessons: lessons.size, measuredDays, perDay: measuredDays ? lessons.size / measuredDays : 0 };
}

/**
 * The whole plan. `categories` comes from remainingByCategory, `recent` from
 * recentPace. Status is one of:
 *   unset · past · exam-day · complete · crunch · measuring · on-track · slightly-behind · behind
 */
export function buildStudyPlan({ categories = [], targetDate = '', now = new Date(), recent = { lessons: 0, measuredDays: 0, perDay: 0 } } = {}) {
  const today = dayKey(now);
  const total = categories.reduce((sum, row) => sum + row.total, 0);
  const done = categories.reduce((sum, row) => sum + row.done, 0);
  const skipped = categories.reduce((sum, row) => sum + row.skipped, 0);
  const remaining = categories.reduce((sum, row) => sum + row.remaining, 0);
  const base = { today, total, done, skipped, remaining, categories, recent, targetDate: '', daysLeft: null };

  if (!isDayKey(targetDate) || !parseDayKey(targetDate)) return { ...base, status: 'unset' };
  const daysLeft = diffDays(today, targetDate);
  const withDate = { ...base, targetDate, daysLeft };
  if (daysLeft < 0) return { ...withDate, status: 'past' };
  if (daysLeft === 0) return { ...withDate, status: 'exam-day' };
  if (remaining === 0) return { ...withDate, status: 'complete', perDay: 0, weekly: { target: 0, split: splitWeek(categories, 0) } };

  const reserve = reserveDays(daysLeft);
  const lessonDays = Math.max(1, daysLeft - reserve);
  const perDay = remaining / lessonDays;
  const perWeek = perDay * 7;
  const weeklyTarget = Math.min(remaining, Math.ceil(perWeek - 1e-9));
  const finishDay = addDays(today, lessonDays);
  const projectedDays = recent.perDay > 0 ? Math.ceil(remaining / recent.perDay) : null;
  const plan = {
    ...withDate,
    reserveDays: reserve,
    lessonDays,
    finishBy: finishDay,
    perDay,
    perWeek,
    suggestedMinutes: suggestedSessionMinutes(perDay),
    projectedFinish: projectedDays == null ? '' : addDays(today, projectedDays),
    paceRatio: perDay > 0 ? recent.perDay / perDay : null,
    weekly: { target: weeklyTarget, split: splitWeek(categories, weeklyTarget) },
  };

  if (perDay > CRUNCH_LESSONS_PER_DAY || (daysLeft <= 7 && remaining > daysLeft)) return { ...plan, status: 'crunch' };
  // The pace is already met even on a short record: say so rather than "measuring".
  if (recent.measuredDays < MIN_MEASURED_DAYS && recent.perDay < perDay) return { ...plan, status: 'measuring' };
  if (plan.paceRatio >= 0.95) return { ...plan, status: 'on-track' };
  if (plan.paceRatio >= 0.7) return { ...plan, status: 'slightly-behind' };
  return { ...plan, status: 'behind' };
}
