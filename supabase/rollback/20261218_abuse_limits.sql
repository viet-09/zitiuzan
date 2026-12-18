-- supabase/rollback/20261218_abuse_limits.sql
-- Restores the behaviour of the RPCs that 20261218090000_abuse_limits.sql
-- changed, for use only if those limits misfire in production. It keeps every
-- new table, the display_name constraint and the service-role-only functions
-- (consume_ai_budget, claim_lesson_review_refresh, get_leaderboard_avatar), so
-- the redeployed Edge Functions keep working; it only lifts the limits and puts
-- photos back into get_leaderboard. Re-apply supabase/schema.sql afterwards to
-- restore the limits.

drop trigger if exists exam_attempts_rate_limit on public.exam_attempts;

create or replace function public.heartbeat_study_session(p_session_id uuid, p_close boolean default false)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_last timestamptz;
  v_delta bigint;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  select last_heartbeat into v_last
    from public.study_sessions
    where id = p_session_id and user_id = v_user and closed_at is null
    for update;
  if not found then return 0; end if;

  v_delta := greatest(0, least(60000, floor(extract(epoch from (v_now - v_last)) * 1000)::bigint));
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
  end if;
  return case when v_delta >= 1000 then v_delta else 0 end;
end;
$$;

drop function if exists public.get_leaderboard(integer);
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
  today_study_ms bigint
)
language sql stable security definer set search_path = public as $$
  select ranked.rank, ranked.user_id, ranked.display_name, ranked.avatar_type,
    ranked.avatar_data, ranked.streak, ranked.completed_count,
    ranked.completion_percent, ranked.total_study_ms, ranked.today_study_ms
  from (
    select
      row_number() over (order by coalesce(lp.completed_count, 0) desc, up.streak desc, up.created_at asc) as rank,
      up.user_id,
      up.display_name,
      up.avatar_type,
      -- Avatars are shared on purpose: the board shows every learner the same
      -- picture their account shows. Photos used to be nulled out here because
      -- they never left the device that chose them.
      up.avatar_data,
      up.streak,
      coalesce(lp.completed_count, 0) as completed_count,
      least(100, round(
        coalesce(lp.completed_count, 0) * 100.0
        / nullif((select count(*) from public.curriculum_lessons), 0)
      ))::int as completion_percent,
      up.total_study_ms,
      coalesce(ts.today_ms, 0)::bigint as today_study_ms
    from public.user_profiles up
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
      and (coalesce(lp.completed_count, 0) > 0 or up.streak > 0)
  ) as ranked
  order by ranked.rank
  limit least(100, greatest(1, coalesce(p_limit, 50)));
$$;

revoke all on function public.get_leaderboard(integer) from public, anon;
grant execute on function public.get_leaderboard(integer) to authenticated;

create or replace function public.touch_user_streak(p_user_id uuid)
returns table(streak int, last_date date)
language plpgsql security definer set search_path = public as $$
declare
  v_target     uuid := coalesce(p_user_id, auth.uid());
  v_today      date := (now() at time zone 'Asia/Tokyo')::date;
  v_yesterday  date := v_today - 1;
  v_cur_streak int;
  v_cur_last   date;
begin
  -- Enforce that the target equals the caller. SECURITY DEFINER + RLS bypass
  -- would otherwise let an authed user mutate any row.
  if v_target <> auth.uid() then
    raise exception 'touch_user_streak: target must equal auth.uid()';
  end if;

  select up.streak, up.last_study_date
    into v_cur_streak, v_cur_last
    from public.user_profiles up
    where up.user_id = v_target
    for update;

  if v_cur_last is null then
    update public.user_profiles
      set streak = 1, last_study_date = v_today, updated_at = now()
      where user_id = v_target;
    return query select 1, v_today;
  elsif v_cur_last = v_today then
    return query select v_cur_streak, v_cur_last;
  elsif v_cur_last = v_yesterday then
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

-- Atomic, idempotent completion mutation. Direct progress writes are revoked
-- below so streak and progress cannot diverge and unknown lesson ids cannot
-- be used to game the leaderboard.
create or replace function public.set_lesson_completion(
  p_lesson_id text,
  p_category_id text,
  p_done boolean
)
returns table(done boolean, streak integer, last_date date)
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_changed text;
  v_streak integer;
  v_last date;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.curriculum_lessons
    where lesson_id = p_lesson_id and category_id = p_category_id
  ) then
    raise exception 'Lesson/category is not in the N2 curriculum';
  end if;

  if p_done then
    insert into public.learning_progress (user_id, lesson_id, category_id)
      values (v_user, p_lesson_id, p_category_id)
      on conflict (user_id, lesson_id) do nothing
      returning lesson_id into v_changed;
    if v_changed is not null then
      select touched.streak, touched.last_date into v_streak, v_last
        from public.touch_user_streak(v_user) as touched;
    end if;
  else
    delete from public.learning_progress
      where user_id = v_user and lesson_id = p_lesson_id
      returning lesson_id into v_changed;
  end if;

  select profile.streak, profile.last_study_date into v_streak, v_last
    from public.user_profiles as profile where profile.user_id = v_user;
  return query select p_done, coalesce(v_streak, 0), v_last;
end;
$$;

revoke all on function public.set_lesson_completion(text, text, boolean) from public, anon;
grant execute on function public.set_lesson_completion(text, text, boolean) to authenticated;
