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
  await db.query('alter table public.tutor_messages disable trigger tutor_messages_row_limit');
  await db.query(`insert into public.tutor_messages (user_id, role, text) select '${A}', 'user', 'x' from generate_series(1, 4999)`);
  await db.query('alter table public.tutor_messages enable trigger tutor_messages_row_limit');
  await db.query(`insert into public.study_sessions (user_id, lesson_id, closed_at) select '${A}', 'k1d1', now() from generate_series(1, 300)`);
  try {
    await as('authenticated', A, async (q) => {
      await q(`insert into public.tutor_messages (user_id, role, text) values ('${A}', 'user', 'ok')`);
      await refused(q(`insert into public.tutor_messages (user_id, role, text) values ('${A}', 'user', 'one too many')`), /row_limit_reached/);
    });
    await as('authenticated', A, (q) => refused(q(`select public.start_study_session('k1d1')`), /study_session_rate_limited/));
    await as('authenticated', B, async (q) => {
      const { rows: [row] } = await q(`select public.start_study_session('k1d1') as id`);
      assert.ok(row.id, 'another learner is unaffected');
    });
  } finally {
    await db.query(`delete from public.tutor_messages where user_id = '${A}'`);
    await db.query(`delete from public.study_sessions where user_id = '${A}'`);
  }
});
