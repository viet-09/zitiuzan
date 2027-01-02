// Runs the real schema in a real Postgres and checks the security model from
// the browser roles' side: RLS, grants, the SECURITY DEFINER functions and the
// abuse caps. Needs a scratch Postgres (14+) superuser connection; skipped
// otherwise, so `npm test` stays offline:
//
//   SCHEMA_TEST_PG='postgres://postgres@localhost:5432/postgres' node --test tests/schema-policies.db.test.mjs
//
// It creates (and drops) its own database, with a minimal stand-in for what
// Supabase provides (the anon/authenticated/service_role roles, auth.users,
// auth.uid() read from the request JWT claims, storage.buckets, and Supabase's
// default privileges), applies every migration in order and then schema.sql
// twice, exactly as an operator would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import pg from 'pg';
import { ensureRoles } from './helpers/schema-db.mjs';

const ADMIN_URL = process.env.SCHEMA_TEST_PG;
const skip = ADMIN_URL ? false : 'set SCHEMA_TEST_PG to a scratch Postgres superuser URL';
const DB = `schema_policies_${process.pid}`;
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const STUB = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
create schema auth;
create schema storage;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false);
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

let admin;
let db;

function dbUrl(name) {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

/** Run `fn` inside a transaction as `role`, with `sub` as the JWT subject; always rolled back. */
async function as(role, sub, fn) {
  await db.query('begin');
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [sub ? JSON.stringify({ sub, role }) : '']);
    await db.query(`set local role ${role}`);
    // Each statement in its own savepoint, so one refusal does not abort the rest.
    const q = async (sql, params) => {
      await db.query('savepoint step');
      try {
        const result = await db.query(sql, params);
        await db.query('release savepoint step');
        return result;
      } catch (error) {
        await db.query('rollback to savepoint step');
        throw error;
      }
    };
    return await fn(q);
  } finally {
    await db.query('rollback');
  }
}

async function refused(promise, pattern) {
  await assert.rejects(promise, pattern);
}

test.before(async () => {
  if (skip) return;
  admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  // The other *.db.test.mjs files create the same cluster-wide roles in parallel.
  await ensureRoles(admin);
  await admin.query(`drop database if exists ${DB}`);
  await admin.query(`create database ${DB}`);
  db = new pg.Client({ connectionString: dbUrl(DB) });
  await db.connect();
  await db.query(STUB);
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await db.query(readFileSync(new URL(file, dir), 'utf8'));
  }
  const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  await db.query(schema); // idempotent
  await db.query(`insert into auth.users (id) values ('${A}'), ('${B}')`);
  await db.query(`update public.user_profiles set display_name = 'B', streak = 3 where user_id = '${B}'`);
});

test.after(async () => {
  if (skip) return;
  await db?.end();
  await admin.query(`drop database if exists ${DB}`);
  await admin.end();
});

test('every public table has RLS and every definer function pins search_path and refuses anon', { skip }, async () => {
  const { rows: tables } = await db.query(`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`);
  assert.deepEqual(tables, []);
  const { rows: fns } = await db.query(`
    select p.oid::regprocedure::text as fn, p.proconfig, p.prosecdef,
           has_function_privilege('anon', p.oid, 'execute') as anon_exec
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'`);
  for (const fn of fns) {
    assert.ok((fn.proconfig || []).some((c) => /^search_path=public, pg_temp$/.test(c)), `${fn.fn} pins search_path`);
    if (fn.prosecdef) assert.equal(fn.anon_exec, false, `${fn.fn} is not executable by anon`);
  }
  const service = ['consume_ai_budget(uuid,integer,integer)', 'claim_lesson_review_refresh(text,integer,boolean)'];
  for (const name of service) {
    const { rows: [row] } = await db.query(`select has_function_privilege('authenticated', 'public.${name}', 'execute') as ok`);
    assert.equal(row.ok, false, `${name} is service-role only`);
  }
  const { rows: buckets } = await db.query(`select id from storage.buckets where public`);
  assert.deepEqual(buckets, [], 'no public storage bucket');
});

test('anon reads the curriculum and nothing private', { skip }, async () => {
  await as('anon', null, async (q) => {
    const { rows } = await q('select count(*)::int as n from public.curriculum_lessons');
    assert.ok(rows[0].n > 200);
    for (const table of ['user_profiles', 'learning_progress', 'learning_reviews', 'exam_attempts', 'lesson_review_quiz', 'ai_call_ledger']) {
      await refused(q(`select 1 from public.${table} limit 1`), /permission denied/);
    }
    await refused(q('select * from public.get_leaderboard(10)'), /permission denied/);
  });
});

test('a learner sees and edits only their own profile, and never its counters', { skip }, async () => {
  await as('authenticated', A, async (q) => {
    const { rows } = await q('select user_id from public.user_profiles');
    assert.deepEqual(rows.map((r) => r.user_id), [A]);
    await refused(q('update public.user_profiles set streak = 999'), /permission denied/);
    await refused(q('update public.user_profiles set total_study_ms = 1e12'), /permission denied/);
    await refused(q(`update public.user_profiles set user_id = '${B}'`), /permission denied/);
    await refused(q(`insert into public.user_profiles (user_id, streak) values ('${A}', 999)`), /permission denied/);
    await refused(q('delete from public.user_profiles'), /permission denied/);
    const other = await q(`update public.user_profiles set display_name = 'pwned' where user_id = '${B}'`);
    assert.equal(other.rowCount, 0);
    const own = await q(`update public.user_profiles set display_name = 'Ánh' where user_id = '${A}'`);
    assert.equal(own.rowCount, 1);
    await refused(q('truncate public.user_profiles'), /permission denied/);
  });
});

test('profile content the leaderboard shows is constrained', { skip }, async () => {
  const bad = [
    ["avatar_type = 'upload', avatar_data = 'data:image/svg+xml;base64,PHN2Zz4='", /avatar_data_format/],
    [`avatar_type = 'upload', avatar_data = 'data:image/png;base64,AAA" onerror="alert(1)'`, /avatar_data_format/],
    [`avatar_type = 'preset', avatar_data = 'javascript:alert(1)'`, /avatar_data_format/],
    [`display_name = E'a\\u0007b'`, /display_name_plain/],
    [`display_name = repeat('x', 41)`, /display_name_len/],
    [`tutor_memory = repeat('x', 16001)`, /tutor_memory_len/],
  ];
  for (const [set, pattern] of bad) {
    await as('authenticated', A, (q) => refused(q(`update public.user_profiles set ${set} where user_id = '${A}'`), pattern));
  }
  await as('authenticated', A, async (q) => {
    const ok = await q(`update public.user_profiles set avatar_type = 'upload', avatar_data = 'data:image/webp;base64,UklGRg==' where user_id = '${A}'`);
    assert.equal(ok.rowCount, 1);
  });
});

test('progress and attempts are written only by the server paths', { skip }, async () => {
  await as('authenticated', A, async (q) => {
    await refused(q(`insert into public.learning_progress (user_id, lesson_id, category_id) values ('${A}', 'k1d1', 'kanji')`), /permission denied/);
    await refused(q(`insert into public.exam_attempts (user_id, jlpt_level, source_file, score, detailed_review) values ('${A}', 'N2', 'x', '{}', '[]')`), /permission denied/);
    await refused(q('select * from public.exam_content'), /permission denied/);
    await refused(q(`insert into public.ai_call_ledger (user_id, day, call_count) values ('${A}', current_date, 0)`), /permission denied/);
    await refused(q(`select public.consume_ai_budget('${A}', 1000, 1000)`), /permission denied/);
    await refused(q(`insert into public.lesson_review_quiz (lesson_id, questions) values ('k1d1', '[]')`), /permission denied/);
    const { rows: [done] } = await q(`select * from public.set_lesson_completion('k1d1', 'kanji', true)`);
    assert.equal(done.done, true);
    await refused(q(`select * from public.set_lesson_completion('nope', 'kanji', true)`), /curriculum/);
    await refused(q(`select * from public.touch_user_streak('${B}')`), /must equal/);
  });
  await as('authenticated', null, (q) => refused(q(`select * from public.touch_user_streak('${B}')`), /must equal/));
  await as('service_role', null, async (q) => {
    const { rows: [row] } = await q(`select public.consume_ai_budget('${A}', 5, 5) as n`);
    assert.equal(row.n, 1);
  });
});

test('reviews are owner-scoped', { skip }, async () => {
  const row = (user, key) => `('${user}', '${key}', 'k1d1', 'kanji', 'correct', now(), now())`;
  const cols = '(user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at)';
  await as('authenticated', A, async (q) => {
    await q(`insert into public.learning_reviews ${cols} values ${row(A, 'k1d1:q0')}`);
    await refused(q(`insert into public.learning_reviews ${cols} values ${row(B, 'k1d1:q0')}`), /row-level security/);
    const moved = await q(`update public.learning_reviews set user_id = '${B}'`).catch((error) => error);
    assert.match(String(moved.message || ''), /row-level security/);
  });
});

test('a batched review upsert keeps the newest answer of every row', { skip }, async () => {
  // js/sync.js sends reviews 200 to a request: one INSERT … ON CONFLICT with many rows.
  const cols = '(user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, attempts)';
  const upsert = `insert into public.learning_reviews ${cols} values
      ('${A}', 'k1d1:batch-old', 'k1d1', 'kanji', 'wrong', now() - interval '2 days', now(), 1),
      ('${A}', 'k1d1:batch-new', 'k1d1', 'kanji', 'correct', now(), now(), 5)
    on conflict (user_id, review_key) do update set last_result = excluded.last_result,
      last_reviewed_at = excluded.last_reviewed_at, attempts = excluded.attempts`;
  await as('authenticated', A, async (q) => {
    await q(`insert into public.learning_reviews ${cols} values
      ('${A}', 'k1d1:batch-old', 'k1d1', 'kanji', 'correct', now() - interval '1 day', now(), 4),
      ('${A}', 'k1d1:batch-new', 'k1d1', 'kanji', 'wrong', now() - interval '1 day', now(), 4)`);
    await q(upsert);
    const { rows } = await q(`select review_key, last_result, attempts from public.learning_reviews
      where user_id = '${A}' and review_key like 'k1d1:batch-%' order by review_key`);
    assert.deepEqual(rows, [
      { review_key: 'k1d1:batch-new', last_result: 'correct', attempts: 5 },
      { review_key: 'k1d1:batch-old', last_result: 'correct', attempts: 4 },
    ], 'the stale row of the batch did not overwrite the newer stored answer');
    await q(`delete from public.learning_reviews where user_id = '${A}' and review_key like 'k1d1:batch-%'`);
  });
});

test('the leaderboard projection exposes only its documented columns', { skip }, async () => {
  await as('authenticated', A, async (q) => {
    const { fields } = await q('select * from public.get_leaderboard(5)');
    assert.deepEqual(fields.map((f) => f.name).sort(), [
      'avatar_data', 'avatar_type', 'completed_count', 'completion_percent', 'display_name', 'has_avatar_photo',
      'rank', 'streak', 'today_study_ms', 'total_study_ms', 'user_id',
    ]);
  });
});

test('row caps stop a script from filling a table', { skip }, async () => {
  const cards = (from, to) => `insert into public.learning_reviews (user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at)
    select '${A}', 'cap:' || n, 'k1d1', 'kanji', 'wrong', now(), now() from generate_series(${from}, ${to}) n
    on conflict (user_id, review_key) do update set due_at = excluded.due_at`;
  await db.query('alter table public.learning_reviews disable trigger user');
  await db.query(cards(1, 19999));
  await db.query('alter table public.learning_reviews enable trigger user');
  await db.query(`insert into public.study_sessions (user_id, lesson_id, closed_at) select '${A}', 'k1d1', now() from generate_series(1, 300)`);
  try {
    await as('authenticated', A, async (q) => {
      await q(cards(20000, 20000));
      await refused(q(cards(20001, 20001)), /row_limit_reached/);
      await q(cards(1, 1)); // a card the learner already has is never refused
    });
    await as('authenticated', A, (q) => refused(q(`select public.start_study_session('k1d1')`), /study_session_rate_limited/));
    await as('authenticated', B, async (q) => {
      const { rows: [row] } = await q(`select public.start_study_session('k1d1') as id`);
      assert.ok(row.id, 'another learner is unaffected');
    });
  } finally {
    await db.query(`delete from public.learning_reviews where user_id = '${A}' and review_key like 'cap:%'`);
    await db.query(`delete from public.study_sessions where user_id = '${A}'`);
  }
});

// --- v51: FSRS columns and the server-settled streak with rest days ---------------

const C = '00000000-0000-4000-8000-00000000000c';
const D0 = '2026-11-01'; // a fixed Tokyo day; settle_user_streak takes "today" as an argument
const day = (offset) => {
  const date = new Date(`${D0}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

/** Fresh learner C with an optional goal; evidence is written as the server would. */
async function resetLearner(goal = null) {
  await db.query(`delete from auth.users where id = '${C}'`);
  await db.query(`insert into auth.users (id) values ('${C}')`);
  if (goal) await db.query(`update public.user_profiles set daily_goal_unit = $1, daily_goal_value = $2 where user_id = '${C}'`, goal);
}
const answer = (offset, answers = 5) => db.query(`insert into public.study_day_tally (user_id, day, answers) values ('${C}', $1, $2)
  on conflict (user_id, day) do update set answers = excluded.answers`, [day(offset), answers]);
const minutes = (offset, ms) => db.query(`insert into public.study_sessions (user_id, lesson_id, started_at, last_heartbeat, credited_ms, closed_at)
  values ('${C}', 'k1d1', ($1::date + time '12:00') at time zone 'Asia/Tokyo', ($1::date + time '12:30') at time zone 'Asia/Tokyo', $2, now())`, [day(offset), ms]);
const settle = (offset) => db.query(`select public.settle_user_streak('${C}', $1)`, [day(offset)]);
async function state() {
  const { rows: [row] } = await db.query(`select streak, last_study_date::text as last, streak_freezes as freezes, streak_goal_run as run,
      streak_frozen_through::text as frozen, streak_freeze_used_on::text as used from public.user_profiles where user_id = '${C}'`);
  return row;
}

test('learning_reviews accepts FSRS intervals and a small card, and old-style rows unchanged', { skip }, async () => {
  const cols = '(user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, interval_days, fsrs)';
  await as('authenticated', A, async (q) => {
    await q(`insert into public.learning_reviews ${cols} values ('${A}', 'k1d1:fsrs', 'k1d1', 'kanji', 'correct', now(), now() + interval '120 days', 120,
      '{"s":120.5,"d":4.2,"reps":5,"lapses":0,"run":5,"state":"review","at":"2026-12-19T00:00:00.000Z"}')`);
    await refused(q(`insert into public.learning_reviews ${cols} values ('${A}', 'k1d1:far', 'k1d1', 'kanji', 'correct', now(), now(), 4000, null)`), /interval_days_check/);
    await refused(q(`insert into public.learning_reviews ${cols} values ('${A}', 'k1d1:arr', 'k1d1', 'kanji', 'correct', now(), now(), 1, '[1,2]')`), /fsrs_shape/);
    await refused(q(`insert into public.learning_reviews ${cols} values ('${A}', 'k1d1:big', 'k1d1', 'kanji', 'correct', now(), now(), 1,
      jsonb_build_object('pad', repeat('x', 600)))`), /fsrs_shape/);
    // A client from before v51 sends only the old columns.
    await q(`insert into public.learning_reviews (user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, interval_days)
      values ('${A}', 'k1d1:old', 'k1d1', 'kanji', 'correct', now(), now(), 60)`);
    const { rows } = await q(`select review_key, interval_days, fsrs is not null as has_card from public.learning_reviews
      where user_id = '${A}' and review_key in ('k1d1:fsrs', 'k1d1:old') order by review_key`);
    assert.deepEqual(rows, [{ review_key: 'k1d1:fsrs', interval_days: 120, has_card: true }, { review_key: 'k1d1:old', interval_days: 60, has_card: false }]);
  });
});

test('answers are tallied per Tokyo day from the attempts the server stores; browsers cannot touch the tally', { skip }, async () => {
  await resetLearner();
  const cols = '(user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, attempts, correct_attempts)';
  await as('authenticated', C, async (q) => {
    await q(`insert into public.learning_reviews ${cols} values ('${C}', 'k1d1:t1', 'k1d1', 'kanji', 'correct', now(), now(), 1, 1)`);
    await q(`update public.learning_reviews set attempts = 4, correct_attempts = 4, last_reviewed_at = now() where user_id = '${C}' and review_key = 'k1d1:t1'`);
    // A first sync of an old record counts nothing; a stale update counts nothing.
    await q(`insert into public.learning_reviews ${cols} values ('${C}', 'k1d1:t2', 'k1d1', 'kanji', 'correct', now() - interval '20 days', now(), 9, 9)`);
    await q(`update public.learning_reviews set attempts = 50, correct_attempts = 50, last_reviewed_at = now() - interval '30 days' where user_id = '${C}' and review_key = 'k1d1:t1'`);
    // A burst is capped at 20 per write.
    await q(`update public.learning_reviews set attempts = 500, correct_attempts = 500, last_reviewed_at = now() where user_id = '${C}' and review_key = 'k1d1:t1'`);
    await refused(q('select * from public.study_day_tally'), /permission denied/);
    await refused(q(`insert into public.study_day_tally (user_id, day, answers) values ('${C}', current_date, 999)`), /permission denied/);
    await q(`set local role postgres`);
    const { rows: [tally] } = await q(`select coalesce(sum(answers), 0)::int as n from public.study_day_tally where user_id = '${C}'`);
    assert.equal(tally.n, 1 + 3 + 20);
  });
});

test('the streak counts lessons, a minute of study or an answer, from server rows only', { skip }, async () => {
  await resetLearner();
  await answer(0, 1);
  await settle(0);
  assert.deepEqual(await state(), { streak: 1, last: day(0), freezes: 0, run: 1, frozen: null, used: null });
  // 59 seconds of study is not a study day; a minute is.
  await minutes(1, 59_000);
  await settle(1);
  assert.equal((await state()).streak, 1, 'today is not finished, so the streak still stands');
  await settle(2);
  assert.equal((await state()).streak, 0, 'day 1 is over without study and no rest day is held');
  await minutes(3, 60_000);
  await settle(3);
  assert.equal((await state()).streak, 1);
  await db.query(`insert into public.learning_progress (user_id, lesson_id, category_id, completed_at)
    values ('${C}', 'k1d1', 'kanji', ($1::date + time '23:30') at time zone 'Asia/Tokyo')`, [day(4)]);
  await settle(4);
  await settle(4); // idempotent
  assert.equal((await state()).streak, 2);
});

test('meeting the goal 7 days in a row earns a rest day, at most 2 are held, and a missed day uses one', { skip }, async () => {
  await resetLearner(['items', 10]);
  for (let offset = 0; offset < 21; offset += 1) {
    await answer(offset, 12);
    await settle(offset);
  }
  let row = await state();
  assert.equal(row.streak, 21);
  assert.equal(row.freezes, 2, 'three runs of 7 earn three, capped at 2');
  // Day 21 missed; day 22 settles it with a rest day and the streak stands.
  await settle(22);
  row = await state();
  assert.deepEqual([row.streak, row.freezes, row.frozen, row.used], [21, 1, day(21), day(21)]);
  // Studying on day 22 continues it (rest days do not add to the count).
  await answer(22, 12);
  await settle(22);
  row = await state();
  assert.deepEqual([row.streak, row.last, row.run], [22, day(22), 1], 'the goal run starts again after a missed day');
  // Two missed days, one rest day left: the second ends the streak.
  await settle(25);
  row = await state();
  assert.deepEqual([row.streak, row.freezes], [0, 0]);
});

test('two rest days cover two missed days in a row; a study day below the goal keeps the streak but not the run', { skip }, async () => {
  await resetLearner(['minutes', 20]);
  for (let offset = 0; offset < 14; offset += 1) {
    await minutes(offset, 25 * 60_000);
    await settle(offset);
  }
  assert.equal((await state()).freezes, 2);
  await settle(16); // days 14 and 15 missed
  let row = await state();
  assert.deepEqual([row.streak, row.freezes, row.frozen], [14, 0, day(15)]);
  await minutes(16, 5 * 60_000); // studied, but under the 20-minute goal
  await settle(16);
  row = await state();
  assert.deepEqual([row.streak, row.run], [15, 0]);
});

test('a long break ends the streak without walking every day', { skip }, async () => {
  await resetLearner();
  await answer(0, 1);
  await settle(0);
  await db.query(`update public.user_profiles set streak_freezes = 2 where user_id = '${C}'`);
  await settle(40);
  const row = await state();
  assert.deepEqual([row.streak, row.freezes], [0, 2], 'rest days are not spent on a gap they cannot cover');
});

test('browsers read the streak through the RPCs and cannot write it', { skip }, async () => {
  await resetLearner();
  await as('authenticated', C, async (q) => {
    await refused(q(`update public.user_profiles set streak_freezes = 2 where user_id = '${C}'`), /permission denied/);
    await refused(q(`update public.user_profiles set streak_goal_run = 6 where user_id = '${C}'`), /permission denied/);
    await refused(q(`select public.settle_user_streak('${C}', current_date)`), /permission denied/);
    await refused(q(`select * from public.streak_day_evidence('${C}', current_date)`), /permission denied/);
    await refused(q(`update public.user_profiles set daily_goal_unit = 'hours', daily_goal_value = 2 where user_id = '${C}'`), /user_profiles_daily_goal/);
    const goal = await q(`update public.user_profiles set daily_goal_unit = 'minutes', daily_goal_value = 20 where user_id = '${C}'`);
    assert.equal(goal.rowCount, 1);
    const { rows: [status] } = await q('select * from public.get_streak_status()');
    assert.deepEqual(Object.keys(status).sort(), ['covered_through', 'daily_goal_unit', 'daily_goal_value', 'freeze_progress', 'freeze_used_on',
      'freezes', 'goal_met_today', 'last_study_date', 'streak', 'studied_today', 'today'].sort());
    assert.equal(status.streak, 0);
    assert.equal(status.daily_goal_value, 20);
    const { rows: [touched] } = await q(`select * from public.touch_user_streak('${C}')`);
    assert.equal(touched.streak, 0, 'no study today: nothing to count');
    await refused(q(`select * from public.touch_user_streak('${A}')`), /must equal/);
  });
  await as('anon', null, (q) => refused(q('select * from public.get_streak_status()'), /permission denied/));
  // Finishing a lesson through the RPC still starts the streak today.
  await as('authenticated', C, async (q) => {
    const { rows: [done] } = await q(`select * from public.set_lesson_completion('k1d2', 'kanji', true)`);
    assert.equal(done.streak, 1);
    const { rows: [status] } = await q('select * from public.get_streak_status()');
    assert.equal(status.studied_today, true);
  });
});

test('the v51 migration runs again cleanly, and its rollback restores the previous schema', { skip }, async () => {
  const migration = readFileSync(new URL('../supabase/migrations/20261219120000_fsrs_streak.sql', import.meta.url), 'utf8');
  const rollback = readFileSync(new URL('../supabase/rollback/20261219_fsrs_streak.sql', import.meta.url), 'utf8');
  await db.query(migration);
  await db.query('begin');
  try {
    await db.query(readFileSync(new URL('../supabase/rollback/20270102_streak_time_zone.sql', import.meta.url), 'utf8'));
    await db.query(`insert into public.learning_reviews (user_id, review_key, lesson_id, category_id, last_result, last_reviewed_at, due_at, interval_days)
      values ('${A}', 'k1d1:long', 'k1d1', 'kanji', 'correct', now(), now() + interval '200 days', 200)`);
    await db.query(rollback);
    const { rows: columns } = await db.query(`select column_name from information_schema.columns
      where table_schema = 'public' and ((table_name = 'learning_reviews' and column_name = 'fsrs') or (table_name = 'user_profiles' and column_name like 'streak_%'))`);
    assert.deepEqual(columns, []);
    const { rows: [long] } = await db.query(`select interval_days, due_at > now() + interval '150 days' as kept_due from public.learning_reviews where review_key = 'k1d1:long'`);
    assert.deepEqual(long, { interval_days: 60, kept_due: true });
    assert.equal((await db.query(`select to_regprocedure('public.get_streak_status()') as fn`)).rows[0].fn, null);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: A, role: 'authenticated' })]);
    await db.query('set local role authenticated');
    const { rows: [touched] } = await db.query(`select * from public.touch_user_streak('${A}')`);
    assert.ok(Number.isInteger(touched.streak), 'the previous touch_user_streak works');
  } finally {
    await db.query('rollback');
  }
});

test('scripts/verify-schema.mjs finds the v51 schema complete and the streak columns closed to browsers', { skip }, async () => {
  const script = readFileSync(new URL('../scripts/verify-schema.mjs', import.meta.url), 'utf8');
  const query = /const fsrsStreakQuery = `([\s\S]*?)`;/.exec(script)[1];
  const { rows: [{ state }] } = await db.query(`select ${query} as state`);
  assert.deepEqual(state, {
    has_fsrs_column: true, interval_cap_lifted: true, has_streak_status_rpc: true, has_answer_tally: true,
    browser_can_write_streak_columns: [], browser_can_settle: false,
  });
});
