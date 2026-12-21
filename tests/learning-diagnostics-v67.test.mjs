// v67: local aggregate learning diagnostics (true retention, repeat errors,
// session completion) + the two compatibility fixes found by code audit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DIAGNOSTICS_STORAGE_KEY, applyAnswerToDiagnostics, applySessionToDiagnostics,
  buildDiagnosticsExport, createDiagnosticsStore, emptyDiagnostics, normalizeDiagnostics,
  summarizeDiagnostics,
} from '../js/learning-diagnostics.js';
import { USER_SCOPED_STORAGE_KEYS } from '../js/account-storage.js';
import { createSpeech } from '../js/speech.js';
import { appViewportHeight } from '../js/viewport-fit.js';

const prior = (extra = {}) => ({
  key: 'g1d1:q0', lessonId: 'g1d1', categoryId: 'grammar', source: 'lesson-book',
  attempts: 3, correctAttempts: 2, lapses: 1, intervalDays: 7, lastResult: 'correct',
  lastReviewedAt: '2026-12-01T09:00:00', dueAt: '2026-12-08T09:00:00', ...extra,
});
const answered = (extra = {}) => ({ ...prior(), attempts: 4, lastResult: 'correct', lastReviewedAt: '2026-12-08T10:00:00', ...extra });

test('v67: true retention counts only mature reviews answered on/after their due day', () => {
  let d = emptyDiagnostics(new Date('2026-12-08T10:00:00'));
  d = applyAnswerToDiagnostics(d, { previous: prior(), review: answered() });
  d = applyAnswerToDiagnostics(d, { previous: prior({ intervalDays: 21 }), review: answered({ lastResult: 'wrong' }) });
  // Early re-drill, same-day repeat, first answer, learning interval and non-evidence never count.
  d = applyAnswerToDiagnostics(d, { previous: prior(), review: answered({ lastReviewedAt: '2026-12-05T10:00:00' }) });
  d = applyAnswerToDiagnostics(d, { previous: prior({ intervalDays: 0, lastResult: 'wrong' }), review: answered() });
  d = applyAnswerToDiagnostics(d, { previous: null, review: answered({ attempts: 1 }) });
  d = applyAnswerToDiagnostics(d, { previous: prior({ source: 'ai' }), review: answered({ source: 'ai' }) });
  const summary = summarizeDiagnostics(d);
  assert.equal(summary.retention.n, 2);
  assert.equal(summary.retention.correct, 1);
  assert.equal(summary.retention.rate, 50);
  assert.deepEqual(summary.retention.buckets.filter((b) => b.n).map((b) => [b.id, b.n, b.correct]), [['4-7', 1, 1], ['15-30', 1, 0]]);
  assert.equal(summary.retention.bySkill.grammar.n, 2);
});

test('v67: repeat errors are wrong answers on items that had already lapsed', () => {
  let d = emptyDiagnostics();
  d = applyAnswerToDiagnostics(d, { previous: prior({ lapses: 2 }), review: answered({ lastResult: 'wrong' }) });
  d = applyAnswerToDiagnostics(d, { previous: prior({ lapses: 0 }), review: answered({ lastResult: 'wrong' }) });
  d = applyAnswerToDiagnostics(d, { previous: null, review: answered({ attempts: 1, lastResult: 'wrong' }) });
  d = applyAnswerToDiagnostics(d, { previous: prior({ lapses: 2 }), review: answered() });
  const summary = summarizeDiagnostics(d);
  assert.deepEqual(summary.repeatErrors, { wrong: 2, repeat: 1, rate: 50 });
});

test('v67: session completion counts starts and finishes per kind, nothing else', () => {
  let d = emptyDiagnostics();
  d = applySessionToDiagnostics(d, { kind: 'study', phase: 'started' });
  d = applySessionToDiagnostics(d, { kind: 'study', phase: 'started' });
  d = applySessionToDiagnostics(d, { kind: 'study', phase: 'completed' });
  d = applySessionToDiagnostics(d, { kind: 'bogus', phase: 'started' });
  const summary = summarizeDiagnostics(d);
  assert.deepEqual(summary.sessions.study, { started: 2, completed: 1, rate: 50 });
  assert.equal(summary.sessions.clinic.started, 0);
});

test('v67: stored diagnostics normalize safely and stay account-scoped', () => {
  assert.ok(USER_SCOPED_STORAGE_KEYS.includes(DIAGNOSTICS_STORAGE_KEY));
  const d = normalizeDiagnostics({ v: 1, sinceDay: '2026-12-01', retention: { '4-7': { n: 2, c: 5 }, evil: { n: 9, c: 9 } }, sessions: { study: { started: -1, completed: 3 } } });
  assert.equal(d.retention['4-7'].c, 2, 'correct never exceeds n');
  assert.equal(d.retention.evil, undefined);
  assert.deepEqual(d.sessions.study, { started: 3, completed: 3 });
  assert.deepEqual(normalizeDiagnostics('junk').retention, emptyDiagnostics().retention);
});

test('v67: the store records answers and sessions; the export carries no identifiers', () => {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
  const store = createDiagnosticsStore(storage);
  store.recordAnswer({ previous: prior(), review: answered() });
  store.recordSession({ kind: 'study', phase: 'started' });
  const exported = buildDiagnosticsExport({ diagnostics: store.read(), notebook: { active: 3, learned: 1, leeches: 1 }, now: new Date('2026-12-21T00:00:00Z') });
  const text = JSON.stringify(exported);
  assert.equal(exported.schema, 'zitiuzan-learning-diagnostics');
  assert.equal(exported.summary.retention.n, 1);
  assert.deepEqual(exported.notebook, { active: 3, learned: 1, leeches: 1 });
  for (const forbidden of ['g1d1', 'q0', 'user', 'device', 'prompt']) assert.ok(!text.includes(forbidden), `export leaks ${forbidden}`);
});

test('v67: a Japanese voice that loads late (no voiceschanged) is still found', () => {
  const timers = [];
  const synth = {
    voices: [{ lang: 'en-US', name: 'English' }],
    getVoices: () => synth.voices,
    speak() {}, cancel() {},
    addEventListener() {},
  };
  class Utterance { constructor(text) { this.text = text; } }
  const speech = createSpeech({ synth, Utterance, setTimer: (fn, ms) => timers.push([ms, fn]) });
  for (const [, fn] of timers.filter(([ms]) => ms <= 3000)) fn();
  assert.equal(speech.status, 'no');
  synth.voices = [{ lang: 'ja-JP', name: 'Kyoko', localService: true }];
  const late = timers.filter(([ms]) => ms > 3000);
  assert.ok(late.length, 'a late re-check is scheduled');
  for (const [, fn] of late) fn();
  assert.equal(speech.status, 'yes');
});

test('v67: chat height follows the visual viewport (software keyboard) and never overflows it', () => {
  assert.equal(appViewportHeight({ innerHeight: 800, visualHeight: 800, top: 120, navHeight: 76 }), 604);
  assert.equal(appViewportHeight({ innerHeight: 800, visualHeight: 420, top: 120, navHeight: 76 }), 224);
  assert.equal(appViewportHeight({ innerHeight: 800, visualHeight: 300, top: 120, navHeight: 76 }), 180);
  const source = fs.readFileSync(new URL('../js/viewport-fit.js', import.meta.url), 'utf8');
  assert.match(source, /visualViewport/);
});

test('v67: stats page shows the diagnostics with definitions and an anonymous export', () => {
  const stats = fs.readFileSync(new URL('../js/stats-page.js', import.meta.url), 'utf8');
  assert.match(stats, /Chẩn đoán học tập/);
  assert.match(stats, /data-diagnostics-export/);
  assert.match(stats, /chỉ trên máy này/);
  const matrix = fs.readFileSync(new URL('../docs/DEVICE_VERIFICATION.md', import.meta.url), 'utf8');
  assert.match(matrix, /Chưa test thiết bị thật/);
});

test('v67: installAppHealth actually schedules the optional shell background cache', async () => {
  const source = fs.readFileSync(new URL('../js/app-health.js', import.meta.url), 'utf8');
  assert.match(source, /scheduleOptionalShell\(win\)/, 'optional shell scheduling is wired up');
  const { scheduleOptionalShell } = await import('../js/app-health.js');
  const sent = [];
  const win = {
    navigator: { onLine: true, connection: {}, serviceWorker: { controller: { postMessage: (m) => sent.push(m) } } },
    requestIdleCallback: (fn) => fn(),
    setTimeout: (fn) => fn(),
  };
  assert.equal(scheduleOptionalShell(win), true);
  assert.deepEqual(sent, [{ type: 'CACHE_OPTIONAL_SHELL' }]);
  const saveData = { ...win, navigator: { ...win.navigator, connection: { saveData: true } } };
  assert.equal(scheduleOptionalShell(saveData), false, 'save-data still blocks the background download');
});
