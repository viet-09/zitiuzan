// scripts/verify-schema.mjs — sanity check after apply-schema.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8')
  .split(/\r?\n/).filter(Boolean).map((line) => {
    const idx = line.indexOf('=');
    return idx < 0 ? null : [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
  }).filter(Boolean));

const client = new pg.Client({
  host: `db.${env.SUPABASE_PROJECT_REF}.supabase.co`,
  port: 5432, database: 'postgres', user: 'postgres',
  password: env.SUPABASE_DB_PASSWORD,
  // With SUPABASE_DB_CA_CERT (the path of the project's CA certificate, from
  // Dashboard → Database → SSL) the server is verified; without it the
  // connection is encrypted but unverified, as before.
  ssl: env.SUPABASE_DB_CA_CERT
    ? { ca: fs.readFileSync(path.resolve(ROOT, env.SUPABASE_DB_CA_CERT), 'utf8'), rejectUnauthorized: true }
    : { rejectUnauthorized: false },
});

// 20261219090000_security_hardening: what must hold for the browser roles.
// Every list should be empty and every flag true; the script exits non-zero
// otherwise (see securityProblems below).
const securityQuery = `json_build_object(
    'tables_without_rls', (select coalesce(json_agg(tablename order by tablename), '[]'::json)
      from pg_tables where schemaname = 'public' and not rowsecurity),
    'functions_without_pinned_search_path', (select coalesce(json_agg(p.oid::regprocedure::text order by 1), '[]'::json)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef
        and not coalesce(p.proconfig @> array['search_path=public, pg_temp'], false)),
    'definer_functions_anon_can_run', (select coalesce(json_agg(p.oid::regprocedure::text order by 1), '[]'::json)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')),
    'service_functions_browser_can_run', (select coalesce(json_agg(fn order by fn), '[]'::json)
      from unnest(array['public.consume_ai_budget(uuid,integer,integer)', 'public.claim_lesson_review_refresh(text,integer,boolean)']) as fn
      where to_regprocedure(fn) is not null and has_function_privilege('authenticated', to_regprocedure(fn), 'execute')),
    'private_tables_anon_can_read', (select coalesce(json_agg(c.relname order by c.relname), '[]'::json)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'curriculum_lessons'
        and has_table_privilege('anon', c.oid, 'select')),
    'public_buckets', (select coalesce(json_agg(id order by id), '[]'::json) from storage.buckets where public),
    'profile_insert_open', has_table_privilege('authenticated', 'public.user_profiles', 'insert'),
    'has_row_caps', to_regprocedure('public.limit_rows_per_user()') is not null,
    'has_avatar_format_check', exists (select 1 from pg_constraint where conname = 'user_profiles_avatar_data_format')
  )`;

/** Human-readable problems in the `security` object; empty when all is well. */
function securityProblems(security) {
  if (!security) return ['security checks missing from the result'];
  const problems = [];
  for (const key of ['tables_without_rls', 'functions_without_pinned_search_path', 'definer_functions_anon_can_run',
    'service_functions_browser_can_run', 'private_tables_anon_can_read', 'public_buckets']) {
    if (Array.isArray(security[key]) && security[key].length) problems.push(`${key}: ${security[key].join(', ')}`);
  }
  if (security.profile_insert_open) problems.push('profile_insert_open: browsers can insert user_profiles rows');
  if (!security.has_row_caps) problems.push('has_row_caps: apply 20261219090000_security_hardening.sql');
  if (!security.has_avatar_format_check) problems.push('has_avatar_format_check: apply 20261219090000_security_hardening.sql');
  return problems;
}

// 20261219120000_fsrs_streak: FSRS columns and the server-settled streak with rest days.
// The v51 client works without it (it falls back), so missing pieces are reported, and
// a browser able to write a streak column is a problem either way.
const fsrsStreakQuery = `json_build_object(
    'has_fsrs_column', exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'learning_reviews' and column_name = 'fsrs'),
    'interval_cap_lifted', exists (select 1 from pg_constraint
      where conname = 'learning_reviews_interval_days_check' and pg_get_constraintdef(oid) like '%3650%'),
    'has_streak_status_rpc', to_regprocedure('public.get_streak_status()') is not null,
    'has_answer_tally', to_regclass('public.study_day_tally') is not null,
    'browser_can_write_streak_columns', (select coalesce(json_agg(column_name order by column_name), '[]'::json)
      from information_schema.columns
      where table_schema = 'public' and table_name = 'user_profiles'
        and (column_name like 'streak%' or column_name in ('last_study_date', 'total_study_ms'))
        and has_column_privilege('authenticated', 'public.user_profiles', column_name, 'UPDATE')),
    'browser_can_settle', to_regprocedure('public.settle_user_streak(uuid,date)') is not null
      and has_function_privilege('authenticated', 'public.settle_user_streak(uuid,date)', 'execute')
  )`;

/** Human-readable problems in the `fsrs_streak` object; empty when all is well. */
function fsrsStreakProblems(state) {
  if (!state) return ['fsrs/streak checks missing from the result'];
  const problems = [];
  for (const key of ['has_fsrs_column', 'interval_cap_lifted', 'has_streak_status_rpc', 'has_answer_tally']) {
    if (!state[key]) problems.push(`${key}: apply supabase/migrations/20261219120000_fsrs_streak.sql`);
  }
  if (Array.isArray(state.browser_can_write_streak_columns) && state.browser_can_write_streak_columns.length) {
    problems.push(`browser_can_write_streak_columns: ${state.browser_can_write_streak_columns.join(', ')}`);
  }
  if (state.browser_can_settle) problems.push('browser_can_settle: revoke execute on settle_user_streak from authenticated');
  return problems;
}

function reportFsrsStreak(state) {
  const problems = fsrsStreakProblems(state);
  console.log('FSRS + STREAK (20261219120000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

// 20261219150000_study_state: the study state that follows the learner, and a leaderboard
// that shows only a standing streak. The v52 client works without it (it keeps the state on
// the device), so missing pieces are reported; a browser able to write the table directly,
// or to run the internal merge, is a problem either way.
const studyStateQuery = `json_build_object(
    'has_study_state_table', to_regclass('public.user_study_state') is not null,
    'has_merge_rpc', to_regprocedure('public.merge_study_state(jsonb)') is not null,
    'study_state_rls', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.user_study_state')), false),
    'browser_can_write_study_state', (select coalesce(json_agg(grant_row.role_priv order by grant_row.role_priv), '[]'::json)
      from (select role || ':' || priv as role_priv
        from unnest(array['anon', 'authenticated']) as role, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as priv
        where coalesce(has_table_privilege(role, to_regclass('public.user_study_state'), priv), false)) as grant_row),
    'anon_can_read_study_state', coalesce(has_table_privilege('anon', to_regclass('public.user_study_state'), 'SELECT'), false),
    'browser_can_run_internal_merge', coalesce(has_function_privilege('authenticated', to_regprocedure('public.study_state_merge(jsonb,jsonb,bigint)'), 'execute'), false),
    'leaderboard_streak_standing', coalesce((select pg_get_functiondef(to_regprocedure('public.get_leaderboard(integer)')) like '%streak_frozen_through%'), false)
  )`;

/** Human-readable problems in the `study_state` object; empty when all is well. */
function studyStateProblems(state) {
  if (!state) return ['study state checks missing from the result'];
  const problems = [];
  for (const key of ['has_study_state_table', 'has_merge_rpc', 'study_state_rls', 'leaderboard_streak_standing']) {
    if (!state[key]) problems.push(`${key}: apply supabase/migrations/20261219150000_study_state.sql`);
  }
  if (Array.isArray(state.browser_can_write_study_state) && state.browser_can_write_study_state.length) {
    problems.push(`browser_can_write_study_state: ${state.browser_can_write_study_state.join(', ')}`);
  }
  if (state.anon_can_read_study_state) problems.push('anon_can_read_study_state: revoke select on user_study_state from anon');
  if (state.browser_can_run_internal_merge) problems.push('browser_can_run_internal_merge: revoke execute on study_state_merge from authenticated');
  return problems;
}

function reportStudyState(state) {
  const problems = studyStateProblems(state);
  console.log('STUDY STATE + LEADERBOARD (20261219150000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

// 20261219180000_activity_sync: every device's study activity, and the one-pass study state
// merge that keeps removals. The v53 client works without it (each device shows its own
// activity, with a note), so missing pieces are reported; a browser able to write the
// activity table directly is a problem either way.
const activitySyncQuery = `json_build_object(
    'has_activity_table', to_regclass('public.user_activity_days') is not null,
    'has_activity_rpc', to_regprocedure('public.merge_activity_days(text,jsonb)') is not null,
    'activity_rls', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.user_activity_days')), false),
    'browser_can_write_activity', (select coalesce(json_agg(grant_row.role_priv order by grant_row.role_priv), '[]'::json)
      from (select role || ':' || priv as role_priv
        from unnest(array['anon', 'authenticated']) as role, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as priv
        where coalesce(has_table_privilege(role, to_regclass('public.user_activity_days'), priv), false)) as grant_row),
    'anon_can_read_activity', coalesce(has_table_privilege('anon', to_regclass('public.user_activity_days'), 'SELECT'), false),
    'anon_can_merge_activity', coalesce(has_function_privilege('anon', to_regprocedure('public.merge_activity_days(text,jsonb)'), 'execute'), false),
    'study_state_merge_keeps_removals', coalesce((select pg_get_functiondef(to_regprocedure('public.study_state_merge(jsonb,jsonb,bigint)')) not like '%7776000000%'), false)
  )`;

/** Human-readable problems in the `activity_sync` object; empty when all is well. */
function activitySyncProblems(state) {
  if (!state) return ['activity sync checks missing from the result'];
  const problems = [];
  for (const key of ['has_activity_table', 'has_activity_rpc', 'activity_rls', 'study_state_merge_keeps_removals']) {
    if (!state[key]) problems.push(`${key}: apply supabase/migrations/20261219180000_activity_sync.sql`);
  }
  if (Array.isArray(state.browser_can_write_activity) && state.browser_can_write_activity.length) {
    problems.push(`browser_can_write_activity: ${state.browser_can_write_activity.join(', ')}`);
  }
  if (state.anon_can_read_activity) problems.push('anon_can_read_activity: revoke select on user_activity_days from anon');
  if (state.anon_can_merge_activity) problems.push('anon_can_merge_activity: revoke execute on merge_activity_days from anon');
  return problems;
}

function reportActivitySync(state) {
  const problems = activitySyncProblems(state);
  console.log('ACTIVITY SYNC (20261219180000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

// 20261220090000_exam_scoring: the stored JLPT-style estimate of each mock exam attempt,
// its mode and time per section, and practice mode's daily check allowance. The v57 app
// works without it (estimate computed on the device, answers hidden until hand-in), so
// missing pieces are reported; a browser able to write attempts or spend checks is a
// problem either way.
const examScoringQuery = `json_build_object(
    'has_estimate_column', exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'exam_attempts' and column_name = 'estimate'),
    'has_mode_column', exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'exam_attempts' and column_name = 'mode'),
    'has_section_ms_column', exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'exam_attempts' and column_name = 'section_ms'),
    'has_estimate_fn', to_regprocedure('public.exam_estimate_from_score(jsonb)') is not null,
    'has_check_ledger', to_regclass('public.exam_check_ledger') is not null,
    'has_check_rpc', to_regprocedure('public.consume_exam_checks(uuid,integer)') is not null,
    'check_ledger_rls', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.exam_check_ledger')), false),
    'attempts_without_estimate', (select count(*)::int from public.exam_attempts where to_jsonb(exam_attempts) -> 'estimate' is null or to_jsonb(exam_attempts) -> 'estimate' = 'null'::jsonb),
    'browser_can_write_attempts', (select coalesce(json_agg(grant_row.role_priv order by grant_row.role_priv), '[]'::json)
      from (select role || ':' || priv as role_priv
        from unnest(array['anon', 'authenticated']) as role, unnest(array['INSERT', 'UPDATE', 'DELETE']) as priv
        where coalesce(has_table_privilege(role, 'public.exam_attempts', priv), false)) as grant_row),
    'browser_can_read_check_ledger', coalesce(has_table_privilege('authenticated', to_regclass('public.exam_check_ledger'), 'SELECT'), false)
      or coalesce(has_table_privilege('anon', to_regclass('public.exam_check_ledger'), 'SELECT'), false),
    'browser_can_spend_checks', coalesce(has_function_privilege('authenticated', to_regprocedure('public.consume_exam_checks(uuid,integer)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.consume_exam_checks(uuid,integer)'), 'execute'), false)
  )`;

/** Human-readable problems in the `exam_scoring` object; empty when all is well. */
function examScoringProblems(state) {
  if (!state) return ['exam scoring checks missing from the result'];
  const problems = [];
  for (const key of ['has_estimate_column', 'has_mode_column', 'has_section_ms_column', 'has_estimate_fn', 'has_check_ledger', 'has_check_rpc', 'check_ledger_rls']) {
    if (!state[key]) problems.push(`${key}: apply supabase/migrations/20261220090000_exam_scoring.sql`);
  }
  if (state.attempts_without_estimate > 0) problems.push(`attempts_without_estimate: ${state.attempts_without_estimate} (run the migration again to fill them in)`);
  if (Array.isArray(state.browser_can_write_attempts) && state.browser_can_write_attempts.length) {
    problems.push(`browser_can_write_attempts: ${state.browser_can_write_attempts.join(', ')}`);
  }
  if (state.browser_can_read_check_ledger) problems.push('browser_can_read_check_ledger: revoke all on exam_check_ledger from anon, authenticated');
  if (state.browser_can_spend_checks) problems.push('browser_can_spend_checks: revoke execute on consume_exam_checks from anon, authenticated');
  return problems;
}

const aiTutorQuery = `json_build_object(
    'has_cache_table', to_regclass('public.ai_explanation_cache') is not null,
    'has_cache_get_rpc', to_regprocedure('public.ai_cache_get(text)') is not null,
    'has_cache_put_rpc', to_regprocedure('public.ai_cache_put(text,text,text,integer)') is not null,
    'cache_rls', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.ai_explanation_cache')), false),
    'browser_can_read_cache', coalesce(has_table_privilege('authenticated', to_regclass('public.ai_explanation_cache'), 'SELECT'), false)
      or coalesce(has_table_privilege('anon', to_regclass('public.ai_explanation_cache'), 'SELECT'), false),
    'browser_can_use_cache_rpcs', coalesce(has_function_privilege('authenticated', to_regprocedure('public.ai_cache_get(text)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.ai_cache_get(text)'), 'execute'), false)
      or coalesce(has_function_privilege('authenticated', to_regprocedure('public.ai_cache_put(text,text,text,integer)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.ai_cache_put(text,text,text,integer)'), 'execute'), false)
  )`;

/** Human-readable problems in the `ai_tutor` object; empty when all is well. */
function aiTutorProblems(state) {
  if (!state) return ['ai tutor checks missing from the result'];
  const problems = [];
  for (const key of ['has_cache_table', 'has_cache_get_rpc', 'has_cache_put_rpc', 'cache_rls']) {
    if (!state[key]) problems.push(`${key}: apply supabase/migrations/20261220120000_ai_tutor.sql`);
  }
  if (state.browser_can_read_cache) problems.push('browser_can_read_cache: revoke all on ai_explanation_cache from anon, authenticated');
  if (state.browser_can_use_cache_rpcs) problems.push('browser_can_use_cache_rpcs: revoke execute on ai_cache_get/ai_cache_put from anon, authenticated');
  return problems;
}

// 20261221090000_exam_sittings (v60): real mock-exam sittings the server started, so a
// sheet handed in as "Thi thật" after an answer was shown is stored as practice. The v60
// functions work without it (as v59 did); a browser able to read it or call its RPCs is a
// problem either way.
const examSittingsQuery = `json_build_object(
    'has_sittings_table', to_regclass('public.exam_sittings') is not null,
    'has_sitting_rpcs', to_regprocedure('public.start_exam_sitting(uuid,text,text)') is not null and to_regprocedure('public.mark_exam_sittings_checked(uuid,text,text)') is not null and to_regprocedure('public.exam_sitting_verdict(uuid,uuid,text,text)') is not null and to_regprocedure('public.close_exam_sitting(uuid,uuid)') is not null,
    'sittings_rls', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.exam_sittings')), false),
    'browser_can_read_sittings', coalesce(has_table_privilege('authenticated', to_regclass('public.exam_sittings'), 'SELECT'), false)
      or coalesce(has_table_privilege('anon', to_regclass('public.exam_sittings'), 'SELECT'), false),
    'browser_can_use_sitting_rpcs', coalesce(has_function_privilege('authenticated', to_regprocedure('public.start_exam_sitting(uuid,text,text)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.start_exam_sitting(uuid,text,text)'), 'execute'), false)
      or coalesce(has_function_privilege('authenticated', to_regprocedure('public.mark_exam_sittings_checked(uuid,text,text)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.mark_exam_sittings_checked(uuid,text,text)'), 'execute'), false)
      or coalesce(has_function_privilege('authenticated', to_regprocedure('public.exam_sitting_verdict(uuid,uuid,text,text)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.exam_sitting_verdict(uuid,uuid,text,text)'), 'execute'), false)
      or coalesce(has_function_privilege('authenticated', to_regprocedure('public.close_exam_sitting(uuid,uuid)'), 'execute'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.close_exam_sitting(uuid,uuid)'), 'execute'), false)
  )`;

/** Human-readable problems in the `exam_sittings` object; empty when all is well. */
function examSittingsProblems(state) {
  if (!state) return ['exam sittings checks missing from the result'];
  const problems = [];
  for (const key of ['has_sittings_table', 'has_sitting_rpcs', 'sittings_rls']) {
    if (!state[key]) problems.push(`${key}: apply supabase/migrations/20261221090000_exam_sittings.sql`);
  }
  if (state.browser_can_read_sittings) problems.push('browser_can_read_sittings: revoke all on exam_sittings from anon, authenticated');
  if (state.browser_can_use_sitting_rpcs) problems.push('browser_can_use_sitting_rpcs: revoke execute on the exam sitting functions from anon, authenticated');
  return problems;
}

function reportExamSittings(state) {
  const problems = examSittingsProblems(state);
  console.log('EXAM SITTINGS (20261221090000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

// 20261222090000_exam_cards (v77): cards made from a mock exam's wrong answers are accepted.
const examCardsQuery = `json_build_object(
    'accepts_exam_cards', exists (select 1 from pg_constraint where conrelid = to_regclass('public.learning_reviews') and conname = 'learning_reviews_lesson_id_form')
      and not exists (select 1 from pg_constraint where conrelid = to_regclass('public.learning_reviews') and conname = 'learning_reviews_lesson_id_fkey')
  )`;

function reportExamCards(state) {
  const ok = state?.accepts_exam_cards === true;
  console.log('EXAM CARDS (20261222090000):', ok ? 'OK' : 'PROBLEMS');
  if (ok) return;
  console.log('  - accepts_exam_cards: apply supabase/migrations/20261222090000_exam_cards.sql');
  process.exitCode = 1;
}

// 20261222150000_feedback (v79): learners send a message; only the server answers it.
const feedbackQuery = `json_build_object(
    'has_feedback_table', to_regclass('public.app_feedback') is not null,
    'browser_can_answer_feedback', coalesce(has_column_privilege('authenticated', to_regclass('public.app_feedback'), 'status', 'INSERT, UPDATE'), false)
      or coalesce(has_table_privilege('anon', to_regclass('public.app_feedback'), 'SELECT, INSERT, UPDATE, DELETE'), false),
    'has_feedback_rate_limit', exists (select 1 from pg_trigger where tgrelid = to_regclass('public.app_feedback') and tgname = 'app_feedback_rate_limit')
      and to_regprocedure('public.limit_feedback_rate()') is not null
      and to_regclass('public.app_feedback_user_created_idx') is not null
  )`;

function reportFeedback(state) {
  const ok = state?.has_feedback_table === true && state.browser_can_answer_feedback === false && state.has_feedback_rate_limit === true;
  console.log('FEEDBACK (20261222150000):', ok ? 'OK' : 'PROBLEMS');
  if (ok) return;
  console.log('  - apply supabase/migrations/20261222150000_feedback.sql and 20270101120000_feedback_rate_limit.sql:', JSON.stringify(state));
  process.exitCode = 1;
}

// 20270102150000_streak_time_zone (v114): each account's streak in its own zone. A stored zone this
// Postgres does not know (names can go with an upgrade) counts as Asia/Tokyo until it is put right.
const streakZoneQuery = `json_build_object(
    'has_zone_status_rpc', coalesce(has_function_privilege('authenticated', to_regprocedure('public.get_streak_status_in_zone(text)'), 'execute'), false),
    'anon_can_send_zone', coalesce(has_function_privilege('anon', to_regprocedure('public.get_streak_status_in_zone(text)'), 'execute'), false),
    'browser_can_write_zone', (select coalesce(json_agg(attname order by attname), '[]'::json) from pg_attribute
      where attrelid = 'public.user_profiles'::regclass and attname in ('streak_time_zone', 'streak_time_zone_at')
        and has_column_privilege('authenticated', attrelid, attnum, 'INSERT, UPDATE')),
    'unknown_zones', (select count(*)::int from public.user_profiles as profile
      where to_jsonb(profile) ->> 'streak_time_zone' not in (select name from pg_timezone_names))
  )`;

function reportStreakZone(state) {
  const ok = state?.has_zone_status_rpc === true && state.anon_can_send_zone === false && !state.browser_can_write_zone?.length && state.unknown_zones === 0;
  console.log('STREAK TIME ZONE (20270102150000):', ok ? 'OK' : 'PROBLEMS');
  if (ok) return;
  console.log('  - apply supabase/migrations/20270102150000_streak_time_zone.sql; unknown_zones: those accounts count Tokyo days, move each with select public.move_streak_zone(user_id, a name this Postgres knows):', JSON.stringify(state));
  process.exitCode = 1;
}

// 20261223090000_study_items (v85): the browser reaches the table only through merge_study_items.
const studyItemsQuery = `json_build_object(
    'has_study_items_table', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.user_study_items')), false),
    'has_merge_items_rpc', coalesce(has_function_privilege('authenticated', to_regprocedure('public.merge_study_items(jsonb,bigint)'), 'execute'), false),
    'browser_can_touch_study_items', coalesce(has_table_privilege('authenticated', to_regclass('public.user_study_items'), 'SELECT, INSERT, UPDATE, DELETE'), false)
      or coalesce(has_table_privilege('anon', to_regclass('public.user_study_items'), 'SELECT, INSERT, UPDATE, DELETE'), false)
      or coalesce(has_function_privilege('anon', to_regprocedure('public.merge_study_items(jsonb,bigint)'), 'execute'), false)
  )`;

function reportStudyItems(state) {
  const ok = state?.has_study_items_table === true && state.has_merge_items_rpc === true && state.browser_can_touch_study_items === false;
  console.log('STUDY ITEMS (20261223090000):', ok ? 'OK' : 'PROBLEMS');
  if (ok) return;
  console.log('  - apply supabase/migrations/20261223090000_study_items.sql:', JSON.stringify(state));
  process.exitCode = 1;
}

// 20261223120000_notebook_items (v86): the mistake notebook is in rows, none of it in a document.
const notebookItemsQuery = `json_build_object(
    'document_takes_notebook', coalesce((select prosrc not like '%p_changes - ''notebook''%' from pg_proc where oid = to_regprocedure('public.merge_study_state(jsonb)')), true),
    'documents_with_notebook', (select count(*) from public.user_study_state where doc ? 'notebook'),
    'has_sessions_index', to_regclass('public.study_sessions_user_started_idx') is not null
  )`;

function reportNotebookItems(state) {
  const ok = state?.document_takes_notebook === false && Number(state.documents_with_notebook) === 0 && state.has_sessions_index === true;
  console.log('NOTEBOOK ITEMS (20261223120000):', ok ? 'OK' : 'PROBLEMS');
  if (ok) return;
  console.log('  - apply supabase/migrations/20261223120000_notebook_items.sql:', JSON.stringify(state));
  process.exitCode = 1;
}

// 20261223150000_review_clock (v90): the trigger sees new answers too, not only changed ones.
const reviewClockQuery = `json_build_object(
    'corrects_new_answers', exists (select 1 from pg_trigger
      where tgrelid = to_regclass('public.learning_reviews') and tgname = 'learning_reviews_keep_newest' and (tgtype & 4) = 4)
  )`;

function reportReviewClock(state) {
  const ok = state?.corrects_new_answers === true;
  console.log('REVIEW CLOCK (20261223150000):', ok ? 'OK' : 'PROBLEMS');
  if (ok) return;
  console.log('  - apply supabase/migrations/20261223150000_review_clock.sql');
  process.exitCode = 1;
}

function reportAiTutor(state) {
  const problems = aiTutorProblems(state);
  console.log('AI TUTOR (20261220120000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

function reportExamScoring(state) {
  const problems = examScoringProblems(state);
  console.log('EXAM SCORING (20261220090000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

function reportSecurity(security) {
  const problems = securityProblems(security);
  console.log('SECURITY (20261219090000):', problems.length ? 'PROBLEMS' : 'OK');
  for (const problem of problems) console.log('  -', problem);
  if (problems.length) process.exitCode = 1;
}

const verificationQuery = `
  select json_build_object(
    'tables', (select json_agg(table_name order by table_name) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'),
    'functions', (select json_agg(routine_name order by routine_name) from information_schema.routines where routine_schema = 'public'),
    'rls_enabled', (select count(*) from pg_tables where schemaname = 'public' and rowsecurity = true),
    'policies', (select count(*) from pg_policies where schemaname = 'public'),
    'curriculum_lessons', (select count(*) from public.curriculum_lessons),
    'has_completion_rpc', to_regprocedure('public.set_lesson_completion(text,text,boolean)') is not null,
    'has_heartbeat_rpc', to_regprocedure('public.heartbeat_study_session(uuid,boolean)') is not null,
    -- 20261218090000_abuse_limits: the Edge Functions fail closed (503) without these.
    'has_ai_budget_rpc', to_regprocedure('public.consume_ai_budget(uuid,integer,integer)') is not null,
    'has_review_refresh_rpc', to_regprocedure('public.claim_lesson_review_refresh(text,integer,boolean)') is not null,
    'has_leaderboard_avatar_rpc', to_regprocedure('public.get_leaderboard_avatar(uuid)') is not null,
    'security', ${securityQuery},
    'fsrs_streak', ${fsrsStreakQuery},
    'study_state', ${studyStateQuery},
    'activity_sync', ${activitySyncQuery},
    'exam_scoring', ${examScoringQuery},
    'ai_tutor', ${aiTutorQuery},
    'exam_sittings', ${examSittingsQuery},
    'exam_cards', ${examCardsQuery},
    'feedback', ${feedbackQuery},
    'study_items', ${studyItemsQuery},
    'notebook_items', ${notebookItemsQuery},
    'review_clock', ${reviewClockQuery},
    'streak_zone', ${streakZoneQuery}
  ) as verification;
`;

if (env.SUPABASE_PAT) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(env.SUPABASE_PROJECT_REF)}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.SUPABASE_PAT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: verificationQuery }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Management API ${response.status}: ${body.slice(0, 500)}`);
  console.log('SCHEMA VERIFICATION:', body);
  let parsed = null;
  try { parsed = JSON.parse(body); } catch { /* reported as missing below */ }
  const row = Array.isArray(parsed) ? parsed[0] : parsed;
  reportSecurity(row?.verification?.security);
  reportFsrsStreak(row?.verification?.fsrs_streak);
  reportStudyState(row?.verification?.study_state);
  reportActivitySync(row?.verification?.activity_sync);
  reportExamScoring(row?.verification?.exam_scoring);
  reportAiTutor(row?.verification?.ai_tutor);
  reportExamSittings(row?.verification?.exam_sittings);
  reportExamCards(row?.verification?.exam_cards);
  reportFeedback(row?.verification?.feedback);
  reportStudyItems(row?.verification?.study_items);
  reportNotebookItems(row?.verification?.notebook_items);
  reportReviewClock(row?.verification?.review_clock);
  reportStreakZone(row?.verification?.streak_zone);
} else {
  await client.connect();
  const tables = await client.query(`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name;
  `);
  console.log('TABLES:', tables.rows.map((r) => r.table_name).join(', '));
  const views = await client.query(`
    select table_name from information_schema.views where table_schema = 'public' order by table_name;
  `);
  console.log('VIEWS:', views.rows.map((r) => r.table_name).join(', '));
  const fns = await client.query(`
    select routine_name from information_schema.routines
    where routine_schema = 'public' order by routine_name;
  `);
  console.log('FUNCTIONS:', fns.rows.map((r) => r.routine_name).join(', '));
  const rlsCount = await client.query(`
    select count(*)::int as n from pg_tables where schemaname = 'public' and rowsecurity = true;
  `);
  console.log('RLS-ENABLED TABLES:', rlsCount.rows[0].n);
  const polCount = await client.query(`
    select count(*)::int as n from pg_policies where schemaname = 'public';
  `);
  console.log('POLICIES:', polCount.rows[0].n);
  const abuseLimits = await client.query(`
    select to_regprocedure('public.consume_ai_budget(uuid,integer,integer)') is not null as has_ai_budget_rpc,
           to_regprocedure('public.claim_lesson_review_refresh(text,integer,boolean)') is not null as has_review_refresh_rpc,
           to_regprocedure('public.get_leaderboard_avatar(uuid)') is not null as has_leaderboard_avatar_rpc;
  `);
  console.log('ABUSE LIMITS (20261218090000):', JSON.stringify(abuseLimits.rows[0]));
  const security = await client.query(`select ${securityQuery} as security;`);
  reportSecurity(security.rows[0].security);
  const fsrsStreak = await client.query(`select ${fsrsStreakQuery} as state;`);
  reportFsrsStreak(fsrsStreak.rows[0].state);
  const studyState = await client.query(`select ${studyStateQuery} as state;`);
  reportStudyState(studyState.rows[0].state);
  const activitySync = await client.query(`select ${activitySyncQuery} as state;`);
  reportActivitySync(activitySync.rows[0].state);
  const examScoring = await client.query(`select ${examScoringQuery} as state;`);
  reportExamScoring(examScoring.rows[0].state);
  const aiTutor = await client.query(`select ${aiTutorQuery} as state;`);
  reportAiTutor(aiTutor.rows[0].state);
  const examSittings = await client.query(`select ${examSittingsQuery} as state;`);
  reportExamSittings(examSittings.rows[0].state);
  const examCards = await client.query(`select ${examCardsQuery} as state;`);
  reportExamCards(examCards.rows[0].state);
  const feedback = await client.query(`select ${feedbackQuery} as state;`);
  reportFeedback(feedback.rows[0].state);
  const studyItems = await client.query(`select ${studyItemsQuery} as state;`);
  reportStudyItems(studyItems.rows[0].state);
  const notebookItems = await client.query(`select ${notebookItemsQuery} as state;`);
  reportNotebookItems(notebookItems.rows[0].state);
  const reviewClock = await client.query(`select ${reviewClockQuery} as state;`);
  reportReviewClock(reviewClock.rows[0].state);
  const streakZone = await client.query(`select ${streakZoneQuery} as state;`);
  reportStreakZone(streakZone.rows[0].state);
  await client.end();
}
