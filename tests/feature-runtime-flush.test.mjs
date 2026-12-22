// v55 (carried over from the v53 review, C4): study time not yet credited by the 15-second
// tick is credited when the account's data is about to be cleared, before the modules that
// keep unsent data (js/study-state-sync.js stashUnsentActivity) read it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const storage = createFakeStorage();
const listeners = new Map();
const target = {
  addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
  removeEventListener() {},
  dispatchEvent() { return true; },
};
let now = Date.UTC(2026, 11, 19, 3, 0, 0);
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) { if (args.length) super(...args); else super(now); }
  static now() { return now; }
};
globalThis.localStorage = storage;
globalThis.window = target;
globalThis.document = {
  ...target,
  visibilityState: 'visible',
  documentElement: { dataset: { route: 'lesson' } },
  querySelectorAll: () => [],
};
const realSetInterval = globalThis.setInterval;
const realSetTimeout = globalThis.setTimeout;
globalThis.setInterval = () => 0;
globalThis.setTimeout = () => 0;

const { onBeforeAccountClear, clearUserScopedStorage } = await import('../js/account-storage.js');
const { installStudyFeatures } = await import('../js/feature-runtime.js');
const { activityLog } = await import('../js/activity-log.js');

test.after(() => {
  globalThis.Date = RealDate;
  globalThis.setInterval = realSetInterval;
  globalThis.setTimeout = realSetTimeout;
});

test('a session that ends on its own credits the seconds since the last tick before anything reads the log', () => {
  // A hook registered before the runtime starts (as js/study-state-sync.js's is, at import).
  let seenAtClear = null;
  onBeforeAccountClear(() => { seenAtClear = activityLog.today().s; });
  installStudyFeatures();
  assert.equal(activityLog.today().s, 0);
  // 12 seconds into a lesson, a key pressed; no tick has run since the start.
  now += 12_000;
  for (const fn of listeners.get('keydown') || []) fn();
  clearUserScopedStorage(storage, { keepQueues: true });
  assert.equal(seenAtClear, 12);
});

test('hooks run in their order: an earlier order first, then by registration', () => {
  const ran = [];
  const removers = [
    onBeforeAccountClear(() => ran.push('b')),
    onBeforeAccountClear(() => ran.push('first'), { order: -1 }),
    onBeforeAccountClear(() => ran.push('c')),
  ];
  clearUserScopedStorage(storage, { keepQueues: true });
  assert.deepEqual(ran.filter((name) => name !== undefined).slice(-3), ['first', 'b', 'c']);
  removers.forEach((remove) => remove());
});

test('two windows side by side are one learner: a minute the other one credited is not added again', () => {
  now += 10_000;
  activityLog.addSeconds(10); // the other window's tick
  now += 5_000;
  for (const fn of listeners.get('pagehide')) fn(); // this window's, 15 s after its last
  assert.equal(activityLog.today().s, 15);
});
