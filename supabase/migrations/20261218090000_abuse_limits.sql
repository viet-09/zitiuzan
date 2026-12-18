-- supabase/migrations/20261218090000_abuse_limits.sql
--
-- Server-side sanity limits a real learner never reaches, plus a smaller
-- leaderboard payload. Every RPC the deployed browser client calls keeps its
-- name, arguments and result columns (get_leaderboard only gains one column),
-- so this can be applied before or after the client update.
--
--   1. ai_global_ledger + consume_ai_budget(): one durable AI budget shared by
--      every learner on top of the per-learner ledger. Service role only — the
--      Edge Functions call it; a browser could otherwise burn the shared cap.
--   2. exam_attempts: at most 20 graded attempts per learner per rolling 24h.
--   3. lesson_review_refresh + claim_lesson_review_refresh(): a per-lesson,
--      cross-learner cooldown before the shared "Ôn lại" set may be replaced.
--   4. heartbeat_study_session(): credits a learner at most once per 50 s, never
--      more wall-clock time than has passed since their last credit (so two
--      sessions held open side by side cannot double-bill), and at most
--      12 h per Asia/Tokyo day.
--   5. set_lesson_completion(): at most 40 new completions per Tokyo day.
--   6. touch_user_streak(): still one bump per day, and now only on a day that
--      shows real study (a completion, or at least a minute of credited time).
--   7. user_profiles.display_name is capped at 40 characters (the client limit).
--   8. get_leaderboard() no longer ships uploaded photos (up to 200 KB a row,
--      100 rows); it returns has_avatar_photo, and get_leaderboard_avatar()
--      fetches one learner's photo on demand.
--
-- Mirrored in supabase/schema.sql. Rollback: supabase/rollback/20261218_abuse_limits.sql.

-- ---------------------------------------------------------------------------
-- 1. Global daily AI budget
-- ---------------------------------------------------------------------------
create table if not exists public.ai_global_ledger (
  day         date primary key,
  call_count  integer not null default 0 check (call_count >= 0),
  updated_at  timestamptz not null default now()
);
alter table public.ai_global_ledger enable row level security;
revoke all on public.ai_global_ledger from anon, authenticated;

-- Spends one call from the learner's daily budget AND from the budget every
-- learner shares, atomically. Returns the learner's count after the call,
-- -1 when the learner's own ceiling refused it, -2 when the shared one did
-- (the learner's slot is handed back in that case).
create or replace function public.consume_ai_budget(
  p_user_id uuid,
  p_user_max integer,
  p_global_max integer
)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_day        date := (now() at time zone 'Asia/Tokyo')::date;
  v_user_new   integer;
  v_global_new integer;
begin
  if p_user_id is null then
    raise exception 'consume_ai_budget: user id required';
  end if;
  if p_user_max is null or p_user_max < 1 or p_global_max is null or p_global_max < 1 then
    raise exception 'consume_ai_budget: limits must be at least 1';
  end if;

  insert into public.ai_call_ledger (user_id, day, call_count)
  values (p_user_id, v_day, 1)
  on conflict (user_id, day)
    do update set call_count = public.ai_call_ledger.call_count + 1,
                  updated_at = now()
    where public.ai_call_ledger.call_count < p_user_max
  returning call_count into v_user_new;
  if v_user_new is null then
    return -1;
  end if;

  insert into public.ai_global_ledger (day, call_count)
  values (v_day, 1)
  on conflict (day)
    do update set call_count = public.ai_global_ledger.call_count + 1,
                  updated_at = now()
    where public.ai_global_ledger.call_count < p_global_max
  returning call_count into v_global_new;
  if v_global_new is null then
    update public.ai_call_ledger
      set call_count = greatest(0, call_count - 1), updated_at = now()
      where user_id = p_user_id and day = v_day;
    return -2;
  end if;

  return v_user_new;
end;
$$;

revoke all on function public.consume_ai_budget(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_ai_budget(uuid, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Exam attempts: at most 20 per learner per rolling 24 hours
-- ---------------------------------------------------------------------------
-- A full sitting is 2.5 hours, so 20 a day is far beyond honest practice but
-- stops a script from filling the table (each row carries the whole review).
create or replace function public.limit_exam_attempts()
returns trigger
language plpgsql set search_path = public as $$
declare
  v_recent integer;
begin
  -- Serialise one learner's inserts so two concurrent submits cannot both
  -- read 19 and both pass.
  perform pg_advisory_xact_lock(hashtextextended('exam_attempts:' || new.user_id::text, 0));
  select count(*) into v_recent
    from public.exam_attempts
    where user_id = new.user_id
      and created_at > now() - interval '24 hours';
  if v_recent >= 20 then
    raise exception 'exam_attempt_rate_limited'
      using hint = 'At most 20 exam attempts per 24 hours';
  end if;
  return new;
end;
$$;

drop trigger if exists exam_attempts_rate_limit on public.exam_attempts;
create trigger exam_attempts_rate_limit
  before insert on public.exam_attempts
  for each row execute function public.limit_exam_attempts();
revoke all on function public.limit_exam_attempts() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Shared "Ôn lại" set: per-lesson refresh cooldown
-- ---------------------------------------------------------------------------
create table if not exists public.lesson_review_refresh (
  lesson_id   text primary key references public.curriculum_lessons(lesson_id) on delete cascade,
  claimed_at  timestamptz not null default now()
);
alter table public.lesson_review_refresh enable row level security;
revoke all on public.lesson_review_refresh from anon, authenticated;

-- True when the lesson's shared set may be replaced now. Without p_dry_run the
-- call also claims the slot, atomically, so of two concurrent refreshes only
-- one wins. The window is never shorter than a minute.
create or replace function public.claim_lesson_review_refresh(
  p_lesson_id text,
  p_cooldown_seconds integer,
  p_dry_run boolean default false
)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_window  interval := make_interval(secs => greatest(coalesce(p_cooldown_seconds, 0), 60));
  v_claimed boolean;
begin
  if exists (
    select 1 from public.lesson_review_quiz
    where lesson_id = p_lesson_id and created_at > now() - v_window
  ) then
    return false;
  end if;
  if exists (
    select 1 from public.lesson_review_refresh
    where lesson_id = p_lesson_id and claimed_at > now() - v_window
  ) then
    return false;
  end if;
  if p_dry_run then
    return true;
  end if;

  insert into public.lesson_review_refresh (lesson_id, claimed_at)
  values (p_lesson_id, now())
  on conflict (lesson_id)
    do update set claimed_at = now()
    where public.lesson_review_refresh.claimed_at <= now() - v_window
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;

revoke all on function public.claim_lesson_review_refresh(text, integer, boolean) from public, anon, authenticated;
grant execute on function public.claim_lesson_review_refresh(text, integer, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Study-time heartbeat limits
-- ---------------------------------------------------------------------------
-- One row per learner: when any of their sessions last earned credit, and how
-- much they have earned on the current Tokyo day. Server bookkeeping only.
create table if not exists public.study_time_guard (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  last_credit_at  timestamptz,
  day             date not null,
  day_ms          bigint not null default 0 check (day_ms >= 0)
);
alter table public.study_time_guard enable row level security;
revoke all on public.study_time_guard from anon, authenticated;

create or replace function public.heartbeat_study_session(p_session_id uuid, p_close boolean default false)
returns bigint
language plpgsql security definer set search_path = public as $$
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

revoke all on function public.heartbeat_study_session(uuid, boolean) from public, anon;
grant execute on function public.heartbeat_study_session(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. touch_user_streak: one bump per day, and only on a day with real study
-- ---------------------------------------------------------------------------
-- Defined before set_lesson_completion, which calls it.
create or replace function public.touch_user_streak(p_user_id uuid)
returns table(streak int, last_date date)
language plpgsql security definer set search_path = public as $$
declare
  v_target     uuid := coalesce(p_user_id, auth.uid());
  v_today      date := (now() at time zone 'Asia/Tokyo')::date;
  v_yesterday  date := v_today - 1;
  v_day_start  timestamptz := date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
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

-- ---------------------------------------------------------------------------
-- 5. set_lesson_completion: at most 40 new completions per Tokyo day
-- ---------------------------------------------------------------------------
-- The whole course is ~270 lessons; 40 in one day is already a sprint. Over
-- the cap the call raises, so the client keeps the mutation queued and
-- retries it on a later day instead of dropping it.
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
  v_today_count integer;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.curriculum_lessons
    where lesson_id = p_lesson_id and category_id = p_category_id
  ) then
    raise exception 'Lesson/category is not in the N2 curriculum';
  end if;

  if p_done then
    if not exists (
      select 1 from public.learning_progress
      where user_id = v_user and lesson_id = p_lesson_id
    ) then
      perform pg_advisory_xact_lock(hashtextextended('lesson_completion:' || v_user::text, 0));
      select count(*) into v_today_count
        from public.learning_progress
        where user_id = v_user
          and completed_at >= date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
      if v_today_count >= 40 then
        raise exception 'lesson_completion_daily_limit'
          using hint = 'At most 40 lesson completions per day';
      end if;
    end if;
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

-- ---------------------------------------------------------------------------
-- 7. display_name length, matching the client's 40-character limit
-- ---------------------------------------------------------------------------
update public.user_profiles
  set display_name = left(display_name, 40)
  where char_length(display_name) > 40;
alter table public.user_profiles drop constraint if exists user_profiles_display_name_len;
alter table public.user_profiles add constraint user_profiles_display_name_len
  check (char_length(display_name) <= 40);

-- ---------------------------------------------------------------------------
-- 8. Leaderboard without photo bytes, plus a one-photo lookup
-- ---------------------------------------------------------------------------
-- A `create or replace` cannot change a function's result columns.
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
language sql stable security definer set search_path = public as $$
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
language sql stable security definer set search_path = public as $$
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
