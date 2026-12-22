-- supabase/migrations/20261223120000_notebook_items.sql
--
-- v86: the whole mistake notebook follows the learner, a row an entry in user_study_items. In
-- the one document of user_study_state there was room for a device's newest 400 entries only.
-- Needs 20261223090000_study_items.sql. Idempotent: safe to run again, and safe to run after
-- supabase/schema.sql (which mirrors every statement below).
-- Rollback: supabase/rollback/20261223_notebook_items.sql.
--
-- Compatibility: a v85 client gets no notebook from the account any more and keeps its own. A
-- v86 client sends its rows to merge_study_items, which v85's database already takes.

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
  -- Since v86 the mistake notebook has rows of its own (merge_study_items). What an older app still
  -- puts here is left out: its device keeps its notebook, and sends it whole once it runs v86.
  p_changes := p_changes - 'notebook';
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

-- get_streak_status adds up a learner's sessions of one day at every start of the app.
create index if not exists study_sessions_user_started_idx on public.study_sessions (user_id, started_at);

-- The entries the documents hold become rows, the newer answer to an entry standing. Their stamp
-- lies a minute ahead, so a device that is merging at this moment has not gone past it.
insert into public.user_study_items as stored (user_id, kind, item, t, v, stamp)
  select state.user_id, 'notebook', entry.key, least(floor((entry.value ->> 't')::numeric), clock.now)::bigint, entry.value -> 'v', clock.now + 60000
  from (select floor(extract(epoch from clock_timestamp()) * 1000)::bigint as now) as clock, public.user_study_state as state,
    jsonb_each(state.doc -> 'notebook' -> 's') as entry
  where jsonb_typeof(entry.value -> 'v') = 'array'
on conflict (user_id, kind, item) do update set t = excluded.t, v = excluded.v, stamp = excluded.stamp
  where excluded.t > stored.t;
update public.user_study_state set doc = doc - 'notebook' where doc ? 'notebook';
