-- supabase/migrations/20261219150000_study_state.sql
--
-- v52: the learner's study state follows them to every device, and the
-- leaderboard no longer shows a streak that has already lapsed.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql
-- (which mirrors every statement below). Needs 20261219120000_fsrs_streak.sql
-- first (the leaderboard reads its rest-day column). Rollback:
-- supabase/rollback/20261219_study_state.sql.
--
-- Compatibility, both ways:
--   * Clients from before v52 never read or write the new table; nothing they
--     use changes name, arguments or result shape.
--   * v52 clients keep working against a database without this migration:
--     when merge_study_state is missing they keep the state on the device and
--     try again later, without showing an error.
--
--   1. user_study_state: one row per learner, a JSON document of small study
--      keys (bookmarks, Sổ lỗi sai progress, where they left off, listening
--      speed, recent searches, review settings, ...). Each key is either a
--      value {"t": ms, "v": any} or a set {"t": ms, "s": {id: {"t": ms, "v": any}}}
--      whose items merge one by one (a null "v" is a removal, kept 90 days).
--      Browsers may only read their own row; every write goes through
--      merge_study_state(), which merges key by key (item by item for sets),
--      newest "t" wins. A "t" from the future is clamped to the server clock,
--      so a device whose clock runs ahead cannot win every later merge.
--      Caps: 40,000 bytes a key (a set keeps its newest items), 32 keys,
--      65,536 bytes a row.
--   2. get_leaderboard() and get_leaderboard_avatar() count a streak only
--      while it still covers yesterday or today (Asia/Tokyo). A learner who
--      stopped studying used to keep their last streak on the board until
--      their own app settled it; they now show 0. Nothing is written.

do $$
begin
  if not exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'streak_frozen_through') then
    raise exception 'apply supabase/migrations/20261219120000_fsrs_streak.sql before 20261219150000_study_state.sql';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. user_study_state
-- ---------------------------------------------------------------------------
create table if not exists public.user_study_state (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  doc        jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.user_study_state drop constraint if exists user_study_state_doc_shape;
alter table public.user_study_state add constraint user_study_state_doc_shape
  check (jsonb_typeof(doc) = 'object' and octet_length(doc::text) <= 65536);
alter table public.user_study_state enable row level security;
revoke all on public.user_study_state from public, anon, authenticated;
grant select (user_id, doc, updated_at) on public.user_study_state to authenticated;
drop policy if exists "study state read self" on public.user_study_state;
create policy "study state read self" on public.user_study_state
  for select to authenticated using (auth.uid() = user_id);

-- Merges p_changes into p_doc and returns the result (pure; raises on a
-- malformed change). p_now is the server clock in epoch milliseconds.
-- Ties on "t" go to the larger JSON text (byte order), so every merge order agrees.
create or replace function public.study_state_merge(p_doc jsonb, p_changes jsonb, p_now bigint)
returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_doc       jsonb := coalesce(p_doc, '{}'::jsonb);
  v_key       text;
  v_in        jsonb;
  v_old       jsonb;
  v_t         bigint;
  v_old_t     bigint;
  v_items     jsonb;
  v_item_key  text;
  v_item      jsonb;
  v_old_item  jsonb;
  v_item_t    bigint;
  v_value     jsonb;
begin
  if jsonb_typeof(v_doc) <> 'object' then v_doc := '{}'::jsonb; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'study_state_invalid: changes must be an object' using errcode = '22023';
  end if;
  for v_key, v_in in select key, value from jsonb_each(p_changes) loop
    if v_key !~ '^[a-z][A-Za-z0-9]{0,31}$' or jsonb_typeof(v_in) <> 'object' or jsonb_typeof(v_in -> 't') is distinct from 'number' then
      raise exception 'study_state_invalid: %', left(v_key, 40) using errcode = '22023';
    end if;
    v_t := least(greatest(floor((v_in ->> 't')::numeric), 0), p_now)::bigint;
    v_old := v_doc -> v_key;
    v_old_t := case when jsonb_typeof(v_old -> 't') = 'number' then floor((v_old ->> 't')::numeric)::bigint end;
    if v_in ? 's' then
      if jsonb_typeof(v_in -> 's') <> 'object' then
        raise exception 'study_state_invalid: %', left(v_key, 40) using errcode = '22023';
      end if;
      v_items := case when jsonb_typeof(v_old -> 's') = 'object' then v_old -> 's' else '{}'::jsonb end;
      for v_item_key, v_item in select key, value from jsonb_each(v_in -> 's') loop
        if char_length(v_item_key) not between 1 and 160 or jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item -> 't') is distinct from 'number' then
          raise exception 'study_state_invalid: %', left(v_key, 40) using errcode = '22023';
        end if;
        v_item_t := least(greatest(floor((v_item ->> 't')::numeric), 0), p_now)::bigint;
        v_value := coalesce(v_item -> 'v', 'null'::jsonb);
        v_old_item := v_items -> v_item_key;
        if v_old_item is null
          or v_item_t > floor((v_old_item ->> 't')::numeric)
          or (v_item_t = floor((v_old_item ->> 't')::numeric) and v_value::text collate "C" > coalesce(v_old_item -> 'v', 'null'::jsonb)::text collate "C") then
          v_items := v_items || jsonb_build_object(v_item_key, jsonb_build_object('t', v_item_t, 'v', v_value));
        end if;
      end loop;
      -- A removal is remembered for 90 days, long enough for every device to hear of it.
      select coalesce(jsonb_object_agg(item.key, item.value), '{}'::jsonb) into v_items
        from jsonb_each(v_items) as item
        where not (item.value -> 'v' = 'null'::jsonb and (item.value ->> 't')::numeric < p_now - 7776000000);
      -- Over the key's cap, the newest items stay.
      if octet_length(v_items::text) > 40000 then
        select coalesce(jsonb_object_agg(ranked.key, ranked.value), '{}'::jsonb) into v_items
          from (
            select item.key, item.value,
              sum(octet_length(item.key) + octet_length(item.value::text) + 6)
                over (order by (item.value ->> 't')::numeric desc, item.key) as running
            from jsonb_each(v_items) as item
          ) as ranked
          where ranked.running <= 39000;
      end if;
      v_doc := v_doc || jsonb_build_object(v_key, jsonb_build_object('t', greatest(v_t, coalesce(v_old_t, 0)), 's', v_items));
    else
      v_value := coalesce(v_in -> 'v', 'null'::jsonb);
      if octet_length(v_value::text) > 40000 then
        raise exception 'study_state_too_large: %', left(v_key, 40) using errcode = '54000';
      end if;
      if v_old is null or v_old ? 's' or v_old_t is null or v_t > v_old_t
        or (v_t = v_old_t and v_value::text collate "C" > coalesce(v_old -> 'v', 'null'::jsonb)::text collate "C") then
        v_doc := v_doc || jsonb_build_object(v_key, jsonb_build_object('t', v_t, 'v', v_value));
      end if;
    end if;
  end loop;
  if (select count(*) from jsonb_object_keys(v_doc)) > 32 then
    raise exception 'study_state_too_large: too many keys' using errcode = '54000';
  end if;
  if octet_length(v_doc::text) > 65536 then
    raise exception 'study_state_too_large' using errcode = '54000';
  end if;
  return v_doc;
end;
$$;
revoke all on function public.study_state_merge(jsonb, jsonb, bigint) from public, anon, authenticated;

-- The browser's one way to write its study state: merges the changes into the
-- caller's row and returns {"doc": the merged document, "now": server clock in
-- ms}. With no changes ('{}') it only reads, and writes nothing.
create or replace function public.merge_study_state(p_changes jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := auth.uid();
  v_now  bigint := floor(extract(epoch from now()) * 1000)::bigint;
  v_doc  jsonb;
  v_next jsonb;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_changes is null then p_changes := '{}'::jsonb; end if;
  if jsonb_typeof(p_changes) <> 'object' or octet_length(p_changes::text) > 98304 then
    raise exception 'study_state_invalid: changes must be an object under 96 KB' using errcode = '22023';
  end if;
  if p_changes = '{}'::jsonb then
    select state.doc into v_doc from public.user_study_state as state where state.user_id = v_user;
    return jsonb_build_object('doc', coalesce(v_doc, '{}'::jsonb), 'now', v_now);
  end if;
  insert into public.user_study_state (user_id) values (v_user) on conflict (user_id) do nothing;
  select state.doc into v_doc from public.user_study_state as state where state.user_id = v_user for update;
  v_next := public.study_state_merge(v_doc, p_changes, v_now);
  if v_next is distinct from v_doc then
    update public.user_study_state set doc = v_next, updated_at = now() where user_id = v_user;
  end if;
  return jsonb_build_object('doc', v_next, 'now', v_now);
end;
$$;
revoke all on function public.merge_study_state(jsonb) from public, anon;
grant execute on function public.merge_study_state(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The leaderboard shows only a streak that still stands
-- ---------------------------------------------------------------------------
-- A streak stands while the last day it covers (a study day or a rest day) is
-- today or yesterday in Asia/Tokyo; otherwise the board shows 0. The stored
-- value is settled the next time its owner opens the app (get_streak_status).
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
      (up.streak > 0 and greatest(up.last_study_date, up.streak_frozen_through) >= (now() at time zone 'Asia/Tokyo')::date - 1)
      or exists (select 1 from public.learning_progress lp where lp.user_id = up.user_id)
    );
$$;
revoke all on function public.get_leaderboard_avatar(uuid) from public, anon;
grant execute on function public.get_leaderboard_avatar(uuid) to authenticated;
