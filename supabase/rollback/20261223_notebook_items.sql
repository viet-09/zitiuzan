-- supabase/rollback/20261223_notebook_items.sql
-- Undoes 20261223120000_notebook_items.sql, for use only if it misfires in production, together with a return
-- to the v85 app. Run it before 20261223_study_items.sql.
--
-- The document gets each learner's newest 400 entries again, which is what v85 kept there; the
-- rows stay (v85 reads past them), so nothing is lost. The index on study_sessions stays too.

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

update public.user_study_state as state
  set doc = state.doc || jsonb_build_object('notebook', newest.entry), updated_at = now()
  from (
    select user_id, jsonb_build_object('t', max(t), 's', jsonb_object_agg(item, jsonb_build_object('t', t, 'v', v))) as entry
    from (
      select user_id, item, t, v, row_number() over (partition by user_id order by t desc, item) as place
      from public.user_study_items where kind = 'notebook' and v <> 'null'::jsonb
    ) as ranked
    where place <= 400 group by user_id
  ) as newest
  where newest.user_id = state.user_id;
