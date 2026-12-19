import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LEGACY_MIGRATION_MARKER,
  LEGACY_MIGRATED_KEYS,
  STORAGE_OWNER_KEY,
  SYNC_QUEUE_KEYS,
  claimUserScopedStorage,
  USER_SCOPED_STORAGE_KEYS,
  clearUserScopedStorage,
  migrateLegacyStorage,
  shouldRunLegacyMigration,
} from '../js/account-storage.js';
import { createFakeStorage } from './helpers/fake-storage.mjs';

test('legacy migration runs only once globally, not once for every account', () => {
  assert.equal(shouldRunLegacyMigration(null), true);
  assert.equal(shouldRunLegacyMigration('first-user-id'), false);
  assert.equal(shouldRunLegacyMigration('1'), false);
});

test('sign-out clears user data but preserves device preferences', () => {
  const storage = createFakeStorage({
    n2_progress_v2: '{"k1d1":true}',
    n2_tutor_v2: '[{"role":"user","text":"private"}]',
    n2_profile_v2: '{"name":"User A"}',
    n2_settings_v2: '{"furigana":false}',
    n2_pet_v2: '{"petType":"cat"}',
  });

  clearUserScopedStorage(storage);
  const snapshot = storage.snapshot();

  for (const key of USER_SCOPED_STORAGE_KEYS) assert.equal(snapshot[key], undefined);
  // The settings also hold the exam target date, which belongs to the
  // account that set it — the next learner must not inherit that schedule.
  assert.equal(snapshot.n2_settings_v2, undefined);
  // The pet is a device preference, not account data.
  assert.equal(snapshot.n2_pet_v2, '{"petType":"cat"}');
});

test('migration never deletes local data, and one failing key neither blocks the others nor the marker of the ones done', async () => {
  const storage = createFakeStorage({
    n2_progress_v2: '{"k1d1":true}',
    n2_profile_v2: '{"name":"A"}',
  });
  const ran = [];

  const result = await migrateLegacyStorage({
    storage,
    userId: 'user-b',
    definitions: {
      n2_progress_v2: { migrate: async () => { ran.push('progress'); throw new Error('network down'); } },
      n2_profile_v2: { migrate: async () => { ran.push('profile'); } },
    },
  });

  assert.deepEqual(ran, ['progress', 'profile'], 'a failure on one key does not stop the next');
  assert.deepEqual(result.done, ['n2_profile_v2']);
  assert.equal(result.failed.length, 1);
  assert.match(String(result.failed[0].error.message), /network down/);
  assert.equal(storage.getItem('n2_progress_v2'), '{"k1d1":true}', 'local data is never deleted');
  assert.equal(storage.getItem('n2_profile_v2'), '{"name":"A"}');
  assert.equal(storage.getItem(LEGACY_MIGRATION_MARKER), null, 'not finished: the marker waits');
  assert.deepEqual(JSON.parse(storage.getItem(LEGACY_MIGRATED_KEYS)), { n2_profile_v2: true }, 'the key that succeeded is recorded');
});

test('a retried migration runs only the keys still outstanding, then marks the browser done', async () => {
  const storage = createFakeStorage({
    n2_progress_v2: '{"k1d1":true}',
    n2_profile_v2: '{"name":"A"}',
    [LEGACY_MIGRATED_KEYS]: '{"n2_profile_v2":true}',
  });
  const ran = [];
  const definitions = {
    n2_progress_v2: { migrate: async (value, userId) => { ran.push(['progress', value, userId]); } },
    n2_profile_v2: { migrate: async () => { ran.push(['profile']); } },
    n2_settings_v2: { migrate: async () => { ran.push(['settings']); } },
  };

  const result = await migrateLegacyStorage({ storage, userId: 'user-a', definitions });
  assert.deepEqual(ran, [['progress', { k1d1: true }, 'user-a']], 'the done key and the absent key do not run');
  assert.equal(result.migrated, true);
  assert.equal(storage.getItem(LEGACY_MIGRATION_MARKER), '1');
  assert.equal(storage.getItem(LEGACY_MIGRATED_KEYS), null, 'the per-key record is dropped once all are done');
  assert.equal(storage.getItem('n2_progress_v2'), '{"k1d1":true}');

  // Done is done: a later sign-in (any account) runs nothing.
  const again = await migrateLegacyStorage({ storage, userId: 'user-b', definitions });
  assert.equal(again.skipped, true);
  assert.equal(ran.length, 1);
});

test('an unplanned session end keeps the owner-stamped offline queues; an explicit sign-out does not', () => {
  const initial = {
    n2_progress_v2: '{"k1d1":true}',
    n2_completion_queue_v1: '[{"userId":"user-a","lessonId":"k1d2","done":true}]',
    n2_review_sync_queue_v1: '[{"userId":"user-a","review":{"key":"k1d1:q0"}}]',
    n2_tutor_v2: '[{"role":"user","text":"private"}]',
  };
  const expired = createFakeStorage(initial);
  clearUserScopedStorage(expired, { keepQueues: true });
  assert.equal(expired.getItem('n2_progress_v2'), null);
  assert.equal(expired.getItem('n2_tutor_v2'), null, 'private data still goes');
  for (const key of SYNC_QUEUE_KEYS) assert.equal(expired.getItem(key), initial[key] ?? null, `${key} is kept`);

  const signedOut = createFakeStorage(initial);
  clearUserScopedStorage(signedOut);
  for (const key of SYNC_QUEUE_KEYS) assert.equal(signedOut.getItem(key), null);
});

test('another account signing in keeps the previous learner\'s queued writes for when they return', () => {
  const storage = createFakeStorage({
    [STORAGE_OWNER_KEY]: 'user-a',
    n2_completion_queue_v1: '[{"userId":"user-a","lessonId":"k1d2","done":true}]',
    n2_reviews_v1: '[{"key":"g1d1:q0"}]',
  });
  assert.equal(claimUserScopedStorage('user-b', storage), true);
  assert.equal(storage.getItem('n2_reviews_v1'), null);
  assert.match(storage.getItem('n2_completion_queue_v1'), /user-a/, 'only ever flushed for user-a');
});

test('a different account signing in on this device starts without the previous learner data', () => {
  const storage = createFakeStorage({
    [STORAGE_OWNER_KEY]: 'user-a',
    n2_reviews_v1: '[{"key":"g1d1:q0"}]',
    n2_tutor_v2: '[{"role":"user","text":"private"}]',
    n2_pet_v2: '{"petType":"cat"}',
  });

  assert.equal(claimUserScopedStorage('user-b', storage), true);
  const snapshot = storage.snapshot();
  assert.equal(snapshot.n2_reviews_v1, undefined);
  assert.equal(snapshot.n2_tutor_v2, undefined);
  assert.equal(snapshot.n2_pet_v2, '{"petType":"cat"}', 'device preferences stay');
  assert.equal(snapshot[STORAGE_OWNER_KEY], 'user-b');
});

test('the same account, or data saved before owners were recorded, keeps its local data', () => {
  const same = createFakeStorage({ [STORAGE_OWNER_KEY]: 'user-a', n2_reviews_v1: '[1]' });
  assert.equal(claimUserScopedStorage('user-a', same), false);
  assert.equal(same.snapshot().n2_reviews_v1, '[1]');

  const unowned = createFakeStorage({ n2_reviews_v1: '[1]' });
  assert.equal(claimUserScopedStorage('user-a', unowned), false);
  assert.equal(unowned.snapshot().n2_reviews_v1, '[1]');
  assert.equal(unowned.snapshot()[STORAGE_OWNER_KEY], 'user-a');
});

test('a session that ends on its own keeps only the unsent study state changes, never what was last synced', async () => {
  const { STUDY_STATE_STORAGE_KEY, stripStudyStateToPending } = await import('../js/account-storage.js');
  const record = {
    v: 1,
    users: {
      'user-a': { pending: { bookmarks: { t: 5, s: { k1d1: { t: 5, v: 1 } } } }, seen: { bookmarks: { k1d1: '1', k1d2: '1' } }, syncedAt: 9 },
      'user-b': { pending: {}, seen: { resume: '{"lessonId":"g1d1"}' } },
    },
  };
  const storage = createFakeStorage({ [STUDY_STATE_STORAGE_KEY]: JSON.stringify(record), n2_bookmarks_v1: '["k1d1","k1d2"]' });
  clearUserScopedStorage(storage, { keepQueues: true });
  assert.equal(storage.getItem('n2_bookmarks_v1'), null);
  assert.deepEqual(JSON.parse(storage.getItem(STUDY_STATE_STORAGE_KEY)), { v: 1, users: { 'user-a': { pending: record.users['user-a'].pending } } },
    'a cleared copy must not read as the learner removing every bookmark');
  // Another account claiming the device: the same.
  const claimed = createFakeStorage({ [STORAGE_OWNER_KEY]: 'user-a', [STUDY_STATE_STORAGE_KEY]: JSON.stringify(record) });
  claimUserScopedStorage('user-b', claimed);
  assert.deepEqual(Object.keys(JSON.parse(claimed.getItem(STUDY_STATE_STORAGE_KEY)).users), ['user-a']);
  // Nothing unsent: the record goes; junk goes.
  const empty = createFakeStorage({ [STUDY_STATE_STORAGE_KEY]: JSON.stringify({ users: { 'user-b': { pending: {}, seen: {} } } }) });
  stripStudyStateToPending(empty);
  assert.equal(empty.getItem(STUDY_STATE_STORAGE_KEY), null);
  const junk = createFakeStorage({ [STUDY_STATE_STORAGE_KEY]: '{not json' });
  stripStudyStateToPending(junk);
  assert.equal(junk.getItem(STUDY_STATE_STORAGE_KEY), null);
  // An explicit sign-out removes it all.
  const signedOut = createFakeStorage({ [STUDY_STATE_STORAGE_KEY]: JSON.stringify(record) });
  clearUserScopedStorage(signedOut);
  assert.equal(signedOut.getItem(STUDY_STATE_STORAGE_KEY), null);
});
