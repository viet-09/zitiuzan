-- supabase/migrations/20261220090000_exam_scoring.sql
--
-- v57: the mock exam reports a JLPT-style score estimate, remembers how it was taken,
-- and can show answers one question at a time in practice mode.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Needs 20261219180000_activity_sync.sql first. Rollback:
-- supabase/rollback/20261220_exam_scoring.sql.
--
-- Compatibility, both ways:
--   * v56 clients never read the new columns; exam-review keeps its request and its
--     response fields (it only adds estimate, mode and section_ms to the response).
--   * v57 clients keep working against a database or functions without this migration:
--     they compute the estimate from the graded score themselves, read history without
--     the new columns, and practice mode keeps answers hidden until the sitting is
--     handed in (exam-check answers 503 without consume_exam_checks).
--
--   1. exam_attempts.estimate: the 0–60 per section / 0–180 estimate (js/exam-score.js,
--      mirrored in supabase/functions/_shared/exam-score.js), computed and written only by
--      the exam-review Edge Function from its own grading. Browsers still cannot insert or
--      update attempts. Older attempts are filled in once from their stored score by
--      exam_estimate_from_score() (proportional, the same rounding as the app).
--   2. exam_attempts.mode ('real' | 'practice') and section_ms (time per section, as the
--      learner's app reported it): informational, never part of the grade.
--   3. exam_check_ledger + consume_exam_checks(): at most p_max single-question checks
--      per learner per Asia/Tokyo day for practice mode (exam-check, service role only).

do $$
begin
  if to_regprocedure('public.merge_activity_days(text,jsonb)') is null then
    raise exception 'apply supabase/migrations/20261219180000_activity_sync.sql before 20261220090000_exam_scoring.sql';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1–2. exam_attempts: estimate, mode, section_ms
-- ---------------------------------------------------------------------------
alter table public.exam_attempts add column if not exists estimate jsonb;
alter table public.exam_attempts add column if not exists mode text not null default 'real';
alter table public.exam_attempts add column if not exists section_ms jsonb not null default '{}'::jsonb;

alter table public.exam_attempts drop constraint if exists exam_attempts_mode_check;
alter table public.exam_attempts add constraint exam_attempts_mode_check
  check (mode in ('real', 'practice'));
alter table public.exam_attempts drop constraint if exists exam_attempts_estimate_shape;
alter table public.exam_attempts add constraint exam_attempts_estimate_shape
  check (estimate is null or (jsonb_typeof(estimate) = 'object' and octet_length(estimate::text) <= 2048));
alter table public.exam_attempts drop constraint if exists exam_attempts_section_ms_shape;
alter table public.exam_attempts add constraint exam_attempts_section_ms_shape
  check (jsonb_typeof(section_ms) = 'object' and octet_length(section_ms::text) <= 512);

-- The estimate of an attempt from its stored score ({bySection: {id: {correct, total}}}):
-- 60 × correct ÷ total per section, rounded half up, exactly as js/exam-score.js
-- scaledEstimate(…, { method: 'proportional' }). Anything that is not a plain
-- non-negative number counts as 0, so a malformed old row cannot stop the backfill.
create or replace function public.exam_estimate_from_score(p_score jsonb)
returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  with sections(ord, id, content_id) as (
    values (1, 'language', 'vocab_grammar'), (2, 'reading', 'reading'), (3, 'listening', 'listening')
  ), raw as (
    select ord, id,
      case when coalesce(p_score #>> array['bySection', content_id, 'correct'], '') ~ '^[0-9]{1,6}(\.[0-9]{1,4})?$'
        then (p_score #>> array['bySection', content_id, 'correct'])::numeric else 0 end as correct,
      case when coalesce(p_score #>> array['bySection', content_id, 'total'], '') ~ '^[0-9]{1,6}(\.[0-9]{1,4})?$'
        then (p_score #>> array['bySection', content_id, 'total'])::numeric else 0 end as total
    from sections
  ), scaled as (
    select ord, id, least(correct, total) as raw, total as max,
      case when total > 0 then round(60 * least(correct, total) / total)::integer end as scaled
    from raw
  ), summary as (
    select bool_and(scaled is not null) as complete,
           bool_or(scaled is not null and scaled < 19) as below_floor,
           sum(scaled) as total
    from scaled
  )
  select jsonb_build_object(
    'v', 1,
    'method', 'proportional',
    'sections', (select jsonb_object_agg(id, jsonb_build_object('raw', round(raw, 2), 'max', round(max, 2), 'scaled', scaled)) from scaled),
    'total', case when summary.complete then summary.total end,
    'pass', case when summary.below_floor then false when not summary.complete then null else summary.total >= 90 end,
    'complete', summary.complete
  )
  from summary;
$$;
revoke all on function public.exam_estimate_from_score(jsonb) from public, anon;
grant execute on function public.exam_estimate_from_score(jsonb) to authenticated, service_role;

update public.exam_attempts
   set estimate = public.exam_estimate_from_score(score)
 where estimate is null and jsonb_typeof(score -> 'bySection') = 'object';

-- ---------------------------------------------------------------------------
-- 3. Practice mode: one question's answer at a time, within a daily allowance
-- ---------------------------------------------------------------------------
create table if not exists public.exam_check_ledger (
  user_id      uuid not null references auth.users(id) on delete cascade,
  day          date not null,
  check_count  integer not null default 0 check (check_count >= 0),
  updated_at   timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.exam_check_ledger enable row level security;
revoke all on public.exam_check_ledger from public, anon, authenticated;

-- Spends one check of the learner's allowance for the Tokyo day. Returns the count
-- after the check, or -1 when the allowance was already spent. Rows older than a week
-- are dropped on the way.
create or replace function public.consume_exam_checks(p_user_id uuid, p_max integer)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_day   date := (now() at time zone 'Asia/Tokyo')::date;
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'consume_exam_checks: user id required';
  end if;
  if p_max is null or p_max < 1 then
    raise exception 'consume_exam_checks: limit must be at least 1';
  end if;
  delete from public.exam_check_ledger where user_id = p_user_id and day < v_day - 7;
  insert into public.exam_check_ledger (user_id, day, check_count)
  values (p_user_id, v_day, 1)
  on conflict (user_id, day)
    do update set check_count = public.exam_check_ledger.check_count + 1,
                  updated_at = now()
    where public.exam_check_ledger.check_count < p_max
  returning check_count into v_count;
  return coalesce(v_count, -1);
end;
$$;
revoke all on function public.consume_exam_checks(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_exam_checks(uuid, integer) to service_role;
