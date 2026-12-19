// js/exam-score.js — the JLPT N2 score estimate of a graded mock exam, the
// 問題 (mondai) breakdown of its answers, and the pass likelihood over recent
// attempts. Pure: no DOM, no imports.
//
// Two identical copies: js/exam-score.js (the app) and
// supabase/functions/_shared/exam-score.js (the exam-review Edge Function,
// which computes and stores the estimate so a browser cannot fake it). The
// app computes the same estimate itself only from an older server's graded
// result. tests/exam-score.test.mjs fails when the copies differ — edit both.
//
// What the real JLPT does, and what this does instead
// ---------------------------------------------------
// N2 reports three scaled sections — 言語知識（文字・語彙・文法）0–60, 読解 0–60,
// 聴解 0–60, total 0–180 — and passes a sitting with a total of at least 90
// and at least 19 in every section. The real scores are equated (item
// response theory over each sitting's population); the conversion is not
// published. This module only ESTIMATES them: each section's raw score is
// mapped to 0–60 in proportion to the points available (60 × earned ÷
// possible, rounded), which is monotone — one more right answer never lowers
// a section. A question may carry `weight` (or its 問題 part a `weight`) in the
// exam content; the estimate then counts points instead of questions.

/** How the stored estimate was made; bumped if the mapping ever changes. */
export const ESTIMATE_VERSION = 1;

export const SECTION_MAX = 60;
export const TOTAL_MAX = 180;
export const PASS_TOTAL = 90;
export const PASS_SECTION = 19;

/** The three scored N2 sections, in exam order, and the content section each one scores. */
export const SCORED_SECTIONS = Object.freeze([
  Object.freeze({ id: 'language', contentId: 'vocab_grammar', label: 'Kiến thức ngôn ngữ', ja: '言語知識（文字・語彙・文法）' }),
  Object.freeze({ id: 'reading', contentId: 'reading', label: 'Đọc hiểu', ja: '読解' }),
  Object.freeze({ id: 'listening', contentId: 'listening', label: 'Nghe hiểu', ja: '聴解' }),
]);

const CONTENT_TO_SCORED = Object.freeze({ vocab_grammar: 'language', reading: 'reading', listening: 'listening' });

/** The scored section ('language' | 'reading' | 'listening') a content section id belongs to, or ''. */
export function scoredSectionOf(contentSectionId) {
  return CONTENT_TO_SCORED[contentSectionId] || '';
}

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value));

/**
 * A question's weight: its own `weight`, else its part's, else 1. Anything that
 * is not a positive number of at most 100 counts as 1.
 */
export function questionWeight(question, part) {
  for (const raw of [question?.weight, part?.weight]) {
    const value = finite(raw);
    if (raw != null && Number.isFinite(value) && value > 0 && value <= 100) return value;
  }
  return 1;
}

/** One section's raw → 0–60. null when the section had nothing gradable. */
export function scaleSection(earned, possible) {
  const max = finite(possible);
  const got = finite(earned);
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(got)) return null;
  // 60 × earned ÷ possible in one division: for whole counts a half (7.5) is exact, so
  // it rounds up here exactly as Postgres's round() does in exam_estimate_from_score().
  const clamped = Math.min(max, Math.max(0, got));
  // v58: weighted points are sums of decimals (0.1 + 0.1 …) that carry float error, so 18.5
  // could arrive as 18.4999… and round down to a fail; 9 decimals is far finer than any weight.
  return Math.round(Math.round(((SECTION_MAX * clamped) / max) * 1e9) / 1e9);
}

/**
 * The pass rule on scaled sections: true / false, or null while a section is
 * unknown. A known section under 19 already fails the sitting.
 * @param {{language?: number|null, reading?: number|null, listening?: number|null}} scaled
 */
export function passVerdict(scaled) {
  const values = SCORED_SECTIONS.map((section) => scaled?.[section.id]);
  if (values.some((value) => Number.isFinite(value) && value < PASS_SECTION)) return false;
  if (values.some((value) => !Number.isFinite(value))) return null;
  return values.reduce((sum, value) => sum + value, 0) >= PASS_TOTAL;
}

/**
 * The estimate from per-content-section raw totals.
 * @param {Record<string, {correct:number, total:number}>} bySection keyed by content
 *   section id (vocab_grammar, reading, listening); `correct`/`total` are points
 * @param {{ method?: 'proportional'|'weighted' }} [options]
 * @returns {{ v:number, method:string, sections: Record<string, {raw:number, max:number, scaled:number|null}>,
 *   total:number|null, pass:boolean|null, complete:boolean }}
 */
export function scaledEstimate(bySection, { method = 'proportional' } = {}) {
  const sections = {};
  for (const section of SCORED_SECTIONS) {
    const bucket = bySection?.[section.contentId];
    const raw = Math.max(0, finite(bucket?.correct) || 0);
    const max = Math.max(0, finite(bucket?.total) || 0);
    sections[section.id] = { raw: round2(Math.min(raw, max)), max: round2(max), scaled: scaleSection(raw, max) };
  }
  const scaled = Object.fromEntries(Object.entries(sections).map(([id, value]) => [id, value.scaled]));
  const complete = SCORED_SECTIONS.every((section) => Number.isFinite(scaled[section.id]));
  const total = complete ? SCORED_SECTIONS.reduce((sum, section) => sum + scaled[section.id], 0) : null;
  return { v: ESTIMATE_VERSION, method: method === 'weighted' ? 'weighted' : 'proportional', sections, total, pass: passVerdict(scaled), complete };
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * The estimate of an attempt from its server score ({ bySection: { id: {correct,total} } }),
 * for an attempt graded before the server stored one. Always proportional.
 */
export function estimateFromScore(score) {
  const bySection = score && typeof score === 'object' ? score.bySection : null;
  if (!bySection || typeof bySection !== 'object') return null;
  return scaledEstimate(bySection, { method: 'proportional' });
}

/** Is this a well-formed estimate (as stored by the server or computed here)? */
export function isEstimate(value) {
  if (!value || typeof value !== 'object' || !value.sections || typeof value.sections !== 'object') return false;
  return SCORED_SECTIONS.every((section) => {
    const entry = value.sections[section.id];
    if (!entry || typeof entry !== 'object') return false;
    const scaled = entry.scaled;
    return scaled === null || (Number.isInteger(scaled) && scaled >= 0 && scaled <= SECTION_MAX);
  });
}

/** The attempt's estimate: the stored one when it is well-formed, else computed from its score. */
export function attemptEstimate(attempt) {
  if (isEstimate(attempt?.estimate)) {
    const estimate = attempt.estimate;
    const scaled = Object.fromEntries(SCORED_SECTIONS.map((section) => [section.id, estimate.sections[section.id].scaled]));
    const complete = SCORED_SECTIONS.every((section) => Number.isFinite(scaled[section.id]));
    // Recomputed from the scaled sections, never trusted as stored.
    return {
      ...estimate,
      total: complete ? SCORED_SECTIONS.reduce((sum, section) => sum + scaled[section.id], 0) : null,
      pass: passVerdict(scaled),
      complete,
    };
  }
  return estimateFromScore(attempt?.score);
}

// ---------------------------------------------------------------------------
// 問題 (mondai) types
// ---------------------------------------------------------------------------

const VOCAB_OLD = [
  { key: 'kanji-reading', ja: '漢字読み', label: 'Đọc Hán tự', category: 'kanji', href: '#/kanji/reading' },
  { key: 'orthography', ja: '表記', label: 'Cách viết Hán tự', category: 'kanji', href: '#/kanji/confusable' },
  { key: 'word-formation', ja: '語形成', label: 'Cấu tạo từ', category: 'vocabulary', href: '#/vocab/meaning' },
  { key: 'context', ja: '文脈規定', label: 'Chọn từ theo ngữ cảnh', category: 'vocabulary', href: '#/vocab/cloze' },
  { key: 'paraphrase', ja: '言い換え類義', label: 'Từ gần nghĩa', category: 'vocabulary', href: '#/vocab/meaning' },
  { key: 'usage', ja: '用法', label: 'Cách dùng từ', category: 'vocabulary', href: '#/vocab/cloze' },
  { key: 'grammar-form', ja: '文の文法1（文法形式の判断）', label: 'Chọn mẫu ngữ pháp', category: 'grammar', href: '#/grammar/cloze' },
  { key: 'grammar-order', ja: '文の文法2（文の組み立て）', label: 'Sắp xếp câu ★', category: 'grammar', href: '#/grammar/order' },
  { key: 'text-grammar', ja: '文章の文法', label: 'Ngữ pháp đoạn văn', category: 'grammar', href: '#/grammar/connect' },
];
// From the December 2020 sitting 語形成 is gone and the later 問題 move up one.
const VOCAB_NEW = VOCAB_OLD.filter((type) => type.key !== 'word-formation');
const READING = [
  { key: 'short', ja: '内容理解（短文）', label: 'Hiểu nội dung · đoạn ngắn' },
  { key: 'medium', ja: '内容理解（中文）', label: 'Hiểu nội dung · đoạn vừa' },
  { key: 'integrated', ja: '統合理解', label: 'Đọc so sánh hai bài' },
  { key: 'thematic', ja: '主張理解（長文）', label: 'Hiểu quan điểm · bài dài' },
  { key: 'info', ja: '情報検索', label: 'Tìm thông tin' },
].map((type) => ({ ...type, key: `reading-${type.key}`, category: 'reading', href: '#/curriculum/reading' }));
const LISTENING = [
  { key: 'task', ja: '課題理解', label: 'Hiểu nhiệm vụ' },
  { key: 'point', ja: 'ポイント理解', label: 'Nắm ý chính' },
  { key: 'summary', ja: '概要理解', label: 'Hiểu khái quát' },
  { key: 'quick', ja: '即時応答', label: 'Phản xạ nhanh' },
  { key: 'integrated', ja: '統合理解', label: 'Nghe tổng hợp' },
].map((type) => ({ ...type, key: `listening-${type.key}`, category: 'listening', href: '#/curriculum/listening' }));

/** The number in a part label like "問題12", or NaN. */
export function partNumber(label) {
  const match = /(\d+)/.exec(String(label ?? ''));
  return match ? Number(match[1]) : Number.NaN;
}

/**
 * Which numbering a sitting uses: 'old' (with 語形成, 2010-07 … 2020-07: 言語知識 問題1–9,
 * 読解 問題10–14) or 'new' (問題1–8, 読解 問題9–13), read from the part labels themselves.
 * @param {Record<string, string[]>} labelsBySection part labels per content section id
 */
export function numberingEra(labelsBySection) {
  const numbers = (id) => (labelsBySection?.[id] || []).map(partNumber).filter(Number.isFinite);
  const vocab = numbers('vocab_grammar');
  const reading = numbers('reading');
  if (reading.length && Math.min(...reading) === 9) return 'new';
  if (reading.length && Math.min(...reading) >= 10) return 'old';
  if (vocab.length && Math.max(...vocab) >= 9) return 'old';
  if (vocab.length && Math.max(...vocab) === 8 && vocab.length === 8) return 'new';
  return 'old';
}

/**
 * The 問題 type of a part: { key, ja, label, category, href } — `href` is the drill or
 * the lessons that practise it. A part this table does not know gets a plain label.
 */
export function mondaiType(sectionId, partLabel, labelsBySection = {}) {
  const number = partNumber(partLabel);
  let table = null;
  let index = -1;
  if (sectionId === 'vocab_grammar') {
    table = numberingEra(labelsBySection) === 'new' ? VOCAB_NEW : VOCAB_OLD;
    index = number - 1;
  } else if (sectionId === 'reading') {
    // The same five types in either numbering: 問題10–14 before December 2020, 問題9–13 after.
    table = READING;
    index = number - (numberingEra(labelsBySection) === 'new' ? 9 : 10);
  } else if (sectionId === 'listening') {
    table = LISTENING;
    index = number - 1;
  }
  const found = table && Number.isInteger(index) && index >= 0 ? table[index] : null;
  if (found) return { ...found };
  const category = sectionId === 'reading' ? 'reading' : sectionId === 'listening' ? 'listening' : 'grammar';
  return { key: `${sectionId}-${String(partLabel)}`, ja: String(partLabel || ''), label: String(partLabel || 'Phần khác'), category, href: '' };
}

/** "vocab_grammar:問題1:3" → { section, part, number }, or null. */
export function parseQuestionId(id) {
  const parts = String(id ?? '').split(':');
  if (parts.length < 3) return null;
  const number = Number(parts.at(-1));
  const section = parts[0];
  const part = parts.slice(1, -1).join(':');
  if (!section || !part || !Number.isFinite(number)) return null;
  return { section, part, number };
}

/** Did the learner pick an answer in this graded row? (`answered`, else read from its label.) */
export function rowAnswered(row) {
  if (!row || typeof row !== 'object') return false;
  if (typeof row.answered === 'boolean') return row.answered;
  const answer = typeof row.user_answer === 'string' ? row.user_answer.trim() : '';
  return answer !== '' && answer !== '(không trả lời)';
}

const SECTION_ORDER = ['vocab_grammar', 'reading', 'listening'];

/**
 * Right / wrong / blank per 問題 of a graded attempt, in exam order.
 * @param {Array<Record<string, unknown>>} detailedReview
 * @returns {Array<{ section:string, part:string, type:object, total:number, correct:number, wrong:number, blank:number, accuracy:number }>}
 */
export function mondaiBreakdown(detailedReview) {
  const rows = Array.isArray(detailedReview) ? detailedReview : [];
  const labelsBySection = {};
  const buckets = new Map();
  for (const row of rows) {
    const id = parseQuestionId(row?.question_id);
    if (!id) continue;
    (labelsBySection[id.section] ||= []).includes(id.part) || labelsBySection[id.section].push(id.part);
    const key = `${id.section}:${id.part}`;
    const bucket = buckets.get(key) || { section: id.section, part: id.part, total: 0, correct: 0, wrong: 0, blank: 0 };
    bucket.total += 1;
    if (row.is_correct === true) bucket.correct += 1;
    else if (rowAnswered(row)) bucket.wrong += 1;
    else bucket.blank += 1;
    buckets.set(key, bucket);
  }
  return [...buckets.values()]
    .map((bucket) => ({
      ...bucket,
      type: mondaiType(bucket.section, bucket.part, labelsBySection),
      accuracy: bucket.total ? Math.round((bucket.correct / bucket.total) * 100) : 0,
    }))
    .sort((a, b) => (SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section))
      || (partNumber(a.part) - partNumber(b.part)) || String(a.part).localeCompare(String(b.part)));
}

/**
 * The weakest 問題 types worth a drill: at least 2 questions, under 70 % right,
 * worst first, at most `limit`.
 */
export function weakMondai(breakdown, { limit = 3, threshold = 70 } = {}) {
  return (Array.isArray(breakdown) ? breakdown : [])
    .filter((entry) => entry.total >= 2 && entry.accuracy < threshold)
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total)
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Pass likelihood
// ---------------------------------------------------------------------------

/** Attempts older than this do not count towards the likelihood. */
export const LIKELIHOOD_WINDOW_DAYS = 180;
/** At most this many recent attempts count, the newest weighing most. */
export const LIKELIHOOD_MAX_ATTEMPTS = 5;
/** Each older attempt counts this much of the one after it. */
export const LIKELIHOOD_DECAY = 0.75;
/** A practice-mode attempt (pause, replay, answers shown) counts this much of a real-mode one. */
export const PRACTICE_WEIGHT = 0.5;
/**
 * v58: uncertainty per section on the 0–60 scale. One mock sitting measures a section with
 * an error of about MOCK_SECTION_SD points; k sittings (practice ones count half) about
 * MOCK_SECTION_SD/√k; and a mock is not the real paper (SITTING_SD, which more mocks do not
 * remove). It depends on the amount of evidence only, never on the scores themselves: in v57
 * the spread between attempts was added, so a better newest score could lower the chance.
 */
export const MOCK_SECTION_SD = 8;
export const SITTING_SD = 4;
/** The highest chance shown, by real-mode-equivalent attempts: one sitting is one sitting. */
export const LIKELIHOOD_CAPS = Object.freeze([[3, 0.95], [2, 0.9], [1, 0.8], [0, 0.7]]);

/** The highest probability shown for this much evidence (attempts, practice counting half). */
export function likelihoodCap(evidence) {
  return LIKELIHOOD_CAPS.find(([min]) => evidence >= min - 1e-9)[1];
}
/** FSRS recall moves the 言語知識 projection by at most this many points either way. */
export const RECALL_SHIFT_MAX = 3;
/** Fewer graded 言語知識 items than this and their recall is not used. */
export const RECALL_MIN_ITEMS = 20;

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 through erf; |error| < 1.5e-7). */
export function normalCdf(x) {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Words for a probability. Never "chắc chắn". */
export function likelihoodBand(probability) {
  if (!Number.isFinite(probability)) return '';
  if (probability >= 0.8) return 'Khả năng cao';
  if (probability >= 0.6) return 'Khá';
  if (probability >= 0.35) return 'Chưa chắc';
  return 'Thấp';
}

/**
 * A careful estimate of the chance to pass N2 now.
 *
 * Basis: the scaled estimates of the most recent complete attempts (at most 5, within
 * 180 days; each older one counts 0.75 of the next, practice-mode ones half), giving a
 * projected mean per section; each section's uncertainty (a normal model) comes from how
 * much evidence there is (v58: never from the scores, so a better score never lowers the
 * chance) and grows when the newest attempt is over 60 days old. The FSRS
 * recall of the learner's 言語知識 items (kanji, vocabulary, grammar) shifts the
 * 言語知識 projection by up to ±3 points around a recall of 85 %. The chance is
 * P(total ≥ 90) × Π P(section ≥ 19), sections treated as independent; it is
 * rounded to 5 % and kept between 5 % and a cap that grows with the evidence (70 % for one
 * practice sitting, 80 % for one real one … 95 % from three), because the model cannot know more.
 *
 * @param {Array<{created_at:string, estimate?:object, score?:object, mode?:string}>} attempts
 * @param {{ recall?: number|null, recallItems?: number, now?: Date|number }} [options]
 */
export function passLikelihood(attempts, { recall = null, recallItems = 0, now = Date.now() } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const usable = (Array.isArray(attempts) ? attempts : [])
    .map((attempt) => ({ attempt, at: Date.parse(attempt?.created_at), estimate: attemptEstimate(attempt) }))
    .filter(({ at, estimate, attempt }) => Number.isFinite(at) && at <= nowMs + 60_000
      && nowMs - at <= LIKELIHOOD_WINDOW_DAYS * 86_400_000 && estimate?.complete
      && (!attempt?.jlpt_level || attempt.jlpt_level === 'N2'))
    .sort((a, b) => b.at - a.at)
    .slice(0, LIKELIHOOD_MAX_ATTEMPTS);
  if (!usable.length) return { status: 'insufficient', reason: 'no-complete-attempt' };

  const weights = usable.map(({ attempt }, index) => LIKELIHOOD_DECAY ** index * (attempt?.mode === 'practice' ? PRACTICE_WEIGHT : 1));
  const weightSum = weights.reduce((sum, w) => sum + w, 0);
  // Real-mode-equivalent sittings: a practice one (pause, replay, answers shown) counts half.
  const evidence = usable.reduce((sum, { attempt }) => sum + (attempt?.mode === 'practice' ? PRACTICE_WEIGHT : 1), 0);
  const staleDays = (nowMs - usable[0].at) / 86_400_000;
  // Old evidence is less sure: +2 points of spread after 60 days without an attempt.
  const sd = Math.sqrt(MOCK_SECTION_SD ** 2 / evidence + SITTING_SD ** 2) + (staleDays > 60 ? 2 : 0);
  const means = {};
  const sds = {};
  for (const section of SCORED_SECTIONS) {
    const values = usable.map(({ estimate }) => estimate.sections[section.id].scaled);
    means[section.id] = values.reduce((sum, value, i) => sum + value * weights[i], 0) / weightSum;
    sds[section.id] = sd;
  }
  let recallShift = 0;
  const recallUsed = Number.isFinite(recall) && recallItems >= RECALL_MIN_ITEMS;
  if (recallUsed) {
    recallShift = Math.max(-RECALL_SHIFT_MAX, Math.min(RECALL_SHIFT_MAX, (recall - 0.85) * 20));
    means.language = Math.max(0, Math.min(SECTION_MAX, means.language + recallShift));
  }
  const totalMean = SCORED_SECTIONS.reduce((sum, section) => sum + means[section.id], 0);
  const totalSd = Math.sqrt(SCORED_SECTIONS.reduce((sum, section) => sum + sds[section.id] ** 2, 0));
  // Continuity: a whole-number score of 90 passes, so the line sits at 89.5 (and 18.5).
  const sectionChances = Object.fromEntries(SCORED_SECTIONS.map((section) => [section.id,
    normalCdf((means[section.id] - (PASS_SECTION - 0.5)) / sds[section.id])]));
  const totalChance = normalCdf((totalMean - (PASS_TOTAL - 0.5)) / totalSd);
  const raw = totalChance * SCORED_SECTIONS.reduce((product, section) => product * sectionChances[section.id], 1);
  const cap = likelihoodCap(evidence);
  const probability = Math.min(cap, Math.max(0.05, Math.round(raw * 20) / 20));
  const weakest = SCORED_SECTIONS.map((section) => section.id)
    .sort((a, b) => sectionChances[a] - sectionChances[b] || means[a] - means[b])[0];
  return {
    status: 'ok',
    probability,
    band: likelihoodBand(probability),
    projected: {
      total: Math.round(totalMean),
      sections: Object.fromEntries(SCORED_SECTIONS.map((section) => [section.id, Math.round(means[section.id])])),
    },
    margin: Math.round(1.645 * totalSd),
    weakest,
    basis: {
      attempts: usable.length,
      practice: usable.filter(({ attempt }) => attempt?.mode === 'practice').length,
      evidence: Math.round(evidence * 10) / 10,
      cap,
      newest: new Date(usable[0].at).toISOString(),
      staleDays: Math.floor(staleDays),
      recall: recallUsed ? Math.round(recall * 100) / 100 : null,
      recallShift: Math.round(recallShift * 10) / 10,
    },
  };
}

// ---------------------------------------------------------------------------
// Time per section
// ---------------------------------------------------------------------------

/** At most this long per section (ms) is believed: a sitting is 155 minutes. */
export const SECTION_MS_MAX = 4 * 60 * 60 * 1000;

/** Client-reported time per content section, cleaned: whole ms, 0–4 h, known sections only. */
export function cleanSectionMs(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const id of SECTION_ORDER) {
    const ms = finite(value[id]);
    if (Number.isFinite(ms) && ms > 0) out[id] = Math.min(SECTION_MS_MAX, Math.round(ms));
  }
  return out;
}
