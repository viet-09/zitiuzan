// When the browser's storage is full, a completion made offline must not be
// lost: js/sync.js keeps the queue in memory, still counts it before a
// sign-out, flushes it once online, and the learner is warned (STORAGE_QUOTA_EVENT).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-q', email: 'q@example.test', user_metadata: {}, app_metadata: {} };
const base = createFakeStorage({
  n2_sb_session: JSON.stringify(sessionFor(USER)),
  n2_storage_owner_v1: USER.id,
});
let full = false;
const storage = {
  ...base,
  getItem: (key) => base.getItem(key),
  removeItem: (key) => base.removeItem(key),
  setItem(key, value) {
    if (full && key.startsWith('n2_') && key !== 'n2_sb_session') {
      throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError', code: 22 });
    }
    base.setItem(key, value);
  },
};
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const events = new EventTarget();
globalThis.window = events;
globalThis.addEventListener = events.addEventListener.bind(events);
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/sync.js');
const { STORAGE_QUOTA_EVENT, clearUserScopedStorage } = await import('../js/account-storage.js');

const warnings = [];
events.addEventListener(STORAGE_QUOTA_EVENT, (event) => warnings.push(event.detail.key));

test('a completion queued while storage is full survives in memory and syncs later', async () => {
  const onServer = new Set();
  server.rpc.set_lesson_completion = ({ body }, json) => {
    onServer.add(body.p_lesson_id);
    return json([{ done: true, streak: 1, last_date: '2026-12-18' }]);
  };
  full = true;
  setOnline(false);
  await assert.rejects(sync.syncCompletion({ lessonId: 'k1d1', categoryId: 'kanji', done: true }, USER), /offline/);
  assert.equal(base.getItem('n2_completion_queue_v1'), null, 'storage refused it');
  assert.deepEqual(warnings, ['n2_completion_queue_v1'], 'the learner is warned');
  assert.equal(sync.pendingSyncCount(USER.id), 1, 'the sign-out warning still counts it');
  assert.equal(sync.unsavedQueueCount(USER.id), 1);

  // Back online, storage still full: the in-memory entry is what gets sent.
  setOnline(true);
  assert.equal(await sync.flushCompletionQueue(USER.id), 0);
  assert.ok(onServer.has('k1d1'));
  assert.equal(sync.unsavedQueueCount(USER.id), 0);

  // Storage has room again: queues go back to storage.
  full = false;
  setOnline(false);
  await assert.rejects(sync.syncCompletion({ lessonId: 'k1d2', categoryId: 'kanji', done: true }, USER), /offline/);
  assert.equal(JSON.parse(base.getItem('n2_completion_queue_v1')).length, 1);
  assert.equal(sync.unsavedQueueCount(), 0);
  setOnline(true);
  await sync.flushCompletionQueue(USER.id);
});

test('an explicit sign-out also drops queue entries held in memory', async () => {
  full = true;
  setOnline(false);
  sync.queueReviewMutation({ key: 'k1d1:q0', lessonId: 'k1d1' }, USER.id);
  assert.equal(sync.unsavedQueueCount(USER.id), 1);
  clearUserScopedStorage(storage, { keepQueues: true });
  assert.equal(sync.unsavedQueueCount(USER.id), 1, 'a session that merely ended keeps them');
  full = false;
  clearUserScopedStorage(storage);
  assert.equal(sync.unsavedQueueCount(USER.id), 0);
  assert.equal(sync.pendingSyncCount(USER.id), 0);
  setOnline(true);
});
