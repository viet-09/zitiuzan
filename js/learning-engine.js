import { cardForReview, clampRetention, reviewCard } from './fsrs.js';
import { isExamLessonId } from './exam-review-items.js';
function stripMarks(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
export function normalizeSearchText(value) {
  const text = stripMarks(value).replace(/[《》]/g, '');
  // Text with furigana is indexed as printed and as read, so お知らせ and おしらせ both find it.
  const printed = text.replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$1');
  const read = text.replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$2');
  return (printed === read ? printed : `${printed} ${read}`)
    .replace(/[^\p{L}\p{N}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function collectText(value, output, depth = 0) {
  if (depth > 8 || value == null) return;
  if (typeof value === 'string' || typeof value === 'number') {
    output.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectText(item, output, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    Object.values(value).forEach((item) => collectText(item, output, depth + 1));
  }
}
export function flattenLessons(data) {
  const rows = [];
  for (const category of data?.categories || []) {
    for (const week of category?.weeks || []) {
      for (const lesson of week?.lessons || []) rows.push({ lesson, category, week });
    }
  }
  return rows;
}
export function buildSearchIndex(data, getContent = () => null) {
  return flattenLessons(data).map(({ lesson, category, week }) => {
    const text = [category.name, category.nameEn, lesson.title, lesson.titleEn];
    collectText(getContent(lesson.id), text);
    return {
      lessonId: lesson.id,
      categoryId: category.id,
      categoryName: category.name,
      week: week.week,
      day: lesson.day,
      title: lesson.title || '',
      titleEn: lesson.titleEn || '',
      searchText: normalizeSearchText(text.join(' ')),
    };
  });
}
/** Token-aware term score: exact token > token prefix > substring; short Latin terms never match mid-word. */
function searchTermScore(text, term) {
  const haystack = String(text || '');
  const needle = String(term || '');
  if (!haystack || !needle) return 0;
  const tokens = haystack.split(' ').filter(Boolean);
  if (tokens.includes(needle)) return 4;
  if (tokens.some((token) => token.startsWith(needle))) return 3;
  if (/^[a-z0-9]+$/.test(needle) && needle.length <= 2) return 0;
  return haystack.includes(needle) ? 1 : 0;
}
export function searchTermMatches(text, term) {
  return searchTermScore(text, term) > 0;
}
export function searchCurriculum(index, query, limit = 30) {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  const terms = normalized.split(' ').filter(Boolean);
  return (index || [])
    .map((item) => {
      const titleText = normalizeSearchText(`${item.title} ${item.titleEn}`);
      const score = terms.reduce((sum, term) => sum
        + searchTermScore(item.searchText, term)
        + searchTermScore(titleText, term) * 2, 0);
      return { item, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.item.lessonId.localeCompare(b.item.lessonId))
    .slice(0, Math.max(1, limit))
    .map(({ item }) => item);
}
/** Reviews are scheduled in whole days: anything due before the end of the learner's local day is due now. */
export function dueCutoff(now = new Date()) {
  const day = new Date(now instanceof Date ? now.getTime() : now);
  if (Number.isNaN(day.getTime())) return Date.now();
  day.setHours(23, 59, 59, 999);
  return day.getTime();
}
/**
 * The answer's FSRS grade: an explicit 'easy'/'hard'/'good'/'again', else right → Good, wrong → Again.
 * v108: right but self-marked unsure ("Tôi chưa chắc") is Hard, never Easy/Good.
 */
function answerGrade(input) {
  const grade = String(input?.grade || '').toLowerCase();
  if (!input?.correct) return 'again';
  if (input.guessed) return 'hard';
  return ['hard', 'good', 'easy'].includes(grade) ? grade : 'good';
}
/**
 * The previous multiplier scheduler, kept behind the "Lịch ôn FSRS" switch in Cài đặt:
 * ×2.2 after a right answer (capped at 60 days), 0 after a wrong one, and an early right
 * answer leaves the schedule alone.
 */
function legacySchedule(prior, correct, now, guessed = false) {
  const priorInterval = Math.max(0, Number(prior.intervalDays) || 0);
  const priorDue = Date.parse(prior.dueAt);
  const isEarly = correct && prior.lastResult === 'correct' && priorInterval > 0 && priorDue > dueCutoff(now);
  // v108: a guessed right answer keeps the old interval; it never earns the ×2.2 stretch.
  const intervalDays = correct ? (isEarly || guessed ? Math.max(1, priorInterval) : priorInterval <= 0 ? 1 : Math.min(60, Math.ceil(Math.min(60, priorInterval) * 2.2))) : 0;
  return { intervalDays, dueAt: new Date(isEarly ? priorDue : now.getTime() + intervalDays * 86_400_000).toISOString() };
}
/**
 * One answer folded into a review record. `input.scheduler` = { fsrs: boolean (default
 * true), retention: 0.80–0.95 } picks the scheduler; the FSRS card is kept on the record
 * as `fsrs` and re-derived from the legacy fields whenever it does not belong to the
 * record's latest answer (an older app version or the old scheduler wrote it last).
 */
function normalizeEvidence(value) {
  if (!value || typeof value !== 'object' || !String(value.text || '').trim()) return undefined;
  return {
    text: String(value.text).slice(0, 1600),
    highlight: String(value.highlight || '').slice(0, 240),
    lang: value.lang === 'en' ? 'en' : 'ja',
    kind: value.kind === 'locator' ? 'locator' : 'anchor',
  };
}
function normalizeKnowledge(value) {
  if (!value || typeof value !== 'object') return undefined;
  const knowledge = {
    ...(value.id ? { id: String(value.id).slice(0, 120) } : {}),
    ...(value.type ? { type: String(value.type).slice(0, 32) } : {}),
    title: String(value.title || '').slice(0, 240),
    reading: String(value.reading || '').slice(0, 240),
    meaningVi: String(value.meaningVi || value.meaning || '').slice(0, 600),
    connection: String(value.connection || '').slice(0, 600),
  };
  return knowledge.title || knowledge.meaningVi || knowledge.connection ? knowledge : undefined;
}
export function recordReviewResult(previous, input) {
  const now = input.now instanceof Date ? input.now : new Date(input.now || Date.now());
  const prior = input.source === 'lesson-book' && previous?.source !== 'lesson-book' ? {} : previous || {};
  const correct = Boolean(input.correct);
  const attempts = Math.max(0, Number(prior.attempts) || 0) + 1;
  const correctAttempts = Math.max(0, Number(prior.correctAttempts) || 0) + (correct ? 1 : 0);
  const lapses = Math.max(0, Number(prior.lapses) || 0) + (correct ? 0 : 1);
  const useFsrs = input.scheduler?.fsrs !== false;
  // v108: right but unsure. Hard grade (answerGrade), no-stretch cap, streak reset,
  // and a flag the notebook/priority read; a later confident answer clears it.
  const guessed = correct && input.guessed === true;
  let schedule;
  let fsrs = prior.fsrs;
  if (useFsrs) {
    const key = String(input.key || prior.key || '');
    const result = reviewCard(Number(prior.attempts) > 0 ? cardForReview(prior) : null, answerGrade(input), {
      now, retention: clampRetention(input.scheduler?.retention), previousDueAt: Number(prior.attempts) > 0 ? prior.dueAt : '', fuzzSeed: key,
      dayStart: new Date(now.getTime()).setHours(0, 0, 0, 0), dayEnd: dueCutoff(now),
    });
    schedule = { intervalDays: result.intervalDays, dueAt: result.dueAt };
    fsrs = result.card;
    if (guessed) {
      fsrs = { ...fsrs, run: 0 };
      // Plain Hard still stretches a mature card (S=30 → ~44 days); a guess must never earn a longer interval than
      // the one just elapsed, and an early guessed answer never pushes the existing due date further out.
      const priorInterval = Math.max(0, Number(prior.intervalDays) || 0);
      const priorDue = Date.parse(prior.dueAt);
      if (Number(prior.attempts) > 0 && Number.isFinite(priorDue)) {
        const wasDue = priorDue <= dueCutoff(now);
        const maxDue = wasDue ? (priorInterval > 0 ? now.getTime() + priorInterval * 86_400_000 : Infinity) : priorDue;
        if (Date.parse(schedule.dueAt) > maxDue) {
          schedule = { intervalDays: Math.max(0, Math.round((maxDue - now.getTime()) / 86_400_000)), dueAt: new Date(maxDue).toISOString() };
        }
      }
    }
  } else {
    schedule = legacySchedule(prior, correct, now, guessed);
  }
  const incomingOptions = Array.isArray(input.options)
    ? input.options.map((option) => String(option ?? '')).filter(Boolean).slice(0, 8)
    : null;
  const priorOptions = Array.isArray(prior.options) ? prior.options : [];
  const options = incomingOptions?.length ? incomingOptions : priorOptions;
  const incomingCorrectIndex = Number(input.correctIndex);
  const correctIndex = Number.isInteger(incomingCorrectIndex)
    ? incomingCorrectIndex
    : Number.isInteger(Number(prior.correctIndex)) ? Number(prior.correctIndex) : -1;
  const { guessed: _priorGuessed, ...priorRest } = prior;
  return {
    ...priorRest,
    ...(guessed ? { guessed: true } : {}),
    key: String(input.key || prior.key || ''),
    lessonId: String(input.lessonId || prior.lessonId || ''),
    categoryId: String(input.categoryId || prior.categoryId || ''),
    prompt: String(input.prompt || prior.prompt || ''),
    correctAnswer: String(input.correctAnswer || prior.correctAnswer || ''),
    options,
    correctIndex,
    selectedAnswer: String(input.selectedAnswer ?? prior.selectedAnswer ?? ''),
    explanation: String(input.explanation || prior.explanation || '').slice(0, 1200),
    evidence: normalizeEvidence(input.evidence) || normalizeEvidence(prior.evidence),
    knowledge: normalizeKnowledge(input.knowledge) || normalizeKnowledge(prior.knowledge),
    source: String(input.source === 'mini-test' && prior.source ? prior.source : input.source || prior.source || 'lesson'),
    attempts,
    correctAttempts,
    lapses,
    intervalDays: schedule.intervalDays,
    lastResult: correct ? 'correct' : 'wrong',
    lastReviewedAt: now.toISOString(),
    dueAt: schedule.dueAt,
    // When this item was due before the answer: the daily load plan (js/review-load.js) tells
    // a backlog review from today's own. Kept on this device only.
    prevDueAt: Number(prior.attempts) > 0 && Number.isFinite(Date.parse(prior.dueAt)) ? new Date(Date.parse(prior.dueAt)).toISOString() : '',
    ...(fsrs ? { fsrs } : {}),
  };
}
// Furigana and underline marks are display only: they never change which question a record is about.
const markupFree = (value) => String(value ?? '').replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1').replace(/[《》]/g, '');
/** Short stable hash of the question a review record was graded against (FNV-1a), ignoring furigana. */
export function reviewFingerprint(review) {
  const options = (Array.isArray(review?.options) ? review.options : []).map(markupFree).filter(Boolean).slice(0, 8);
  const text = `${markupFree(review?.prompt)}\u0000${options.join('\u0001')}\u0000${Number(review?.correctIndex)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
const reviewTime = (review) => Date.parse(review?.lastReviewedAt) || 0;
/**
 * Re-points book-question records at the source-verified answer key.
 * `table[key]` = { from, now, same, to, target }: fingerprints of the question the key held before
 * the verification (`from`) and holds now (`now`, null when nothing gradable is there), of the
 * current question before a wording fix (`same`), and where the old question's verified version
 * lives (`to` + its content `target`, or null).
 * A record describing the current question is kept; one describing the old question moves
 * to its verified version (progress reset when the correct answer changed); any other record
 * at a changed key is retired: it stays as history but stops counting as evidence.
 * Matching by content keeps this idempotent across devices without a stored marker.
 */
export function applyAnswerKeyMigration(reviews, table = {}, now = new Date()) {
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const before = new Map();
  const after = new Map();
  // Latest review wins; on a tie the record already stored at that key beats a moved copy,
  // so re-migrating an old cloud row on the next pull changes nothing.
  const keep = (review, isMoved = false) => {
    const current = after.get(review.key);
    const delta = current ? reviewTime(review) - reviewTime(current) : 1;
    if (delta > 0 || (delta === 0 && !isMoved)) after.set(review.key, review);
  };
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!review?.key) continue;
    before.set(review.key, review);
    // The migration fingerprints describe single-choice items only.
    const entry = review.source === 'lesson-book' && review.correctIndex !== -1 ? table[review.key] : null;
    const fingerprint = entry ? reviewFingerprint(review) : '';
    if (!entry || (fingerprint && [entry.now, entry.same].includes(fingerprint))) {
      keep(review);
      continue;
    }
    if (fingerprint !== entry.from || !entry.target) {
      keep({ ...review, source: 'retired' });
      continue;
    }
    const { lessonId, prompt, options, correctIndex } = entry.target;
    const correctAnswer = String(options[correctIndex] ?? '');
    const moved = { ...review, key: entry.to, lessonId, prompt, options: [...options], correctIndex, correctAnswer };
    if (markupFree(review.correctAnswer) !== markupFree(correctAnswer)) {
      // The old attempts were graded against a wrong key: start over, due now, unassessed.
      Object.assign(moved, { attempts: 0, correctAttempts: 0, lapses: 0, intervalDays: 0, lastResult: 'correct', selectedAnswer: '', dueAt: nowIso });
      delete moved.guessed;
    }
    keep(moved, moved.key !== review.key);
  }
  const changed = [...after.values()].filter((review) => JSON.stringify(before.get(review.key)) !== JSON.stringify(review));
  return { reviews: [...after.values()], changed };
}
export function getDueReviews(reviews, now = new Date()) {
  const timestamp = dueCutoff(now);
  return (reviews || [])
    .filter((item) => Number.isFinite(Date.parse(item?.dueAt)) && Date.parse(item.dueAt) <= timestamp)
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}
/** Retention evidence at the level of an individual verified practice item.
 *  A repeated correct answer before its due date cannot advance the interval.
 *  This is a conservative heuristic, not a calibrated proficiency estimate. */
export function reviewMastery(review, now = new Date()) {
  if (!isAssessmentEvidence(review)) return 'unassessed';
  const attempts = Math.max(0, Number(review?.attempts) || 0);
  const correct = Math.min(attempts, Math.max(0, Number(review?.correctAttempts) || 0));
  const interval = Math.max(0, Number(review?.intervalDays) || 0);
  if (!attempts) return 'unassessed';
  if (review?.lastResult !== 'correct') return 'learning';
  if (Date.parse(review.dueAt) <= dueCutoff(now)) return 'due';
  if (correct >= 4 && interval >= 14) return 'retained';
  if (correct >= 3 && interval >= 3) return 'consolidating';
  return 'learning';
}
export function summarizeMastery(reviews, now = new Date()) {
  const summary = { assessed: 0, learning: 0, due: 0, consolidating: 0, retained: 0, byCategory: {} };
  const seen = new Set();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!review?.key || seen.has(review.key)) continue;
    seen.add(review.key);
    const state = reviewMastery(review, now);
    if (state === 'unassessed') continue;
    const category = review.categoryId || 'other';
    const bucket = summary.byCategory[category] ||= { assessed: 0, learning: 0, due: 0, consolidating: 0, retained: 0 };
    summary.assessed += 1;
    bucket.assessed += 1;
    summary[state] += 1;
    bucket[state] += 1;
  }
  return summary;
}
function safeDate(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.MAX_SAFE_INTEGER;
}
function reviewPriority(review, nowTimestamp) {
  const attempts = Math.max(0, Number(review?.attempts) || 0);
  const correct = Math.max(0, Number(review?.correctAttempts) || 0);
  const errorRate = attempts ? 1 - Math.min(1, correct / attempts) : 1;
  const due = safeDate(review?.dueAt) <= dueCutoff(nowTimestamp);
  return (due ? 40 : 0)
    + (review?.lastResult === 'wrong' ? 30 : 0)
    + Math.min(5, Math.max(0, Number(review?.lapses) || 0)) * 8
    + errorRate * 20;
}
export function reviewRequiresLesson(review) {
  // An exam card read as its question (js/exam-review-items.js examCardQuestion) has all it needs.
  if (isExamLessonId(review?.lessonId) && review.correctIndex >= 0) return false;
  return ['reading', 'listening'].includes(review?.categoryId) || review?.source !== 'lesson-book' || review.correctIndex === -1;
}
/** A card the learner marks themself after seeing its back. */
export const isRecallCard = (review) => review?.source === 'flashcard' && reviewRequiresLesson(review);
/** A card made from an exam question names the sitting it came from, which is no lesson to open. */
const opensLesson = (review) => reviewRequiresLesson(review) && !isExamLessonId(review.lessonId);
/**
 * An ordering, choose-all or written book question: it has no single right option, so a
 * review asks it again in its printed form (js/book-layout.js bookQuestion) from its key.
 */
export function isPracticeForm(review) {
  return review?.source === 'lesson-book' && Number(review.correctIndex) === -1 && /:q\d+$/.test(review.key || '');
}
export function isRetentionEvidence(review) {
  return ['lesson-book', 'flashcard'].includes(review?.source) && !/:r\d+$/.test(review.key || '');
}
function isAssessmentEvidence(review) {
  return isRetentionEvidence(review) && review.source === 'lesson-book' && Number(review.attempts) > 0;
}
export function getLegacyReviews(reviews) {
  return (reviews || []).filter((review) => review?.lessonId && !isRetentionEvidence(review));
}
export function getContextReviews(reviews, now = new Date()) {
  return getDueReviews((reviews || []).filter((review) => isRetentionEvidence(review) && opensLesson(review)), now);
}
export function buildWeaknessProfile(reviews, { now = new Date(), limit = 5, lessonId = '' } = {}) {
  const nowTimestamp = dueCutoff(now);
  const weaknesses = (Array.isArray(reviews) ? reviews : [])
    .filter((review) => isRetentionEvidence(review) && (!lessonId || review.lessonId === lessonId))
    .filter((review) => (Number(review.lapses) || 0) > 0 || review.lastResult === 'wrong')
    .map((review) => ({
      ...review,
      due: safeDate(review.dueAt) <= nowTimestamp,
      priority: reviewPriority(review, nowTimestamp),
    }))
    .sort((a, b) => b.priority - a.priority
      || safeDate(a.dueAt) - safeDate(b.dueAt)
      || String(a.key || '').localeCompare(String(b.key || '')));
  const byCategory = {};
  for (const review of weaknesses) {
    const categoryId = String(review.categoryId || 'other');
    const bucket = byCategory[categoryId] || {
      items: 0, attempts: 0, correctAttempts: 0, lapses: 0, accuracy: 0,
    };
    bucket.items += 1;
    bucket.attempts += Math.max(0, Number(review.attempts) || 0);
    bucket.correctAttempts += Math.max(0, Number(review.correctAttempts) || 0);
    bucket.lapses += Math.max(0, Number(review.lapses) || 0);
    bucket.accuracy = bucket.attempts
      ? Math.round((bucket.correctAttempts / bucket.attempts) * 100)
      : 0;
    byCategory[categoryId] = bucket;
  }
  return {
    total: weaknesses.length,
    due: weaknesses.filter((review) => review.due).length,
    byCategory,
    top: weaknesses.slice(0, Math.max(1, Number(limit) || 5)),
  };
}
export function formatWeaknessContext(profile) {
  const items = Array.isArray(profile?.top) ? profile.top : [];
  if (!items.length) return '';
  return items.map((review, index) => {
    if (isRecallCard(review)) return `${index + 1}. Thẻ tự đánh giá cần ôn: ${review.prompt}. Không suy ra lỗi thi.`;
    const mistakes = Math.max(1, Number(review?.lapses) || 0);
    const dueLabel = review?.due ? 'đang đến hạn ôn' : 'đang theo dõi';
    return `${index + 1}. [${review?.categoryId || 'N2'}] ${review?.prompt || 'Câu hỏi'} → đáp án đúng: ${review?.correctAnswer || '(chưa có)'}; ${mistakes} lần sai; ${review.lastResult === 'correct' ? 'lần gần nhất đã đúng' : 'lần gần nhất sai'}; ${dueLabel}.`;
  }).join('\n');
}
/** Due single-choice questions as quiz items; `includeForms` adds practice forms as { isForm: true } items. */
export function buildMiniTest(reviews, { now = new Date(), limit = 5, lessonId = '', includeRetention = false, includeForms = false } = {}) {
  const profile = buildWeaknessProfile(reviews, { now, limit: Math.max(20, Number(limit) || 5), lessonId });
  const candidates = includeRetention
    ? [...getDueReviews((reviews || []).filter((review) => !lessonId || review.lessonId === lessonId), now)]
      .sort((a, b) => reviewPriority(b, Number(now)) - reviewPriority(a, Number(now)))
    : profile.top;
  return candidates
    .filter((review) => isRetentionEvidence(review) && (!reviewRequiresLesson(review) || (includeForms && isPracticeForm(review))))
    .map((review) => {
      const lastResult = review.lastResult === 'correct' ? 'correct' : 'wrong';
      if (isPracticeForm(review)) {
        return {
          reviewKey: String(review.key), lessonId: String(review.lessonId || ''), categoryId: String(review.categoryId || ''),
          prompt: String(review.prompt || ''), correctAnswer: String(review.correctAnswer || ''), ...(review.explanation ? { explanation: String(review.explanation) } : {}), ...(review.evidence ? { evidence: review.evidence } : {}), ...(review.knowledge ? { knowledge: review.knowledge } : {}), lastResult, isForm: true,
        };
      }
      const options = Array.isArray(review.options)
        ? review.options.map((option) => String(option ?? '')).filter(Boolean)
        : [];
      let correctIndex = Number(review.correctIndex);
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
        correctIndex = options.indexOf(String(review.correctAnswer || ''));
      }
      if (options.length < 2 || correctIndex < 0 || correctIndex >= options.length) return null;
      return {
        reviewKey: String(review.key || ''),
        lessonId: String(review.lessonId || ''),
        categoryId: String(review.categoryId || ''),
        prompt: String(review.prompt || ''),
        options,
        correctIndex,
        correctAnswer: String(review.correctAnswer || options[correctIndex] || ''),
        ...(review.explanation ? { explanation: String(review.explanation) } : {}), ...(review.evidence ? { evidence: review.evidence } : {}), ...(review.knowledge ? { knowledge: review.knowledge } : {}),
        lastResult,
      };
    })
    .filter(Boolean)
    .slice(0, Math.max(1, Number(limit) || 5));
}
export function buildDailyPlan({ lessons, progress = {}, reviews = [], now = new Date(), maxItems = 3, minutes = 30, focus = '', startWeeks = {}, examHistory = [] }) {
  const budget = [15, 30, 60, 90].includes(Number(minutes)) ? Number(minutes) : 30;
  const due = getDueReviews(reviews.filter(isRetentionEvidence), now).sort((a, b) => reviewPriority(b, Number(now)) - reviewPriority(a, Number(now)));
  const plan = due.slice(0, 1).map((review) => ({
    type: 'review',
    lessonId: review.lessonId,
    categoryId: review.categoryId,
    title: review.prompt || 'Ôn lỗi sai',
    reviewKey: review.key,
    minutes: Math.min(Math.ceil(budget * 0.4), Math.max(3, due.length * 2)),
    count: due.length,
    requiresLesson: opensLesson(review),
  }));
  const usedLessons = new Set(plan.map((item) => item.lessonId));
  const nextByCategory = new Map();
  for (const row of flattenLessons(lessons)) {
    if (progress[row.lesson.id] || usedLessons.has(row.lesson.id) || nextByCategory.has(row.category.id)) continue;
    // A placement result moves where a category starts; the skipped lessons stay unfinished.
    if (Number(row.week.week) < (Number(startWeeks?.[row.category.id]) || 1)) continue;
    nextByCategory.set(row.category.id, row);
  }
  const priorities = studyPriorities({ lessons, progress, reviews, examHistory, focus, now });
  const rank = id => priorities.indexOf(id);
  const ordered = [...nextByCategory.values()].sort((a, b) => rank(a.category.id) - rank(b.category.id));
  const remaining = budget - (plan[0]?.minutes || 0);
  const lessonCount = Math.min(ordered.length, Math.max(0, maxItems - plan.length), Math.max(1, Math.floor(remaining / 4)));
  for (const row of ordered.slice(0, lessonCount)) {
    if (plan.length >= maxItems) break;
    plan.push({
      type: 'lesson',
      lessonId: row.lesson.id,
      categoryId: row.category.id,
      title: row.lesson.title,
      titleEn: row.lesson.titleEn || '',
      week: row.week.week,
      day: row.lesson.day,
      minutes: Math.floor(remaining / lessonCount),
    });
  }
  return plan;
}
export function buildNextBestAction({ plan = [], weaknessProfile = {}, miniTest = [] } = {}) {
  const retention = plan.find((item) => item.type === 'review');
  if (retention?.requiresLesson && retention.lessonId) return {
    type: 'lesson', title: retention.title, reason: 'Mở lại bài gốc để ôn thẻ hoặc sử dụng đầy đủ ngữ cảnh.',
    label: 'Ôn trong bài gốc', route: `#/lesson/${encodeURIComponent(retention.lessonId)}`, lessonId: retention.lessonId, categoryId: retention.categoryId,
  };
  if (miniTest.length) {
    return {
      type: 'review',
      title: `Ôn ${miniTest.length} mục đang đến hạn`,
      reason: 'Mini-test kiểm tra lại kiến thức theo lịch ôn.',
      label: 'Ôn 3 phút',
      route: '#/review',
    };
  }
  const next = plan.find((item) => item?.type === 'lesson');
  if (next?.lessonId) {
    return {
      type: 'lesson',
      title: next.title || 'Bài học tiếp theo',
      reason: 'Tiếp tục bài học chưa hoàn thành trong kế hoạch hôm nay.',
      label: 'Mở bài tiếp theo',
      route: `#/lesson/${encodeURIComponent(next.lessonId)}`,
      lessonId: next.lessonId,
      categoryId: next.categoryId || '',
    };
  }
  return {
    type: 'rest',
    title: 'Kế hoạch hôm nay đã hoàn tất',
    reason: 'Bạn có thể nghỉ ngơi hoặc làm một đề thi thử khi thấy sẵn sàng.',
    label: 'Mở thi thử',
    route: '#/exam',
  };
}
/** One calm explanation for today's next step, from evidence the engine already has. */
export function buildTodayGuidance({ dueCount = 0, repeatedMistakes = 0, weakestCategory = '', forecast = [] } = {}) {
  const clean = (value) => Math.max(0, Math.floor(Number(value) || 0));
  const due = clean(dueCount);
  const repeated = clean(repeatedMistakes);
  const counts = (Array.isArray(forecast) ? forecast : []).map((day) => clean(day?.count));
  const tomorrow = counts[1] || 0;
  const week = counts.slice(0, 7).reduce((sum, count) => sum + count, 0);
  const labels = { kanji: 'hán tự', vocabulary: 'từ vựng', grammar: 'ngữ pháp', reading: 'đọc hiểu', listening: 'nghe hiểu' };
  const weakest = labels[weakestCategory] || '';
  const parts = [];
  if (due) parts.push(`${due} mục đến hạn`);
  if (repeated) parts.push(`${repeated} lỗi lặp lại`);
  if (weakest && (due || repeated)) parts.push(`yếu nhất ở ${weakest}`);
  const priority = due || repeated ? 'review' : 'new-lesson';
  return {
    priority,
    dueCount: due,
    repeatedMistakes: repeated,
    weakestCategory: weakestCategory || '',
    tomorrow,
    week,
    reason: parts.length ? `Ưu tiên ôn vì có ${parts.join(', ')}.` : 'Không có mục ôn đang chờ, nên hôm nay học bài mới trong lộ trình.',
    forecastText: `Kế hoạch ôn: hôm nay ${counts[0] || due} mục · Ngày mai ${tomorrow} mục · 7 ngày tới ${week} mục.`,
    advice: tomorrow >= 25
      ? 'Ngày mai khá nhiều mục ôn; hãy ôn phần đến hạn trước khi thêm bài mới.'
      : priority === 'review'
        ? 'Ôn phần đến hạn trước, rồi học bài mới nếu còn thời gian.'
        : 'Tải ôn đang nhẹ, bạn có thể học bài mới.',
  };
}
function percentage(value) {
  if (value == null || !/^\d+(?:\.\d+)?%?$/.test(String(value))) return null;
  const number = Number.parseFloat(value);
  return number >= 0 && number <= 100 ? number : null;
}
// A combined language section cannot identify individual kanji, vocabulary
// and grammar skills. Absence of an answer is coverage information only.
function examSectionEvidence(history, sectionId) {
  let correct = 0;
  let total = 0;
  let available = 0;
  for (const attempt of history) {
    const section = attempt?.participation?.[sectionId];
    if (!section || ![section.correct, section.answered, section.total].every(Number.isSafeInteger)
      || section.correct < 0 || section.correct > section.answered || section.answered > section.total) continue;
    correct += section.correct;
    total += section.answered;
    available += section.total;
  }
  return { correct, total, available, score: total ? (correct / total) * 100 : null };
}
// Explicit preference first. Among automatic choices, prioritize missing exam coverage and actual mistakes. Rotate
// equally supported categories by progress so the curriculum's first three columns do not monopolize time.
function studyPriorities({ lessons, progress = {}, reviews = [], examHistory = [], focus = '', now = new Date() }) {
  const readiness = calculateReadiness({ lessons, progress, reviews, examHistory, now });
  const evidence = readiness.evidenceByCategory;
  const priority = id => {
    if (id === focus) return -1;
    const e = evidence[id];
    const observed = e.reviewItems + e.examQuestions;
    if (e.examAvailable > 0 && observed < 3) return 0;
    if (observed && readiness.byCategory[id] < 70) return 1;
    return 2;
  };
  return Object.keys(evidence).sort((a,b) => priority(a) - priority(b)
    || (priority(a) === 1 ? readiness.byCategory[a] - readiness.byCategory[b] : 0)
    || evidence[a].completedLessons / Math.max(1, evidence[a].totalLessons)
      - evidence[b].completedLessons / Math.max(1, evidence[b].totalLessons));
}
export function examGuidance(readiness) {
  const labels = { reading: 'Đọc', listening: 'Nghe' };
  return Object.entries(labels).flatMap(([id, label]) => {
    const e = readiness.evidenceByCategory[id];
    if (!e?.examAvailable) return [];
    if (!e.examQuestions) return [label + ' chưa có câu thi nào được trả lời. Hãy thử một bài có ngữ cảnh.'];
    const sample = label + ' đúng ' + e.examCorrect + '/' + e.examQuestions + ' câu đã trả lời.';
    return [sample + (e.examQuestions < 3 ? ' Cần thêm mẫu.' : '')];
  }).join(' ');
}
function evidenceConfidence({ completedLessons, totalLessons, reviewAttempts, examQuestions }) {
  const completionThreshold = Math.max(8, Math.ceil(Math.max(0, totalLessons) * 0.25));
  // Combined language-section marks cannot supply per-skill samples.
  // Distinct book questions can provide the same breadth of evidence.
  if (completedLessons >= completionThreshold && reviewAttempts >= 10 && reviewAttempts + examQuestions >= 30) return 'high';
  if (completedLessons >= Math.min(3, Math.max(1, totalLessons)) && (reviewAttempts >= 5 || examQuestions >= 10)) return 'medium';
  return 'low';
}
function trendWindow(history, nowTimestamp, days) {
  const windowMs = days * 86_400_000;
  const recent = [];
  const previous = [];
  for (const attempt of history) {
    if (attempt?.invalidCredits) continue;
    const timestamp = Date.parse(attempt?.created_at || attempt?.timestamp);
    const score = percentage(attempt?.score?.percentage);
    if (!Number.isFinite(timestamp) || score == null) continue;
    const age = nowTimestamp - timestamp;
    if (age >= 0 && age <= windowMs) recent.push(score);
    else if (age > windowMs && age <= windowMs * 2) previous.push(score);
  }
  const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const recentAverage = average(recent);
  const previousAverage = average(previous);
  return {
    delta: recentAverage == null || previousAverage == null ? null : Math.round(recentAverage - previousAverage),
    samples: recent.length,
  };
}
export function calculateReadiness({ lessons, progress = {}, reviews = [], examHistory = [], now = new Date() }) {
  const rows = flattenLessons(lessons);
  const categories = [...new Set(rows.map((row) => row.category.id))];
  const history = (Array.isArray(examHistory) ? examHistory : []).filter(row => row && (!row.jlpt_level || row.jlpt_level === 'N2'));
  const examScores = history.map((entry) => percentage(entry?.score?.percentage)).filter((value) => value != null);
  const byCategory = {};
  const evidenceByCategory = {};
  for (const categoryId of categories) {
    const categoryRows = rows.filter((row) => row.category.id === categoryId);
    const categoryReviews = reviews.filter((review) => review.categoryId === categoryId && isAssessmentEvidence(review));
    const attempts = categoryReviews.reduce((sum, review) => sum + (Number(review.attempts) || 0), 0);
    const correct = categoryReviews.reduce((sum, review) => sum + (Number(review.correctAttempts) || 0), 0);
    const unique = new Map(categoryReviews.filter((review) => review.key).map((review) => [review.key, review]));
    const reviewAccuracy = unique.size
      ? [...unique.values()].filter((review) => review.lastResult === 'correct').length / unique.size
      : attempts ? correct / attempts : 0;
    const section = examSectionEvidence(history, categoryId);
    const reviewItems = unique.size || attempts;
    const measured = 100 * (reviewAccuracy * reviewItems + section.correct) / (reviewItems + section.total || 1);
    byCategory[categoryId] = Math.round(measured);
    const categoryEvidence = {
      completedLessons: categoryRows.filter((row) => progress[row.lesson.id]).length,
      totalLessons: categoryRows.length,
      reviewAttempts: attempts,
      examQuestions: section.total,
      examAvailable: section.available,
      examCorrect: section.correct,
      reviewItems,
    };
    evidenceByCategory[categoryId] = {
      ...categoryEvidence,
      confidence: evidenceConfidence({ ...categoryEvidence, reviewAttempts: unique.size || attempts }),
    };
  }
  const measuredCategories = Object.keys(byCategory).filter((id) => evidenceByCategory[id].reviewAttempts || evidenceByCategory[id].examQuestions);
  const values = measuredCategories.map((id) => byCategory[id]);
  const completedLessons = rows.filter((row) => progress[row.lesson.id]).length;
  const reviewAttempts = reviews.filter(isAssessmentEvidence).reduce((sum, review) => sum + (Number(review?.attempts) || 0), 0);
  const weakestCategory = Object.entries(byCategory).filter(([id]) => measuredCategories.includes(id))
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0]?.[0] || '';
  const confidenceValues = Object.values(evidenceByCategory).map((entry) => entry.confidence);
  const confidence = confidenceValues.length >= 4 && confidenceValues.filter((value) => value === 'high').length >= 4
    ? 'high'
    : confidenceValues.length >= 3 && confidenceValues.filter((value) => value !== 'low').length >= 3 ? 'medium' : 'low';
  const nowTimestamp = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return {
    overall: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : 0,
    byCategory,
    measuredCategories: measuredCategories.length,
    languageSection: examSectionEvidence(history, 'vocab_grammar'),
    weakestCategory,
    confidence,
    evidenceByCategory,
    trend: {
      days7: trendWindow(history, nowTimestamp, 7),
      days30: trendWindow(history, nowTimestamp, 30),
    },
    evidence: {
      completedLessons,
      totalLessons: rows.length,
      reviewAttempts,
      examAttempts: examScores.length,
    },
  };
}
