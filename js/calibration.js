// js/calibration.js — v72 hard data gate + descriptive calibration only.
// Diagnostics (v67) are new and local, so no learner meets the gate yet and
// nothing here retunes FSRS or readiness: it reports denominators, Wilson
// intervals and exactly what data is still missing. Spec: docs/V72_SPEC.md.
import { summarizeDiagnostics } from './learning-diagnostics.js';
import { dayKey, diffDays } from './local-days.js';

export const CALIBRATION_GATE = Object.freeze({
  retentionReviews: 300, longIntervalReviews: 60, measuredDays: 45, cleanRealMocks: 3,
});
const TARGET_PCT = 90; // mirrors FSRS DEFAULT_RETENTION, for description only
const MIN_BUCKET_CI = 20;
const MOCK_WINDOW_DAYS = 180;

/** Wilson 95% interval in percent, or null without a sample. */
export function wilsonInterval(correct, n) {
  if (!n) return null;
  const z = 1.96; const p = correct / n; const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const pct = (v) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 10;
  return { low: pct(mid - half), high: pct(mid + half) };
}

/** Clean real mocks: real mode, complete three-section estimate, recent. */
export function cleanRealMocks(history, now = new Date()) {
  return (Array.isArray(history) ? history : []).filter((a) => {
    const at = Date.parse(a?.created_at);
    return a?.mode === 'real' && a.estimate?.complete && Number.isFinite(at)
      && at <= now.getTime() && now.getTime() - at <= MOCK_WINDOW_DAYS * 86_400_000;
  }).length;
}

export function calibrationReport({ diagnostics, examHistory = [], now = new Date() } = {}) {
  const s = summarizeDiagnostics(diagnostics);
  const buckets = s.retention.buckets.map((b) => ({ ...b, ci: b.n >= MIN_BUCKET_CI ? wilsonInterval(b.correct, b.n) : null }));
  const long = buckets.filter((b) => b.id === '15-30' || b.id === '31+');
  const longInterval = { n: long.reduce((t, b) => t + b.n, 0), correct: long.reduce((t, b) => t + b.correct, 0) };
  const days = Math.max(0, diffDays(s.sinceDay, dayKey(now)) || 0);
  const have = {
    retentionReviews: s.retention.n, longIntervalReviews: longInterval.n,
    measuredDays: days, cleanRealMocks: cleanRealMocks(examHistory, now),
  };
  const labels = {
    retentionReviews: 'Lượt ôn chín', longIntervalReviews: 'Lượt ôn khoảng dài (15+ ngày)',
    measuredDays: 'Ngày đo', cleanRealMocks: 'Lần Thi thật sạch (đủ ba phần, 180 ngày)',
  };
  const criteria = Object.entries(CALIBRATION_GATE).map(([id, need]) => ({
    id, label: labels[id], have: have[id], need, met: have[id] >= need,
  }));
  const ci = wilsonInterval(s.retention.correct, s.retention.n);
  return {
    gate: { met: criteria.every((c) => c.met), criteria },
    retention: { n: s.retention.n, correct: s.retention.correct, rate: s.retention.rate, ci },
    longInterval, buckets, targetPct: TARGET_PCT,
    // Descriptive only: does the interval contain the FSRS target? No advice.
    ciContainsTarget: ci ? ci.low <= TARGET_PCT && TARGET_PCT <= ci.high : null,
    algorithmChanged: false,
  };
}
