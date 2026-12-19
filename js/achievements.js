// js/achievements.js — "Thành tích": calm milestones of real learning (pure model + a tiny
// account-scoped record of what was already announced).
//
// Nothing here is stored as earned: every achievement is worked out again from the data the
// app already keeps (finished lessons, review records, Sổ lỗi sai, the mock-exam history,
// the activity log and the streak), so it follows the account to every device and can never
// drift from the learning it stands for. Only one small record is kept, per account and per
// device: which achievements this device has already announced (n2_progress_marks_v1). The
// first time a device works them out it records the ones already earned without a toast, so
// a new phone does not greet a learner with twenty of them. In preview that record lives in
// the preview's in-memory storage (js/preview-mode.js) and is gone with the tab.

import { attemptEstimate, PASS_SECTION } from './exam-score.js';
import { isRetentionEvidence, summarizeMastery } from './learning-engine.js';
import { addDays, isDayKey } from './local-days.js';
import { activityLevel } from './study-stats.js';

export const PROGRESS_MARKS_KEY = 'n2_progress_marks_v1';

const PARTS = Object.freeze([
  ['kanji', 'Hán tự'], ['vocabulary', 'Từ vựng'], ['grammar', 'Ngữ pháp'], ['reading', 'Đọc hiểu'], ['listening', 'Nghe hiểu'],
]);
const SECTIONS = Object.freeze([
  ['language', '言語知識', 'Kiến thức ngôn ngữ'], ['reading', '読解', 'Đọc hiểu'], ['listening', '聴解', 'Nghe hiểu'],
]);

/**
 * Every achievement: id, group, a short title, what it takes, the fact it reads and the target.
 * `mark` is the one Japanese character shown on its badge.
 */
export const ACHIEVEMENTS = Object.freeze([
  { id: 'lesson-1', group: 'lessons', mark: '学', title: 'Bài học đầu tiên', detail: 'Hoàn thành bài học đầu tiên trong giáo trình.', fact: 'lessons', target: 1 },
  { id: 'lesson-25', group: 'lessons', mark: '学', title: '25 bài học', detail: 'Hoàn thành 25 bài trong giáo trình.', fact: 'lessons', target: 25 },
  { id: 'lesson-100', group: 'lessons', mark: '学', title: '100 bài học', detail: 'Hoàn thành 100 bài trong giáo trình.', fact: 'lessons', target: 100 },
  ...PARTS.map(([id, name]) => ({ id: `part-${id}`, group: 'parts', mark: '修', title: `Xong phần ${name}`, detail: `Hoàn thành mọi bài của phần ${name}.`, fact: `part:${id}`, target: null })),
  { id: 'answers-100', group: 'answers', mark: '答', title: '100 câu trả lời', detail: 'Trả lời 100 câu luyện tập và ôn tập.', fact: 'answers', target: 100 },
  { id: 'answers-500', group: 'answers', mark: '答', title: '500 câu trả lời', detail: 'Trả lời 500 câu luyện tập và ôn tập.', fact: 'answers', target: 500 },
  { id: 'answers-1000', group: 'answers', mark: '答', title: '1.000 câu trả lời', detail: 'Trả lời 1.000 câu luyện tập và ôn tập.', fact: 'answers', target: 1000 },
  { id: 'fixed-10', group: 'fixed', mark: '直', title: 'Sửa 10 lỗi', detail: '10 mục trong Sổ lỗi sai được trả lời đúng 3 lần liền.', fact: 'fixed', target: 10 },
  { id: 'fixed-30', group: 'fixed', mark: '直', title: 'Sửa 30 lỗi', detail: '30 mục trong Sổ lỗi sai được trả lời đúng 3 lần liền.', fact: 'fixed', target: 30 },
  { id: 'fixed-100', group: 'fixed', mark: '直', title: 'Sửa 100 lỗi', detail: '100 mục trong Sổ lỗi sai được trả lời đúng 3 lần liền.', fact: 'fixed', target: 100 },
  { id: 'mock-1', group: 'mock', mark: '試', title: 'Đề thi thử đầu tiên', detail: 'Làm và nộp đủ ba phần một đề thi thử.', fact: 'mocks', target: 1 },
  ...SECTIONS.map(([id, ja, name]) => ({ id: `mock-${id}`, group: 'mock', mark: '試', title: `${name} qua mức tối thiểu`, ja, detail: `Đạt từ ${PASS_SECTION}/60 phần ${name} (${ja}) trong một đề thi thử.`, fact: `section:${id}`, target: PASS_SECTION })),
  { id: 'mock-pass', group: 'mock', mark: '合', title: 'Đạt một đề thi thử', detail: 'Tổng từ 90/180 và mọi phần từ 19 trong một đề thi thử (ước tính).', fact: 'mockPass', target: 1 },
  { id: 'streak-7', group: 'streak', mark: '続', title: '7 ngày liền', detail: 'Học 7 ngày liên tiếp. Ngày nghỉ đã dùng vẫn giữ chuỗi.', fact: 'streak', target: 7 },
  { id: 'streak-30', group: 'streak', mark: '続', title: '30 ngày liền', detail: 'Học 30 ngày liên tiếp. Ngày nghỉ đã dùng vẫn giữ chuỗi.', fact: 'streak', target: 30 },
  { id: 'kanji-50', group: 'mastery', mark: '覚', title: '50 mục Hán tự nhớ lâu', detail: '50 mục Hán tự đã đúng nhiều lần, ôn cách nhau từ 2 tuần trở lên.', fact: 'retained:kanji', target: 50 },
  { id: 'vocab-100', group: 'mastery', mark: '覚', title: '100 mục từ vựng nhớ lâu', detail: '100 mục từ vựng đã đúng nhiều lần, ôn cách nhau từ 2 tuần trở lên.', fact: 'retained:vocabulary', target: 100 },
  { id: 'grammar-30', group: 'mastery', mark: '覚', title: '30 mục ngữ pháp nhớ lâu', detail: '30 mục ngữ pháp đã đúng nhiều lần, ôn cách nhau từ 2 tuần trở lên.', fact: 'retained:grammar', target: 30 },
].map((entry) => Object.freeze(entry)));

export const GROUP_LABEL = Object.freeze({
  lessons: 'Bài học', parts: 'Phần sách', answers: 'Luyện tập', fixed: 'Sổ lỗi sai', mock: 'Thi thử', streak: 'Chuỗi ngày', mastery: 'Ghi nhớ',
});

/** Longest run of consecutive active days in the activity log. */
export function longestRun(days) {
  const active = Object.entries(days && typeof days === 'object' ? days : {})
    .filter(([key, entry]) => isDayKey(key) && entry && activityLevel({
      minutes: Math.floor((Number(entry.s) || 0) / 60), lessons: Array.isArray(entry.l) ? entry.l.length : 0, answered: Number(entry.a) || 0,
    }) > 0)
    .map(([key]) => key)
    .sort();
  let best = 0;
  let run = 0;
  let previous = '';
  for (const key of active) {
    run = previous && addDays(previous, 1) === key ? run + 1 : 1;
    best = Math.max(best, run);
    previous = key;
  }
  return best;
}

/**
 * The facts the achievements read, from the app's own data.
 * @param {{ lessons?: object, progress?: object, reviews?: object[], notebookEntries?: object[],
 *   examHistory?: object[], days?: object, streak?: number, now?: Date }} input
 */
export function achievementFacts({ lessons = null, progress = {}, reviews = [], notebookEntries = [], examHistory = [], days = {}, streak = 0, now = new Date() } = {}) {
  const facts = { lessons: 0, answers: 0, fixed: 0, mocks: 0, mockPass: 0, streak: 0 };
  const done = progress && typeof progress === 'object' ? progress : {};
  for (const category of lessons?.categories || []) {
    let total = 0;
    let finished = 0;
    for (const week of category.weeks || []) {
      for (const lesson of week.lessons || []) {
        if (!lesson?.id) continue;
        total += 1;
        if (done[lesson.id]) finished += 1;
      }
    }
    facts.lessons += finished;
    facts[`part:${category.id}`] = { value: finished, target: total };
  }
  const seen = new Set();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!isRetentionEvidence(review) || seen.has(review.key)) continue;
    seen.add(review.key);
    facts.answers += Math.max(0, Math.floor(Number(review.attempts) || 0));
  }
  facts.fixed = (Array.isArray(notebookEntries) ? notebookEntries : []).filter((entry) => entry?.learned).length;
  const mastery = summarizeMastery(reviews, now);
  for (const [id] of PARTS) facts[`retained:${id}`] = mastery.byCategory[id]?.retained || 0;
  for (const [id] of SECTIONS) facts[`section:${id}`] = 0;
  for (const attempt of Array.isArray(examHistory) ? examHistory : []) {
    if (attempt?.jlpt_level && attempt.jlpt_level !== 'N2') continue;
    const estimate = attemptEstimate(attempt);
    if (!estimate?.complete) continue;
    facts.mocks += 1;
    if (estimate.pass === true) facts.mockPass = 1;
    for (const [id] of SECTIONS) facts[`section:${id}`] = Math.max(facts[`section:${id}`], estimate.sections[id].scaled);
  }
  facts.streak = Math.max(Math.max(0, Math.floor(Number(streak) || 0)), longestRun(days));
  return facts;
}

/** Each achievement with its value, target, progress (0–1) and earned state. */
export function evaluateAchievements(facts) {
  return ACHIEVEMENTS.map((entry) => {
    const raw = facts?.[entry.fact];
    const value = typeof raw === 'object' && raw ? raw.value : Math.max(0, Number(raw) || 0);
    const target = entry.target ?? (typeof raw === 'object' && raw ? raw.target : 0);
    const earned = target > 0 && value >= target;
    return { ...entry, value: Math.min(value, target || value), target, earned, progress: target > 0 ? Math.min(1, value / target) : 0 };
  });
}

export function emptyMarks() {
  return { v: 1, baselined: false, seen: {}, recap: '' };
}

/** A stored marks record made safe to read. */
export function normalizeMarks(value) {
  const marks = emptyMarks();
  if (!value || typeof value !== 'object') return marks;
  marks.baselined = value.baselined === true;
  const known = new Set(ACHIEVEMENTS.map((entry) => entry.id));
  for (const [id, flag] of Object.entries(value.seen && typeof value.seen === 'object' ? value.seen : {})) if (known.has(id) && flag) marks.seen[id] = 1;
  marks.recap = isDayKey(value.recap) ? value.recap : '';
  return marks;
}

/**
 * The achievements earned since this device last looked, and the marks to store.
 * The first look (no baseline yet) records everything already earned and announces nothing.
 */
export function newlyEarned(evaluated, marks) {
  const next = normalizeMarks(marks);
  const earned = (Array.isArray(evaluated) ? evaluated : []).filter((entry) => entry.earned);
  if (!next.baselined) {
    for (const entry of earned) next.seen[entry.id] = 1;
    next.baselined = true;
    return { fresh: [], marks: next };
  }
  const fresh = earned.filter((entry) => !next.seen[entry.id]);
  for (const entry of fresh) next.seen[entry.id] = 1;
  return { fresh, marks: next };
}

export function createProgressMarks(storage = globalThis.localStorage) {
  return {
    read() {
      try { return normalizeMarks(JSON.parse(storage?.getItem(PROGRESS_MARKS_KEY) || 'null')); } catch { return emptyMarks(); }
    },
    write(marks) {
      const clean = normalizeMarks(marks);
      try { storage?.setItem(PROGRESS_MARKS_KEY, JSON.stringify(clean)); } catch { /* storage full or blocked */ }
      return clean;
    },
  };
}

/** The toast's words for what was just earned: one title, and how many more. */
export function toastText(fresh) {
  if (!fresh?.length) return null;
  const [first, ...rest] = fresh;
  return { title: first.title, detail: rest.length ? `và ${rest.length} thành tích khác` : first.detail };
}
