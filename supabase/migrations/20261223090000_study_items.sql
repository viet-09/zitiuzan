-- supabase/migrations/20261223090000_study_items.sql
--
-- v85: saved sentences and shadowing ratings follow the learner to their other devices.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Rollback: supabase/rollback/20261223_study_items.sql.
--
-- user_study_state holds one 64 KB document a learner, sent whole after every change. 500
-- saved sentences alone are about 175 KB, so sets that can grow get a row an item, and a
-- device asks only for what changed since it last asked.
--
-- Compatibility: v84 clients never call the function. A v85 client against a database
-- without it keeps both sets on the device, as v84 did, and asks again after ten minutes.

create table if not exists public.user_study_items (
  user_id uuid   not null references auth.users(id) on delete cascade,
  kind    text   not null check (kind ~ '^[a-z][A-Za-z0-9]{0,31}$'),
  item    text   not null check (char_length(item) between 1 and 160),
  t       bigint not null check (t >= 0),                      -- when the learner changed it (ms)
  v       jsonb  not null check (octet_length(v::text) <= 4000), -- 'null' = removed
  stamp   bigint not null,                                     -- when the server took it
  primary key (user_id, kind, item)
);
alter table public.user_study_items enable row level security;
revoke all on public.user_study_items from public, anon, authenticated;

-- The browser's one way in and out. p_changes is {"kind": {"s": {"item": {"t": ms, "v": …}}}};
-- p_since is the "cursor" of this device's last merge (0 = everything). The newest "t" wins,
-- never later than the server clock; a tie goes to the larger JSON text (byte order), as in
-- study_state_merge. Returns {"doc", "now", "cursor"}: in doc only what changed after p_since,
-- and what this request tried to change but lost to a newer version.
create or replace function public.merge_study_items(p_changes jsonb default '{}'::jsonb, p_since bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user   uuid := auth.uid();
  v_now    bigint;
  v_stamp  bigint;
  v_cursor bigint;
  v_over   integer;
  v_doc    jsonb;
begin
  if v_user is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  p_changes := coalesce(p_changes, '{}'::jsonb);
  if jsonb_typeof(p_changes) <> 'object' or octet_length(p_changes::text) > 98304 then
    raise exception 'study_items_invalid: changes must be an object under 96 KB' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_changes) as sent
    where sent.key !~ '^[a-z][A-Za-z0-9]{0,31}$' or jsonb_typeof(sent.value -> 's') is distinct from 'object'
  ) then
    raise exception 'study_items_invalid: kind' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_changes) as sent, jsonb_each(sent.value -> 's') as item
    where char_length(item.key) not between 1 and 160
      or jsonb_typeof(item.value -> 't') is distinct from 'number'
      or octet_length((item.value -> 'v')::text) > 4000
  ) then
    raise exception 'study_items_invalid: item' using errcode = '22023';
  end if;

  -- One learner's devices take turns and every merge gets a later stamp than the one before,
  -- so a device that asks for what came after its cursor misses nothing.
  perform pg_advisory_xact_lock(hashtextextended('study_items:' || v_user::text, 0));
  v_now := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  select greatest(v_now, coalesce(max(stamp), 0) + 1) into v_stamp from public.user_study_items where user_id = v_user;

  insert into public.user_study_items as stored (user_id, kind, item, t, v, stamp)
    select v_user, sent.key, item.key, least(greatest(floor((item.value ->> 't')::numeric), 0), v_now)::bigint,
      coalesce(item.value -> 'v', 'null'::jsonb), v_stamp
    from jsonb_each(p_changes) as sent, jsonb_each(sent.value -> 's') as item
  on conflict (user_id, kind, item) do update set t = excluded.t, v = excluded.v, stamp = excluded.stamp
    where excluded.t > stored.t
      or (excluded.t = stored.t and excluded.v::text collate "C" > stored.v::text collate "C");

  -- At most 6,000 rows a learner. The oldest removals make room, then the oldest entries of
  -- the mistake notebook (a device keeps 3,000 of them); after that the request is refused.
  select count(*) - 6000 into v_over from public.user_study_items where user_id = v_user;
  if v_over > 0 then
    delete from public.user_study_items as stored
      using (
        select kind, item from public.user_study_items
        where user_id = v_user and (v = 'null'::jsonb or kind = 'notebook')
        order by v <> 'null'::jsonb, t, kind, item limit v_over
      ) as extra
      where stored.user_id = v_user and stored.kind = extra.kind and stored.item = extra.item;
    if (select count(*) from public.user_study_items where user_id = v_user) > 6000 then
      raise exception 'study_items_full' using errcode = '54000';
    end if;
  end if;

  select coalesce(jsonb_object_agg(changed.kind, jsonb_build_object('t', changed.t, 's', changed.items)), '{}'::jsonb) into v_doc
    from (
      select stored.kind, max(stored.t) as t, jsonb_object_agg(stored.item, jsonb_build_object('t', stored.t, 'v', stored.v)) as items
      from public.user_study_items as stored
      where stored.user_id = v_user and stored.stamp <> v_stamp
        and (stored.stamp > coalesce(p_since, 0) or (p_changes -> stored.kind -> 's') ? stored.item)
      group by stored.kind
    ) as changed;
  select coalesce(max(stamp), 0) into v_cursor from public.user_study_items where user_id = v_user;
  return jsonb_build_object('doc', v_doc, 'now', v_now, 'cursor', v_cursor);
end;
$$;
revoke all on function public.merge_study_items(jsonb, bigint) from public, anon;
grant execute on function public.merge_study_items(jsonb, bigint) to authenticated;
