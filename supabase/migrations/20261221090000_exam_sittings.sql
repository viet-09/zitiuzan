-- supabase/migrations/20261221090000_exam_sittings.sql
--
-- v60: a mock exam handed in as "Thi thật" is stored as real only when the server started
-- that sitting and no answer was shown during it.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Needs 20261220090000_exam_scoring.sql (exam_attempts.mode) first.
-- Rollback: supabase/rollback/20261221_exam_sittings.sql.
--
-- Before v60 the mode was the client's word: practice mode's exam-check shows the key of
-- one answered question, and nothing stopped a learner from calling it during a real
-- sitting and handing the sheet in as real (a real sitting weighs twice a practice one in
-- the pass estimate and in "Mức sẵn sàng thi"). Now:
--   · exam-fetch starts a sitting row when a real sitting begins and returns its id;
--   · exam-check marks the learner's open sittings of that exam as checked;
--   · exam-review stores "real" only for a clean, open sitting of this learner and exam,
--     else "practice", and spends the id.
-- exam_sittings holds a user id, an exam id and three times, nothing else; rows go after two
-- days. Service role only: browsers can neither read nor write it.
--
-- Compatibility: without this migration the v60 functions behave as v59 (every RPC fails
-- soft and the mode is the client's). v59 clients send no sitting id: once this migration
-- and the v60 functions are deployed, their real sittings are stored as practice until the
-- app updates (it asks to, on its next start).

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'exam_attempts' and column_name = 'mode') then
    raise exception 'apply supabase/migrations/20261220090000_exam_scoring.sql before 20261221090000_exam_sittings.sql';
  end if;
end $$;

create table if not exists public.exam_sittings (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  jlpt_level    text not null check (char_length(jlpt_level) between 1 and 8),
  sitting       text not null check (char_length(sitting) between 1 and 16),
  started_at    timestamptz not null default now(),
  checked_at    timestamptz,
  submitted_at  timestamptz
);
create index if not exists exam_sittings_user_idx on public.exam_sittings (user_id, jlpt_level, sitting, started_at desc);
alter table public.exam_sittings enable row level security;
-- No policy: browsers never read or write it, only the exam functions (service role) do.
revoke all on public.exam_sittings from public, anon, authenticated;

-- A real sitting starts (exam-fetch): its id, or null when this learner has started 30
-- in the last day already (the attempt is then stored as practice). Rows older than two
-- days are dropped on the way.
create or replace function public.start_exam_sitting(p_user_id uuid, p_level text, p_sitting text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'start_exam_sitting: user id required';
  end if;
  delete from public.exam_sittings where user_id = p_user_id and started_at < now() - interval '2 days';
  if (select count(*) from public.exam_sittings where user_id = p_user_id and started_at > now() - interval '1 day') >= 30 then
    return null;
  end if;
  insert into public.exam_sittings (user_id, jlpt_level, sitting)
  values (p_user_id, left(coalesce(p_level, ''), 8), left(coalesce(p_sitting, ''), 16))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.start_exam_sitting(uuid, text, text) from public, anon, authenticated;
grant execute on function public.start_exam_sitting(uuid, text, text) to service_role;

-- An answer was shown (exam-check) while real sittings of this exam were open: they will
-- be stored as practice. Returns how many were marked.
create or replace function public.mark_exam_sittings_checked(p_user_id uuid, p_level text, p_sitting text)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_count integer;
begin
  update public.exam_sittings
     set checked_at = coalesce(checked_at, now())
   where user_id = p_user_id and jlpt_level = p_level and sitting = p_sitting
     and submitted_at is null and started_at > now() - interval '12 hours';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.mark_exam_sittings_checked(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mark_exam_sittings_checked(uuid, text, text) to service_role;

-- What exam-review may store a "real" hand-in as: 'clean' (a sitting this server started
-- for this learner and exam, open, within 12 hours, no answer shown), 'checked' (an answer
-- was shown during it) or 'unknown' (no such open sitting). It changes nothing.
create or replace function public.exam_sitting_verdict(p_user_id uuid, p_id uuid, p_level text, p_sitting text)
returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_row public.exam_sittings%rowtype;
begin
  if p_user_id is null or p_id is null then
    return 'unknown';
  end if;
  select * into v_row from public.exam_sittings
   where id = p_id and user_id = p_user_id and jlpt_level = p_level and sitting = p_sitting
     and submitted_at is null and started_at > now() - interval '12 hours';
  if not found then
    return 'unknown';
  end if;
  return case when v_row.checked_at is null then 'clean' else 'checked' end;
end;
$$;
revoke all on function public.exam_sitting_verdict(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.exam_sitting_verdict(uuid, uuid, text, text) to service_role;

-- The sitting was handed in (exam-review, after the attempt is stored): its id is spent.
create or replace function public.close_exam_sitting(p_user_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.exam_sittings set submitted_at = coalesce(submitted_at, now())
   where id = p_id and user_id = p_user_id;
end;
$$;
revoke all on function public.close_exam_sitting(uuid, uuid) from public, anon, authenticated;
grant execute on function public.close_exam_sitting(uuid, uuid) to service_role;
