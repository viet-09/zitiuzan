// js/achievement-watch.js — v59: notices study that may have earned an achievement and, a
// moment later, has js/progress-views.js check (that module, with the achievement rules,
// loads only then: this file is all the first screen carries).
//
// Only the learner's own study here is announced, each kind for the achievements it can
// earn (an answer: practice, Sổ lỗi sai, memory; a lesson: lessons and book parts; a mock
// exam: the exam ones; a study day: the streak). Data that arrives from another device is
// recorded without a toast. Nothing is checked or shown during a mock exam: the check waits
// until the learner leaves #/exam.

import { ACTIVITY_CHANGED_EVENT, activityLog } from './activity-log.js';
import { NOTEBOOK_CHANGED_EVENT } from './mistake-notebook.js';
import { STREAK_UPDATED_EVENT } from './streak.js';
import { ROUTE_CHANGED_EVENT } from './router.js';

const DELAY_MS = 1200;
let installed = false;
let timer = 0;
let pending = new Set();
let wasOnExam = false;

const onExam = () => (globalThis.document?.documentElement?.dataset.route || '') === 'exam';

function schedule(groups) {
  for (const group of groups) pending.add(group);
  clearTimeout(timer);
  timer = setTimeout(run, DELAY_MS);
}

function run() {
  timer = 0;
  if (onExam()) return; // kept in `pending` until the learner leaves the exam
  const announce = [...pending];
  pending = new Set();
  import('./progress-views.js')
    .then((views) => views.checkAchievements({ announce }))
    .catch((error) => console.warn('[achievements] check failed:', error?.message || error));
}

/** Start listening (once). A first quiet check records what is already earned. */
export function installAchievementWatch() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener(ACTIVITY_CHANGED_EVENT, (event) => {
    const kind = event.detail?.kind;
    if (kind === 'answer') schedule(['answers', 'mastery', 'fixed', 'streak']);
    else if (kind === 'lesson') schedule(['lessons', 'parts', 'streak']);
    else if (kind === 'remote') schedule([]);
  });
  window.addEventListener(NOTEBOOK_CHANGED_EVENT, (event) => { if (event.detail?.cleared) schedule(['fixed']); });
  window.addEventListener(STREAK_UPDATED_EVENT, () => {
    const today = activityLog.today();
    schedule(today.a > 0 || today.l.length > 0 ? ['streak'] : []);
  });
  window.addEventListener(ROUTE_CHANGED_EVENT, () => {
    const exam = onExam();
    if (wasOnExam && !exam) schedule(['mock', ...pending]);
    wasOnExam = exam;
  });
  const idle = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 2500));
  window.addEventListener('load', () => idle(() => schedule([])), { once: true });
}
