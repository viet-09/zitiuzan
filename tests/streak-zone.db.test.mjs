// v114 (20270102150000_streak_time_zone) against a real Postgres: the streak counts days in the
// learner's own time zone, and changing the zone never ends it. Skipped without SCHEMA_TEST_PG,
// so `npm test` stays offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/streak-zone.db.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSchemaDb, refused, skip } from './helpers/schema-db.mjs';

const DB = `streak_zone_${process.pid}`;
const L = '00000000-0000-4000-8000-0000000000d1';
const TOKYO = 'Asia/Tokyo';
const VIETNAM = 'Asia/Ho_Chi_Minh';

let ctx;
// Two zones whose calendars are one day apart right now: { name, today }.
let west;
let east;

const run = (sql, params) => ctx.db.query(sql, params);
const one = async (sql, params) => (await run(sql, params)).rows[0];
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** A fresh learner in `zone`; `profile` holds streak columns to start from. */
async function learner(zone, profile = {}) {
  await run(`delete from auth.users where id = '${L}'`);
  await run(`insert into auth.users (id) values ('${L}')`);
  const columns = { streak_time_zone: zone, ...profile };
  const names = Object.keys(columns);
  await run(`update public.user_profiles set ${names.map((name, i) => `${name} = $${i + 1}`).join(', ')} where user_id = '${L}'`, Object.values(columns));
}
const answered = (day, answers = 3) => run(`insert into public.study_day_tally (user_id, day, answers) values ('${L}', $1, $2)`, [day, answers]);
const settle = (day) => run(`select public.settle_user_streak('${L}', $1)`, [day]);
const streak = async () => (await one(`select streak from public.user_profiles where user_id = '${L}'`)).streak;
/** What the learner's own browser gets, kept. Dates come back as text. */
const status = (zone) => ctx.as('authenticated', L, async (q) => {
  const { rows: [row] } = await q(`select streak, freezes, freeze_progress, covered_through::text, today::text, studied_today, goal_met_today, time_zone
    from public.get_streak_status_in_zone($1)`, [zone]);
  return row;
}, { commit: true });

test.before(async () => {
  if (skip) return;
  ctx = await openSchemaDb(DB);
  // It is always tomorrow somewhere, so no test waits for an hour of the day. Of all such pairs,
  // the one whose clocks are furthest from the next midnight: two hours at the least.
  const pair = await one(`with zones as (
      select name, now() at time zone name as clock from pg_timezone_names where name like 'Etc/GMT%')
    select a.name as west, a.clock::date::text as west_today, b.name as east, b.clock::date::text as east_today
      from zones a join zones b on b.clock::date = a.clock::date + 1
      order by greatest(a.clock::time, b.clock::time) limit 1`);
  west = { name: pair.west, today: pair.west_today };
  east = { name: pair.east, today: pair.east_today };
});
test.after(async () => {
  if (skip) return;
  await ctx?.close();
});

for (const [zone, days] of [[VIETNAM, 2], [TOKYO, 1]]) {
  test(`21:00 one evening and 22:30 the next, in Việt Nam: ${days} day(s) with the streak in ${zone}`, { skip }, async () => {
    await learner(zone);
    for (const at of ['2026-11-02 21:00+07', '2026-11-03 22:30+07']) {
      await run(`insert into public.study_sessions (user_id, lesson_id, started_at, last_heartbeat, credited_ms, closed_at)
        values ('${L}', 'k1d1', $1, $1, 600000, now())`, [at]);
    }
    for (const day of ['2026-11-02', '2026-11-03', '2026-11-04']) await settle(day);
    assert.equal(await streak(), days);
  });
}

test('the browser\'s zone is kept, at most once in 7 days; a name Postgres does not know is ignored', { skip }, async () => {
  await learner(TOKYO);
  await ctx.as('authenticated', L, async (q) => {
    const ask = async (zone) => (await q('select * from public.get_streak_status_in_zone($1)', [zone])).rows[0];
    for (const bad of ['Mars/Olympus_Mons', 'X+20', '', null]) assert.equal((await ask(bad)).time_zone, TOKYO);
    const { time_zone: kept, ...rest } = await ask(VIETNAM);
    assert.equal(kept, VIETNAM);
    assert.deepEqual(rest, (await q('select * from public.get_streak_status()')).rows[0], 'the same answer as get_streak_status');
    assert.equal((await ask('Europe/London')).time_zone, VIETNAM, 'a second change waits');
    await refused(q(`update public.user_profiles set streak_time_zone = 'UTC' where user_id = '${L}'`), /permission denied/);
    await refused(q(`select public.streak_zone('${L}')`), /permission denied/);
    await refused(q(`select public.move_streak_zone('${L}', 'UTC')`), /permission denied/);
    await q('set local role postgres');
    await q(`update public.user_profiles set streak_time_zone_at = now() - interval '8 days' where user_id = '${L}'`);
    await q('set local role authenticated');
    assert.equal((await ask('Asia/Bangkok')).time_zone, VIETNAM, 'another name for the same clock is not a change');
    assert.equal((await ask('Europe/London')).time_zone, 'Europe/London');
  });
  await ctx.as('anon', null, (q) => refused(q(`select * from public.get_streak_status_in_zone('UTC')`), /permission denied/));
});

test('a change toward the west keeps the streak, the goal run and what was done since midnight', { skip }, async () => {
  const before = shift(east.today, -1);
  await learner(east.name, { streak: 4, last_study_date: before, streak_goal_run: 4, streak_goal_last_met: before, streak_checked_through: before });
  await answered(east.today);
  await ctx.as('authenticated', L, (q) => q('select * from public.get_streak_status()'), { commit: true });
  assert.equal(await streak(), 5, 'the new day already counted');

  const moved = await status(west.name);
  assert.deepEqual([moved.time_zone, moved.today, moved.streak, moved.studied_today, moved.goal_met_today, moved.freeze_progress],
    [west.name, west.today, 5, true, true, 5]);
  assert.deepEqual((await run(`select day::text, answers from public.study_day_tally where user_id = '${L}'`)).rows, [{ day: west.today, answers: 3 }]);
  // The next day has that date already; the one after it adds to the streak.
  await answered(east.today);
  await settle(east.today);
  assert.equal(await streak(), 5);
  await answered(shift(east.today, 1));
  await settle(shift(east.today, 1));
  assert.equal(await streak(), 6);
});

test('a change toward the east costs neither the streak nor a rest day', { skip }, async () => {
  const yesterday = shift(west.today, -1);
  await learner(west.name, { streak: 3, last_study_date: yesterday, streak_checked_through: yesterday, streak_freezes: 1 });
  const moved = await status(east.name);
  assert.deepEqual([moved.time_zone, moved.today, moved.streak, moved.freezes, moved.studied_today], [east.name, east.today, 3, 1, false]);
  await answered(east.today);
  await settle(east.today);
  assert.equal(await streak(), 4);

  // A streak that had already ended stays ended.
  const old = shift(west.today, -3);
  await learner(west.name, { streak: 3, last_study_date: old, streak_checked_through: old });
  assert.equal((await status(east.name)).streak, 0);
});

test('answers, study time and the leaderboard use the learner\'s day', { skip }, async () => {
  await learner(west.name);
  await ctx.as('authenticated', L, async (q) => {
    await q(`insert into public.learning_reviews (user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, attempts, correct_attempts)
      values ('${L}', 'k1d1:z1', 'k1d1', 'kanji', 'correct', now(), now(), 1, 1)`);
    await q('set local role postgres');
    const { rows: [session] } = await q(`insert into public.study_sessions (user_id, lesson_id, started_at, last_heartbeat)
      values ('${L}', 'k1d1', now() - interval '70 seconds', now() - interval '70 seconds') returning id`);
    await q('set local role authenticated');
    await q('select public.heartbeat_study_session($1)', [session.id]);
    await q('set local role postgres');
    assert.deepEqual((await q(`select day::text, answers from public.study_day_tally where user_id = '${L}'`)).rows, [{ day: west.today, answers: 1 }]);
    assert.equal((await q(`select day::text from public.study_time_guard where user_id = '${L}'`)).rows[0].day, west.today);
  });

  const onBoard = (q) => q(`select streak from public.get_leaderboard(100) where user_id = '${L}'`).then(({ rows }) => rows.map((row) => row.streak));
  const avatars = (q) => q(`select * from public.get_leaderboard_avatar('${L}')`).then(({ rows }) => rows.length);
  for (const [zone, board, avatar] of [[west, [3], 1], [east, [], 0]]) {
    await learner(zone.name, { streak: 3, last_study_date: shift(west.today, -1) });
    await ctx.as('authenticated', L, async (q) => {
      assert.deepEqual(await onBoard(q), board, zone.name);
      assert.equal(await avatars(q), avatar, zone.name);
    });
  }
});

test('a stored zone this Postgres does not know counts as Tokyo: answers, the status and everyone\'s leaderboard go on', { skip }, async () => {
  await learner('Mars/Olympus_Mons', { streak: 2, last_study_date: '2026-11-02' });
  const other = '00000000-0000-4000-8000-0000000000d2';
  await run(`insert into auth.users (id) values ('${other}')`);
  await ctx.as('authenticated', other, (q) => q('select * from public.get_leaderboard(100)'));
  await run(`delete from auth.users where id = '${other}'`);
  await ctx.as('authenticated', L, async (q) => {
    await q(`insert into public.learning_reviews (user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, attempts, correct_attempts)
      values ('${L}', 'k1d1:z2', 'k1d1', 'kanji', 'correct', now(), now(), 1, 1)`);
    await q(`select * from public.get_leaderboard_avatar('${L}')`);
    const { rows: [row] } = await q('select time_zone, studied_today from public.get_streak_status_in_zone(null)');
    assert.deepEqual(row, { time_zone: TOKYO, studied_today: true });
  });
  assert.equal((await status(VIETNAM)).time_zone, VIETNAM, 'a name it knows puts it right');
});

test('the rollback goes back to the Tokyo day and keeps the streak; the migration applies again after it', { skip }, async () => {
  // The zone furthest behind Tokyo: its date is the day before, except from 21:00 to midnight there.
  const { yesterday } = await one(`select ((now() at time zone 'Etc/GMT+12')::date - 1)::text as yesterday`);
  await learner('Etc/GMT+12', { streak: 7, last_study_date: yesterday, streak_checked_through: yesterday, streak_freezes: 1 });
  const rollback = ctx.read('supabase/rollback/20270102_streak_time_zone.sql');
  await run(rollback);
  await run(rollback);
  assert.equal((await one(`select to_regprocedure('public.get_streak_status_in_zone(text)') as fn`)).fn, null);
  await ctx.as('authenticated', L, async (q) => {
    assert.deepEqual((await q('select streak, freezes from public.get_streak_status()')).rows, [{ streak: 7, freezes: 1 }]);
  });
  const migration = ctx.read('supabase/migrations/20270102150000_streak_time_zone.sql');
  await run(migration);
  await run(migration);
  assert.equal((await status(VIETNAM)).time_zone, VIETNAM);
});

test('scripts/verify-schema.mjs tells whether it is applied, and names a zone this Postgres does not know', { skip }, async () => {
  const query = /const streakZoneQuery = `([\s\S]*?)`;/.exec(ctx.read('scripts/verify-schema.mjs'))[1];
  const state = async (db) => (await db.query(`select ${query} as state`)).rows[0].state;
  const applied = { has_zone_status_rpc: true, anon_can_send_zone: false, browser_can_write_zone: [], unknown_zones: 0 };
  await learner(VIETNAM);
  assert.deepEqual(await state(ctx.db), applied);
  await run(`update public.user_profiles set streak_time_zone = 'Mars/Olympus_Mons' where user_id = '${L}'`);
  assert.deepEqual(await state(ctx.db), { ...applied, unknown_zones: 1 });
  await learner(VIETNAM);

  const before = await openSchemaDb(`${DB}_v113`, { through: '20270101120000_feedback_rate_limit.sql' });
  try {
    assert.deepEqual(await state(before.db), { ...applied, has_zone_status_rpc: false });
  } finally {
    await before.close();
  }
});
