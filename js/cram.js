// v69 cram: a short extra-practice session deliberately separated from the
// SRS. This module only picks items; the notebook page's cram branch never
// records a review, so FSRS, due dates, notebook streaks, activity and
// readiness are untouched (only the v67 local diagnostics aggregate counts
// cram answers). Sources are drillable items the learner already has a
// record for; exam flags are not a source (they live only in the sitting
// snapshot, js/exam-session.js).
import { drillKind } from './mistake-notebook.js';
import { clinicCandidates } from './leech-clinic.js';

export const CRAM_SIZES = Object.freeze([5, 10]);

/** Week number from a lesson id like g3d2 / v12d5, or 0. */
export function lessonWeek(lessonId) {
  const match = /^[gvkrl](\d+)d\d+$/.exec(String(lessonId || ''));
  return match ? Number(match[1]) : 0;
}

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** A review record as a drillable cram item (entry-shaped for the notebook page). */
function itemFromReview(review) {
  const drill = drillKind(review);
  if (!drill) return null;
  return {
    key: review.key,
    lessonId: String(review.lessonId || ''),
    categoryId: String(review.categoryId || 'other'),
    learned: false,
    drill,
    wrongTimes: Math.max(0, Number(review.lapses) || 0),
    streak: 0,
    lastAt: time(review.lastReviewedAt),
    review,
  };
}

const byPriority = (a, b) => b.wrongTimes - a.wrongTimes || b.lastAt - a.lastAt || a.key.localeCompare(b.key);

/**
 * The full pool for a source: 'clinic' | 'notebook' | 'skill:<id>' |
 * 'lesson:<id>' | 'week:<skill>:<week>'. Notebook/clinic use active entries;
 * skill/lesson/week use every drillable record, learned or not.
 */
export function cramPool({ entries = [], reviews = [], source = 'notebook', now = new Date() } = {}) {
  if (source === 'clinic') return clinicCandidates(entries, now, Number.MAX_SAFE_INTEGER).sort(byPriority);
  if (source === 'notebook') return entries.filter((entry) => !entry.learned && entry.drill).sort(byPriority);
  const [kind, a, b] = String(source).split(':');
  const match = kind === 'skill' ? (review) => review.categoryId === a
    : kind === 'lesson' ? (review) => review.lessonId === a
      : kind === 'week' ? (review) => review.categoryId === a && lessonWeek(review.lessonId) === Number(b)
        : () => false;
  const seen = new Set();
  const items = [];
  for (const review of reviews || []) {
    if (!review?.key || seen.has(review.key) || !match(review)) continue;
    seen.add(review.key);
    const item = itemFromReview(review);
    if (item) items.push(item);
  }
  return items.sort(byPriority);
}

export function pickCramItems({ size = 10, ...rest } = {}) {
  const cap = CRAM_SIZES.includes(size) ? size : 10;
  return cramPool(rest).slice(0, cap);
}

/** A wrong cram item goes to the very end, once; a retry never re-appends. */
export function requeueCramMistake(queue, index) {
  if (index < 0 || index >= queue.length || queue[index].retry) return queue;
  if (queue.slice(index + 1).some((item) => item.key === queue[index].key)) return queue;
  return [...queue, { ...queue[index], retry: true }];
}
