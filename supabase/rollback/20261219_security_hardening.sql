-- supabase/rollback/20261219_security_hardening.sql
-- Undoes the behaviour changes of 20261219090000_security_hardening.sql, for
-- use only if one of them misfires in production. It lifts the new caps and
-- constraints and puts back the profile insert path and the previous function
-- bodies. It leaves the pinned search_path and the revoked anon/TRUNCATE
-- privileges in place: nothing in the app used them, and restoring them only
-- widens access. Re-apply supabase/schema.sql afterwards to restore everything.

-- Row and size caps
drop trigger if exists learning_reviews_row_limit on public.learning_reviews;
drop trigger if exists tutor_messages_row_limit on public.tutor_messages;
drop trigger if exists voice_messages_row_limit on public.voice_messages;
drop trigger if exists lesson_content_cache_row_limit on public.lesson_content_cache;
drop trigger if exists kanji_gloss_cache_row_limit on public.kanji_gloss_cache;
-- Newer tables use this function: run 20261222_feedback.sql first, or this statement refuses.
drop function if exists public.limit_rows_per_user();
alter table if exists public.tutor_messages drop constraint if exists tutor_messages_text_len;
alter table if exists public.voice_messages drop constraint if exists voice_messages_text_len;
alter table if exists public.lesson_content_cache drop constraint if exists lesson_content_cache_size;
alter table if exists public.kanji_gloss_cache drop constraint if exists kanji_gloss_cache_size;
alter table public.learning_reviews drop constraint if exists learning_reviews_options_size;

-- user_profiles constraints
alter table public.user_profiles drop constraint if exists user_profiles_avatar_data_format;
alter table public.user_profiles drop constraint if exists user_profiles_display_name_plain;
alter table public.user_profiles drop constraint if exists user_profiles_tutor_memory_len;

-- The profile insert path and the update-only guard
grant insert on public.user_profiles to authenticated;
drop policy if exists "profile write self" on public.user_profiles;
create policy "profile write self"
  on public.user_profiles for insert with check (auth.uid() = user_id);
drop policy if exists "profile update self" on public.user_profiles;
create policy "profile update self"
  on public.user_profiles for update using (auth.uid() = user_id);

create or replace function public.guard_profile_server_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.streak := old.streak;
    new.last_study_date := old.last_study_date;
    new.total_study_ms := old.total_study_ms;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists user_profiles_guard_server_columns on public.user_profiles;
create trigger user_profiles_guard_server_columns
  before update on public.user_profiles
  for each row execute function public.guard_profile_server_columns();
revoke all on function public.guard_profile_server_columns() from public, anon, authenticated;

-- start_study_session without the hourly cap
create or replace function public.start_study_session(p_lesson_id text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.curriculum_lessons where lesson_id = p_lesson_id) then
    raise exception 'Unknown lesson id';
  end if;
  update public.study_sessions set closed_at = now()
    where user_id = v_user and closed_at is null;
  insert into public.study_sessions (user_id, lesson_id)
    values (v_user, p_lesson_id) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.start_study_session(text) from public, anon;
grant execute on function public.start_study_session(text) to authenticated;

-- touch_user_streak keeps its NULL-caller check: the previous comparison let a
-- session-less caller through, and no client depends on that.
