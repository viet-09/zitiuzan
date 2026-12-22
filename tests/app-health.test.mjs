// js/app-health.js (update prompt, error toast, diagnostics), the storage-full
// handling in js/account-storage.js and js/sync.js, and the exam guard in
// js/exam-session.js. The browser side is tests/e2e/app-health.spec.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

globalThis.localStorage = createFakeStorage();

const health = await import('../js/app-health.js');
const accountStorage = await import('../js/account-storage.js');
const { isExamSittingActive, writeExamSession, EXAM_SESSION_STORAGE_KEY } = await import('../js/exam-session.js');

/** A Storage whose setItem fails with a quota error once `limit` characters are stored. */
function boundedStorage(limit, initial = {}) {
  const values = new Map(Object.entries(initial));
  const size = () => [...values].reduce((sum, [k, v]) => sum + k.length + v.length, 0);
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    removeItem: (key) => { values.delete(key); },
    setItem(key, value) {
      const before = values.get(key);
      values.set(key, String(value));
      if (size() > limit) {
        if (before === undefined) values.delete(key); else values.set(key, before);
        const error = new Error('The quota has been exceeded.');
        error.name = 'QuotaExceededError';
        error.code = 22;
        throw error;
      }
    },
  };
}

function listenFor(type) {
  const seen = [];
  const target = new EventTarget();
  const previous = { window: globalThis.window, CustomEvent: globalThis.CustomEvent };
  globalThis.window = target;
  target.addEventListener(type, (event) => seen.push(event.detail));
  return { seen, restore() { globalThis.window = previous.window; } };
}

// ── diagnostics ──────────────────────────────────────────────────────────────

test('the copied diagnostic carries version, screen and message, and nothing personal', () => {
  const text = health.buildDiagnostic({
    version: '48',
    hash: '#/lesson/g1d1?access_token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig',
    message: 'TypeError: failed for learner@example.com id 2b6f0cc9-1f8e-4a0e-9c55-6f1d9a3b7e21 at https://x.supabase.co/rest/v1/user_profiles?user_id=eq.2b6f token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abc phone 0901234567',
    now: new Date('2026-12-18T10:00:00Z'),
    online: false,
    standalone: true,
  });
  assert.match(text, /v48/);
  assert.match(text, /Màn hình: #\/lesson\/g1d1$/m);
  assert.match(text, /TypeError: failed for <email> id <id> at https:\/\/x\.supabase\.co\/rest\/v1\/user_profiles token <token> phone <n>/);
  assert.match(text, /2026-12-18T10:00:00\.000Z/);
  assert.match(text, /mất kết nối · ứng dụng đã cài/);
  for (const secret of ['learner@example.com', '2b6f0cc9', 'access_token', 'eyJ', 'user_id=eq', '0901234567']) {
    assert.ok(!text.includes(secret), `${secret} must not be copied`);
  }
  assert.equal(health.routeLabel('#/review'), '#/review');
  assert.equal(health.routeLabel('#access_token=abc&refresh_token=def'), '#/…');
  assert.equal(health.routeLabel(''), '#/');
  assert.ok(health.scrubMessage('x'.repeat(1000)).length <= 300);
});

test('the app version is read from the app script URL', () => {
  const doc = { querySelector: () => ({ getAttribute: () => 'js/app.js?v=48' }) };
  assert.equal(health.appVersion(doc), '48');
  assert.equal(health.appVersion({ querySelector: () => null }), '');
});

// ── which errors reach the learner ───────────────────────────────────────────

test('noise is ignored: extensions, cross-origin scripts, aborts, autoplay, offline fetches', () => {
  const origin = 'https://zitiuzan.vercel.app';
  const ignored = [
    { message: 'Script error.' },
    { message: 'ResizeObserver loop completed with undelivered notifications.' },
    { message: 'x', name: 'AbortError' },
    { message: 'play() failed', name: 'NotAllowedError' },
    { message: 'boom', filename: 'chrome-extension://abc/content.js', origin },
    { message: 'boom', filename: 'https://ads.example/x.js', origin },
    { message: 'TypeError: Failed to fetch', online: false },
    { message: '' },
  ];
  for (const error of ignored) assert.equal(health.shouldIgnoreError({ origin, online: true, ...error }), true, JSON.stringify(error));
  for (const error of [
    { message: 'TypeError: x is undefined', filename: `${origin}/js/lesson.js` },
    { message: 'TypeError: Failed to fetch dynamically imported module', online: true },
    { message: 'Error: boom' },
  ]) assert.equal(health.shouldIgnoreError({ origin, online: true, ...error }), false, JSON.stringify(error));
  assert.equal(health.errorMessage(new TypeError('x is undefined')), 'TypeError: x is undefined');
  assert.equal(health.errorMessage({ code: 1 }), '{"code":1}');
  assert.equal(health.errorMessage(null), '');
});

test('the error toast is rate limited per interval and per page', () => {
  let clock = 0;
  const gate = health.createErrorGate({ interval: 30_000, max: 3, now: () => clock });
  assert.equal(gate.allow(), true);
  assert.equal(gate.allow(), false, 'a burst shows one toast');
  clock = 29_999;
  assert.equal(gate.allow(), false);
  clock = 30_000;
  assert.equal(gate.allow(), true);
  clock = 60_000;
  assert.equal(gate.allow(), true);
  clock = 1_000_000;
  assert.equal(gate.allow(), false, 'three per page at most');
  assert.equal(gate.shown, 3);
});

// ── the update decision ──────────────────────────────────────────────────────

test('an update is offered at once, activated only by the click', () => {
  const calls = [];
  const worker = { postMessage: (message) => calls.push(message) };
  const controller = health.createUpdateController({ show: () => calls.push('show'), hide: () => calls.push('hide') });
  assert.equal(controller.offer(worker), 'shown');
  assert.deepEqual(calls, ['show']);
  assert.equal(controller.offer(worker), 'shown', 'the same worker is not offered twice');
  assert.deepEqual(calls, ['show']);
  assert.equal(controller.accept(), true);
  assert.deepEqual(calls, ['show', { type: 'SKIP_WAITING' }]);
});

test('an update waits while an exam is on screen and is offered when it ends', () => {
  let exam = true;
  const calls = [];
  const controller = health.createUpdateController({ isBusy: () => exam, show: () => calls.push('show'), hide: () => calls.push('hide') });
  assert.equal(controller.offer({ postMessage() {} }), 'deferred');
  assert.equal(controller.evaluate(), 'deferred');
  assert.deepEqual(calls, []);
  exam = false;
  assert.equal(controller.evaluate(), 'shown');
  exam = true;
  assert.equal(controller.evaluate(), 'deferred', 'a new sitting hides it again');
  assert.deepEqual(calls, ['show', 'hide']);
  exam = false;
  controller.evaluate();
  assert.equal(controller.dismiss(), 'idle', '"Để sau" hides it');
  assert.equal(controller.evaluate(), 'idle');
  assert.equal(controller.offer({ postMessage() {} }), 'shown', 'the next version is offered again');
  assert.equal(health.createUpdateController().accept(), false, 'nothing to activate without a waiting worker');
  const taken = { state: 'installed', postMessage() {} };
  controller.offer(taken);
  taken.state = 'activated';
  assert.equal(controller.accept(), false, 'another tab activated it: the click reloads instead of waiting for nothing');
});

test('an exam sitting counts as active from its timer or a live snapshot on the exam route', () => {
  const now = Date.parse('2026-12-18T10:00:00Z');
  const storage = createFakeStorage({
    [EXAM_SESSION_STORAGE_KEY]: JSON.stringify({ userId: 'u', level: 'N2', sitting: '2024-07', answers: [['a', 1]], phaseDeadline: now + 60_000 }),
  });
  const noDom = { querySelector: () => null };
  assert.equal(isExamSittingActive({ doc: noDom, hash: '#/exam', storage, now }), true);
  assert.equal(isExamSittingActive({ doc: noDom, hash: '#/lesson/g1d1', storage, now }), false, 'off the exam route a reload loses nothing');
  assert.equal(isExamSittingActive({ doc: noDom, hash: '#/exam', storage, now: now + 120_000 }), false, 'a sitting out of time is over');
  assert.equal(isExamSittingActive({ doc: noDom, hash: '#/examples', storage, now }), false);
  const timer = { querySelector: (selector) => (selector.includes('data-timer') ? {} : null) };
  assert.equal(isExamSittingActive({ doc: timer, hash: '#/exam', storage: createFakeStorage(), now }), true, 'a sitting with no answer yet');
  assert.equal(isExamSittingActive({ doc: noDom, hash: '#/exam', storage: createFakeStorage({ [EXAM_SESSION_STORAGE_KEY]: '{bad' }), now }), false);
});

// ── storage full ─────────────────────────────────────────────────────────────

test('a full storage gives up its caches before refusing a write that matters', () => {
  const storage = boundedStorage(300, { n2_exam_history_cache_v1: 'h'.repeat(150), n2_kanji_gloss_v2: 'g'.repeat(100) });
  assert.equal(accountStorage.writeDurably(storage, 'n2_completion_queue_v1', 'q'.repeat(120)), true);
  assert.equal(storage.getItem('n2_completion_queue_v1'), 'q'.repeat(120));
  assert.equal(storage.getItem('n2_exam_history_cache_v1'), null, 'the cache made room');
});

test('a write that still does not fit is announced, not thrown', () => {
  const events = listenFor(accountStorage.STORAGE_QUOTA_EVENT);
  try {
    const storage = boundedStorage(50);
    assert.equal(accountStorage.writeDurably(storage, 'n2_review_sync_queue_v1', 'x'.repeat(100)), false);
    assert.deepEqual(events.seen, [{ key: 'n2_review_sync_queue_v1' }]);
    const blocked = { setItem() { throw new Error('SecurityError'); }, removeItem() {} };
    assert.equal(accountStorage.writeDurably(blocked, 'k', 'v'), false, 'a blocked storage is not a quota problem');
    assert.equal(events.seen.length, 1);
    assert.equal(accountStorage.isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
    assert.equal(accountStorage.isQuotaError({ code: 1014 }), true);
    assert.equal(accountStorage.isQuotaError(new Error('x')), false);
  } finally {
    events.restore();
  }
});

test('an exam snapshot that cannot be stored is reported as not saved', () => {
  const events = listenFor(accountStorage.STORAGE_QUOTA_EVENT);
  try {
    const storage = boundedStorage(40);
    assert.equal(writeExamSession({ userId: 'u', level: 'N2', sitting: 's', answers: [['a', 1]] }, storage), false);
    assert.equal(events.seen.length, 1);
  } finally {
    events.restore();
  }
});
