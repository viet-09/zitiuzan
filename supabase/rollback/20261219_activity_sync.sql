-- supabase/rollback/20261219_activity_sync.sql
-- Undoes 20261219180000_activity_sync.sql, for use only if it misfires in
-- production. v53 clients keep working afterwards: they find merge_activity_days
-- missing and show each device's own activity, with a note saying so. v52
-- clients never used it. Roll this back before 20261219_study_state.sql.
--
-- What is lost: the activity each device sent (every device still has its own
-- log and sends it again once the migration is applied anew). The study state
-- merge goes back to v52's: removals older than 90 days are forgotten again.

drop function if exists public.merge_activity_days(text, jsonb);
drop table if exists public.user_activity_days;

-- study_state_merge as 20261219150000_study_state.sql left it.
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
