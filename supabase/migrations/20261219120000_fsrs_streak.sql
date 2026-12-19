-- supabase/migrations/20261219120000_fsrs_streak.sql
--
-- v51: FSRS review scheduling and a fair streak with rest days ("ngày nghỉ").
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql
-- (which mirrors every statement below). Rollback:
-- supabase/rollback/20261219_fsrs_streak.sql.
--
-- Compatibility, both ways:
--   * Clients from before v51 keep working: no table loses a column, no RPC
--     changes its name, arguments or result shape. They never send the new
--     columns, and they read interval_days capped at 60 on their side.
--   * v51 clients keep working against a database without this migration:
--     they keep the FSRS card on the device and send only the old columns,
--     and they read the streak from user_profiles as before.
--
--   1. learning_reviews.interval_days may exceed 60 days (FSRS schedules up to
--      a year; the check allows ten), and learning_reviews.fsrs holds the
--      item's memory state (stability, difficulty, ...) as a small JSON object.
--   2. study_day_tally: answers given per learner per Asia/Tokyo day, counted
--      by a trigger on learning_reviews from the attempts the server stores.
--      Browsers cannot read or write it.
--   3. user_profiles gains the learner's daily goal (which the browser may
--      set) and the streak's rest-day state (which only the server writes).
--   4. settle_user_streak() walks the days since it last ran and decides each
--      one from rows the server timestamps itself: a finished lesson, a minute
--      of server-timed study, or an answer. A missed day is covered by a rest
--      day when one is held; meeting the daily goal 7 days in a row earns one
--      (at most 2 held). touch_user_streak() now settles instead of bumping,
--      and get_streak_status() returns everything the app shows.

-- ---------------------------------------------------------------------------
-- 1. learning_reviews: longer intervals and the FSRS card
-- ---------------------------------------------------------------------------
alter table public.learning_reviews drop constraint if exists learning_reviews_interval_days_check;
alter table public.learning_reviews add constraint learning_reviews_interval_days_check
  check (interval_days between 0 and 3650);

alter table public.learning_reviews add column if not exists fsrs jsonb;
alter table public.learning_reviews drop constraint if exists learning_reviews_fsrs_shape;
alter table public.learning_reviews add constraint learning_reviews_fsrs_shape
  check (fsrs is null or (jsonb_typeof(fsrs) = 'object' and pg_column_size(fsrs) <= 512));

-- ---------------------------------------------------------------------------
-- 2. study_day_tally: answers per learner per Tokyo day
-- ---------------------------------------------------------------------------
create table if not exists public.study_day_tally (
  user_id  uuid not null references auth.users(id) on delete cascade,
  day      date not null,
  answers  integer not null default 0 check (answers >= 0),
  primary key (user_id, day)
);
alter table public.study_day_tally enable row level security;
revoke all on public.study_day_tally from anon, authenticated;

-- Counts the attempts a write adds, on the Tokyo day of the answer. Only an
-- answer from today or yesterday (server clock) counts, so a first sync of old
-- records adds nothing; a new row counts one answer, an update its new
-- attempts, at most 20 per write. A stale update (keep_newest_learning_review
-- kept the stored row) adds nothing.
create or replace function public.tally_review_answers()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_day   date := (new.last_reviewed_at at time zone 'Asia/Tokyo')::date;
  v_added integer;
begin
  if v_day not between v_today - 1 and v_today then return null; end if;
  if tg_op = 'INSERT' then
    v_added := least(1, greatest(0, new.attempts));
  else
    v_added := least(20, greatest(0, new.attempts - old.attempts));
  end if;
  if v_added > 0 then
    insert into public.study_day_tally as tally (user_id, day, answers)
      values (new.user_id, v_day, v_added)
      on conflict (user_id, day) do update set answers = tally.answers + excluded.answers;
  end if;
  return null;
end;
$$;
revoke all on function public.tally_review_answers() from public, anon, authenticated;
drop trigger if exists learning_reviews_tally_answers on public.learning_reviews;
create trigger learning_reviews_tally_answers
  after insert or update on public.learning_reviews
  for each row execute function public.tally_review_answers();

-- ---------------------------------------------------------------------------
-- 3. user_profiles: daily goal and rest-day state
-- ---------------------------------------------------------------------------
alter table public.user_profiles add column if not exists daily_goal_unit text;
alter table public.user_profiles add column if not exists daily_goal_value integer;
alter table public.user_profiles add column if not exists streak_freezes integer not null default 0;
alter table public.user_profiles add column if not exists streak_goal_run integer not null default 0;
alter table public.user_profiles add column if not exists streak_goal_last_met date;
alter table public.user_profiles add column if not exists streak_frozen_through date;
alter table public.user_profiles add column if not exists streak_freeze_used_on date;
alter table public.user_profiles add column if not exists streak_checked_through date;
alter table public.user_profiles drop constraint if exists user_profiles_daily_goal;
alter table public.user_profiles add constraint user_profiles_daily_goal check (
  (daily_goal_unit is null and daily_goal_value is null)
  or (daily_goal_unit in ('minutes', 'items') and daily_goal_value between 1 and 600)
);
alter table public.user_profiles drop constraint if exists user_profiles_streak_freezes;
alter table public.user_profiles add constraint user_profiles_streak_freezes
  check (streak_freezes between 0 and 2 and streak_goal_run between 0 and 6);

-- The goal is the learner's own choice; every streak_* column is the server's.
grant update (daily_goal_unit, daily_goal_value) on public.user_profiles to authenticated;

create or replace function public.guard_profile_server_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.streak := 0;
      new.last_study_date := null;
      new.total_study_ms := 0;
      new.created_at := now();
      new.streak_freezes := 0;
      new.streak_goal_run := 0;
      new.streak_goal_last_met := null;
      new.streak_frozen_through := null;
      new.streak_freeze_used_on := null;
      new.streak_checked_through := null;
    else
      new.user_id := old.user_id;
      new.streak := old.streak;
      new.last_study_date := old.last_study_date;
      new.total_study_ms := old.total_study_ms;
      new.created_at := old.created_at;
      new.streak_freezes := old.streak_freezes;
      new.streak_goal_run := old.streak_goal_run;
      new.streak_goal_last_met := old.streak_goal_last_met;
      new.streak_frozen_through := old.streak_frozen_through;
      new.streak_freeze_used_on := old.streak_freeze_used_on;
      new.streak_checked_through := old.streak_checked_through;
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. The streak, settled day by day on the server
-- ---------------------------------------------------------------------------
-- What one Tokyo day shows for a learner, from server-written rows only:
-- lessons finished (set_lesson_completion), server-timed study, answers
-- (study_day_tally). Studied: any lesson, a minute of study, or an answer.
-- Goal met: the learner's goal in minutes or in answers + lessons; with no
-- goal set, a studied day.
create or replace function public.streak_day_evidence(p_user uuid, p_day date)
returns table(studied boolean, goal_met boolean, minutes integer, items integer)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_start   timestamptz := p_day::timestamp at time zone 'Asia/Tokyo';
  v_end     timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Tokyo';
  v_lessons integer;
  v_ms      bigint;
  v_answers integer;
  v_unit    text;
  v_value   integer;
  v_studied boolean;
begin
  select count(*) into v_lessons from public.learning_progress
    where user_id = p_user and completed_at >= v_start and completed_at < v_end;
  select coalesce(sum(sessions.credited_ms), 0) into v_ms from public.study_sessions as sessions
    where sessions.user_id = p_user and sessions.started_at >= v_start and sessions.started_at < v_end;
  -- Time credited today on a session opened before midnight is in the guard.
  select greatest(v_ms, coalesce(max(guard.day_ms), 0)) into v_ms from public.study_time_guard as guard
    where guard.user_id = p_user and guard.day = p_day;
  select coalesce(max(tally.answers), 0) into v_answers from public.study_day_tally as tally
    where tally.user_id = p_user and tally.day = p_day;
  select profile.daily_goal_unit, profile.daily_goal_value into v_unit, v_value
    from public.user_profiles as profile where profile.user_id = p_user;
  v_studied := v_lessons > 0 or v_ms >= 60000 or v_answers > 0;
  return query select
    v_studied,
    case v_unit
      when 'minutes' then v_ms >= v_value::bigint * 60000
      when 'items' then v_answers + v_lessons >= v_value
      else v_studied
    end,
    (v_ms / 60000)::integer,
    v_answers + v_lessons;
end;
$$;
revoke all on function public.streak_day_evidence(uuid, date) from public, anon, authenticated;

-- Brings one learner's streak up to p_today. Each day since the last settled
-- one (at most 15 back) is decided from streak_day_evidence: a studied day
-- extends the streak; meeting the goal 7 days in a row earns a rest day
-- (at most 2 held); a past day without study uses a rest day when the streak
-- reached the day before, and otherwise ends the streak. Today is looked at but
-- never finalised, so a day still in progress cannot use a rest day. Runs as
-- the definer of the RPCs below; browsers cannot call it.
create or replace function public.settle_user_streak(p_user uuid, p_today date)
returns void
language plpgsql set search_path = public, pg_temp as $$
declare
  v_streak  integer;
  v_last    date;
  v_frozen  date;
  v_freezes integer;
  v_run     integer;
  v_goal    date;
  v_used    date;
  v_checked date;
  v_from    date;
  v_day     date;
  v_covered date;
  v_ev      record;
begin
  select profile.streak, profile.last_study_date, profile.streak_frozen_through, profile.streak_freezes,
         profile.streak_goal_run, profile.streak_goal_last_met, profile.streak_freeze_used_on, profile.streak_checked_through
    into v_streak, v_last, v_frozen, v_freezes, v_run, v_goal, v_used, v_checked
    from public.user_profiles as profile
    where profile.user_id = p_user
    for update;
  if not found then return; end if;
  v_streak := coalesce(v_streak, 0);

  v_from := least(coalesce(v_checked + 1, v_last + 1, p_today), p_today);
  if v_from < p_today - 14 then
    -- Away for longer than any rest days could cover.
    if greatest(v_last, v_frozen) is null or greatest(v_last, v_frozen) < p_today - 15 then v_streak := 0; end if;
    v_from := p_today - 14;
  end if;

  v_day := v_from;
  while v_day <= p_today loop
    select * into v_ev from public.streak_day_evidence(p_user, v_day);
    v_covered := greatest(v_last, v_frozen);
    if v_ev.studied then
      if v_covered is not distinct from v_day then
        null;
      elsif v_covered = v_day - 1 and v_streak > 0 then
        v_streak := v_streak + 1;
      elsif v_covered is null or v_covered < v_day then
        v_streak := 1;
      end if;
      v_last := greatest(v_last, v_day);
    end if;
    if v_ev.goal_met and v_goal is distinct from v_day then
      v_run := case when v_goal = v_day - 1 then v_run + 1 else 1 end;
      v_goal := v_day;
      if v_run >= 7 then
        v_freezes := least(2, v_freezes + 1);
        v_run := 0;
      end if;
    end if;
    if v_day < p_today and not v_ev.studied then
      if v_covered = v_day - 1 and v_streak > 0 and v_freezes > 0 then
        v_freezes := v_freezes - 1;
        v_frozen := v_day;
        v_used := v_day;
      elsif v_covered is null or v_covered < v_day then
        v_streak := 0;
      end if;
    end if;
    v_day := v_day + 1;
  end loop;

  update public.user_profiles
    set streak = v_streak, last_study_date = v_last, streak_frozen_through = v_frozen,
        streak_freezes = v_freezes, streak_goal_run = v_run, streak_goal_last_met = v_goal,
        streak_freeze_used_on = v_used, streak_checked_through = p_today - 1,
        updated_at = now()
    where user_id = p_user;
  -- Old tallies are no longer read (the window above is 15 days).
  delete from public.study_day_tally where user_id = p_user and day < p_today - 30;
end;
$$;
revoke all on function public.settle_user_streak(uuid, date) from public, anon, authenticated;

-- Same name, arguments and result as before. It settles the caller's streak
-- (which counts today only with evidence of study, as before) and returns it;
-- last_date is the last day the streak covers, a rest day included, so a client
-- from before v51 still shows a streak bridged by a rest day.
create or replace function public.touch_user_streak(p_user_id uuid)
returns table(streak int, last_date date)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_caller     uuid := auth.uid();
  v_target     uuid := coalesce(p_user_id, auth.uid());
  v_today      date := (now() at time zone 'Asia/Tokyo')::date;
begin
  -- `is distinct from`: with `<>` a NULL caller compared as unknown and was let through.
  if v_caller is null or v_target is distinct from v_caller then
    raise exception 'touch_user_streak: target must equal auth.uid()';
  end if;
  perform public.settle_user_streak(v_target, v_today);
  return query select profile.streak, greatest(profile.last_study_date, profile.streak_frozen_through)
    from public.user_profiles as profile where profile.user_id = v_target;
end;
$$;
revoke all on function public.touch_user_streak(uuid) from public, anon;
grant execute on function public.touch_user_streak(uuid) to authenticated;

-- Everything the app shows about the caller's streak, settled first.
--   covered_through: the last day the streak covers (study or a rest day)
--   freeze_progress: goal days in a row toward the next rest day (0-6)
create or replace function public.get_streak_status()
returns table(
  streak integer, last_study_date date, covered_through date, freezes integer, freeze_progress integer,
  freeze_used_on date, today date, studied_today boolean, goal_met_today boolean,
  daily_goal_unit text, daily_goal_value integer
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  perform public.settle_user_streak(v_user, v_today);
  return query select
    profile.streak,
    profile.last_study_date,
    greatest(profile.last_study_date, profile.streak_frozen_through),
    profile.streak_freezes,
    case when profile.streak_goal_last_met >= v_today - 1 then profile.streak_goal_run else 0 end,
    profile.streak_freeze_used_on,
    v_today,
    profile.last_study_date is not distinct from v_today,
    profile.streak_goal_last_met is not distinct from v_today,
    profile.daily_goal_unit,
    profile.daily_goal_value
  from public.user_profiles as profile where profile.user_id = v_user;
end;
$$;
revoke all on function public.get_streak_status() from public, anon;
grant execute on function public.get_streak_status() to authenticated;
