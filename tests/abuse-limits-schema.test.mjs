import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const MIGRATION = 'supabase/migrations/20261218090000_abuse_limits.sql';
const schema = read('supabase/schema.sql');
const migration = read(MIGRATION);
// Both must carry every limit: the deploy applies schema.sql, the migration is the record.
const both = [['schema.sql', schema], [MIGRATION, migration]];

/** The body of one SQL function, from its create line to its closing $$. */
function fnBody(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} must be defined`);
  const open = sql.indexOf('$$', start);
  return sql.slice(start, sql.indexOf('$$;', open + 2));
}

test('the abuse-limit migration is applied before the later hardening only', () => {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).sort();
  const later = files.slice(files.indexOf(path.basename(MIGRATION)) + 1);
  assert.ok(files.includes(path.basename(MIGRATION)));
  // Later migrations may only tighten what this one set up (see
  // tests/security-hardening-schema.test.mjs, tests/fsrs-streak-schema.test.mjs and
  // tests/study-state-schema.test.mjs, tests/activity-sync-schema.test.mjs, tests/exam-scoring-schema.test.mjs),
  // never undo it.
  assert.deepEqual(later, ['20261219090000_security_hardening.sql', '20261219120000_fsrs_streak.sql', '20261219150000_study_state.sql', '20261219180000_activity_sync.sql', '20261220090000_exam_scoring.sql', '20261220120000_ai_tutor.sql', '20261221090000_exam_sittings.sql', '20261222090000_exam_cards.sql', '20261222120000_drop_unused_tables.sql', '20261222150000_feedback.sql']);
});

test('a global daily AI budget is spent atomically with the per-learner one, service role only', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /create table if not exists public\.ai_global_ledger/, name);
    const body = fnBody(sql, 'consume_ai_budget');
    assert.match(body, /where public\.ai_call_ledger\.call_count < p_user_max/, `${name}: per-learner ceiling in the statement`);
    assert.match(body, /where public\.ai_global_ledger\.call_count < p_global_max/, `${name}: shared ceiling in the statement`);
    assert.match(body, /return -2;/, `${name}: a refusal by the shared cap is distinguishable`);
    assert.match(body, /call_count - 1/, `${name}: a shared refusal hands the learner's slot back`);
    assert.match(sql, /revoke all on function public\.consume_ai_budget\(uuid, integer, integer\) from public, anon, authenticated;/, name);
    assert.match(sql, /grant execute on function public\.consume_ai_budget\(uuid, integer, integer\) to service_role;/, name);
    assert.match(sql, /revoke all on public\.ai_global_ledger from anon, authenticated;/, name);
  }
});

test('graded exam attempts are capped per learner in the database', () => {
  for (const [name, sql] of both) {
    const body = fnBody(sql, 'limit_exam_attempts');
    assert.match(body, /pg_advisory_xact_lock/, `${name}: concurrent submits are serialised`);
    assert.match(body, /interval '24 hours'/, name);
    assert.match(body, /v_recent >= 20/, name);
    assert.match(body, /raise exception 'exam_attempt_rate_limited'/, name);
    assert.match(sql, /create trigger exam_attempts_rate_limit\s+before insert on public\.exam_attempts/, name);
  }
});

test('a shared review set can only be replaced after a per-lesson cooldown stored in the database', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /create table if not exists public\.lesson_review_refresh/, name);
    const body = fnBody(sql, 'claim_lesson_review_refresh');
    assert.match(body, /greatest\(coalesce\(p_cooldown_seconds, 0\), 60\)/, `${name}: never shorter than a minute`);
    assert.match(body, /lesson_review_quiz[\s\S]*created_at > now\(\) - v_window/, `${name}: a fresh set is not replaced`);
    assert.match(body, /on conflict \(lesson_id\)[\s\S]*where public\.lesson_review_refresh\.claimed_at <= now\(\) - v_window/, `${name}: atomic claim`);
    assert.match(sql, /grant execute on function public\.claim_lesson_review_refresh\(text, integer, boolean\) to service_role;/, name);
    assert.match(sql, /revoke all on function public\.claim_lesson_review_refresh\(text, integer, boolean\) from public, anon, authenticated;/, name);
  }
});

test('study-time heartbeats credit once per 50 s, never double-bill, and stop at 12 h a day', () => {
  for (const [name, sql] of both) {
    // Signature unchanged so the deployed client keeps calling it.
    assert.match(sql, /create or replace function public\.heartbeat_study_session\(p_session_id uuid, p_close boolean default false\)\nreturns bigint/, name);
    const body = fnBody(sql, 'heartbeat_study_session');
    assert.match(body, /c_min_gap\s+constant interval := interval '50 seconds'/, name);
    assert.match(body, /c_daily_cap\s+constant bigint := 12 \* 60 \* 60 \* 1000/, name);
    assert.match(body, /if not p_close and v_credit is not null and v_now - v_credit < c_min_gap then\s+return 0;/, `${name}: early beats are no-ops`);
    assert.match(body, /v_from := greatest\(v_last, coalesce\(v_credit, v_last\)\)/, `${name}: measured from the learner's last credit`);
    assert.match(body, /least\(v_delta, greatest\(0, c_daily_cap - v_day_ms\)\)/, name);
    assert.match(body, /for update/, name);
    assert.match(sql, /revoke all on public\.study_time_guard from anon, authenticated;/, name);
  }
  // The old flat 60 s-per-call credit is gone from the canonical schema.
  assert.doesNotMatch(schema, /least\(60000, floor/);
});

test('lesson completions are capped per Tokyo day without changing the RPC signature', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /create or replace function public\.set_lesson_completion\(\n  p_lesson_id text,\n  p_category_id text,\n  p_done boolean\n\)\nreturns table\(done boolean, streak integer, last_date date\)/, name);
    const body = fnBody(sql, 'set_lesson_completion');
    assert.match(body, /v_today_count >= 40/, name);
    assert.match(body, /raise exception 'lesson_completion_daily_limit'/, name);
    assert.match(body, /date_trunc\('day', now\(\) at time zone 'Asia\/Tokyo'\) at time zone 'Asia\/Tokyo'/, name);
    // Re-completing a lesson that is already done never counts against the cap.
    assert.match(body, /if not exists \(\s+select 1 from public\.learning_progress\s+where user_id = v_user and lesson_id = p_lesson_id/, name);
  }
});

test('a direct touch_user_streak call needs real study that day', () => {
  // This migration's version: one bump per day, and only with a lesson or a minute of study.
  {
    const body = fnBody(migration, 'touch_user_streak');
    assert.match(migration, /create or replace function public\.touch_user_streak\(p_user_id uuid\)\nreturns table\(streak int, last_date date\)/);
    assert.match(body, /if v_cur_last = v_today then\s+return query select v_cur_streak, v_cur_last;/, 'one bump per day');
    assert.match(body, /learning_progress[\s\S]*completed_at >= v_day_start/);
    assert.match(body, /sum\(sessions\.credited_ms\)[\s\S]*< 60000/);
    assert.match(body, /target must equal auth\.uid\(\)/);
  }
  // Since v51 (20261219120000_fsrs_streak) schema.sql settles the streak day by day from the
  // same server-written evidence (tests/fsrs-streak-schema.test.mjs); the signature is unchanged.
  assert.match(schema, /create or replace function public\.touch_user_streak\(p_user_id uuid\)\nreturns table\(streak int, last_date date\)/);
  const body = fnBody(schema, 'touch_user_streak');
  assert.match(body, /target must equal auth\.uid\(\)/);
  assert.match(body, /perform public\.settle_user_streak\(v_target, v_today\);/);
  const evidence = fnBody(schema, 'streak_day_evidence');
  assert.match(evidence, /learning_progress[\s\S]*completed_at >= v_start/);
  assert.match(evidence, /v_ms >= 60000/);
  // set_lesson_completion calls it, so it has to exist first in a fresh apply.
  assert.ok(schema.indexOf('function public.touch_user_streak(') < schema.indexOf('function public.set_lesson_completion('));
});

test('display names are capped at the client limit of 40 characters', () => {
  for (const [name, sql] of both) {
    assert.match(sql, /set display_name = left\(display_name, 40\)\s+where char_length\(display_name\) > 40;/, `${name}: legacy rows trimmed first`);
    assert.match(sql, /add constraint user_profiles_display_name_len\s+check \(char_length\(display_name\) <= 40\)/, name);
  }
  assert.match(read('js/profile-avatar.js'), /nameLength: 40/, 'the client limit this mirrors');
});

test('the leaderboard ships no photo bytes; one photo is fetched on demand', () => {
  for (const [name, sql] of both) {
    const board = fnBody(sql, 'get_leaderboard');
    assert.match(board, /has_avatar_photo boolean/, name);
    assert.match(board, /case when up\.avatar_type = 'preset' and char_length\(up\.avatar_data\) <= 64\s+then up\.avatar_data else null end as avatar_data/, name);
    // Every column the deployed client reads is still there.
    for (const column of ['rank bigint', 'user_id uuid', 'display_name text', 'avatar_type text', 'avatar_data text',
      'streak integer', 'completion_percent integer', 'total_study_ms bigint', 'today_study_ms bigint']) {
      assert.ok(board.includes(column), `${name}: get_leaderboard keeps ${column}`);
    }
    assert.doesNotMatch(board, /^\s+up\.avatar_data,$/m, `${name}: raw avatar_data must not be projected`);
    const avatar = fnBody(sql, 'get_leaderboard_avatar');
    assert.match(avatar, /auth\.uid\(\) is not null/, name);
    assert.match(avatar, /up\.streak > 0[\s\S]*learning_progress/, `${name}: only learners on the board are served`);
    assert.match(sql, /grant execute on function public\.get_leaderboard_avatar\(uuid\) to authenticated;/, name);
    assert.match(sql, /revoke all on function public\.get_leaderboard_avatar\(uuid\) from public, anon;/, name);
  }
});

test('the rollback restores the previous RPC bodies and keeps the new tables', () => {
  const rollback = read('supabase/rollback/20261218_abuse_limits.sql');
  assert.match(rollback, /drop trigger if exists exam_attempts_rate_limit/);
  assert.match(rollback, /least\(60000, floor/);
  assert.match(rollback, /create or replace function public\.set_lesson_completion/);
  assert.doesNotMatch(rollback, /drop table/);
});
