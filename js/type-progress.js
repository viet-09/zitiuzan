// js/type-progress.js — v88: how the learner does at each question type of the real exam: the
// latest answers against the ones before them, from "Luyện theo dạng" and the mock exams together.

/** Answers that say something about a type together: about two sets of a written 問題. */
const ENOUGH = 10;
const DAY = 86_400_000;

/**
 * Every marked group of questions of one type, newest first: { type, t, right, total }.
 * `drills` is readExamDrills(), `history` the mock exams of examHistoryStore.
 */
export function typeResults({ drills = {}, history = [] } = {}) {
  const row = (type, t, [right, total]) => ({ type, t, right, total });
  return [
    ...Object.entries(drills).map(([id, { t, v }]) => row(id.split('|')[0], t, v)),
    ...history.flatMap(({ created_at: at, types }) => Object.entries(types || {}).map(([type, counts]) => row(type, Date.parse(at), counts))),
  ].filter(({ total }) => total > 0).sort((a, b) => b.t - a.t);
}

/** The newest groups of a type that hold ENOUGH answers together, and those just before: each { right, total }. */
export function typeProgress(results, key) {
  const mine = results.filter(({ type }) => type === key);
  const take = () => {
    const sum = { right: 0, total: 0 };
    while (mine.length && sum.total < ENOUGH) {
      const { right, total } = mine.shift();
      sum.right += right;
      sum.total += total;
    }
    return sum;
  };
  return { recent: take(), before: take() };
}

/** "Đúng 8/10 câu mới nhất · trước đó 5/10" (the second half never breaks), or '' without an answer. */
export function progressText({ recent, before }) {
  if (!recent.total) return '';
  return `Đúng ${recent.right}/${recent.total} câu mới nhất${before.total ? ` · trước\u00a0đó\u00a0${before.right}/${before.total}` : ''}`;
}

/**
 * The type to practise next: one never done first, in the order of the paper; then the weaker
 * over its latest answers, where each day of waiting counts as five points.
 */
export function nextType(results, types, now = Date.now()) {
  const need = ({ key }) => {
    const last = results.find(({ type }) => type === key);
    if (!last) return Infinity;
    const { right, total } = typeProgress(results, key).recent;
    return 100 * (1 - right / total) + 5 * Math.max(0, (now - last.t) / DAY);
  };
  return types.reduce((best, type) => (need(type) > need(best) ? type : best));
}
