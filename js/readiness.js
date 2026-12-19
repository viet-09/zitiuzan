// js/readiness.js — "Mức sẵn sàng thi": where a self-studying learner stands before the JLPT
// N2 date they set, skill by skill, and what would help most next (pure, no DOM).
//
// Four kinds of evidence, each shown to the learner as it is, never hidden in one number:
//   · coverage  — lessons of the skill done (or skipped by the placement check) of the book's total;
//   · retention — FSRS recall now, averaged over the skill's graded items (js/fsrs.js);
//   · accuracy  — right answers in the last 30 days of the activity log (every device);
//   · mock exam — the section estimate of recent complete mock exams (js/exam-score.js
//                 passLikelihood, without its recall shift: retention is counted here already).
// Each signal is mapped to 0–1 on fixed, documented ramps and combined with fixed weights.
// A skill with no performance signal (only coverage) is "Chưa đủ dữ liệu", never guessed.
// The overall result is a band, not a percentage: a self-study estimate cannot honestly be
// read to the point, and the JLPT itself is pass/fail on a total and three section floors.
//
// Days: `today` is the app's day, the device's local calendar day (js/local-days.js dayKey),
// the same day the activity log files study under and the study plan counts "days left"
// from; it defaults to dayKey(now). The exam date is the plan's (settings.examTargetDate).

import { addDays, dayKey, diffDays, isDayKey } from './local-days.js';
import { isRetentionEvidence } from './learning-engine.js';
import { recallNow } from './fsrs.js';
import { PASS_SECTION, SECTION_MAX, passLikelihood } from './exam-score.js';

export const READINESS_SKILLS = Object.freeze(['kanji', 'vocabulary', 'grammar', 'reading', 'listening']);
export const SKILL_LABEL = Object.freeze({
  kanji: 'Hán tự', vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', reading: 'Đọc hiểu', listening: 'Nghe hiểu',
});
/** The mock-exam section that measures each skill. */
export const SKILL_SECTION = Object.freeze({
  kanji: 'language', vocabulary: 'language', grammar: 'language', reading: 'reading', listening: 'listening',
});
const SECTION_LABEL = Object.freeze({ language: 'Kiến thức ngôn ngữ', reading: 'Đọc hiểu', listening: 'Nghe hiểu' });
/** Where each skill is practised (existing routes). */
export const SKILL_ROUTE = Object.freeze({
  kanji: '#/kanji', vocabulary: '#/vocab', grammar: '#/grammar', reading: '#/curriculum/reading', listening: '#/curriculum/listening',
});

/** Fewer graded items than this and a skill's recall is not used. */
export const MIN_RECALL_ITEMS = 15;
/** Fewer answers in the window than this and a skill's accuracy is not used. */
export const MIN_ACCURACY_ANSWERS = 20;
export const ACCURACY_WINDOW_DAYS = 30;
/** Fewer measured skills than this and there is no overall band. */
export const MIN_MEASURED_SKILLS = 3;
/** Weights of the signals in a skill's score (renormalised over the signals present). */
export const SIGNAL_WEIGHTS = Object.freeze({ mock: 0.4, accuracy: 0.25, retention: 0.2, coverage: 0.15 });

export const LEVELS = Object.freeze({
  unknown: Object.freeze({ label: 'Chưa đủ dữ liệu', rank: 0 }),
  low: Object.freeze({ label: 'Cần củng cố', rank: 1 }),
  building: Object.freeze({ label: 'Đang tiến bộ', rank: 2 }),
  solid: Object.freeze({ label: 'Khá vững', rank: 3 }),
  strong: Object.freeze({ label: 'Vững', rank: 4 }),
});
export const BANDS = Object.freeze({
  insufficient: Object.freeze({ label: 'Chưa đủ dữ liệu', rank: 0 }),
  early: Object.freeze({ label: 'Mới bắt đầu', rank: 1 }),
  building: Object.freeze({ label: 'Đang xây nền', rank: 2 }),
  close: Object.freeze({ label: 'Gần sẵn sàng', rank: 3 }),
  ready: Object.freeze({ label: 'Sẵn sàng', rank: 4 }),
});

const clamp01 = (value) => Math.max(0, Math.min(1, value));
const pct = (ratio) => Math.round(ratio * 100);

/** 0–1 ramps: where each signal starts to count and where it is enough. */
export function coverageScore(ratio) { return clamp01(Number(ratio) || 0); }
export function retentionScore(recall) { return clamp01((recall - 0.6) / 0.3); }
export function accuracyScore(ratio) { return clamp01((ratio - 0.5) / 0.4); }
export function mockScore(scaled) { return clamp01((scaled - 15) / 25); }

export function levelFor(score) {
  if (score < 0.4) return 'low';
  if (score < 0.6) return 'building';
  if (score < 0.8) return 'solid';
  return 'strong';
}

function bandFor(score) {
  if (score < 0.4) return 'early';
  if (score < 0.6) return 'building';
  if (score < 0.8) return 'close';
  return 'ready';
}

const BAND_ORDER = ['early', 'building', 'close', 'ready'];
const capBand = (band, cap) => (BAND_ORDER.indexOf(band) > BAND_ORDER.indexOf(cap) ? cap : band);

/** Where the exam date stands: unset · past · exam-day · upcoming (with days left). */
export function examTiming(examDate, today) {
  if (!isDayKey(examDate) || !isDayKey(today)) return { status: 'unset', examDate: '', daysLeft: null };
  const daysLeft = diffDays(today, examDate);
  if (daysLeft < 0) return { status: 'past', examDate, daysLeft };
  if (daysLeft === 0) return { status: 'exam-day', examDate, daysLeft };
  return { status: 'upcoming', examDate, daysLeft };
}

/** FSRS recall now per skill over retention evidence: { skill: { items, recall|null } }. */
export function recallBySkill(reviews, now = new Date()) {
  const out = Object.fromEntries(READINESS_SKILLS.map((skill) => [skill, { items: 0, sum: 0 }]));
  const seen = new Set();
  for (const review of Array.isArray(reviews) ? reviews : []) {
    if (!isRetentionEvidence(review) || !out[review.categoryId] || seen.has(review.key)) continue;
    const recall = recallNow(review, now);
    if (recall == null || !Number.isFinite(recall)) continue;
    seen.add(review.key);
    out[review.categoryId].items += 1;
    out[review.categoryId].sum += recall;
  }
  return Object.fromEntries(Object.entries(out).map(([skill, { items, sum }]) => [skill, { items, recall: items ? sum / items : null }]));
}

/** Answers and right answers per skill in the `windowDays` days ending `today` (activity-log days). */
export function accuracyBySkill(days, today, windowDays = ACCURACY_WINDOW_DAYS) {
  const out = Object.fromEntries(READINESS_SKILLS.map((skill) => [skill, { answered: 0, correct: 0, accuracy: null }]));
  if (!isDayKey(today)) return out;
  const start = addDays(today, -(windowDays - 1));
  for (const [key, entry] of Object.entries(days && typeof days === 'object' ? days : {})) {
    if (!isDayKey(key) || key < start || key > today || !entry || typeof entry !== 'object') continue;
    for (const skill of READINESS_SKILLS) {
      const answered = Math.max(0, Math.floor(Number(entry.n?.[skill]) || 0));
      if (!answered) continue;
      const wrong = Math.min(answered, Math.max(0, Math.floor(Number(entry.w?.[skill]) || 0)));
      out[skill].answered += answered;
      out[skill].correct += answered - wrong;
    }
  }
  for (const row of Object.values(out)) row.accuracy = row.answered ? row.correct / row.answered : null;
  return out;
}

/** The mock-exam section estimates of recent complete attempts, or null without one. */
export function mockSections(examHistory, now = new Date()) {
  const result = passLikelihood(examHistory, { now });
  if (result.status !== 'ok') return null;
  return {
    sections: result.projected.sections,
    total: result.projected.total,
    probability: result.probability,
    attempts: result.basis.attempts,
    staleDays: result.basis.staleDays,
    evidence: Number.isFinite(result.basis.evidence) ? result.basis.evidence : result.basis.attempts,
  };
}

function signalText(kind, signal, skill) {
  switch (kind) {
    case 'coverage': return signal.covered ? `đã học ${signal.covered}/${signal.total} bài` : `chưa học bài nào trong ${signal.total} bài`;
    case 'retention': return `trí nhớ ước tính khoảng ${pct(signal.recall)}% của ${signal.items} mục đã học`;
    case 'accuracy': return `30 ngày qua đúng ${pct(signal.accuracy)}% (${signal.answered} câu)`;
    case 'mock': return `thi thử phần ${SECTION_LABEL[SKILL_SECTION[skill]]} khoảng ${signal.scaled}/60`;
    default: return '';
  }
}

const capitalize = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

/**
 * One skill's level and the one plain sentence that explains it.
 * @param {string} skill
 * @param {{ coverage?: {covered:number,total:number}|null, retention?: {items:number,recall:number|null}|null,
 *   accuracy?: {answered:number,correct:number}|null, mock?: {scaled:number}|null }} evidence
 */
export function assessSkill(skill, evidence = {}) {
  const signals = {};
  const cov = evidence.coverage;
  if (cov && cov.total > 0) {
    const covered = Math.max(0, Math.min(cov.total, Math.floor(cov.covered) || 0));
    signals.coverage = { covered, total: cov.total, ratio: covered / cov.total, score: coverageScore(covered / cov.total) };
  }
  const ret = evidence.retention;
  if (ret && ret.items >= MIN_RECALL_ITEMS && Number.isFinite(ret.recall)) {
    signals.retention = { items: ret.items, recall: ret.recall, score: retentionScore(ret.recall) };
  }
  const acc = evidence.accuracy;
  if (acc && acc.answered >= MIN_ACCURACY_ANSWERS) {
    const accuracy = Math.max(0, Math.min(acc.answered, acc.correct)) / acc.answered;
    signals.accuracy = { answered: acc.answered, accuracy, score: accuracyScore(accuracy) };
  }
  const mock = evidence.mock;
  if (mock && Number.isFinite(mock.scaled)) {
    const scaled = Math.max(0, Math.min(SECTION_MAX, Math.round(mock.scaled)));
    signals.mock = { scaled, score: mockScore(scaled) };
  }
  const measured = Boolean(signals.retention || signals.accuracy || signals.mock);
  if (!measured) {
    const reason = signals.coverage?.covered
      ? `Đã học ${signals.coverage.covered}/${signals.coverage.total} bài nhưng chưa có đủ câu trả lời để đo.`
      : 'Chưa học bài nào và chưa có câu trả lời để đo.';
    return { skill, level: 'unknown', score: null, reason, signals, limitedBy: '' };
  }
  let weightSum = 0;
  let sum = 0;
  for (const [kind, signal] of Object.entries(signals)) {
    weightSum += SIGNAL_WEIGHTS[kind];
    sum += SIGNAL_WEIGHTS[kind] * signal.score;
  }
  let score = sum / weightSum;
  let limitedBy = '';
  // A section under the JLPT floor (19/60) fails the exam whatever else looks good.
  if (signals.mock && signals.mock.scaled < PASS_SECTION && score >= 0.4) { score = 0.39; limitedBy = 'mock'; }
  // Doing well on the first lessons is not having covered the skill: under half the book and
  // no mock exam saying otherwise, a skill stays "Đang tiến bộ" at most.
  else if (signals.coverage && signals.coverage.ratio < 0.5 && !(signals.mock && signals.mock.scaled >= 30) && score >= 0.6) {
    score = 0.59;
    limitedBy = 'coverage';
  }
  // A mock exam alone (no answers, nothing in long-term review yet) cannot confirm a skill:
  // 言語知識 alone feeds three skills, so one good sitting would otherwise mark them all "Vững".
  else if (signals.mock && !signals.accuracy && !signals.retention && score >= 0.8) {
    score = 0.79;
    limitedBy = 'mock-only';
  }
  score = Math.round(score * 1000) / 1000;
  const level = levelFor(score);
  let reason;
  if (limitedBy === 'mock') reason = `Thi thử phần ${SECTION_LABEL[SKILL_SECTION[skill]]} khoảng ${signals.mock.scaled}/60, dưới mức tối thiểu ${PASS_SECTION}.`;
  else if (limitedBy === 'coverage') {
    reason = signals.coverage.covered
      ? `Làm tốt phần đã học, nhưng mới học ${signals.coverage.covered}/${signals.coverage.total} bài.`
      : `Trả lời tốt, nhưng chưa học bài nào trong ${signals.coverage.total} bài của phần này.`;
  }
  else if (limitedBy === 'mock-only') reason = 'Mới có điểm thi thử; cần thêm câu luyện tập của phần này để xác nhận.';
  else if (level === 'low' || level === 'building') {
    const [kind, signal] = Object.entries(signals).sort((a, b) => a[1].score - b[1].score || SIGNAL_WEIGHTS[b[0]] - SIGNAL_WEIGHTS[a[0]])[0];
    limitedBy = kind;
    reason = `${capitalize(signalText(kind, signal, skill))}.`;
  } else {
    const best = Object.entries(signals).filter(([kind]) => kind !== 'coverage')
      .sort((a, b) => SIGNAL_WEIGHTS[b[0]] - SIGNAL_WEIGHTS[a[0]]).slice(0, 2);
    reason = `${capitalize(best.map(([kind, signal]) => signalText(kind, signal, skill)).join(', '))}.`;
  }
  return { skill, level, score, reason, signals, limitedBy };
}

function action(id, label, detail, href, priority) {
  return { id, label, detail, href, priority };
}

/**
 * The 1–3 steps that would raise readiness most, each a link to an existing page.
 * Deterministic: candidates get a priority from how weak the skill is and how much time is
 * left, the highest three are kept (one per page).
 */
export function suggestActions({ skills, timing, coverage, mock, dueCount = 0, notebookActive = 0, anyEvidence = true }) {
  const out = [];
  const daysLeft = timing.status === 'upcoming' ? timing.daysLeft : null;
  const late = daysLeft != null && daysLeft <= 30;
  if (timing.status === 'exam-day') {
    return [action('exam-day', 'Xem lại vài lỗi quen thuộc', 'Không cần học thêm bài mới hôm nay.', '#/mistakes', 1)];
  }
  if (!anyEvidence) {
    out.push(action('placement', 'Làm bài kiểm tra đầu vào', '12 câu, khoảng 5 phút, để biết nên bắt đầu từ đâu.', '#/placement', 0.9));
    out.push(action('session', 'Học phiên đầu tiên', 'Mỗi câu trả lời giúp ước tính chính xác hơn.', '#/session', 0.8));
  }
  if (timing.status === 'unset' || timing.status === 'past') {
    out.push(action('set-date', timing.status === 'past' ? 'Chọn kỳ thi tiếp theo' : 'Đặt ngày thi', 'Ở trang Hôm nay, để biết mỗi tuần cần học bao nhiêu.', '#/', 0.7));
  }
  const ordered = [...skills].sort((a, b) => (a.score ?? -1) - (b.score ?? -1) || READINESS_SKILLS.indexOf(a.skill) - READINESS_SKILLS.indexOf(b.skill));
  for (const row of ordered) {
    const weakness = row.score == null ? 0.6 : 1 - row.score;
    if (row.level === 'strong') continue;
    const cov = coverage[row.skill];
    const left = cov ? Math.max(0, cov.total - cov.covered) : 0;
    const label = SKILL_LABEL[row.skill];
    const lessonsFirst = left > 0 && (row.level === 'unknown' || row.limitedBy === 'coverage' || (cov.covered / cov.total) < 0.6);
    if (lessonsFirst && !(daysLeft != null && daysLeft <= 14)) {
      out.push(action(`lessons-${row.skill}`, `Học tiếp ${label}`, `Còn ${left} bài chưa học.`, `#/curriculum/${row.skill}`, weakness * (late ? 0.6 : 1)));
    } else if (row.level !== 'unknown') {
      const why = row.limitedBy === 'retention' ? 'Ôn lại để giữ trí nhớ.' : row.limitedBy === 'mock' ? 'Phần này đang kéo điểm thi thử xuống.' : 'Luyện thêm câu hỏi của phần này.';
      out.push(action(`drill-${row.skill}`, `Luyện ${label}`, why, SKILL_ROUTE[row.skill], weakness * 0.95));
    }
  }
  if (dueCount >= 10) out.push(action('reviews', `Ôn ${dueCount} mục đến hạn`, 'Ôn đúng lúc sắp quên giữ trí nhớ lâu nhất.', '#/review', Math.min(0.9, 0.3 + dueCount / 200)));
  if (notebookActive >= 5) out.push(action('mistakes', `Sửa lỗi trong Sổ lỗi sai (${notebookActive})`, 'Sửa đúng chỗ từng sai là cách lên điểm chắc nhất.', '#/mistakes', late ? 0.85 : 0.45));
  const covered = Object.values(coverage).reduce((sum, row) => sum + row.covered, 0);
  const total = Object.values(coverage).reduce((sum, row) => sum + row.total, 0);
  const coverageRatio = total ? covered / total : 0;
  if (anyEvidence && (!mock || mock.staleDays > 45) && (coverageRatio >= 0.4 || (daysLeft != null && daysLeft <= 90))) {
    out.push(action('mock', mock ? 'Làm thêm một đề thi thử' : 'Làm một đề thi thử', mock ? `Lần thi gần nhất cách đây ${mock.staleDays} ngày.` : 'Để biết điểm từng phần so với mức đỗ.', '#/exam', late ? 0.95 : 0.55));
  }
  const seen = new Set();
  return out.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
    .filter((item) => (seen.has(item.href) ? false : (seen.add(item.href), true)))
    .slice(0, 3);
}

/**
 * The whole readiness estimate.
 * @param {{ today?: string, examDate?: string, now?: Date,
 *   categories?: {id:string,total:number,done:number,skipped:number}[],
 *   reviews?: object[], days?: Record<string, object>, examHistory?: object[],
 *   dueCount?: number, notebookActive?: number }} input
 */
export function assessReadiness({ today: todayKey, examDate = '', now = new Date(), categories = [], reviews = [], days = {}, examHistory = [], dueCount = 0, notebookActive = 0 } = {}) {
  const today = isDayKey(todayKey) ? todayKey : dayKey(now);
  const timing = examTiming(examDate, today);
  const recall = recallBySkill(reviews, now);
  const accuracy = accuracyBySkill(days, today);
  const mock = mockSections(examHistory, now);
  const coverage = {};
  for (const row of Array.isArray(categories) ? categories : []) {
    if (!READINESS_SKILLS.includes(row?.id) || !(row.total > 0)) continue;
    coverage[row.id] = { covered: Math.min(row.total, (row.done | 0) + (row.skipped | 0)), total: row.total };
  }
  const skills = READINESS_SKILLS.map((skill) => assessSkill(skill, {
    coverage: coverage[skill] || null,
    retention: recall[skill],
    accuracy: accuracy[skill],
    mock: mock ? { scaled: mock.sections[SKILL_SECTION[skill]] } : null,
  }));
  const measured = skills.filter((row) => row.level !== 'unknown');
  const anyEvidence = measured.length > 0 || Object.values(coverage).some((row) => row.covered > 0);
  let band = 'insufficient';
  let score = null;
  const notes = [];
  if (measured.length >= MIN_MEASURED_SKILLS) {
    const scores = measured.map((row) => row.score);
    // The JLPT fails a sitting on its weakest section, so the weakest skill weighs in.
    score = Math.round((0.6 * (scores.reduce((sum, value) => sum + value, 0) / scores.length) + 0.4 * Math.min(...scores)) * 1000) / 1000;
    band = bandFor(score);
    if (measured.length < READINESS_SKILLS.length) {
      if (band === 'ready') notes.push(`Chưa đo được ${skills.filter((row) => row.level === 'unknown').map((row) => SKILL_LABEL[row.skill]).join(', ')}, nên chưa thể nói là sẵn sàng.`);
      band = capBand(band, 'close');
    }
    if (!mock) {
      if (band === 'ready') notes.push('Chưa có đề thi thử đủ ba phần trong 180 ngày qua, nên chưa thể nói là sẵn sàng.');
      band = capBand(band, 'close');
    } else {
      const cap = mock.probability < 0.35 ? 'building' : mock.probability < 0.7 ? 'close' : '';
      if (cap && BAND_ORDER.indexOf(band) > BAND_ORDER.indexOf(cap)) {
        const weak = Object.entries(mock.sections).sort((a, b) => a[1] - b[1])[0];
        notes.push(`Các đề thi thử gần đây cho thấy khả năng đỗ chưa cao (phần ${SECTION_LABEL[weak[0]]} khoảng ${weak[1]}/60), nên mức chung là "${BANDS[cap].label}".`);
      }
      if (cap) band = capBand(band, cap);
      // One sitting (or two practice sheets) is not enough to call someone ready.
      if (band === 'ready' && !(mock.evidence >= 1.5)) {
        notes.push('Cần thêm đề thi thử (ví dụ hai đề thi thật, hoặc một đề thi thật và hai đề luyện) để nói là sẵn sàng.');
        band = 'close';
      }
    }
  }
  const weakest = measured.length ? [...measured].sort((a, b) => a.score - b.score || READINESS_SKILLS.indexOf(a.skill) - READINESS_SKILLS.indexOf(b.skill))[0].skill : '';
  return {
    today,
    timing,
    band,
    bandLabel: BANDS[band].label,
    score,
    skills,
    measured: measured.length,
    weakest,
    mock,
    notes,
    summary: summaryText({ band, skills, measured, timing }),
    actions: suggestActions({ skills, timing, coverage, mock, dueCount, notebookActive, anyEvidence }),
  };
}

function listNames(rows) {
  const names = rows.map((row) => SKILL_LABEL[row.skill]);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} và ${names.at(-1)}`;
}

/** One or two calm sentences about where the learner stands. */
export function summaryText({ band, skills, measured, timing }) {
  const parts = [];
  if (band === 'insufficient') {
    parts.push(measured.length
      ? `Mới đo được ${measured.length}/5 kỹ năng. Cần thêm câu trả lời ở ít nhất ${MIN_MEASURED_SKILLS} kỹ năng để ước tính chung.`
      : 'Chưa có đủ câu trả lời để ước tính. Học vài bài hoặc làm bài kiểm tra đầu vào để bắt đầu.');
  } else {
    const firm = skills.filter((row) => row.level === 'solid' || row.level === 'strong');
    const weak = skills.filter((row) => row.level === 'low' || row.level === 'building');
    if (firm.length) parts.push(`${listNames(firm)} ${firm.length === 1 ? 'đang' : 'đều đang'} khá vững.`);
    if (weak.length) parts.push(`${listNames(weak)} cần thêm thời gian.`);
  }
  if (timing.status === 'upcoming') {
    if (timing.daysLeft <= 14) parts.push('Những ngày cuối: ôn lỗi sai và làm quen nhịp đề hơn là học bài mới.');
    else if (timing.daysLeft <= 45) parts.push('Từ giờ đến kỳ thi, đề thi thử và Sổ lỗi sai mang lại nhiều nhất.');
  } else if (timing.status === 'past') parts.push('Ngày thi đã đặt đã qua.');
  else if (timing.status === 'exam-day') parts.push('Hôm nay là ngày thi. Chúc bạn bình tĩnh và làm bài thật tốt.');
  return parts.join(' ');
}
