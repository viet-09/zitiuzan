-- supabase/rollback/20270102_streak_time_zone.sql
-- Undoes 20270102150000_streak_time_zone.sql: the streak counts Asia/Tokyo days again.
-- Roll this back before 20261222_exam_cards.sql, 20261219_study_state.sql and 20261219_fsrs_streak.sql.
--
-- Streaks, rest days and answers stay: first every account goes back to the Tokyo day by the step
-- a device's change takes, because a day still running elsewhere can be over in Tokyo. The zones
-- the devices sent are lost; a v114 client falls back to get_streak_status() by itself.

do $$
begin
  -- Held until the columns are gone: no device may change its zone, or wait halfway, in between.
  lock table public.user_profiles in access exclusive mode;
  if to_regprocedure('public.move_streak_zone(uuid,text)') is not null then
    perform public.move_streak_zone(user_id, 'Asia/Tokyo') from public.user_profiles where streak_time_zone <> 'Asia/Tokyo';
  end if;
end;
$$;

drop function if exists public.get_streak_status_in_zone(text);
drop function if exists public.move_streak_zone(uuid, text);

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
    -- An exam card's first attempt is the exam's own answer, filed, not a review.
    v_added := least(1, greatest(0, new.attempts - (new.lesson_id like 'exam:%')::integer));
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

create or replace function public.heartbeat_study_session(p_session_id uuid, p_close boolean default false)
returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user     uuid := auth.uid();
  v_now      timestamptz := clock_timestamp();
  v_today    date := (clock_timestamp() at time zone 'Asia/Tokyo')::date;
  v_last     timestamptz;
  v_from     timestamptz;
  v_credit   timestamptz;
  v_day      date;
  v_day_ms   bigint;
  v_delta    bigint;
  -- The client beats every 30 s, so every other beat earns credit.
  c_min_gap    constant interval := interval '50 seconds';
  c_max_credit constant bigint := 90000;
  c_daily_cap  constant bigint := 12 * 60 * 60 * 1000;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select last_heartbeat into v_last
    from public.study_sessions
    where id = p_session_id and user_id = v_user and closed_at is null
    for update;
  if not found then return 0; end if;

  insert into public.study_time_guard (user_id, day)
    values (v_user, v_today)
    on conflict (user_id) do nothing;
  select guard.last_credit_at, guard.day, guard.day_ms
    into v_credit, v_day, v_day_ms
    from public.study_time_guard as guard
    where guard.user_id = v_user
    for update;
  if v_day is distinct from v_today then v_day_ms := 0; end if;

  -- Too soon after this learner's last credit: leave the session's clock
  -- where it was, so the elapsed time is credited by the next beat, not lost.
  if not p_close and v_credit is not null and v_now - v_credit < c_min_gap then
    return 0;
  end if;

  -- Measure from the later of this session's last beat and the learner's last
  -- credit on ANY session: one wall-clock minute is billed once.
  v_from := greatest(v_last, coalesce(v_credit, v_last));
  v_delta := greatest(0, least(c_max_credit, floor(extract(epoch from (v_now - v_from)) * 1000)::bigint));
  v_delta := least(v_delta, greatest(0, c_daily_cap - v_day_ms));

  update public.study_sessions
    set last_heartbeat = v_now,
        credited_ms = credited_ms + v_delta,
        closed_at = case when p_close then v_now else null end
    where id = p_session_id;

  if v_delta >= 1000 then
    update public.user_profiles
      set total_study_ms = total_study_ms + v_delta,
          updated_at = now()
      where user_id = v_user;
    update public.study_time_guard
      set last_credit_at = v_now, day = v_today, day_ms = v_day_ms + v_delta
      where user_id = v_user;
    return v_delta;
  end if;

  update public.study_time_guard
    set day = v_today, day_ms = v_day_ms
    where user_id = v_user;
  return 0;
end;
$$;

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

create or replace function public.get_leaderboard(p_limit integer default 50)
returns table (
  rank bigint,
  user_id uuid,
  display_name text,
  avatar_type text,
  avatar_data text,
  streak integer,
  completed_count bigint,
  completion_percent integer,
  total_study_ms bigint,
  today_study_ms bigint,
  has_avatar_photo boolean
)
language sql stable security definer set search_path = public, pg_temp as $$
  select ranked.rank, ranked.user_id, ranked.display_name, ranked.avatar_type,
    ranked.avatar_data, ranked.streak, ranked.completed_count,
    ranked.completion_percent, ranked.total_study_ms, ranked.today_study_ms,
    ranked.has_avatar_photo
  from (
    select
      row_number() over (order by coalesce(lp.completed_count, 0) desc, standing.streak desc, up.created_at asc) as rank,
      up.user_id,
      up.display_name,
      up.avatar_type,
      -- A preset pet id is a few bytes and still ships inline. An uploaded
      -- photo (up to 200 KB) does not: 100 of them made one board load tens of
      -- megabytes. The client asks get_leaderboard_avatar() for each photo it
      -- shows; an older client simply renders the default pet instead.
      case when up.avatar_type = 'preset' and char_length(up.avatar_data) <= 64
        then up.avatar_data else null end as avatar_data,
      (up.avatar_type = 'upload' and up.avatar_data like 'data:image/%') as has_avatar_photo,
      standing.streak,
      coalesce(lp.completed_count, 0) as completed_count,
      least(100, round(
        coalesce(lp.completed_count, 0) * 100.0
        / nullif((select count(*) from public.curriculum_lessons), 0)
      ))::int as completion_percent,
      up.total_study_ms,
      coalesce(ts.today_ms, 0)::bigint as today_study_ms
    from public.user_profiles up
    -- The streak as it stands today: 0 once the last covered day is before yesterday.
    cross join lateral (
      select case
        when greatest(up.last_study_date, up.streak_frozen_through) >= (now() at time zone 'Asia/Tokyo')::date - 1
          then coalesce(up.streak, 0)
        else 0
      end as streak
    ) as standing
    left join (
      select progress.user_id, count(distinct progress.lesson_id) as completed_count
      from public.learning_progress as progress
      group by progress.user_id
    ) lp on lp.user_id = up.user_id
    -- "Today" follows the same Asia/Tokyo day boundary as the streak, so both
    -- stats roll over together. A session opened before midnight counts
    -- against the day it started, which is where the learner watched it tick.
    left join (
      select sessions.user_id, sum(sessions.credited_ms) as today_ms
      from public.study_sessions as sessions
      where (sessions.started_at at time zone 'Asia/Tokyo')::date
            = (now() at time zone 'Asia/Tokyo')::date
      group by sessions.user_id
    ) ts on ts.user_id = up.user_id
    where auth.uid() is not null
      and (coalesce(lp.completed_count, 0) > 0 or standing.streak > 0)
  ) as ranked
  order by ranked.rank
  limit least(100, greatest(1, coalesce(p_limit, 50)));
$$;
revoke all on function public.get_leaderboard(integer) from public, anon;
grant execute on function public.get_leaderboard(integer) to authenticated;

create or replace function public.get_leaderboard_avatar(p_user_id uuid)
returns table (user_id uuid, avatar_type text, avatar_data text)
language sql stable security definer set search_path = public, pg_temp as $$
  select up.user_id, up.avatar_type, up.avatar_data
  from public.user_profiles up
  where auth.uid() is not null
    and up.user_id = p_user_id
    and (
      (up.streak > 0 and greatest(up.last_study_date, up.streak_frozen_through) >= (now() at time zone 'Asia/Tokyo')::date - 1)
      or exists (select 1 from public.learning_progress lp where lp.user_id = up.user_id)
    );
$$;
revoke all on function public.get_leaderboard_avatar(uuid) from public, anon;
grant execute on function public.get_leaderboard_avatar(uuid) to authenticated;

drop function if exists public.streak_zone(uuid);
drop function if exists public.zone_clock(text);
alter table public.user_profiles drop column if exists streak_time_zone_at;
alter table public.user_profiles drop column if exists streak_time_zone;
