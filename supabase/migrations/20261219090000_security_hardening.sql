-- supabase/migrations/20261219090000_security_hardening.sql
--
-- Defence in depth found by the December security review. No RPC the deployed
-- browser client calls changes its name, arguments or result, and the client
-- never inserted into user_profiles, so this can be applied before or after the
-- client update. Idempotent: safe to run again, and safe to run after
-- supabase/schema.sql (which mirrors every statement below).
--
--   1. SECURITY DEFINER and trigger functions pin search_path to
--      `public, pg_temp`, so pg_temp is searched last and a temporary object can
--      never shadow a table a definer function reads.
--   2. Browser roles lose privileges they never needed: anon has nothing on a
--      private table, and nobody but the owner may TRUNCATE (which RLS does not
--      cover), REFERENCES or TRIGGER a public table.
--   3. user_profiles: the row is created by the sign-up trigger, so browsers can
--      no longer INSERT one (an INSERT could set streak/total_study_ms, which the
--      UPDATE guard did not see); the guard now also covers INSERT; the update
--      policy gains a WITH CHECK; avatar_data must be a preset id or an inline
--      jpeg/png/webp image; display_name may not hold control characters;
--      tutor_memory is capped.
--   4. touch_user_streak() refuses a caller without a session (NULL used to slip
--      past the `<>` comparison).
--   5. start_study_session(): at most 300 new sessions per learner per hour.
--   6. Per-learner row caps on the tables a browser may insert into, and size
--      caps on the unused tutor/voice/cache tables, so a script cannot fill the
--      database (rows a real learner never reaches).
--
-- Rollback: supabase/rollback/20261219_security_hardening.sql.

-- ---------------------------------------------------------------------------
-- 1. Pinned search_path
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.handle_new_user()',
    'public.keep_newest_learning_review()',
    'public.claim_lesson_review_refresh(text,integer,boolean)',
    'public.record_study_time(integer,boolean)',
    'public.start_study_session(text)',
    'public.heartbeat_study_session(uuid,boolean)',
    'public.get_leaderboard(integer)',
    'public.get_leaderboard_avatar(uuid)',
    'public.touch_user_streak(uuid)',
    'public.set_lesson_completion(text,text,boolean)',
    'public.guard_profile_server_columns()',
    'public.limit_exam_attempts()',
    'public.consume_ai_calls(integer)',
    'public.consume_ai_budget(uuid,integer,integer)'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('alter function %s set search_path = public, pg_temp', fn);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Table privileges of the browser roles
-- ---------------------------------------------------------------------------
-- RLS never applies to TRUNCATE; PostgREST cannot issue one, but nothing a
-- browser does needs it either.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- anon is the signed-out browser. It reads the curriculum (the lesson list in
-- preview mode) and nothing else.
do $$
declare
  t text;
begin
  foreach t in array array[
    'user_profiles', 'learning_progress', 'learning_reviews', 'lesson_content_cache',
    'lesson_review_quiz', 'lesson_review_refresh', 'tutor_messages', 'voice_messages',
    'kanji_gloss_cache', 'study_sessions', 'study_time_guard', 'exam_content',
    'exam_attempts', 'ai_call_ledger', 'ai_global_ledger'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on public.%I from anon', t);
    end if;
  end loop;
end $$;

-- Server-written tables: a browser reads its own rows through RLS but never
-- writes one. (Without a policy the writes were already refused; this makes
-- the refusal independent of the policy list.)
revoke insert, update, delete on public.exam_attempts from authenticated;
revoke insert, update, delete on public.study_sessions from authenticated;
revoke all on public.exam_content from authenticated;

-- ---------------------------------------------------------------------------
-- 3. user_profiles
-- ---------------------------------------------------------------------------
-- Every account gets its row from the sign-up trigger. Backfill any account
-- that predates the trigger, so no browser ever needs to insert one.
insert into public.user_profiles (user_id)
select id from auth.users
on conflict (user_id) do nothing;

drop policy if exists "profile write self" on public.user_profiles;
revoke insert, delete on public.user_profiles from authenticated;

drop policy if exists "profile update self" on public.user_profiles;
create policy "profile update self"
  on public.user_profiles for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- The guard also runs on INSERT now: should an INSERT path ever be granted
-- again, a browser still cannot create its row with a head start.
create or replace function public.guard_profile_server_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.streak := 0;
      new.last_study_date := null;
      new.total_study_ms := 0;
      new.created_at := now();
    else
      new.user_id := old.user_id;
      new.streak := old.streak;
      new.last_study_date := old.last_study_date;
      new.total_study_ms := old.total_study_ms;
      new.created_at := old.created_at;
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists user_profiles_guard_server_columns on public.user_profiles;
create trigger user_profiles_guard_server_columns
  before insert or update on public.user_profiles
  for each row execute function public.guard_profile_server_columns();
revoke all on function public.guard_profile_server_columns() from public, anon, authenticated;

-- avatar_data is rendered on every learner's leaderboard. The client only ever
-- writes a preset pet id or a 256px jpeg/png/webp data URL (js/profile-avatar.js);
-- anything else (an svg, a javascript: URL, markup) is reset to the default pet.
update public.user_profiles
  set avatar_type = 'preset', avatar_data = 'fox'
  where not (
    (avatar_type = 'preset' and avatar_data ~ '^[A-Za-z0-9_-]{1,64}$')
    or (avatar_type = 'upload' and avatar_data ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=[:space:]]+$')
  );
alter table public.user_profiles drop constraint if exists user_profiles_avatar_data_format;
alter table public.user_profiles add constraint user_profiles_avatar_data_format
  check (
    (avatar_type = 'preset' and avatar_data ~ '^[A-Za-z0-9_-]{1,64}$')
    or (avatar_type = 'upload' and avatar_data ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=[:space:]]+$')
  );

-- The client strips control characters from a name (sanitizeProfileName); the
-- row now agrees, so a hand-rolled client cannot smuggle them onto the board.
update public.user_profiles
  set display_name = regexp_replace(display_name, '[[:cntrl:]]', '', 'g')
  where display_name ~ '[[:cntrl:]]';
alter table public.user_profiles drop constraint if exists user_profiles_display_name_plain;
alter table public.user_profiles add constraint user_profiles_display_name_plain
  check (display_name !~ '[[:cntrl:]]');

-- tutor_memory is a short summary the tutor keeps; 16k characters is generous.
update public.user_profiles
  set tutor_memory = left(tutor_memory, 16000)
  where char_length(tutor_memory) > 16000;
alter table public.user_profiles drop constraint if exists user_profiles_tutor_memory_len;
alter table public.user_profiles add constraint user_profiles_tutor_memory_len
  check (char_length(tutor_memory) <= 16000);

-- ---------------------------------------------------------------------------
-- 4. touch_user_streak: a caller without a session is refused
-- ---------------------------------------------------------------------------
create or replace function public.touch_user_streak(p_user_id uuid)
returns table(streak int, last_date date)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_caller     uuid := auth.uid();
  v_target     uuid := coalesce(p_user_id, auth.uid());
  v_today      date := (now() at time zone 'Asia/Tokyo')::date;
  v_yesterday  date := v_today - 1;
  v_day_start  timestamptz := date_trunc('day', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
  v_cur_streak int;
  v_cur_last   date;
begin
  -- Enforce that the target equals the caller. SECURITY DEFINER + RLS bypass
  -- would otherwise let an authed user mutate any row. `is distinct from`:
  -- with `<>` a NULL caller compared as unknown and was let through.
  if v_caller is null or v_target is distinct from v_caller then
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
-- 5. start_study_session: at most 300 per learner per hour
-- ---------------------------------------------------------------------------
-- The client opens one when a lesson is shown or the tab comes back into view;
-- 300 an hour is one every 12 seconds. Over the cap it raises, and the client
-- (js/study-time.js) simply records no time until the hour has passed.
create or replace function public.start_study_session(p_lesson_id text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.curriculum_lessons where lesson_id = p_lesson_id) then
    raise exception 'Unknown lesson id';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('study_sessions:' || v_user::text, 0));
  if (
    select count(*) from public.study_sessions
    where user_id = v_user and started_at > now() - interval '1 hour'
  ) >= 300 then
    raise exception 'study_session_rate_limited'
      using hint = 'At most 300 study sessions per hour';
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

-- ---------------------------------------------------------------------------
-- 6. Row and size caps on browser-writable tables
-- ---------------------------------------------------------------------------
-- limit_rows_per_user(cap [, key_column]): refuses a learner's INSERT once they
-- own `cap` rows of the table. With a key column, an insert that only replaces
-- a row they already have (an upsert) is never refused. Not SECURITY DEFINER:
-- it counts as the inserting role, and RLS already scopes that to their rows.
create or replace function public.limit_rows_per_user()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_cap   integer := tg_argv[0]::integer;
  v_key   text := case when tg_nargs > 1 then tg_argv[1] else null end;
  v_count bigint;
  v_has   boolean;
begin
  if new.user_id is null then return new; end if;
  if v_key is not null then
    execute format('select exists (select 1 from %I.%I where user_id = $1 and %I = $2)',
                   tg_table_schema, tg_table_name, v_key)
      into v_has using new.user_id, to_jsonb(new) ->> v_key;
    if v_has then return new; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(tg_table_name || ':rows:' || new.user_id::text, 0));
  execute format('select count(*) from %I.%I where user_id = $1', tg_table_schema, tg_table_name)
    into v_count using new.user_id;
  if v_count >= v_cap then
    raise exception 'row_limit_reached'
      using hint = format('At most %s rows per learner in %s', v_cap, tg_table_name);
  end if;
  return new;
end;
$$;
revoke all on function public.limit_rows_per_user() from public, anon, authenticated;

-- ~270 lessons with a few dozen questions each stay far below 20 000.
drop trigger if exists learning_reviews_row_limit on public.learning_reviews;
create trigger learning_reviews_row_limit
  before insert on public.learning_reviews
  for each row execute function public.limit_rows_per_user('20000', 'review_key');

drop trigger if exists tutor_messages_row_limit on public.tutor_messages;
create trigger tutor_messages_row_limit
  before insert on public.tutor_messages
  for each row execute function public.limit_rows_per_user('5000');

drop trigger if exists voice_messages_row_limit on public.voice_messages;
create trigger voice_messages_row_limit
  before insert on public.voice_messages
  for each row execute function public.limit_rows_per_user('5000');

drop trigger if exists lesson_content_cache_row_limit on public.lesson_content_cache;
create trigger lesson_content_cache_row_limit
  before insert on public.lesson_content_cache
  for each row execute function public.limit_rows_per_user('1000', 'lesson_id');

drop trigger if exists kanji_gloss_cache_row_limit on public.kanji_gloss_cache;
create trigger kanji_gloss_cache_row_limit
  before insert on public.kanji_gloss_cache
  for each row execute function public.limit_rows_per_user('5000', 'key');

-- Size caps. NOT VALID: they hold for every new or changed row without
-- rejecting the migration over a legacy row (these tables are append-only or
-- replaced wholesale, so a legacy row is never re-checked by an update).
alter table public.tutor_messages drop constraint if exists tutor_messages_text_len;
alter table public.tutor_messages add constraint tutor_messages_text_len
  check (char_length(text) <= 32000) not valid;
alter table public.voice_messages drop constraint if exists voice_messages_text_len;
alter table public.voice_messages add constraint voice_messages_text_len
  check (char_length(text) <= 32000 and char_length(topic) <= 200) not valid;
alter table public.lesson_content_cache drop constraint if exists lesson_content_cache_size;
alter table public.lesson_content_cache add constraint lesson_content_cache_size
  check (char_length(lesson_id) <= 64 and octet_length(payload::text) <= 262144) not valid;
alter table public.kanji_gloss_cache drop constraint if exists kanji_gloss_cache_size;
alter table public.kanji_gloss_cache add constraint kanji_gloss_cache_size
  check (char_length(key) <= 400 and octet_length(payload::text) <= 32768) not valid;
alter table public.learning_reviews drop constraint if exists learning_reviews_options_size;
alter table public.learning_reviews add constraint learning_reviews_options_size
  check (char_length(options::text) <= 20000) not valid;
