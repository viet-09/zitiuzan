// js/session-plan.js — today's session as it stands now: the one plan the Today page (js/dashboard.js)
// shows and starts, and #/session (js/session-page.js) lists and runs.

import { getLessons, getProgressMap, getSettings } from './store.js';
import { learningState } from './learning-state.js';
import { examHistoryStore } from './exam-history.js';
import { activityLog } from './activity-log.js';
import { summarizeMastery } from './learning-engine.js';
import { LANGUAGE_MONDAI } from './exam-score.js';
import { readExamDrills } from './study-state-adapters.js';
import { addDictationStep, dictationStore } from './dictation-records.js';
import { buildStudySession, withOptionalSteps } from './study-session.js';

/** Nothing recorded yet: no exam, no answer with evidence, no finished lesson. */
export function hasNoEvidence() {
  return !examHistoryStore.get().length && summarizeMastery(learningState.getReviews()).assessed === 0 && !Object.values(getProgressMap()).some(Boolean);
}

/** v84: real exam questions come after this many finished lessons, or an exam or drill done before. */
export const EXAM_STEP_LESSONS = 12;
/** Not in a 15-minute session: there it would push out the new lesson (27 lessons in 60 simulated days, not 35). */
const EXAM_STEP_SESSION = 30;
/** 問題1–8: short questions that stand on their own. */
const EXAM_STEP_TYPES = LANGUAGE_MONDAI.slice(0, 8);
const EXAM_STEP_MINUTES = { usage: 4, 'grammar-order': 6, 'grammar-form': 7 };
/** After this many days without a set, the step is needed as much as a full step of due words. */
const EXAM_STEP_EVERY_DAYS = 4;
const DAY = 86_400_000;

/**
 * The "Đề thật" step: one 問題 of a past sitting (js/exam-drill.js mountExamStep), or null. A type never
 * done comes first, in the order of the paper; then the weaker over its last two sets, where each day of
 * waiting counts as five points. `drills` is readExamDrills().
 */
export function examStep({ drills = {}, history = [], progress = {}, minutes = 30, now = new Date() } = {}) {
  if (minutes < EXAM_STEP_SESSION) return null;
  const sets = Object.entries(drills).sort(([, a], [, b]) => b.t - a.t);
  if (!sets.length && !history.length && Object.values(progress).filter(Boolean).length < EXAM_STEP_LESSONS) return null;
  const daysSince = (item) => Math.max(0, (now - item.t) / DAY);
  const need = ({ key }) => {
    const last = sets.filter(([id]) => id.startsWith(`${key}|`)).slice(0, 2).map(([, item]) => item);
    if (!last.length) return Infinity;
    const [right, total] = [0, 1].map((at) => last.reduce((sum, { v }) => sum + v[at], 0));
    return 100 * (1 - right / Math.max(1, total)) + 5 * daysSince(last[0]);
  };
  const { key } = EXAM_STEP_TYPES.reduce((best, type) => (need(type) > need(best) ? type : best));
  return { kind: 'exam', phase: 'exam', title: 'Đề thật', type: key, minutes: EXAM_STEP_MINUTES[key] || 3, need: sets.length ? Math.min(2, daysSince(sets[0][1]) / EXAM_STEP_EVERY_DAYS) : 2 };
}

export function todaysPlan() {
  const { studyMinutes, studyFocus, startWeeks, scheduler } = getSettings();
  const lessons = getLessons();
  const progress = getProgressMap();
  const reviews = learningState.getReviews();
  const examHistory = examHistoryStore.get();
  const plan = buildStudySession({
    lessons, progress, reviews, examHistory, scheduler, startWeeks,
    minutes: studyMinutes, focus: studyFocus || '', lessonsToday: activityLog.today().l.length,
  });
  const dictation = addDictationStep(plan, { lessons, progress, records: dictationStore.read() })
    .steps.find((step) => step.kind === 'dictation') || null;
  // The questions come from the server: no such step without a connection.
  const exam = globalThis.navigator?.onLine === false ? null : examStep({ drills: readExamDrills(), history: examHistory, progress, minutes: studyMinutes });
  return withOptionalSteps(plan, { reviews, scheduler, dictation, exam });
}

/** What a step other than a lesson holds: "5 từ · nghe, gõ và điền vào câu". */
export function stepDetail(step) {
  if (step.kind === 'questions') return `${step.items.length} câu`;
  if (step.kind === 'cards') return `${step.items.length} thẻ`;
  if (step.kind === 'dictation') return 'Nghe hiểu · chép lại 3 câu';
  if (step.kind === 'kanji') return `${step.keys?.length || 0} từ · đọc và chọn đúng chữ`;
  if (step.kind === 'grammar') return `${step.keys?.length || 0} mẫu · điền chỗ trống, sắp xếp câu`;
  if (step.kind === 'vocab') return `${step.keys?.length || 0} từ · nghe, gõ và điền vào câu`;
  if (step.kind === 'exam') return `${examStepLabel(step)} · câu của đề N2 các năm`;
  return 'Kết quả và lịch ôn tiếp theo';
}

/** "Chọn mẫu ngữ pháp": the question type of an exam step. */
export const examStepLabel = (step) => LANGUAGE_MONDAI.find(({ key }) => key === step.type)?.label || 'Đề thật';
