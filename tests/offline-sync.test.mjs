// Offline-first sync through the real supabase-js client against a scripted
// server (tests/helpers/fake-supabase.mjs): who is signed in comes from the
// stored session, queued work survives offline spells, daily limits and the
// legacy carry-over, and the server is the truth for completed lessons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-a', email: 'a@example.test', user_metadata: {}, app_metadata: {} };
const storage = createFakeStorage({
  n2_sb_session: JSON.stringify(sessionFor(USER)),
  n2_storage_owner_v1: USER.id,
});
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const supabase = await import('../js/supabase.js');
const sync = await import('../js/sync.js');
const { LEGACY_MIGRATION_MARKER } = await import('../js/account-storage.js');
const { getProfile, saveProfile } = await import('../js/profile.js');

const queue = () => JSON.parse(storage.getItem('n2_completion_queue_v1') || '[]');
const progress = () => JSON.parse(storage.getItem('n2_progress_v2') || '{}');
const rpcCalls = () => server.calls.filter((call) => call.path.endsWith('/rpc/set_lesson_completion'));

/** set_lesson_completion as the server runs it: 40 new completions per day. */
function completionServer({ onServer = new Set(), dailyLimit = 40, completedToday = 0 } = {}) {
  const state = { onServer, completedToday, dailyLimit };
  server.rpc.set_lesson_completion = ({ body }, json) => {
    if (body.p_done) {
      if (!state.onServer.has(body.p_lesson_id)) {
        if (state.completedToday >= state.dailyLimit) {
          return json({ code: 'P0001', message: 'lesson_completion_daily_limit', hint: 'At most 40 lesson completions per day' }, 400);
        }
        state.completedToday += 1;
        state.onServer.add(body.p_lesson_id);
      }
    } else {
      state.onServer.delete(body.p_lesson_id);
    }
    return json([{ done: body.p_done, streak: 3, last_date: '2026-12-18' }]);
  };
  server.tables.learning_progress = (_call, json) => json([...state.onServer].map((lesson_id) => ({ lesson_id })));
  return state;
}

function reset() {
  server.calls.length = 0;
  server.offline = false;
  setOnline(true);
  storage.removeItem('n2_completion_queue_v1');
  storage.removeItem('n2_review_sync_queue_v1');
  storage.removeItem('n2_profile_queue_v1');
  storage.removeItem('n2_progress_v2');
  storage.setItem('n2_storage_owner_v1', USER.id);
}

test('the config is remembered, so an installed app opened offline can still build its client', async () => {
  const cache = createFakeStorage();
  const online = await supabase.loadConfig({ fetchImpl: server.fetch, storage: cache });
  assert.deepEqual(online, server.config);
  assert.deepEqual(JSON.parse(cache.getItem(supabase.CONFIG_CACHE_KEY)), server.config);

  const offline = await supabase.loadConfig({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, storage: cache });
  assert.deepEqual(offline, server.config, 'offline: the last good config');

  assert.equal(await supabase.loadConfig({ fetchImpl: async () => { throw new TypeError('offline'); }, storage: createFakeStorage() }), null,
    'never configured: offline-only mode, as before');
  const junk = createFakeStorage();
  await supabase.loadConfig({ fetchImpl: async () => new Response('{"url":5}'), storage: junk });
  assert.equal(junk.getItem(supabase.CONFIG_CACHE_KEY), null, 'an invalid config is not remembered');
});

test('the stored session says who is signed in; only a real sign-out says nobody', () => {
  assert.equal(supabase.storedSessionUser(storage).id, USER.id);
  assert.equal(supabase.storedSessionUser(createFakeStorage()), null);
  assert.equal(supabase.storedSessionUser(createFakeStorage({ n2_sb_session: '{not json' })), null);

  // Offline with an expired access token the SDK reports INITIAL_SESSION with
  // no session but keeps the stored one: that is the same learner, offline.
  assert.equal(supabase.userForAuthEvent('INITIAL_SESSION', null, storage).id, USER.id);
  assert.equal(supabase.userForAuthEvent('TOKEN_REFRESHED', { user: USER }, storage).id, USER.id);
  // A sign-out (this tab, another tab, a rejected refresh token) removes it.
  assert.equal(supabase.userForAuthEvent('SIGNED_OUT', null, storage), null);
  assert.equal(supabase.userForAuthEvent('INITIAL_SESSION', null, createFakeStorage()), null);
});

test('currentUser answers from the stored session, offline and with an expired token, without the network', async () => {
  reset();
  assert.equal((await supabase.currentUser()).id, USER.id, 'online: the SDK session');
  assert.equal(server.calls.filter((call) => call.path.startsWith('/auth/')).length, 0, 'no getUser() round trip');

  const fresh = storage.getItem('n2_sb_session');
  storage.setItem('n2_sb_session', JSON.stringify(sessionFor(USER, { expiresInSeconds: -600 })));
  server.offline = true;
  setOnline(false);
  const started = Date.now();
  assert.equal((await supabase.currentUser()).id, USER.id, 'offline: still the signed-in learner');
  assert.ok(Date.now() - started < 1000, 'no wait on a refresh that cannot succeed');
  storage.setItem('n2_sb_session', fresh);
  reset();
});

test('a lesson completed offline is queued, kept, and sent when the connection is back', async () => {
  reset();
  const remote = completionServer();
  setOnline(false);
  server.offline = true;
  await assert.rejects(sync.syncCompletion({ lessonId: 'k1d1', categoryId: 'kanji', done: true }, USER), /offline/);
  assert.deepEqual(queue().map((item) => [item.userId, item.lessonId, item.done]), [[USER.id, 'k1d1', true]]);
  assert.equal(await sync.flushCompletionQueue(USER.id), 1, 'offline: nothing sent, nothing dropped');
  assert.equal(rpcCalls().length, 0);

  setOnline(true);
  server.offline = false;
  assert.equal(await sync.flushCompletionQueue(USER.id), 0);
  assert.ok(remote.onServer.has('k1d1'));
  assert.deepEqual(queue(), []);
});

test('an online completion leaves nothing queued; a failed one stays queued (outbox first)', async () => {
  reset();
  completionServer();
  await sync.syncCompletion({ lessonId: 'k1d2', categoryId: 'kanji', done: true }, USER);
  assert.deepEqual(queue(), []);

  server.rpc.set_lesson_completion = (_call, json) => json({ message: 'boom' }, 500);
  await assert.rejects(sync.syncCompletion({ lessonId: 'k1d3', categoryId: 'kanji', done: true }, USER));
  assert.deepEqual(queue().map((item) => item.lessonId), ['k1d3']);
});

test('a flush sends only the signed-in learner\'s own entries', async () => {
  reset();
  completionServer();
  sync.queueCompletionMutation({ lessonId: 'k1d1', categoryId: 'kanji', done: true }, { id: 'learner-b' });
  sync.queueCompletionMutation({ lessonId: 'k1d2', categoryId: 'kanji', done: true }, USER);
  assert.equal(await sync.flushCompletionQueue(USER.id), 0);
  assert.deepEqual(rpcCalls().map((call) => call.body.p_lesson_id), ['k1d2']);
  assert.deepEqual(queue().map((item) => item.userId), ['learner-b'], 'kept for learner-b, never sent as learner-a');
});

test('over the 40-a-day cap the rest stay queued for tomorrow; un-checks still go; nothing is lost', async () => {
  reset();
  const remote = completionServer({ onServer: new Set(['g1d1']), completedToday: 38 });
  for (const id of ['k1d1', 'k1d2', 'k1d3', 'k1d4']) sync.queueCompletionMutation({ lessonId: id, categoryId: 'kanji', done: true }, USER);
  sync.queueCompletionMutation({ lessonId: 'g1d1', categoryId: 'grammar', done: false }, USER);

  assert.equal(await sync.flushCompletionQueue(USER.id), 2);
  assert.deepEqual(queue().map((item) => item.lessonId), ['k1d3', 'k1d4']);
  assert.equal(remote.onServer.has('g1d1'), false, 'the un-check was not held back by the cap');
  assert.deepEqual(rpcCalls().map((call) => call.body.p_lesson_id), ['k1d1', 'k1d2', 'k1d3', 'g1d1'],
    'after the first refusal the other new completions are not even tried today');

  remote.completedToday = 0; // a new Tokyo day
  assert.equal(await sync.flushCompletionQueue(USER.id), 0);
  assert.ok(remote.onServer.has('k1d3') && remote.onServer.has('k1d4'));
});

test('the server is the truth for completed lessons, overlaid with this learner\'s pending toggles', () => {
  const pending = [
    { userId: USER.id, lessonId: 'k1d5', done: true },  // completed offline here
    { userId: USER.id, lessonId: 'k1d2', done: false }, // un-checked offline here
    { userId: 'learner-b', lessonId: 'k1d9', done: true }, // someone else's
  ];
  assert.deepEqual(
    sync.mergeServerProgress(['k1d1', 'k1d2'], pending, USER.id),
    { k1d1: true, k1d5: true },
  );
  assert.deepEqual(sync.mergeServerProgress([], [], USER.id), {});
});

test('pullFromCloud brings an un-check made on another device, and keeps work not yet synced', async () => {
  reset();
  completionServer({ onServer: new Set(['k1d1']) });
  server.tables.user_profiles = (_call, json) => json([{ display_name: 'A', avatar_type: 'preset', avatar_data: 'fox', streak: 3, last_study_date: '2026-12-18' }]);
  // k1d2 was un-checked on the phone; k1d3 was completed here offline.
  storage.setItem('n2_progress_v2', JSON.stringify({ k1d1: true, k1d2: true, k1d3: true }));
  sync.queueCompletionMutation({ lessonId: 'k1d3', categoryId: 'kanji', done: true }, USER);

  await sync.pullFromCloud(USER.id);
  assert.deepEqual(progress(), { k1d1: true, k1d3: true });
  delete server.tables.user_profiles;
});

test('a lesson un-checked on another device leaves this device\'s activity too, so no device counts it that day', async () => {
  reset();
  completionServer({ onServer: new Set(['k1d1']) });
  const { activityLog } = await import('../js/activity-log.js');
  const { dayKey } = await import('../js/local-days.js');
  storage.removeItem('n2_activity_log_v1');
  storage.setItem('n2_progress_v2', JSON.stringify({ k1d1: true, k1d2: true, k1d3: true }));
  for (const id of ['k1d1', 'k1d2', 'k1d3']) activityLog.noteLessonToggle(id, true);
  // k1d3 was completed here offline and waits in the queue.
  sync.queueCompletionMutation({ lessonId: 'k1d3', categoryId: 'kanji', done: true }, USER);
  await sync.pullFromCloud(USER.id);
  assert.deepEqual(activityLog.readLocal().days[dayKey()].l, ['k1d1', 'k1d3']);
  storage.removeItem('n2_activity_log_v1');
});

test('legacy progress is carried over through the completion RPC, idempotently and within the daily cap', async () => {
  reset();
  storage.removeItem(LEGACY_MIGRATION_MARKER);
  const remote = completionServer({ onServer: new Set(['k1d1']), completedToday: 39 });
  storage.setItem('n2_progress_v2', JSON.stringify({ k1d1: true, k1d2: true, g1d3: true, r2d1: false }));

  assert.equal(await sync.maybeMigrateLocalData(USER.id), true);
  assert.equal(server.calls.some((call) => call.method === 'POST' && call.path.endsWith('/learning_progress')), false,
    'no direct insert into learning_progress (revoked for browsers)');
  assert.deepEqual(queue().map((item) => [item.lessonId, item.categoryId, item.done]), [['k1d2', 'kanji', true], ['g1d3', 'grammar', true]],
    'only lessons the server lacks, each with its category');
  assert.equal(storage.getItem(LEGACY_MIGRATION_MARKER), '1');
  assert.ok(storage.getItem('n2_progress_v2'), 'the live local store is never deleted');

  // A second run (another sign-in) does nothing and duplicates nothing.
  assert.equal(await sync.maybeMigrateLocalData(USER.id), false);
  assert.equal(queue().length, 2);

  // The flush meets the cap after one: the other waits for tomorrow.
  assert.equal(await sync.flushCompletionQueue(USER.id), 1);
  assert.deepEqual(queue().map((item) => item.lessonId), ['g1d3']);
  remote.completedToday = 0;
  assert.equal(await sync.flushCompletionQueue(USER.id), 0);
  assert.ok(remote.onServer.has('g1d3'));
});

test('a legacy key that fails is retried next time and never blocks the others or the sign-in', async () => {
  reset();
  storage.removeItem(LEGACY_MIGRATION_MARKER);
  storage.removeItem('n2_migrated_keys_v1');
  storage.setItem('n2_progress_v2', JSON.stringify({ k1d2: true }));
  storage.setItem('n2_profile_v2', JSON.stringify({ name: 'Bạn A', avatarType: 'preset', avatarData: 'rabbit' }));
  storage.setItem('n2_settings_v2', JSON.stringify({ examTargetDate: '2027-07-04' }));
  server.tables.learning_progress = (_call, json) => json({ message: 'temporarily unavailable' }, 500);
  const patches = [];
  server.tables.user_profiles = (call, json) => {
    if (call.method === 'PATCH') { patches.push(call.body); return json([]); }
    return json([{ display_name: '', exam_target_date: null }]);
  };

  assert.equal(await sync.maybeMigrateLocalData(USER.id), true, 'does not throw');
  assert.deepEqual(patches, [
    { display_name: 'Bạn A', avatar_type: 'preset', avatar_data: 'rabbit' },
    { exam_target_date: '2027-07-04' },
  ]);
  assert.equal(storage.getItem(LEGACY_MIGRATION_MARKER), null, 'progress is still outstanding');
  assert.deepEqual(queue(), []);

  completionServer();
  assert.equal(await sync.maybeMigrateLocalData(USER.id), true);
  assert.equal(patches.length, 2, 'profile and settings are not pushed twice');
  assert.deepEqual(queue().map((item) => item.lessonId), ['k1d2']);
  assert.equal(storage.getItem(LEGACY_MIGRATION_MARKER), '1');
  delete server.tables.user_profiles;
});

test('a legacy name never overwrites the one the account already has', async () => {
  reset();
  storage.removeItem(LEGACY_MIGRATION_MARKER);
  storage.removeItem('n2_migrated_keys_v1');
  storage.setItem('n2_profile_v2', JSON.stringify({ name: 'Old local name' }));
  storage.removeItem('n2_settings_v2');
  completionServer();
  const patches = [];
  server.tables.user_profiles = (call, json) => {
    if (call.method === 'PATCH') { patches.push(call.body); return json([]); }
    return json([{ display_name: 'Name from my phone' }]);
  };
  await sync.maybeMigrateLocalData(USER.id);
  assert.deepEqual(patches, []);
  delete server.tables.user_profiles;
});

test('sign-out gives the queues a bounded chance to drain and reports what is left', async () => {
  reset();
  sync.queueCompletionMutation({ lessonId: 'k1d1', categoryId: 'kanji', done: true }, USER);
  sync.queueReviewMutation({ key: 'k1d1:q0', lessonId: 'k1d1' }, USER.id);
  // A hung connection.
  server.rpc.set_lesson_completion = () => new Promise(() => {});
  server.tables.learning_reviews = () => new Promise(() => {});
  const started = Date.now();
  assert.equal(await sync.flushBeforeSignOut(USER.id, { timeoutMs: 50 }), 2);
  assert.ok(Date.now() - started < 2000);
  assert.equal(sync.pendingSyncCount('learner-b'), 0);

  completionServer();
  server.tables.learning_reviews = (_call, json) => json([]);
  storage.removeItem('n2_completion_queue_v1');
  storage.removeItem('n2_review_sync_queue_v1');
  // Another lesson: k1d1's request above never answers, and a later k1d1
  // request waits (up to COMPLETION_ORDER_WAIT_MS) to keep the two in order.
  sync.queueCompletionMutation({ lessonId: 'k1d5', categoryId: 'kanji', done: true }, USER);
  assert.equal(await sync.flushBeforeSignOut(USER.id, { timeoutMs: 2000 }), 0);
  delete server.tables.learning_reviews;
});

test('a review answered offline is queued with its owner and sent on reconnect', async () => {
  reset();
  const rows = [];
  server.tables.learning_reviews = (call, json) => { if (call.method === 'POST') rows.push(...[call.body].flat()); return json([]); };
  setOnline(false);
  const review = { key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', prompt: 'p', attempts: 1, lastReviewedAt: '2026-12-18T00:00:00Z', dueAt: '2026-12-19T00:00:00Z' };
  await assert.rejects(sync.syncReviewRemote(review, USER.id), /offline/);
  const queued = JSON.parse(storage.getItem('n2_review_sync_queue_v1'));
  assert.deepEqual(queued.map((item) => [item.userId, item.review.key]), [[USER.id, 'k1d1:q0']]);
  setOnline(true);
  assert.equal(await sync.flushReviewQueue(USER.id), 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].review_key, 'k1d1:q0');
  delete server.tables.learning_reviews;
});

// --- ordering: a lesson toggled twice in a row ends as the learner left it ---

/** set_lesson_completion that applies each call only when the test releases it. */
function gatedCompletionServer() {
  const state = { onServer: new Set(), pending: [] };
  server.rpc.set_lesson_completion = ({ body }, json) => new Promise((resolve) => {
    state.pending.push({
      body,
      release() {
        if (body.p_done) state.onServer.add(body.p_lesson_id);
        else state.onServer.delete(body.p_lesson_id);
        resolve(json([{ done: body.p_done, streak: 1, last_date: '2026-12-18' }]));
      },
    });
  });
  return state;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a check then an un-check of the same lesson reach the server in that order', async () => {
  reset();
  const remote = gatedCompletionServer();
  const first = sync.syncCompletion({ lessonId: 'k2d1', categoryId: 'kanji', done: true }, USER);
  await settle();
  const second = sync.syncCompletion({ lessonId: 'k2d1', categoryId: 'kanji', done: false }, USER);
  await settle();
  // The network may answer the later request first; the earlier one must not
  // be applied after it. Release whatever is waiting, newest first.
  while (remote.pending.length) {
    remote.pending.pop().release();
    await settle();
  }
  await Promise.all([first, second]);
  assert.equal(remote.onServer.has('k2d1'), false, 'the learner\'s last word (un-checked) is what the server keeps');
  assert.deepEqual(queue(), []);
});

test('the answer to an earlier toggle never removes a later one still on its way', async () => {
  reset();
  const remote = gatedCompletionServer();
  const first = sync.syncCompletion({ lessonId: 'k2d2', categoryId: 'kanji', done: true }, USER);
  await settle();
  const second = sync.syncCompletion({ lessonId: 'k2d2', categoryId: 'kanji', done: false }, USER);
  const third = sync.syncCompletion({ lessonId: 'k2d2', categoryId: 'kanji', done: true }, USER);
  await settle();
  remote.pending.shift().release(); // the first check lands
  await first;
  await settle();
  // The third toggle (checked again) has not reached the server: it must still
  // be in the outbox, or a tab closed now loses it.
  assert.deepEqual(queue().map((item) => [item.lessonId, item.done]), [['k2d2', true]]);
  while (remote.pending.length) {
    remote.pending.shift().release();
    await settle();
  }
  await Promise.all([second, third]);
  assert.ok(remote.onServer.has('k2d2'));
  assert.deepEqual(queue(), []);
});

test('a flush never sends a toggle the learner has since replaced', async () => {
  reset();
  const remote = gatedCompletionServer();
  sync.queueCompletionMutation({ lessonId: 'k2d3', categoryId: 'kanji', done: true }, USER);
  sync.queueCompletionMutation({ lessonId: 'k2d4', categoryId: 'kanji', done: true }, USER);
  const flushing = sync.flushCompletionQueue(USER.id);
  await settle();
  // While the flush waits on k2d3, the learner un-checks k2d4 and that lands.
  const uncheck = sync.syncCompletion({ lessonId: 'k2d4', categoryId: 'kanji', done: false }, USER);
  await settle();
  while (remote.pending.length) {
    remote.pending.shift().release();
    await settle();
  }
  await Promise.all([flushing, uncheck]);
  assert.equal(remote.onServer.has('k2d4'), false, 'the stale "done" from the flush snapshot was not sent after the un-check');
  assert.ok(remote.onServer.has('k2d3'));
  assert.deepEqual(queue(), []);
});

// --- pushProfile writes only what the user_profiles CHECK constraints accept ---

test('a profile push never sends an avatar type without matching bytes, nor a name with control characters', async () => {
  reset();
  const patches = [];
  server.tables.user_profiles = (call, json) => {
    if (call.method === 'PATCH') patches.push(call.body);
    return json([]);
  };
  // A photo too large for the row: the name still goes, the avatar stays as it is
  // (avatar_type 'upload' over a preset id would break the format CHECK and lose the whole update).
  const huge = `data:image/jpeg;base64,${'A'.repeat(sync.AVATAR_DATA_MAX)}`;
  await sync.pushProfile(USER.id, { displayName: 'Lan', avatarType: 'upload', avatarData: huge });
  // A Google name carrying a newline or tab (display_name forbids control characters).
  await sync.pushProfile(USER.id, { displayName: 'Nguyễn\tVăn\nAn' });
  // An unsafe preset id.
  await sync.pushProfile(USER.id, { displayName: 'Lan', avatarType: 'preset', avatarData: '<svg>' });
  assert.deepEqual(patches, [
    { display_name: 'Lan' },
    { display_name: 'Nguyễn Văn An' },
    { display_name: 'Lan' },
  ]);
  delete server.tables.user_profiles;
});

// --- the learner's own profile changes wait for the account like lessons and answers do ---

/** user_profiles as one row, with every PATCH recorded; `refuse` answers the PATCHes instead. */
function profileServer(row, { refuse = null } = {}) {
  const state = { row: { display_name: 'Lan', avatar_type: 'preset', avatar_data: 'fox', streak: 0, last_study_date: null, furigana: true, exam_target_date: null, ...row }, patches: [], refuse };
  server.tables.user_profiles = (call, json) => {
    if (call.method !== 'PATCH') return json(state.row);
    state.patches.push(call.body);
    if (state.refuse) return json(state.refuse, 400);
    Object.assign(state.row, call.body);
    return json([]);
  };
  return state;
}
const settingsNow = () => JSON.parse(storage.getItem('n2_settings_v2') || '{}');

test('a name and an exam date changed offline survive a pull and reach the account on reconnect', async () => {
  reset();
  const remote = profileServer({ exam_target_date: '2027-07-04' });
  setOnline(false);
  saveProfile({ name: 'Minh', avatarType: 'preset', avatarData: 'rabbit' });
  await sync.syncProfile(USER.id, { displayName: 'Minh', avatarType: 'preset', avatarData: 'rabbit' });
  await sync.syncProfile(USER.id, { examTargetDate: '2027-12-05' });
  assert.equal(sync.queuedSyncCount(USER.id), 1, 'a sign-out now would lose it, so it is counted');
  // Reading works again before the change has gone out: the account's older row changes nothing here.
  setOnline(true);
  await sync.pullFromCloud(USER.id);
  assert.equal(getProfile().name, 'Minh');
  assert.equal(getProfile().avatarData, 'rabbit');
  assert.equal(settingsNow().examTargetDate, '2027-12-05');
  assert.deepEqual(remote.patches, []);
  await sync.flushQueues(USER.id);
  assert.deepEqual(remote.patches, [{ display_name: 'Minh', avatar_type: 'preset', avatar_data: 'rabbit', exam_target_date: '2027-12-05' }]);
  assert.equal(sync.queuedSyncCount(USER.id), 0);
  await sync.flushQueues(USER.id);
  assert.equal(remote.patches.length, 1, 'sent once');
  delete server.tables.user_profiles;
});

test('a profile change the row can never hold is not sent again; any other failure is', async () => {
  reset();
  const remote = profileServer({}, { refuse: { code: 'PGRST301', message: 'JWT expired' } });
  await sync.syncProfile(USER.id, { displayName: 'Minh' });
  assert.equal(sync.queuedSyncCount(USER.id), 1);
  remote.refuse = { code: '23514', message: 'violates check constraint' };
  await sync.flushQueues(USER.id);
  assert.equal(remote.patches.length, 2);
  assert.equal(sync.queuedSyncCount(USER.id), 0);
  delete server.tables.user_profiles;
});

test('an exam date cleared on another device is cleared here; a pull never tells the account its own name', async () => {
  reset();
  profileServer({ exam_target_date: '2027-07-04' });
  await sync.pullFromCloud(USER.id);
  assert.equal(settingsNow().examTargetDate, '2027-07-04');
  profileServer({ display_name: 'Lan Anh' });
  const events = [];
  globalThis.window = { dispatchEvent: (event) => events.push(event) };
  try {
    await sync.pullFromCloud(USER.id);
    saveProfile({ ...getProfile(), name: 'Mai' });
  } finally {
    delete globalThis.window;
  }
  assert.equal(settingsNow().examTargetDate, '');
  // A date the account never had (restored from a backup file) is not taken for a cleared one.
  storage.setItem('n2_settings_v2', JSON.stringify({ ...settingsNow(), examTargetDate: '2027-12-05' }));
  await sync.pullFromCloud(USER.id);
  assert.equal(settingsNow().examTargetDate, '2027-12-05');
  // js/app.js sends the account only the learner's own saves: echoing a pulled row back could
  // undo a name another device has changed since.
  assert.deepEqual(events.filter((event) => event.type === 'n2:profile-updated').map(({ detail }) => [detail.profile.name, detail.change]), [['Lan Anh', {}], ['Mai', { displayName: 'Mai' }]]);
  // Set on this device this time, then cleared on another one.
  const remote = profileServer();
  await sync.syncProfile(USER.id, { examTargetDate: '2027-12-05' });
  assert.equal(remote.row.exam_target_date, '2027-12-05');
  remote.row.exam_target_date = null;
  await sync.pullFromCloud(USER.id);
  assert.equal(settingsNow().examTargetDate, '');
  delete server.tables.user_profiles;
});

test('answers go out before anything that settles the streak', async () => {
  await settle(); // the pulls above ask for the streak without being waited for
  reset();
  const { rpc } = server;
  const order = [];
  server.rpc = {
    set_lesson_completion: (_call, json) => { order.push('lesson'); return json([{ streak: 1, last_date: '2026-12-18' }]); },
    get_streak_status_in_zone: (_call, json) => { order.push('streak'); return json([{ streak: 1 }]); },
  };
  server.tables.learning_reviews = (call, json) => { if (call.method === 'POST') order.push('answer'); return json([]); };
  const study = () => {
    sync.queueCompletionMutation({ lessonId: 'k1d6', categoryId: 'kanji', done: true }, USER);
    sync.queueReviewMutation({ key: 'k1d6:q0', lessonId: 'k1d6', categoryId: 'kanji', attempts: 1, lastReviewedAt: '2026-12-18T00:00:00Z', dueAt: '2026-12-19T00:00:00Z' }, USER.id);
  };
  study();
  await sync.flushQueues(USER.id);
  assert.deepEqual(order.splice(0), ['answer', 'lesson']);
  study();
  await sync.flushBeforeSignOut(USER.id);
  assert.deepEqual(order.splice(0).slice(0, 2), ['answer', 'lesson']);
  study();
  await sync.refreshStreakStatus(USER.id);
  assert.deepEqual(order.splice(0), ['answer', 'streak']);
  server.rpc = rpc;
  delete server.tables.learning_reviews;
});

// --- many reviews: batched, and never quadratic ---

function manyReviews(count, { offset = 0 } = {}) {
  return Array.from({ length: count }, (_, i) => ({
    key: `k3d${(i % 9) + 1}:bulk${offset + i}`, lessonId: `k3d${(i % 9) + 1}`, categoryId: 'kanji', prompt: 'p'.repeat(120),
    correctAnswer: 'a', options: ['a', 'b', 'c', 'd'], correctIndex: 0, attempts: 1, lastResult: 'wrong', intervalDays: 0,
    lastReviewedAt: new Date(Date.UTC(2026, 11, 1) - (offset + i) * 1000).toISOString(), dueAt: '2026-12-02T00:00:00.000Z',
  }));
}

function reviewServer({ reject = () => false } = {}) {
  const state = { requests: 0, rows: new Map() };
  server.tables.learning_reviews = (call, json) => {
    if (call.method !== 'POST') return json([]);
    state.requests += 1;
    const rows = Array.isArray(call.body) ? call.body : [call.body];
    if (rows.some(reject)) return json({ code: '23514', message: 'new row violates check constraint' }, 400);
    for (const row of rows) state.rows.set(row.review_key, row);
    return json([]);
  };
  return state;
}

test('a first sign-in sends a large local review history in batches, not one request per review', async () => {
  reset();
  const local = manyReviews(1200);
  storage.setItem('n2_reviews_v1', JSON.stringify(local));
  const remote = reviewServer();
  server.tables.user_profiles = (_call, json) => json(null);
  await sync.pullFromCloud(USER.id);
  assert.equal(remote.rows.size, 1200, 'every review reached the account');
  assert.ok(remote.requests <= 12, `${remote.requests} requests for 1200 reviews`);
  assert.deepEqual(JSON.parse(storage.getItem('n2_review_sync_queue_v1') || '[]'), []);
  delete server.tables.user_profiles;
  delete server.tables.learning_reviews;
  storage.removeItem('n2_reviews_v1');
});

test('a long offline queue drains in batches and quickly; one row the server refuses does not hold back the rest', async () => {
  reset();
  const local = manyReviews(1500, { offset: 5000 });
  storage.setItem('n2_reviews_v1', JSON.stringify(local));
  setOnline(false);
  for (const review of local) await sync.syncReviewRemote(review, USER.id).catch(() => {});
  setOnline(true);
  const bad = local[700].key;
  const remote = reviewServer({ reject: (row) => row.review_key === bad });
  const started = Date.now();
  assert.equal(await sync.flushReviewQueue(USER.id), 1, 'only the refused review is still pending');
  assert.ok(Date.now() - started < 1500, `flush took ${Date.now() - started} ms`);
  assert.equal(remote.rows.size, 1499);
  assert.ok(remote.requests <= 15 + 200, `${remote.requests} requests`);
  assert.deepEqual(JSON.parse(storage.getItem('n2_review_sync_queue_v1')).map((item) => item.review.key), [bad]);
  delete server.tables.learning_reviews;
  storage.removeItem('n2_reviews_v1');
});

test('a server that refuses every review is not asked once per review', async () => {
  reset();
  const local = manyReviews(1000, { offset: 9000 });
  storage.setItem('n2_reviews_v1', JSON.stringify(local));
  const remote = reviewServer({ reject: () => true });
  sync.queueReviewMutation(local[0], USER.id);
  for (const review of local.slice(1)) sync.queueReviewMutation(review, USER.id);
  assert.equal(await sync.flushReviewQueue(USER.id), 1000, 'nothing dropped');
  assert.ok(remote.requests <= 1 + 200, `${remote.requests} requests`);
  delete server.tables.learning_reviews;
  storage.removeItem('n2_reviews_v1');
  storage.removeItem('n2_review_sync_queue_v1');
});
