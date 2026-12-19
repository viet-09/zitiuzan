// v54: the shadowing takes (IndexedDB n2-shadowing-v1, js/shadowing.js) are the learner's own
// voice: an explicit sign-out deletes them at once, and a reload that interrupts the delete
// finishes it on the next start. A session that ends on its own keeps them for their owner
// (they are owner-stamped; another account opening shadowing deletes them).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';

const accountStorage = await import('../js/account-storage.js');
const { TAKES_DB_NAME } = await import('../js/shadowing.js');
const { clearUserScopedStorage, purgeDeviceRecordings, resumeRecordingsPurge, RECORDINGS_PURGE_KEY, DEVICE_RECORDING_DATABASES } = accountStorage;

function fakeIndexedDB({ fail = false } = {}) {
  const deleted = [];
  return {
    deleted,
    deleteDatabase(name) {
      const request = {};
      deleted.push(name);
      queueMicrotask(() => (fail ? request.onerror?.() : request.onsuccess?.()));
      return request;
    },
  };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the recordings database is the one js/shadowing.js keeps takes in', () => {
  assert.deepEqual(DEVICE_RECORDING_DATABASES, [TAKES_DB_NAME]);
  assert.equal(accountStorage.USER_SCOPED_STORAGE_KEYS.includes(RECORDINGS_PURGE_KEY), false, 'the marker outlives the clear');
});

test('an explicit sign-out deletes the takes, and the marker goes once the delete is done', async () => {
  const storage = createFakeStorage({ n2_storage_owner_v1: 'learner-a' });
  const idb = fakeIndexedDB();
  clearUserScopedStorage(storage, { indexedDB: idb });
  assert.deepEqual(idb.deleted, [TAKES_DB_NAME]);
  assert.equal(storage.getItem(RECORDINGS_PURGE_KEY), '1', 'marked until the browser confirms');
  await flush();
  assert.equal(storage.getItem(RECORDINGS_PURGE_KEY), null);
});

test('a session that ends on its own keeps them for their owner', () => {
  const storage = createFakeStorage({ n2_storage_owner_v1: 'learner-a' });
  const idb = fakeIndexedDB();
  clearUserScopedStorage(storage, { keepQueues: true, indexedDB: idb });
  assert.deepEqual(idb.deleted, []);
});

test('a delete cut short (the page reloads, the browser refuses) is finished on the next start', async () => {
  const storage = createFakeStorage();
  const failing = fakeIndexedDB({ fail: true });
  purgeDeviceRecordings({ storage, indexedDB: failing });
  await flush();
  assert.equal(storage.getItem(RECORDINGS_PURGE_KEY), '1');
  const next = fakeIndexedDB();
  assert.equal(resumeRecordingsPurge({ storage, indexedDB: next }), true);
  await flush();
  assert.deepEqual(next.deleted, [TAKES_DB_NAME]);
  assert.equal(storage.getItem(RECORDINGS_PURGE_KEY), null);
  // Nothing marked: nothing to do, and no IndexedDB call at all.
  const idle = fakeIndexedDB();
  assert.equal(resumeRecordingsPurge({ storage, indexedDB: idle }), false);
  assert.deepEqual(idle.deleted, []);
});

test('without IndexedDB (an old browser, Node) a sign-out still clears the rest', () => {
  const storage = createFakeStorage({ n2_progress_v2: '{}' });
  clearUserScopedStorage(storage, { indexedDB: null });
  assert.equal(storage.getItem('n2_progress_v2'), null);
  assert.equal(storage.getItem(RECORDINGS_PURGE_KEY), null);
});
