// v72: hard data gate + descriptive calibration, never an algorithm change.
// Spec: docs/V72_SPEC.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CALIBRATION_GATE, calibrationReport, cleanRealMocks, wilsonInterval } from '../js/calibration.js';

const now = new Date('2026-12-21T12:00:00Z');
const diagnostics = (retention, sinceDay = '2026-10-01') => ({
  v: 1, sinceDay, retention, bySkill: {}, repeatErrors: { wrong: 0, repeat: 0 },
  sessions: {}, cram: { answered: 0, correct: 0 },
});
const mock = (over = {}) => ({
  mode: 'real', created_at: '2026-12-01T00:00:00Z', estimate: { complete: true, total: 120 }, ...over,
});

test('v72: the gate is the hard one from the spec and small samples never meet it', () => {
  assert.deepEqual({ ...CALIBRATION_GATE }, { retentionReviews: 300, longIntervalReviews: 60, measuredDays: 45, cleanRealMocks: 3 });
  const empty = calibrationReport({ diagnostics: diagnostics({}, '2026-12-21'), examHistory: [], now });
  assert.equal(empty.gate.met, false);
  assert.equal(empty.retention.n, 0);
  assert.equal(empty.retention.ci, null);
  const small = calibrationReport({
    diagnostics: diagnostics({ 1: { n: 40, c: 38 }, '8-14': { n: 10, c: 8 } }),
    examHistory: [mock()], now,
  });
  assert.equal(small.gate.met, false);
  const byId = Object.fromEntries(small.gate.criteria.map((c) => [c.id, c]));
  assert.equal(byId.retentionReviews.have, 50);
  assert.equal(byId.retentionReviews.need, 300);
  assert.equal(byId.longIntervalReviews.have, 0);
  assert.equal(byId.cleanRealMocks.have, 1);
  assert.ok(small.retention.ci, 'a sample still gets an honest interval');
});

test('v72: measured days are the learner\'s own calendar days', (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  const measured = (at) => calibrationReport({ diagnostics: diagnostics({}, '2026-12-20'), now: new Date(at) })
    .gate.criteria.find((c) => c.id === 'measuredDays').have;
  assert.equal(measured('2026-12-20T23:00:00+07:00'), 0);
  assert.equal(measured('2026-12-21T06:00:00+07:00'), 1); // still 20/12 in UTC
});

test('v72: only all four criteria together meet the gate, and even then nothing is retuned', () => {
  const full = calibrationReport({
    diagnostics: diagnostics({ 1: { n: 120, c: 112 }, '4-7': { n: 100, c: 90 }, '15-30': { n: 50, c: 44 }, '31+': { n: 40, c: 34 } }),
    examHistory: [mock(), mock(), mock()], now,
  });
  assert.equal(full.gate.met, true);
  assert.equal(full.retention.n, 310);
  assert.equal(full.longInterval.n, 90);
  // Descriptive only: no schedule, retention target or score promise in the report.
  const keys = JSON.stringify(full);
  assert.doesNotMatch(keys, /recommend|newRetention|weights|promisedScore|passChance/i);
  assert.equal(full.algorithmChanged, false);
  // One criterion short is still not met.
  const short = calibrationReport({
    diagnostics: diagnostics({ 1: { n: 120, c: 112 }, '4-7': { n: 100, c: 90 }, '15-30': { n: 50, c: 44 }, '31+': { n: 40, c: 34 } }, '2026-12-10'),
    examHistory: [mock(), mock(), mock()], now,
  });
  assert.equal(short.gate.met, false);
});

test('v72: a clean real mock is real mode, complete and recent', () => {
  assert.equal(cleanRealMocks([mock(), mock({ mode: 'practice' }), mock({ estimate: { complete: false } }),
    mock({ created_at: '2025-01-01T00:00:00Z' }), mock({ estimate: null }), null, {}], now), 1);
});

test('v72: Wilson intervals are honest and tiny buckets get no interval', () => {
  const wide = wilsonInterval(9, 10);
  const narrow = wilsonInterval(270, 300);
  assert.ok(wide.low < 90 && wide.high > 90);
  assert.ok(narrow.high - narrow.low < wide.high - wide.low);
  assert.ok(wilsonInterval(0, 20).low >= 0 && wilsonInterval(20, 20).high <= 100);
  assert.equal(wilsonInterval(0, 0), null);
  const report = calibrationReport({
    diagnostics: diagnostics({ 1: { n: 30, c: 27 }, '31+': { n: 5, c: 4 } }), examHistory: [], now,
  });
  const buckets = Object.fromEntries(report.buckets.map((b) => [b.id, b]));
  assert.ok(buckets['1'].ci);
  assert.equal(buckets['31+'].ci, null, 'n=5 shows a denominator, not fake precision');
});

test('v72: FSRS and readiness constants are untouched by calibration', () => {
  const calibration = fs.readFileSync(new URL('../js/calibration.js', import.meta.url), 'utf8');
  assert.doesNotMatch(calibration, /from '\.\/fsrs\.js'|from '\.\/readiness\.js'|localStorage\.setItem|recordReview/);
  const fsrs = fs.readFileSync(new URL('../js/fsrs.js', import.meta.url), 'utf8');
  assert.match(fsrs, /DEFAULT_RETENTION = 0\.9/);
});
