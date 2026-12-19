-- supabase/rollback/20261219_study_state.sql
-- Undoes 20261219150000_study_state.sql, for use only if it misfires in
-- production. v52 clients keep working afterwards: they find merge_study_state
-- missing and keep the study state on each device, as before v52, without
-- showing an error. Roll this back before 20261219_fsrs_streak.sql, whose
-- rest-day column the v52 leaderboard reads, and after 20261219_activity_sync.sql
-- (roll that one back first).
--
-- What is lost: the study state stored for each learner (bookmarks, Sổ lỗi sai
-- progress, resume point, listening speed, recent searches, review settings).
-- Every device still has its own copy and sends it again once the migration is
-- applied anew. The leaderboard shows the stored streak again, lapsed or not.

drop function if exists public.merge_study_state(jsonb);
drop function if exists public.study_state_merge(jsonb, jsonb, bigint);
drop table if exists public.user_study_state;

-- The leaderboard as 20261218090000_abuse_limits.sql left it (search_path as
-- 20261219090000_security_hardening.sql pinned it).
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
      row_number() over (order by coalesce(lp.completed_count, 0) desc, up.streak desc, up.created_at asc) as rank,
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

-- One learner's avatar, for a row the board says has a photo. Only learners
-- who appear on the board are served, which is exactly who the photo was
-- shared with before.
create or replace function public.get_leaderboard_avatar(p_user_id uuid)
returns table (user_id uuid, avatar_type text, avatar_data text)
language sql stable security definer set search_path = public, pg_temp as $$
  select up.user_id, up.avatar_type, up.avatar_data
  from public.user_profiles up
  where auth.uid() is not null
    and up.user_id = p_user_id
    and (
      up.streak > 0
      or exists (select 1 from public.learning_progress lp where lp.user_id = up.user_id)
    );
$$;

revoke all on function public.get_leaderboard_avatar(uuid) from public, anon;
grant execute on function public.get_leaderboard_avatar(uuid) to authenticated;
