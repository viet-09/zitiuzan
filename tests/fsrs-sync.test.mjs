// v51 sync against both database versions, through the real supabase-js client and a
// scripted server: with 20261219120000_fsrs_streak the FSRS card and long intervals travel
// and the streak comes from get_streak_status; without it the app falls back to the old
// columns, keeps the card on the device, and reads the streak from the profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeStorage } from './helpers/fake-storage.mjs';
import { createFakeSupabase, sessionFor, setOnline } from './helpers/fake-supabase.mjs';

const USER = { id: 'learner-f', email: 'f@example.test', user_metadata: {}, app_metadata: {} };
const storage = createFakeStorage({
  n2_sb_session: JSON.stringify(sessionFor(USER)),
  n2_storage_owner_v1: USER.id,
});
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: createFakeStorage(), configurable: true });
const server = createFakeSupabase();
globalThis.fetch = server.fetch;
setOnline(true);

const sync = await import('../js/sync.js');
const { recordReviewResult } = await import('../js/learning-engine.js');
const { readStreakStatus } = await import('../js/streak.js');

const answeredLongAgo = () => {
  let review = null;
  let at = Date.parse('2026-06-01T09:00:00Z');
  // Four on-time right answers: the FSRS interval passes the old 60-day cap.
  for (let i = 0; i < 4; i += 1) {
    review = recordReviewResult(review, { key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', source: 'lesson-book', prompt: 'p', options: ['a', 'b'], correctIndex: 0, correctAnswer: 'a', correct: true, now: new Date(at) });
    at = Date.parse(review.dueAt);
  }
  return review;
};

function reset() {
  server.calls.length = 0;
  for (const key of Object.keys(server.tables)) delete server.tables[key];
  for (const key of Object.keys(server.rpc)) delete server.rpc[key];
  for (const key of ['n2_reviews_v1', 'n2_review_sync_queue_v1', 'n2_streak_status_v1', 'n2_streak_v2', 'n2_settings_v2']) storage.removeItem(key);
  storage.setItem('n2_storage_owner_v1', USER.id);
  sync.resetReviewColumnsState();
}

/** A learning_reviews table as either database version answers it. */
function reviewTable({ v51 }) {
  const state = { rows: new Map(), posts: 0, selects: [] };
  server.tables.learning_reviews = (call, json) => {
    if (call.method === 'GET') {
      const select = call.query.get('select') || '';
      state.selects.push(select);
      if (!v51 && select.includes('fsrs')) return json({ code: '42703', message: 'column learning_reviews.fsrs does not exist' }, 400);
      return json([...state.rows.values()]);
    }
    state.posts += 1;
    const rows = [call.body].flat();
    if (!v51 && rows.some((row) => 'fsrs' in row)) {
      return json({ code: 'PGRST204', message: "Could not find the 'fsrs' column of 'learning_reviews' in the schema cache" }, 400);
    }
    if (!v51 && rows.some((row) => row.interval_days > 60)) {
      return json({ code: '23514', message: 'new row for relation "learning_reviews" violates check constraint "learning_reviews_interval_days_check"' }, 400);
    }
    for (const row of rows) state.rows.set(row.review_key, row);
    return json([]);
  };
  return state;
}

test('with the v51 columns, the card and a long interval reach the server and come back', async () => {
  reset();
  const review = answeredLongAgo();
  assert.ok(review.intervalDays > 60, `${review.intervalDays}`);
  const table = reviewTable({ v51: true });
  await sync.pushReviewRemote(review, USER.id);
  const row = table.rows.get('k1d1:q0');
  assert.equal(row.interval_days, review.intervalDays);
  assert.deepEqual(row.fsrs, review.fsrs);
  // A pull brings it back as the same record.
  storage.setItem('n2_reviews_v1', '[]');
  server.tables.user_profiles = (_call, json) => json(null);
  await sync.pullFromCloud(USER.id);
  const [stored] = JSON.parse(storage.getItem('n2_reviews_v1'));
  assert.deepEqual(stored.fsrs, review.fsrs);
  assert.equal(stored.intervalDays, review.intervalDays);
  assert.equal(sync.reviewColumnsState(), true);
});

test('without the v51 columns, rows carry only the old columns and the card stays on this device', async () => {
  reset();
  const review = answeredLongAgo();
  const table = reviewTable({ v51: false });
  await sync.pushReviewRemote(review, USER.id);
  const row = table.rows.get('k1d1:q0');
  assert.equal('fsrs' in row, false);
  assert.equal(row.interval_days, 60, 'capped for the old check');
  assert.equal(row.due_at, review.dueAt, 'the due date travels unchanged');
  assert.equal(sync.reviewColumnsState(), false);
  // Later requests go straight to the old shape: one request, no retry.
  const before = table.posts;
  await sync.pushReviewRemote({ ...review, lastReviewedAt: new Date(Date.parse(review.lastReviewedAt) + 1000).toISOString() }, USER.id);
  assert.equal(table.posts - before, 1);

  // A pull from the old database keeps this device's card for the same answer.
  reset();
  const old = reviewTable({ v51: false });
  old.rows.set('k1d1:q0', { review_key: 'k1d1:q0', lesson_id: 'k1d1', category_id: 'kanji', prompt: 'p', correct_answer: 'a', options: ['a', 'b'],
    correct_index: 0, selected_answer: '', source: 'lesson-book', attempts: review.attempts, correct_attempts: review.correctAttempts, lapses: 0,
    interval_days: 60, last_result: 'correct', last_reviewed_at: review.lastReviewedAt, due_at: review.dueAt });
  storage.setItem('n2_reviews_v1', JSON.stringify([review]));
  server.tables.user_profiles = (_call, json) => json(null);
  await sync.pullFromCloud(USER.id);
  assert.ok(old.selects.some((select) => select.includes('fsrs')) && old.selects.at(-1).includes('fsrs') === false, 'retried without the column');
  const [kept] = JSON.parse(storage.getItem('n2_reviews_v1'));
  assert.deepEqual(kept.fsrs, review.fsrs, 'the card survives the pull');
  assert.equal(kept.intervalDays, 60);
  assert.equal(kept.dueAt, review.dueAt);
});

test('the streak status is stored for every screen, and the goal is sent once', async () => {
  reset();
  storage.setItem('n2_settings_v2', JSON.stringify({ dailyGoal: { unit: 'minutes', value: 20 } }));
  const goals = [];
  server.tables.user_profiles = (call, json) => {
    if (call.method === 'PATCH') goals.push(call.body);
    return json([]);
  };
  const zones = [];
  server.rpc.get_streak_status_in_zone = (call, json) => {
    zones.push(call.body);
    return json([{ streak: 6, last_study_date: '2026-12-18', covered_through: '2026-12-19', freezes: 1,
      freeze_progress: 2, freeze_used_on: '2026-12-19', today: '2026-12-19', studied_today: false, goal_met_today: false,
      daily_goal_unit: 'minutes', daily_goal_value: 20, time_zone: 'Asia/Saigon' }]);
  };
  const status = await sync.refreshStreakStatus(USER.id);
  // The pull in the test above may still ask once more: the last one is this refresh.
  assert.deepEqual(zones.at(-1), { p_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }, 'the streak is asked for in this device\'s zone');
  assert.equal(status.timeZone, 'Asia/Saigon', 'the zone the account counts in');
  assert.deepEqual([status.streak, status.freezes, status.coveredThrough, status.restDays], [6, 1, '2026-12-19', true]);
  assert.deepEqual(goals, [{ daily_goal_unit: 'minutes', daily_goal_value: 20 }]);
  assert.deepEqual(readStreakStatus().userId, USER.id);
  // The pet and older code read the mirror: the covered day keeps it alive.
  assert.deepEqual(JSON.parse(storage.getItem('n2_streak_v2')), { streak: 6, lastDate: '2026-12-19' });
  await sync.refreshStreakStatus(USER.id);
  assert.equal(goals.length, 1, 'an unchanged goal is not sent again');
  storage.setItem('n2_settings_v2', JSON.stringify({ dailyGoal: { unit: 'items', value: 30 } }));
  await sync.refreshStreakStatus(USER.id);
  assert.deepEqual(goals.at(-1), { daily_goal_unit: 'items', daily_goal_value: 30 });
});

test('a device without a goal takes the account\'s', async () => {
  reset();
  server.tables.user_profiles = (_call, json) => json([]);
  server.rpc.get_streak_status = (_call, json) => json([{ streak: 1, last_study_date: '2026-12-19', covered_through: '2026-12-19', freezes: 0,
    freeze_progress: 1, today: '2026-12-19', studied_today: true, daily_goal_unit: 'items', daily_goal_value: 50 }]);
  await sync.refreshStreakStatus(USER.id);
  assert.deepEqual(JSON.parse(storage.getItem('n2_settings_v2')).dailyGoal, { unit: 'items', value: 50 });
  assert.equal(server.calls.filter((call) => call.method === 'PATCH').length, 0, 'nothing was sent over it');
});

test('before the v114 migration the streak is asked for the old way, and counts Tokyo days', async () => {
  reset();
  server.tables.user_profiles = (_call, json) => json([]);
  server.rpc.get_streak_status_in_zone = (_call, json) => json({ code: 'PGRST202', message: 'Could not find the function public.get_streak_status_in_zone(p_time_zone) in the schema cache' }, 404);
  server.rpc.get_streak_status = (_call, json) => json([{ streak: 4, covered_through: '2026-12-19', today: '2026-12-19', studied_today: true }]);
  const status = await sync.refreshStreakStatus(USER.id);
  assert.deepEqual([status.streak, status.restDays, status.timeZone], [4, true, 'Asia/Tokyo']);

  // Any other failure is a failure: what is stored stays, and nothing else is asked.
  server.calls.length = 0;
  server.rpc.get_streak_status_in_zone = (_call, json) => json({ message: 'temporarily unavailable' }, 500);
  assert.equal(await sync.refreshStreakStatus(USER.id), null);
  assert.equal(server.calls.some((call) => call.path.endsWith('/rpc/get_streak_status')), false);
  assert.equal(readStreakStatus().streak, 4);
});

test('without the v51 migration the streak comes from the profile, as before', async () => {
  reset();
  storage.setItem('n2_settings_v2', JSON.stringify({ dailyGoal: { unit: 'minutes', value: 10 } }));
  server.tables.user_profiles = (call, json) => {
    if (call.method === 'PATCH') return json({ code: 'PGRST204', message: "Could not find the 'daily_goal_unit' column of 'user_profiles' in the schema cache" }, 400);
    return json({ streak: 3, last_study_date: new Date().toISOString().slice(0, 10) });
  };
  const status = await sync.refreshStreakStatus(USER.id);
  assert.ok(status, 'a status was stored');
  assert.equal(status.restDays, false);
  assert.ok([3, 0].includes(status.streak));
  const patches = server.calls.filter((call) => call.method === 'PATCH').length;
  await sync.refreshStreakStatus(USER.id);
  assert.equal(server.calls.filter((call) => call.method === 'PATCH').length, patches, 'the missing goal columns are not asked for again');
});

test('offline or signed out: nothing is asked and nothing stored', async () => {
  reset();
  setOnline(false);
  assert.equal(await sync.refreshStreakStatus(USER.id), null);
  setOnline(true);
  storage.setItem('n2_storage_owner_v1', 'someone-else');
  assert.equal(await sync.refreshStreakStatus(USER.id), null);
  assert.equal(readStreakStatus(), null);
});

test('"Tôi chưa chắc" survives this device\'s own pull, reaches the account once, and another device reads it', async () => {
  reset();
  const review = recordReviewResult(null, { key: 'k1d1:q0', lessonId: 'k1d1', categoryId: 'kanji', source: 'lesson-book', prompt: 'p', options: ['a', 'b'], correctIndex: 0, correctAnswer: 'a', correct: true, guessed: true, now: new Date('2026-12-30T09:00:00Z') });
  const table = reviewTable({ v51: true });
  server.tables.user_profiles = (_call, json) => json(null);
  const { guessed, ...v111 } = review; // the row as v111 sent it
  await sync.pushReviewRemote(v111, USER.id);
  storage.setItem('n2_reviews_v1', JSON.stringify([review]));
  await sync.pullFromCloud(USER.id);
  assert.equal(JSON.parse(storage.getItem('n2_reviews_v1'))[0].guessed, true, 'kept here');
  assert.equal(table.rows.get('k1d1:q0').fsrs.guessed, true, 'sent to the account');
  const posts = table.posts;
  await sync.pullFromCloud(USER.id);
  assert.equal(table.posts, posts, 'and not again');
  storage.setItem('n2_reviews_v1', '[]');
  await sync.pullFromCloud(USER.id);
  assert.equal(JSON.parse(storage.getItem('n2_reviews_v1'))[0].guessed, true, 'another device');
});
