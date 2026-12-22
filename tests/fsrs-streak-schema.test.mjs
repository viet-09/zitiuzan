// Static checks of 20261219120000_fsrs_streak.sql, its mirror in supabase/schema.sql
// and its rollback. The behaviour itself runs against a real Postgres in
// tests/schema-policies.db.test.mjs (needs SCHEMA_TEST_PG).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261219120000_fsrs_streak.sql';
const migration = read(MIGRATION);
const schema = read('supabase/schema.sql');
const rollback = read('supabase/rollback/20261219_fsrs_streak.sql');
const both = [['migration', migration], ['schema.sql', schema]];

function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  return sql.slice(start, sql.indexOf('$$;', sql.indexOf('$$', start) + 2));
}

test('only the v52 study state, v53 activity, v57 exam scoring, v58 AI tutor, v60 exam sittings and v77 exam cards migrations come after it', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort();
  assert.deepEqual(files.slice(files.indexOf(path.basename(MIGRATION))), [path.basename(MIGRATION), '20261219150000_study_state.sql', '20261219180000_activity_sync.sql', '20261220090000_exam_scoring.sql', '20261220120000_ai_tutor.sql', '20261221090000_exam_sittings.sql', '20261222090000_exam_cards.sql', '20261222120000_drop_unused_tables.sql', '20261222150000_feedback.sql']);
});

test('every statement of the migration is mirrored in schema.sql', () => {
  const statements = migration.split('\n').filter((line) => /^(alter|create|revoke|grant|drop) /.test(line));
  assert.ok(statements.length >= 30);
  for (const line of statements) assert.ok(schema.includes(line), `schema.sql lacks: ${line}`);
  // Function bodies are identical.
  for (const name of ['guard_profile_server_columns', 'streak_day_evidence', 'settle_user_streak', 'touch_user_streak', 'get_streak_status']) {
    assert.equal(fnBody(schema, name), fnBody(migration, name), `${name} differs`);
  }
  // tally_review_answers as v77 rewrote it: tests/exam-cards-schema.test.mjs.
});

test('it is re-runnable', () => {
  for (const line of migration.split('\n')) {
    if (/^alter table .* add column /.test(line)) assert.match(line, /add column if not exists/);
    if (/^create table /.test(line)) assert.match(line, /create table if not exists/);
    if (/^create (or replace )?function /.test(line)) assert.match(line, /create or replace function/);
  }
  const addedConstraints = [...migration.matchAll(/add constraint (\w+)/g)].map((match) => match[1]);
  for (const name of addedConstraints) assert.match(migration, new RegExp(`drop constraint if exists ${name};`), name);
  for (const trigger of [...migration.matchAll(/create trigger (\w+)/g)].map((match) => match[1])) {
    assert.match(migration, new RegExp(`drop trigger if exists ${trigger} on`), trigger);
  }
});

test('intervals beyond 60 days are allowed, and the card is a small JSON object', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /add constraint learning_reviews_interval_days_check\s+check \(interval_days between 0 and 3650\);/, name);
    assert.match(sql, /add column if not exists fsrs jsonb;/, name);
    assert.match(sql, /jsonb_typeof\(fsrs\) = 'object' and pg_column_size\(fsrs\) <= 512/, name);
  }
  assert.doesNotMatch(schema, /interval_days between 0 and 60\)/, 'the fresh table no longer caps at 60');
});

test('the streak is the server\'s: browsers may set only their goal', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /grant update \(daily_goal_unit, daily_goal_value\) on public\.user_profiles to authenticated;/, name);
    const guard = fnBody(sql, 'guard_profile_server_columns');
    assert.doesNotMatch(guard, /security definer/, `${name}: the guard runs as the invoker`);
    for (const column of ['streak_freezes', 'streak_goal_run', 'streak_goal_last_met', 'streak_frozen_through', 'streak_freeze_used_on', 'streak_checked_through']) {
      assert.match(guard, new RegExp(`new\\.${column} := old\\.${column};`), `${name}: update keeps ${column}`);
      assert.match(sql, new RegExp(`add column if not exists ${column} `), `${name}: adds ${column}`);
    }
    assert.match(sql, /check \(streak_freezes between 0 and 2 and streak_goal_run between 0 and 6\)/, name);
    // Internal functions are closed to every browser role; the RPCs to anon.
    for (const fn of ['tally_review_answers()', 'streak_day_evidence(uuid, date)', 'settle_user_streak(uuid, date)']) {
      assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), `${name}: ${fn}`);
    }
    assert.ok(sql.includes('revoke all on function public.get_streak_status() from public, anon;'), name);
    assert.ok(sql.includes('grant execute on function public.get_streak_status() to authenticated;'), name);
    assert.ok(sql.includes('revoke all on public.study_day_tally from anon, authenticated;'), name);
    assert.ok(sql.includes('alter table public.study_day_tally enable row level security;'), name);
  }
});

test('rest days: earned by 7 goal days in a row, at most 2, spent only on a finished missed day', () => {
  const body = fnBody(migration, 'settle_user_streak');
  assert.match(body, /if v_run >= 7 then\s+v_freezes := least\(2, v_freezes \+ 1\);/);
  assert.match(body, /if v_day < p_today and not v_ev\.studied then\s+if v_covered = v_day - 1 and v_streak > 0 and v_freezes > 0 then/);
  assert.match(body, /for update;/, 'concurrent calls are serialised on the profile row');
  const evidence = fnBody(migration, 'streak_day_evidence');
  assert.match(evidence, /v_studied := v_lessons > 0 or v_ms >= 60000 or v_answers > 0;/);
  assert.match(evidence, /'Asia\/Tokyo'/);
  assert.match(fnBody(migration, 'tally_review_answers'), /least\(20, greatest\(0, new\.attempts - old\.attempts\)\)/);
});

test('touch_user_streak keeps its name, arguments, result and caller check', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /create or replace function public\.touch_user_streak\(p_user_id uuid\)\nreturns table\(streak int, last_date date\)/, name);
    assert.match(sql, /if v_caller is null or v_target is distinct from v_caller then/, name);
  }
});

test('the rollback undoes every object and restores the 60-day check after clamping', () => {
  for (const object of ['get_streak_status()', 'settle_user_streak(uuid, date)', 'streak_day_evidence(uuid, date)', 'tally_review_answers()']) {
    assert.ok(rollback.includes(`drop function if exists public.${object};`), object);
  }
  assert.match(rollback, /drop table if exists public\.study_day_tally;/);
  assert.match(rollback, /drop column if exists fsrs;/);
  for (const column of ['daily_goal_unit', 'daily_goal_value', 'streak_freezes', 'streak_goal_run', 'streak_goal_last_met', 'streak_frozen_through', 'streak_freeze_used_on', 'streak_checked_through']) {
    assert.ok(rollback.includes(`drop column if exists ${column};`), column);
  }
  assert.ok(rollback.indexOf('set interval_days = 60 where interval_days > 60') < rollback.indexOf('check (interval_days between 0 and 60)'));
  // The previous touch_user_streak and guard come back before the columns go.
  assert.ok(rollback.indexOf('create or replace function public.guard_profile_server_columns()') < rollback.indexOf('drop column if exists streak_freezes'));
  assert.match(rollback, /if v_cur_last = v_today then/);
});

test('scripts/verify-schema.mjs checks the v51 objects', () => {
  const script = read('scripts/verify-schema.mjs');
  for (const key of ['has_fsrs_column', 'interval_cap_lifted', 'has_streak_status_rpc', 'has_answer_tally', 'browser_can_write_streak_columns', 'browser_can_settle']) {
    assert.ok(script.includes(`'${key}'`), key);
  }
  assert.match(script, /reportFsrsStreak\(/);
});
