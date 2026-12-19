// js/achievement-watch.js — v59: notices study that may have earned an achievement and, a
// moment later, has js/progress-views.js check (that module, with the achievement rules,
// loads only then: this file is all the first screen carries).
//
// Only the learner's own study here is announced, each kind for the achievements it can
// earn (an answer: practice, Sổ lỗi sai, memory; a lesson: lessons and book parts; a mock
// exam graded on this device: the exam ones; a study day here: the streak). Data that
// arrives from another device is recorded without a toast. Nothing is checked or shown
// during a mock exam: the check waits until the learner leaves #/exam.
//
// v60: data from another device is recorded at once, on its own, instead of joining the
// next check: within the old 1.2 s window an answer here announced whatever the sync had
// just brought (a new phone said "100 câu trả lời và 6 thành tích khác" after its first
// answer). Leaving the exam page announces the exam achievements only when an attempt was
// graded on this device (an attempt from another device arrives with the exam history).
// The streak is news only after study on this device today, not another device's.

import { ACTIVITY_CHANGED_EVENT, activityLog } from './activity-log.js';
import { NOTEBOOK_CHANGED_EVENT } from './mistake-notebook.js';
import { STREAK_UPDATED_EVENT } from './streak.js';
import { ROUTE_CHANGED_EVENT } from './router.js';
import { STUDY_STATE_APPLIED_EVENT } from './study-state-sync.js';
import { EXAM_GRADED_EVENT } from './exam-history.js';
import { dayKey } from './local-days.js';

export const CHECK_DELAY_MS = 1200;
let installed = false;

const defaultCheck = (announce) => import('./progress-views.js')
  .then((views) => views.checkAchievements({ announce }))
  .catch((error) => console.warn('[achievements] check failed:', error?.message || error));

/** Study recorded on this device today (another device's study is not news here). */
export function studiedHereToday(log = activityLog, now = new Date()) {
  const day = log.readLocal(now)?.days?.[dayKey(now)];
  return Boolean(day && ((Number(day.a) || 0) > 0 || (Array.isArray(day.l) && day.l.length > 0)));
}

/**
 * The watch itself, on `win` (testable): returns `{ schedule, pending }`.
 * `check(announce)` runs the check with the groups to announce.
 */
export function createAchievementWatch({ win = globalThis.window, doc = globalThis.document, check = defaultCheck, delay = CHECK_DELAY_MS, studiedToday = () => studiedHereToday() } = {}) {
  let timer = 0;
  let pending = new Set();
  let wasOnExam = false;
  let gradedHere = false;
  const onExam = () => (doc?.documentElement?.dataset.route || '') === 'exam';
  // A check that would announce nothing may run during an exam (it shows nothing): the first
  // look of a device opened straight onto #/exam records its baseline then, not after the
  // sitting, when it would swallow the exam's own news.
  const quietOnly = () => !pending.size && !gradedHere;
  const run = () => {
    timer = 0;
    if (onExam() && !quietOnly()) return; // kept in `pending` until the learner leaves the exam
    const announce = [...pending];
    pending = new Set();
    check(announce);
  };
  const schedule = (groups) => {
    for (const group of groups) pending.add(group);
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  };
  // Another device's data: checked now, before study still to come here can be mixed in
  // with it. During an exam it waits like everything else.
  const remote = () => {
    if (onExam() && !quietOnly()) { schedule([]); return; }
    clearTimeout(timer);
    run();
  };
  win.addEventListener(ACTIVITY_CHANGED_EVENT, (event) => {
    const kind = event.detail?.kind;
    if (kind === 'answer') schedule(['answers', 'mastery', 'fixed', 'streak']);
    else if (kind === 'lesson') schedule(['lessons', 'parts', 'streak']);
    else if (kind === 'remote') remote();
  });
  win.addEventListener(NOTEBOOK_CHANGED_EVENT, (event) => {
    if (event.detail?.synced) remote();
    else if (event.detail?.cleared) schedule(['fixed']);
  });
  win.addEventListener(STUDY_STATE_APPLIED_EVENT, () => remote());
  win.addEventListener(STREAK_UPDATED_EVENT, () => {
    schedule(studiedToday() ? ['streak'] : []);
  });
  win.addEventListener(EXAM_GRADED_EVENT, () => {
    // Graded after the learner left the exam page (a slow answer): news now.
    if (onExam()) gradedHere = true;
    else schedule(['mock']);
  });
  win.addEventListener(ROUTE_CHANGED_EVENT, () => {
    const exam = onExam();
    if (wasOnExam && !exam) {
      schedule(gradedHere ? ['mock', ...pending] : [...pending]);
      gradedHere = false;
    }
    wasOnExam = exam;
  });
  return { schedule, pending: () => [...pending] };
}

/** Start listening (once). A first quiet check records what is already earned. */
export function installAchievementWatch() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const watch = createAchievementWatch();
  const idle = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 2500));
  window.addEventListener('load', () => idle(() => watch.schedule([])), { once: true });
}
