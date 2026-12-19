-- supabase/rollback/20261219_fsrs_streak.sql
-- Undoes 20261219120000_fsrs_streak.sql, for use only if it misfires in
-- production. Both app versions keep working afterwards: v51 clients notice the
-- missing columns and RPC and fall back (FSRS state stays on the device, the
-- streak is read from user_profiles as before).
--
-- What is lost: the FSRS cards stored on the server (each device still has its
-- own, and re-derives one from the old columns otherwise), held rest days and
-- goal progress, and the daily answer tallies. Intervals over 60 days are
-- clamped to 60 so the old check can come back; their due dates are kept.
--
-- With 20261219150000_study_state.sql applied, run its rollback
-- (supabase/rollback/20261219_study_state.sql) first: its leaderboard reads
-- the rest-day column this script drops.

-- The streak: the previous touch_user_streak and profile guard, no status RPC.
drop function if exists public.get_streak_status();
create or replace function public.touch_user_streak(p_user_id uuid)
returns table(streak int, last_date date)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_caller     uuid := auth.uid();
  v_target     uuid := coalesce(p_user_id, auth.uid());
  v_today      date := (now() at time zone 'Asia/Tokyo')::date;
  v_yesterday  date := v_today - 1;
  v_day_start  timestamptz := date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
  v_cur_streak int;
  v_cur_last   date;
begin
  -- Enforce that the target equals the caller. SECURITY DEFINER + RLS bypass
  -- would otherwise let an authed user mutate any row. `is distinct from`:
  -- with `<>` a NULL caller compared as unknown and was let through.
  if v_caller is null or v_target is distinct from v_caller then
    raise exception 'touch_user_streak: target must equal auth.uid()';
  end if;

  select up.streak, up.last_study_date
    into v_cur_streak, v_cur_last
    from public.user_profiles up
    where up.user_id = v_target
    for update;

  if v_cur_last = v_today then
    return query select v_cur_streak, v_cur_last;
    return;
  end if;

  -- A browser can call this directly; without evidence of study today it
  -- reports the streak unchanged instead of advancing it. A lesson completed
  -- today (set_lesson_completion inserts that row before calling here) or a
  -- minute of server-credited study time both count.
  if not exists (
    select 1 from public.learning_progress
    where user_id = v_target and completed_at >= v_day_start
  ) and coalesce((
    select sum(sessions.credited_ms) from public.study_sessions as sessions
    where sessions.user_id = v_target and sessions.started_at >= v_day_start
  ), 0) < 60000 then
    return query select coalesce(v_cur_streak, 0), v_cur_last;
    return;
  end if;

  if v_cur_last = v_yesterday then
    update public.user_profiles
      set streak = v_cur_streak + 1, last_study_date = v_today, updated_at = now()
      where user_id = v_target;
    return query select v_cur_streak + 1, v_today;
  else
    update public.user_profiles
      set streak = 1, last_study_date = v_today, updated_at = now()
      where user_id = v_target;
    return query select 1, v_today;
  end if;
end;
$$;

revoke all on function public.touch_user_streak(uuid) from public, anon;
grant execute on function public.touch_user_streak(uuid) to authenticated;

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
    else
      new.user_id := old.user_id;
      new.streak := old.streak;
      new.last_study_date := old.last_study_date;
      new.total_study_ms := old.total_study_ms;
      new.created_at := old.created_at;
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop function if exists public.settle_user_streak(uuid, date);
drop function if exists public.streak_day_evidence(uuid, date);

-- user_profiles: the goal and rest-day columns
revoke update (daily_goal_unit, daily_goal_value) on public.user_profiles from authenticated;
alter table public.user_profiles drop constraint if exists user_profiles_daily_goal;
alter table public.user_profiles drop constraint if exists user_profiles_streak_freezes;
alter table public.user_profiles drop column if exists daily_goal_unit;
alter table public.user_profiles drop column if exists daily_goal_value;
alter table public.user_profiles drop column if exists streak_freezes;
alter table public.user_profiles drop column if exists streak_goal_run;
alter table public.user_profiles drop column if exists streak_goal_last_met;
alter table public.user_profiles drop column if exists streak_frozen_through;
alter table public.user_profiles drop column if exists streak_freeze_used_on;
alter table public.user_profiles drop column if exists streak_checked_through;

-- The answer tally
drop trigger if exists learning_reviews_tally_answers on public.learning_reviews;
drop function if exists public.tally_review_answers();
drop table if exists public.study_day_tally;

-- learning_reviews: the FSRS card and the 60-day cap
alter table public.learning_reviews drop constraint if exists learning_reviews_fsrs_shape;
alter table public.learning_reviews drop column if exists fsrs;
alter table public.learning_reviews disable trigger learning_reviews_keep_newest;
update public.learning_reviews set interval_days = 60 where interval_days > 60;
alter table public.learning_reviews enable trigger learning_reviews_keep_newest;
alter table public.learning_reviews drop constraint if exists learning_reviews_interval_days_check;
alter table public.learning_reviews add constraint learning_reviews_interval_days_check
  check (interval_days between 0 and 60);
