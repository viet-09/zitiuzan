function stripMarks(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeSearchText(value) {
  return stripMarks(value)
    .replace(/\{([^{}|]+)\|([^{}|]+)\}/g, '$1 $2')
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

export function searchCurriculum(index, query, limit = 30) {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  const terms = normalized.split(' ').filter(Boolean);
  return (index || [])
    .map((item) => {
      const matches = terms.filter((term) => item.searchText.includes(term)).length;
      const titleText = normalizeSearchText(`${item.title} ${item.titleEn}`);
      const titleMatches = terms.filter((term) => titleText.includes(term)).length;
      return { item, score: matches + titleMatches * 2 };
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

export function recordReviewResult(previous, input) {
  const now = input.now instanceof Date ? input.now : new Date(input.now || Date.now());
  const prior = input.source === 'lesson-book' && previous?.source !== 'lesson-book' ? {} : previous || {};
  const attempts = Math.max(0, Number(prior.attempts) || 0) + 1;
  const correctAttempts = Math.max(0, Number(prior.correctAttempts) || 0) + (input.correct ? 1 : 0);
  const lapses = Math.max(0, Number(prior.lapses) || 0) + (input.correct ? 0 : 1);
  const priorInterval = Math.max(0, Number(prior.intervalDays) || 0);
  const priorDue = Date.parse(prior.dueAt);
  const isEarly = input.correct && prior.lastResult === 'correct' && priorInterval > 0 && priorDue > dueCutoff(now);
  const intervalDays = input.correct ? (isEarly ? priorInterval : priorInterval <= 0 ? 1 : Math.min(60, Math.ceil(priorInterval * 2.2))) : 0;
  const dueAt = new Date(isEarly ? priorDue : now.getTime() + intervalDays * 86_400_000);
  const incomingOptions = Array.isArray(input.options)
    ? input.options.map((option) => String(option ?? '')).filter(Boolean).slice(0, 8)
    : null;
  const priorOptions = Array.isArray(prior.options) ? prior.options : [];
  const options = incomingOptions?.length ? incomingOptions : priorOptions;
  const incomingCorrectIndex = Number(input.correctIndex);
  const correctIndex = Number.isInteger(incomingCorrectIndex)
    ? incomingCorrectIndex
    : Number.isInteger(Number(prior.correctIndex)) ? Number(prior.correctIndex) : -1;

  return {
    ...prior,
    key: String(input.key || prior.key || ''),
    lessonId: String(input.lessonId || prior.lessonId || ''),
    categoryId: String(input.categoryId || prior.categoryId || ''),
    prompt: String(input.prompt || prior.prompt || ''),
    correctAnswer: String(input.correctAnswer || prior.correctAnswer || ''),
    options,
    correctIndex,
    selectedAnswer: String(input.selectedAnswer ?? prior.selectedAnswer ?? ''),
    source: String(input.source === 'mini-test' && prior.source ? prior.source : input.source || prior.source || 'lesson'),
    attempts,
    correctAttempts,
    lapses,
    intervalDays,
    lastResult: input.correct ? 'correct' : 'wrong',
    lastReviewedAt: now.toISOString(),
    dueAt: dueAt.toISOString(),
  };
}

/** Short stable hash of the question a review record was graded against (FNV-1a). */
export function reviewFingerprint(review) {
  const options = (Array.isArray(review?.options) ? review.options : []).map((option) => String(option ?? '')).filter(Boolean).slice(0, 8);
  const text = `${String(review?.prompt ?? '')}\u0000${options.join('\u0001')}\u0000${Number(review?.correctIndex)}`;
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
 * `table[key]` = { from, now, to, target }: fingerprints of the question the key held before
 * the verification (`from`) and holds now (`now`, null when nothing gradable is there), and
 * where the old question's verified version lives (`to` + its content `target`, or null).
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
    const entry = review.source === 'lesson-book' ? table[review.key] : null;
    const fingerprint = entry ? reviewFingerprint(review) : '';
    if (!entry || (entry.now && fingerprint === entry.now)) {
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
    if (String(review.correctAnswer ?? '') !== correctAnswer) {
      // The old attempts were graded against a wrong key: start over, due now, unassessed.
      Object.assign(moved, { attempts: 0, correctAttempts: 0, lapses: 0, intervalDays: 0, lastResult: 'correct', selectedAnswer: '', dueAt: nowIso });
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
  if (!['lesson-book', 'flashcard'].includes(review?.source) || !isRetentionEvidence(review)) return 'unassessed';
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
  return ['reading', 'listening'].includes(review?.categoryId) || review?.source !== 'lesson-book';
}

export function isRetentionEvidence(review) {
  return ['lesson-book', 'flashcard'].includes(review?.source) && !/:r\d+$/.test(review.key || '');
}

export function isAssessmentEvidence(review) {
  return isRetentionEvidence(review) && review.source === 'lesson-book';
}

export function getLegacyReviews(reviews) {
  return (reviews || []).filter((review) => review?.lessonId && !isRetentionEvidence(review));
}

export function getContextReviews(reviews, now = new Date()) {
  return getDueReviews((reviews || []).filter((review) => isRetentionEvidence(review) && reviewRequiresLesson(review)), now);
}

export function buildWeaknessProfile(reviews, { now = new Date(), limit = 5, lessonId = '' } = {}) {
  const nowTimestamp = now instanceof Date ? now.getTime() : new Date(now).getTime();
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
    const mistakes = Math.max(1, Number(review?.lapses) || 0);
    const dueLabel = review?.due ? 'đang đến hạn ôn' : 'đang theo dõi';
    return `${index + 1}. [${review?.categoryId || 'N2'}] ${review?.prompt || 'Câu hỏi'} → đáp án đúng: ${review?.correctAnswer || '(chưa có)'}; ${mistakes} lần sai; ${dueLabel}.`;
  }).join('\n');
}

export function buildMiniTest(reviews, { now = new Date(), limit = 5, lessonId = '', includeRetention = false } = {}) {
  const profile = buildWeaknessProfile(reviews, { now, limit: Math.max(20, Number(limit) || 5), lessonId });
  const candidates = includeRetention
    ? [...getDueReviews((reviews || []).filter((review) => !lessonId || review.lessonId === lessonId), now)]
      .sort((a, b) => reviewPriority(b, Number(now)) - reviewPriority(a, Number(now)))
    : profile.top;
  return candidates
    .filter((review) => !reviewRequiresLesson(review) && isRetentionEvidence(review))
    .map((review) => {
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
        lastResult: review.lastResult === 'correct' ? 'correct' : 'wrong',
      };
    })
    .filter(Boolean)
    .slice(0, Math.max(1, Number(limit) || 5));
}

export function buildDailyPlan({ lessons, progress = {}, reviews = [], now = new Date(), maxItems = 3, minutes = 30, focus = '', startWeeks = {} }) {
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
    requiresLesson: reviewRequiresLesson(review),
  }));
  const usedLessons = new Set(plan.map((item) => item.lessonId));
  const nextByCategory = new Map();
  for (const row of flattenLessons(lessons)) {
    if (progress[row.lesson.id] || usedLessons.has(row.lesson.id) || nextByCategory.has(row.category.id)) continue;
    // A placement result moves where a category starts; the skipped lessons stay unfinished.
    if (Number(row.week.week) < (Number(startWeeks?.[row.category.id]) || 1)) continue;
    nextByCategory.set(row.category.id, row);
  }
  const ordered = [...nextByCategory.values()].sort((a, b) => Number(b.category.id === focus) - Number(a.category.id === focus));
  const remaining = budget - (plan[0]?.minutes || 0);
  const lessonCount = Math.min(ordered.length, Math.max(0, maxItems - plan.length), Math.max(1, Math.floor(remaining / 5)));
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

const EXAM_SECTION_BY_CATEGORY = Object.freeze({
  kanji: 'vocab_grammar',
  vocabulary: 'vocab_grammar',
  grammar: 'vocab_grammar',
  reading: 'reading',
  listening: 'listening',
});

function percentage(value) {
  const number = typeof value === 'string' ? Number.parseFloat(value) : Number(value);
  return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) : null;
}

function examSectionEvidence(history, categoryId) {
  const sectionId = EXAM_SECTION_BY_CATEGORY[categoryId];
  let correct = 0;
  let total = 0;
  for (const attempt of history) {
    const section = attempt?.score?.bySection?.[sectionId];
    const sectionTotal = Math.max(0, Number(section?.total) || 0);
    const sectionCorrect = Math.min(sectionTotal, Math.max(0, Number(section?.correct) || 0));
    correct += sectionCorrect;
    total += sectionTotal;
  }
  return { correct, total, score: total ? (correct / total) * 100 : null };
}

function evidenceConfidence({ completedLessons, totalLessons, reviewAttempts, examQuestions }) {
  const completionThreshold = Math.max(8, Math.ceil(Math.max(0, totalLessons) * 0.25));
  if (completedLessons >= completionThreshold && reviewAttempts >= 10 && examQuestions >= 20) return 'high';
  if (completedLessons >= Math.min(3, Math.max(1, totalLessons)) && (reviewAttempts >= 5 || examQuestions >= 10)) return 'medium';
  return 'low';
}

function trendWindow(history, nowTimestamp, days) {
  const windowMs = days * 86_400_000;
  const recent = [];
  const previous = [];
  for (const attempt of history) {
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
  const history = Array.isArray(examHistory) ? examHistory : [];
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
    const assessmentWeight = attempts ? 1 : 0;
    const examWeight = section.score == null ? 0 : 1;
    const measured = (reviewAccuracy * 100 * assessmentWeight + (section.score || 0) * examWeight) / (assessmentWeight + examWeight || 1);
    byCategory[categoryId] = Math.round(measured);
    const categoryEvidence = {
      completedLessons: categoryRows.filter((row) => progress[row.lesson.id]).length,
      totalLessons: categoryRows.length,
      reviewAttempts: attempts,
      examQuestions: section.total,
      combinedExam: section.total > 0 && EXAM_SECTION_BY_CATEGORY[categoryId] === 'vocab_grammar',
    };
    evidenceByCategory[categoryId] = {
      ...categoryEvidence,
      confidence: categoryEvidence.combinedExam && !attempts ? 'low' : evidenceConfidence({ ...categoryEvidence, reviewAttempts: unique.size || attempts }),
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
