// js/weekly-report.js — "Báo cáo tuần": one Monday–Sunday week of study against the week
// before it (pure, no DOM).
//
// Weeks run Monday to Sunday by the app's day, the device's local calendar day
// (js/local-days.js dayKey; `today` defaults to it): the activity log (js/activity-log.js)
// files each day under the local date it was studied on, and a day is counted in the week
// that date falls in, so study at 23:00 on a Sunday in Việt Nam stays in that Sunday's week.
// Sổ lỗi sai fixes are dated the same way. A week still in progress is compared with the same days of the week before
// (Monday–Wednesday against Monday–Wednesday), never with a whole week, so the comparison
// is fair on any day. Nothing here shames a rest day: days without study are only counted.

import { addDays, dayKey, diffDays, isDayKey, shortDate, weekStart } from './local-days.js';
import { activityLevel } from './study-stats.js';

export const REPORT_SKILLS = Object.freeze(['kanji', 'vocabulary', 'grammar', 'reading', 'listening']);
export const SKILL_LABEL = Object.freeze({
  kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu',
});
const SKILL_ROUTE = Object.freeze({
  kanji: '#/kanji', vocabulary: '#/vocab', grammar: '#/grammar', reading: '#/curriculum/reading', listening: '#/curriculum/listening',
});
/** A skill's accuracy is compared or called weakest only with at least this many answers. */
export const MIN_SKILL_ANSWERS = 10;
/** Weeks back the report can show (the activity log keeps 400 days; the stats page shows 16 weeks). */
export const MAX_WEEKS_BACK = 15;

/** Monday and Sunday of the week `offset` weeks from the one holding `today` (0 = this week). */
export function weekRange(today, offset = 0) {
  const start = addDays(weekStart(today), 7 * Math.trunc(offset || 0));
  return { start, end: addDays(start, 6) };
}

/**
 * Totals of the activity-log days from `start` to `end` (inclusive day keys).
 * Lessons count once each; accuracy is null without answers.
 */
export function rangeTotals(days, start, end) {
  const totals = {
    seconds: 0, minutes: 0, lessons: 0, answered: 0, correct: 0, accuracy: null, activeDays: 0, days: 0,
    bySkill: Object.fromEntries(REPORT_SKILLS.map((skill) => [skill, { answered: 0, wrong: 0, accuracy: null }])),
  };
  if (!isDayKey(start) || !isDayKey(end) || end < start) return totals;
  const lessons = new Set();
  const source = days && typeof days === 'object' ? days : {};
  for (let key = start; key <= end; key = addDays(key, 1)) {
    totals.days += 1;
    const entry = source[key];
    if (!entry || typeof entry !== 'object') continue;
    const seconds = Math.max(0, Number(entry.s) || 0);
    const answered = Math.max(0, Math.floor(Number(entry.a) || 0));
    const correct = Math.min(answered, Math.max(0, Math.floor(Number(entry.c) || 0)));
    const dayLessons = Array.isArray(entry.l) ? entry.l.filter((id) => typeof id === 'string' && id) : [];
    totals.seconds += seconds;
    totals.answered += answered;
    totals.correct += correct;
    dayLessons.forEach((id) => lessons.add(id));
    if (activityLevel({ minutes: Math.floor(seconds / 60), lessons: dayLessons.length, answered }) > 0) totals.activeDays += 1;
    for (const skill of REPORT_SKILLS) {
      const n = Math.max(0, Math.floor(Number(entry.n?.[skill]) || 0));
      if (!n) continue;
      totals.bySkill[skill].answered += n;
      totals.bySkill[skill].wrong += Math.min(n, Math.max(0, Math.floor(Number(entry.w?.[skill]) || 0)));
    }
  }
  totals.minutes = Math.floor(totals.seconds / 60);
  totals.lessons = lessons.size;
  totals.accuracy = totals.answered ? Math.round((totals.correct / totals.answered) * 100) : null;
  for (const row of Object.values(totals.bySkill)) {
    row.accuracy = row.answered ? Math.round(((row.answered - row.wrong) / row.answered) * 100) : null;
  }
  return totals;
}

/** Sổ lỗi sai items moved to "Đã thuộc" on a (local) day from `start` to `end`. */
export function mistakesFixed(entries, start, end) {
  let count = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry?.learned || !entry.learnedAt) continue;
    const at = Date.parse(entry.learnedAt);
    if (!Number.isFinite(at) || at <= 0) continue;
    const day = dayKey(new Date(at));
    if (day >= start && day <= end) count += 1;
  }
  return count;
}

const signed = (value) => (value > 0 ? `+${value}` : String(value));

/** The one change worth naming most, or null. */
export function biggestImprovement(current, previous, fixed = 0) {
  let best = null;
  for (const skill of REPORT_SKILLS) {
    const now = current.bySkill[skill];
    const before = previous.bySkill[skill];
    if (now.answered < MIN_SKILL_ANSWERS || before.answered < MIN_SKILL_ANSWERS) continue;
    const delta = now.accuracy - before.accuracy;
    if (delta >= 5 && (!best || delta > best.delta)) best = { kind: 'skill', skill, from: before.accuracy, to: now.accuracy, delta };
  }
  if (best) return { ...best, text: `${SKILL_LABEL[best.skill]}: đúng ${best.from}% → ${best.to}%` };
  if (current.minutes >= previous.minutes + 15 && current.minutes >= previous.minutes * 1.2) {
    return { kind: 'minutes', delta: current.minutes - previous.minutes, text: `Thời gian học tăng ${current.minutes - previous.minutes} phút` };
  }
  if (current.answered >= previous.answered + 20) {
    return { kind: 'answered', delta: current.answered - previous.answered, text: `Làm nhiều hơn ${current.answered - previous.answered} câu` };
  }
  if (current.lessons > previous.lessons) {
    return { kind: 'lessons', delta: current.lessons - previous.lessons, text: `Học thêm ${current.lessons - previous.lessons} bài so với tuần trước` };
  }
  if (fixed > 0) return { kind: 'fixed', delta: fixed, text: `Sửa được ${fixed} lỗi trong Sổ lỗi sai` };
  return null;
}

/** The skill that needs most care this week, or null without enough answers. */
export function weakestArea(current) {
  const rows = REPORT_SKILLS.map((skill) => ({ skill, ...current.bySkill[skill] }));
  const measured = rows.filter((row) => row.answered >= MIN_SKILL_ANSWERS)
    .sort((a, b) => a.accuracy - b.accuracy || b.wrong - a.wrong || REPORT_SKILLS.indexOf(a.skill) - REPORT_SKILLS.indexOf(b.skill));
  if (measured.length && measured[0].accuracy < 90) {
    const row = measured[0];
    return { skill: row.skill, accuracy: row.accuracy, answered: row.answered, wrong: row.wrong, text: `${SKILL_LABEL[row.skill]}: đúng ${row.accuracy}% (${row.answered} câu)` };
  }
  const mostWrong = rows.filter((row) => row.wrong >= 3).sort((a, b) => b.wrong - a.wrong || REPORT_SKILLS.indexOf(a.skill) - REPORT_SKILLS.indexOf(b.skill))[0];
  if (mostWrong) return { skill: mostWrong.skill, accuracy: mostWrong.accuracy, answered: mostWrong.answered, wrong: mostWrong.wrong, text: `${SKILL_LABEL[mostWrong.skill]}: ${mostWrong.wrong} câu sai` };
  return null;
}

/** Next week's suggested focus: one thing, linked to the page where it is done. */
export function nextFocus({ current, weakest, notebookActive = 0 }) {
  if (weakest) {
    return { skill: weakest.skill, label: `Luyện ${SKILL_LABEL[weakest.skill]}`, href: SKILL_ROUTE[weakest.skill], reason: 'Phần có tỉ lệ đúng thấp nhất trong tuần.' };
  }
  if (notebookActive >= 5) return { skill: '', label: 'Sửa lỗi trong Sổ lỗi sai', href: '#/mistakes', reason: `${notebookActive} lỗi đang chờ sửa.` };
  if (!current.activeDays) return { skill: '', label: 'Một phiên ngắn mỗi ngày', href: '#/session', reason: 'Bắt đầu lại nhẹ nhàng: 15 phút là đủ.' };
  if (!current.answered) return { skill: '', label: 'Thêm vài câu luyện tập', href: '#/session', reason: 'Câu trả lời giúp biết phần nào cần ôn.' };
  return { skill: '', label: 'Giữ nhịp như tuần này', href: '#/session', reason: 'Tuần này không có phần nào đáng lo.' };
}

/**
 * The report of the week `offset` weeks from this one (0 = this week, -1 = last week).
 * @param {{ days?: object, notebookEntries?: object[], today?: string, offset?: number, notebookActive?: number, now?: Date }} input
 */
export function buildWeeklyReport({ days = {}, notebookEntries = [], today: todayKey, offset = 0, notebookActive = 0, now = new Date() } = {}) {
  const today = isDayKey(todayKey) ? todayKey : dayKey(now);
  const safeOffset = Math.max(-MAX_WEEKS_BACK, Math.min(0, Math.trunc(Number(offset) || 0)));
  const { start, end } = weekRange(today, safeOffset);
  const isCurrent = safeOffset === 0;
  // A week in progress counts the days so far, and compares them with the same days before.
  const lastDay = isCurrent ? today : end;
  const elapsed = diffDays(start, lastDay) + 1;
  const previousStart = addDays(start, -7);
  const previousEnd = addDays(previousStart, elapsed - 1);
  const current = rangeTotals(days, start, lastDay);
  const previous = rangeTotals(days, previousStart, previousEnd);
  const fixed = mistakesFixed(notebookEntries, start, lastDay);
  const fixedPrevious = mistakesFixed(notebookEntries, previousStart, previousEnd);
  const weakest = weakestArea(current);
  const empty = !current.activeDays && !fixed;
  return {
    offset: safeOffset,
    start,
    end,
    lastDay,
    isCurrent,
    elapsedDays: elapsed,
    restDays: elapsed - current.activeDays,
    previousStart,
    previousEnd,
    current,
    previous,
    fixed,
    fixedPrevious,
    deltas: {
      minutes: current.minutes - previous.minutes,
      lessons: current.lessons - previous.lessons,
      answered: current.answered - previous.answered,
      accuracy: current.accuracy != null && previous.accuracy != null ? current.accuracy - previous.accuracy : null,
      fixed: fixed - fixedPrevious,
    },
    improvement: empty ? null : biggestImprovement(current, previous, fixed),
    weakest,
    focus: nextFocus({ current, weakest, notebookActive }),
    empty,
    canGoBack: safeOffset > -MAX_WEEKS_BACK,
    canGoForward: safeOffset < 0,
  };
}

/** "3 giờ 20 phút", "45 phút". */
export function minutesText(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  if (total < 60) return `${total} phút`;
  const rest = total % 60;
  return `${Math.floor(total / 60)} giờ${rest ? ` ${rest} phút` : ''}`;
}

/** "8/3 – 14/3/2027". */
export function weekLabel(report) {
  return `${shortDate(report.start)} – ${shortDate(report.end)}/${report.end.slice(0, 4)}`;
}

/** What the comparison is against, in words. */
export function comparisonLabel(report) {
  return report.isCurrent && report.elapsedDays < 7 ? `cùng ${report.elapsedDays} ngày đầu tuần trước` : 'tuần trước';
}

/**
 * The report as plain text to share: numbers only, no name, no account, no lesson titles.
 */
export function shareText(report) {
  const c = report.current;
  const lines = [`Báo cáo tuần ${weekLabel(report)}${report.isCurrent ? ' (đến hôm nay)' : ''} · JLPT N2`];
  lines.push(`Thời gian học: ${minutesText(c.minutes)} (${signed(report.deltas.minutes)} phút so với ${comparisonLabel(report)})`);
  lines.push(`Bài học xong: ${c.lessons} · Câu trả lời: ${c.answered}${c.accuracy == null ? '' : `, đúng ${c.accuracy}%`}`);
  if (report.fixed) lines.push(`Lỗi đã sửa trong Sổ lỗi sai: ${report.fixed}`);
  lines.push(`Ngày có học: ${c.activeDays}/${report.elapsedDays}`);
  if (report.improvement) lines.push(`Tiến bộ nhất: ${report.improvement.text}`);
  if (report.focus) lines.push(`Tuần tới: ${report.focus.label}`);
  return lines.join('\n');
}
