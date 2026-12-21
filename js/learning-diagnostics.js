// v67 local aggregate measurement: history cannot reconstruct true retention,
// repeat errors or session completion, so they are counted as answers happen.
// Aggregates only — no item, answer, account or device; nothing leaves this
// device. Account-scoped via js/account-storage.js; shown/exported in stats.
import { isRetentionEvidence } from './learning-engine.js';
import { dayKey } from './local-days.js';

export const DIAGNOSTICS_STORAGE_KEY = 'n2_learning_diagnostics_v1';
export const RETENTION_BUCKETS = Object.freeze([
  ['1', '1 ngày', 1, 1], ['2-3', '2–3 ngày', 2, 3], ['4-7', '4–7 ngày', 4, 7],
  ['8-14', '8–14 ngày', 8, 14], ['15-30', '15–30 ngày', 15, 30], ['31+', '31+ ngày', 31, Infinity],
]);
export const SESSION_KINDS = Object.freeze(['study', 'clinic', 'cram']);
const SKILLS = ['kanji', 'vocabulary', 'grammar', 'reading', 'listening', 'other'];
const count = (v) => Math.max(0, Math.floor(Number(v) || 0));
const pair = (v) => { const n = count(v?.n); return { n, c: Math.min(n, count(v?.c)) }; };
const pairs = (keys, src) => Object.fromEntries(keys.map((k) => [k, pair(src?.[k])]));

export function emptyDiagnostics(now = new Date()) {
  return {
    v: 1, sinceDay: dayKey(now),
    retention: pairs(RETENTION_BUCKETS.map(([id]) => id)),
    bySkill: pairs(SKILLS),
    repeatErrors: { wrong: 0, repeat: 0 },
    sessions: Object.fromEntries(SESSION_KINDS.map((k) => [k, { started: 0, completed: 0 }])),
    cram: { answered: 0, correct: 0 },
  };
}

export function normalizeDiagnostics(value, now = new Date()) {
  const d = emptyDiagnostics(now);
  if (!value || typeof value !== 'object') return d;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value.sinceDay || '')) d.sinceDay = value.sinceDay;
  d.retention = pairs(Object.keys(d.retention), value.retention);
  d.bySkill = pairs(SKILLS, value.bySkill);
  const wrong = count(value.repeatErrors?.wrong);
  d.repeatErrors = { wrong, repeat: Math.min(wrong, count(value.repeatErrors?.repeat)) };
  for (const k of SESSION_KINDS) {
    const completed = count(value.sessions?.[k]?.completed);
    d.sessions[k] = { started: Math.max(count(value.sessions?.[k]?.started), completed), completed };
  }
  const answered = count(value.cram?.answered);
  d.cram = { answered, correct: Math.min(answered, count(value.cram?.correct)) };
  return d;
}

/**
 * Fold one recorded answer in. True retention counts only a mature scheduled
 * review: previous record was retention evidence, interval >= 1 day, answered
 * on/after its due day. Early re-drills never enter the denominator.
 */
export function applyAnswerToDiagnostics(diagnostics, { previous = null, review = null } = {}) {
  const d = normalizeDiagnostics(diagnostics);
  if (!previous || !review || !(Number(previous.attempts) > 0)) return d;
  const correct = review.lastResult === 'correct';
  if (!correct) {
    d.repeatErrors.wrong += 1;
    if ((Number(previous.lapses) || 0) > 0) d.repeatErrors.repeat += 1;
  }
  const interval = Math.floor(Number(previous.intervalDays) || 0);
  const dueDay = dayKey(new Date(Date.parse(previous.dueAt)));
  const answeredDay = dayKey(new Date(Date.parse(review.lastReviewedAt)));
  const bucket = RETENTION_BUCKETS.find(([, , min, max]) => interval >= min && interval <= max)?.[0];
  if (bucket && isRetentionEvidence(previous) && interval >= 1 && dueDay && answeredDay >= dueDay) {
    for (const slot of [d.retention[bucket], d.bySkill[SKILLS.includes(review.categoryId) ? review.categoryId : 'other']]) {
      slot.n += 1;
      if (correct) slot.c += 1;
    }
  }
  return d;
}

export function applySessionToDiagnostics(diagnostics, { kind = '', phase = '' } = {}) {
  const d = normalizeDiagnostics(diagnostics);
  if (!SESSION_KINDS.includes(kind) || !['started', 'completed'].includes(phase)) return d;
  d.sessions[kind][phase] += 1;
  d.sessions[kind].started = Math.max(d.sessions[kind].started, d.sessions[kind].completed);
  return d;
}

/** v69 cram answers: aggregate counts only, never an item or schedule change. */
export function applyCramToDiagnostics(diagnostics, { correct = false } = {}) {
  const d = normalizeDiagnostics(diagnostics);
  d.cram.answered += 1;
  if (correct) d.cram.correct += 1;
  return d;
}

const rate = (c, n) => (n ? Math.round((c / n) * 100) : null);
const rated = (p) => ({ n: p.n, correct: p.c, rate: rate(p.c, p.n) });

export function summarizeDiagnostics(value) {
  const d = normalizeDiagnostics(value);
  const buckets = RETENTION_BUCKETS.map(([id, label]) => ({ id, label, ...rated(d.retention[id]) }));
  const n = buckets.reduce((s, b) => s + b.n, 0);
  const correct = buckets.reduce((s, b) => s + b.correct, 0);
  return {
    sinceDay: d.sinceDay,
    retention: { n, correct, rate: rate(correct, n), buckets, bySkill: Object.fromEntries(SKILLS.map((s) => [s, rated(d.bySkill[s])])) },
    repeatErrors: { ...d.repeatErrors, rate: rate(d.repeatErrors.repeat, d.repeatErrors.wrong) },
    sessions: Object.fromEntries(SESSION_KINDS.map((k) => [k, { ...d.sessions[k], rate: rate(d.sessions[k].completed, d.sessions[k].started) }])),
    cram: { ...d.cram, rate: rate(d.cram.correct, d.cram.answered) },
  };
}

/** Anonymous export: aggregates and definitions, no identifiers. */
export function buildDiagnosticsExport({ diagnostics, notebook = null, now = new Date() } = {}) {
  return {
    schema: 'zitiuzan-learning-diagnostics', schemaVersion: 1, generatedDay: dayKey(now),
    scope: 'local-aggregates-only',
    definitions: {
      trueRetention: 'Mature scheduled reviews (previous interval >= 1 day, answered on/after the due day) answered correctly, by scheduled interval and skill.',
      repeatErrors: 'Wrong answers on items that had already lapsed, over wrong answers on previously attempted items.',
      sessions: 'Sessions started and completed locally, by kind.',
      cram: 'Cram answers and correct answers in aggregate; cram never changes the SRS schedule.',
    },
    summary: summarizeDiagnostics(diagnostics),
    notebook: notebook ? { active: count(notebook.active), learned: count(notebook.learned), leeches: count(notebook.leeches) } : null,
  };
}

export function createDiagnosticsStore(storage = globalThis.localStorage) {
  const read = () => {
    try { return normalizeDiagnostics(JSON.parse(storage?.getItem(DIAGNOSTICS_STORAGE_KEY) || 'null')); } catch { return emptyDiagnostics(); }
  };
  const write = (d) => { try { storage?.setItem(DIAGNOSTICS_STORAGE_KEY, JSON.stringify(d)); } catch { /* best effort */ } return d; };
  return {
    read,
    recordAnswer: (e) => write(applyAnswerToDiagnostics(read(), e)),
    recordSession: (e) => write(applySessionToDiagnostics(read(), e)),
    recordCram: (e) => write(applyCramToDiagnostics(read(), e)),
  };
}

export const diagnosticsStore = createDiagnosticsStore();
