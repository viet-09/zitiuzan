-- supabase/migrations/20261219180000_activity_sync.sql
--
-- v53: the study activity behind Thống kê, the daily goal and the exam plan's pace is the
-- same on every device, and the study state merge is cheaper and keeps removals.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Needs 20261219150000_study_state.sql first. Rollback:
-- supabase/rollback/20261219_activity_sync.sql.
--
-- Compatibility, both ways:
--   * v52 clients never read or write the new table; merge_study_state keeps its name,
--     arguments and result shape.
--   * v53 clients keep working against a database without this migration: without
--     merge_activity_days they show each device's own activity, with a note saying so.
--
--   1. study_state_merge: a set is merged in one pass (it was one copy of the whole set
--      per item: a 63 KB request of small items took 0.8 s of database time), and a
--      removal is no longer forgotten after 90 days. It goes only when the set runs out of
--      room, so a device that comes back after months cannot bring a removed bookmark back.
--   2. user_activity_days: one row per learner, per activity log and per day, holding that
--      log's own totals for the day ({s, a, c, l, n, w}: seconds, answers, correct, lesson
--      ids, answers and wrong answers per skill). A log is one device's record since it was
--      last cleared (a sign-out starts a new one), and only that log writes its rows, so a
--      day's total is the sum over logs (lessons counted once): nothing is counted twice.
--      Browsers read their own rows; every write goes through merge_activity_days(), which
--      keeps the newest version of each row. Caps: 62 days a request, 1,024 bytes a row,
--      days from 400 days ago to tomorrow, 1,200 rows a learner (the oldest days go first).

do $$
begin
  if to_regprocedure('public.merge_study_state(jsonb)') is null then
    raise exception 'apply supabase/migrations/20261219150000_study_state.sql before 20261219180000_activity_sync.sql';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. study_state_merge: one pass per set, removals kept until the set is full
-- ---------------------------------------------------------------------------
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
      if jsonb_typeof(v_in -> 's') <> 'object' or exists (
        select 1 from jsonb_each(v_in -> 's') as item
        where char_length(item.key) not between 1 and 160 or jsonb_typeof(item.value) <> 'object' or jsonb_typeof(item.value -> 't') is distinct from 'number'
      ) then
        raise exception 'study_state_invalid: %', left(v_key, 40) using errcode = '22023';
      end if;
      -- Item by item, newest "t" first; a tie goes to the larger JSON text (byte order).
      -- A removal (null "v") stays until the set runs out of room.
      select coalesce(jsonb_object_agg(merged.key, merged.value), '{}'::jsonb) into v_items
        from (
          select coalesce(incoming.key, stored.key) as key,
            case
              when incoming.key is null then stored.value
              when stored.key is null
                or incoming.t > floor((stored.value ->> 't')::numeric)
                or (incoming.t = floor((stored.value ->> 't')::numeric)
                    and incoming.v::text collate "C" > coalesce(stored.value -> 'v', 'null'::jsonb)::text collate "C")
                then jsonb_build_object('t', incoming.t, 'v', incoming.v)
              else stored.value
            end as value
          from (
            select item.key, item.value
            from jsonb_each(case when jsonb_typeof(v_old -> 's') = 'object' then v_old -> 's' else '{}'::jsonb end) as item
          ) as stored
          full join (
            select item.key,
              least(greatest(floor((item.value ->> 't')::numeric), 0), p_now)::bigint as t,
              coalesce(item.value -> 'v', 'null'::jsonb) as v
            from jsonb_each(v_in -> 's') as item
          ) as incoming on incoming.key = stored.key
        ) as merged;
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

-- ---------------------------------------------------------------------------
-- 2. user_activity_days
-- ---------------------------------------------------------------------------
create table if not exists public.user_activity_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  log_id  text not null,
  day     date not null,
  t       bigint not null,
  data    jsonb not null,
  primary key (user_id, log_id, day)
);
alter table public.user_activity_days drop constraint if exists user_activity_days_shape;
alter table public.user_activity_days add constraint user_activity_days_shape
  check (log_id ~ '^[A-Za-z0-9-]{8,40}$' and t >= 0 and jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1024);
create index if not exists user_activity_days_user_day_idx on public.user_activity_days (user_id, day);
alter table public.user_activity_days enable row level security;
revoke all on public.user_activity_days from public, anon, authenticated;
grant select (log_id, day, t, data) on public.user_activity_days to authenticated;
drop policy if exists "activity days read self" on public.user_activity_days;
create policy "activity days read self" on public.user_activity_days
  for select to authenticated using (auth.uid() = user_id);

-- The browser's one way to write its activity: p_days is {"YYYY-MM-DD": {"t": ms, "v": {…}}}
-- for the log p_log. Keeps the newest version of each day ("t" clamped to the server
-- clock), skips days outside 400 days ago to tomorrow, and returns {"now": ms, "written": n}.
create or replace function public.merge_activity_days(p_log text, p_days jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user    uuid := auth.uid();
  v_now     bigint := floor(extract(epoch from now()) * 1000)::bigint;
  v_today   date := (now() at time zone 'UTC')::date;
  v_written integer := 0;
  v_rows    integer;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_log is null or p_log !~ '^[A-Za-z0-9-]{8,40}$' then
    raise exception 'activity_invalid: log id' using errcode = '22023';
  end if;
  if p_days is null or jsonb_typeof(p_days) <> 'object' then
    raise exception 'activity_invalid: days must be an object' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_days)) > 62 then
    raise exception 'activity_too_large: at most 62 days a request' using errcode = '54000';
  end if;
  if exists (
    select 1 from jsonb_each(p_days) as entry
    where entry.key !~ '^\d{4}-\d{2}-\d{2}$'
      or jsonb_typeof(entry.value) <> 'object'
      or jsonb_typeof(entry.value -> 't') is distinct from 'number'
      or jsonb_typeof(entry.value -> 'v') is distinct from 'object'
      or octet_length((entry.value -> 'v')::text) > 1024
  ) then
    raise exception 'activity_invalid: day' using errcode = '22023';
  end if;
  -- Days are each device's own calendar days, so "today" is wide enough for every time zone.
  with incoming as (
    select entry.key::date as day,
      least(greatest(floor((entry.value ->> 't')::numeric), 0), v_now)::bigint as t,
      entry.value -> 'v' as data
    from jsonb_each(p_days) as entry
    where entry.key::date between v_today - 401 and v_today + 1
  ), written as (
    insert into public.user_activity_days as stored (user_id, log_id, day, t, data)
    select v_user, p_log, incoming.day, incoming.t, incoming.data from incoming
    on conflict (user_id, log_id, day) do update set t = excluded.t, data = excluded.data
      where excluded.t > stored.t
        or (excluded.t = stored.t and excluded.data::text collate "C" > stored.data::text collate "C")
    returning 1
  )
  select count(*) into v_written from written;
  -- Old days go, and a learner keeps at most 1,200 rows (the oldest days first).
  delete from public.user_activity_days where user_id = v_user and day < v_today - 401;
  select count(*) into v_rows from public.user_activity_days where user_id = v_user;
  if v_rows > 1200 then
    delete from public.user_activity_days as stored
      using (
        select ranked.log_id, ranked.day from (
          select log_id, day, row_number() over (order by day desc, t desc, log_id) as position
          from public.user_activity_days where user_id = v_user
        ) as ranked where ranked.position > 1200
      ) as extra
      where stored.user_id = v_user and stored.log_id = extra.log_id and stored.day = extra.day;
  end if;
  return jsonb_build_object('now', v_now, 'written', v_written);
end;
$$;
revoke all on function public.merge_activity_days(text, jsonb) from public, anon;
grant execute on function public.merge_activity_days(text, jsonb) to authenticated;
