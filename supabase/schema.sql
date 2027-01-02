-- supabase/schema.sql
-- Multi-user schema for N2_web. Apply via:
--   psql "$SUPABASE_DB_URL" -f supabase/schema.sql
--   OR: paste into Supabase Dashboard → SQL Editor → Run.
--
-- Idempotent: every CREATE uses IF NOT EXISTS / CREATE OR REPLACE.

-- ---------------------------------------------------------------------------
-- 1. user_profiles — 1:1 with auth.users
-- ---------------------------------------------------------------------------
create table if not exists public.user_profiles (
  user_id              uuid primary key references auth.users(id) on delete cascade,
  display_name         text not null default '',
  avatar_type          text not null default 'preset' check (avatar_type in ('preset','upload')),
  -- Either a preset pet id, or the learner's own photo as a data URL. The
  -- photo is synced so every learner sees the same avatar on any device and
  -- on the leaderboard; js/profile.js crops it to 256px and re-encodes to
  -- WebP first, which lands around 10-30 KB.
  avatar_data          text not null default 'fox',
  streak               integer not null default 0 check (streak >= 0),
  last_study_date      date,
  tutor_memory         text not null default '',
  furigana             boolean not null default true,
  -- Real (not estimated) study time, credited by heartbeat_study_session()
  -- from server timestamps — see js/study-time.js.
  total_study_ms       bigint not null default 0 check (total_study_ms >= 0),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- A 256px WebP avatar is tens of KB; this only stops a hand-rolled client
-- from parking megabytes in a row every account reads.
alter table public.user_profiles drop constraint if exists user_profiles_avatar_data_len;
alter table public.user_profiles add constraint user_profiles_avatar_data_len
  check (char_length(avatar_data) <= 200000);

-- The client caps a display name at 40 characters (js/profile-avatar.js); the
-- row now agrees, so a hand-rolled client cannot pad the leaderboard either.
-- Over-long legacy names are trimmed first so the constraint can be added.
update public.user_profiles
  set display_name = left(display_name, 40)
  where char_length(display_name) > 40;
alter table public.user_profiles drop constraint if exists user_profiles_display_name_len;
alter table public.user_profiles add constraint user_profiles_display_name_len
  check (char_length(display_name) <= 40);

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

-- Retired columns. The app teaches a single JLPT level (N2), so a per-learner
-- level is noise; ai_level/ai_level_updated_at were only ever written by an
-- Edge Function no client called. study_session_count fed a per-session
-- average the leaderboard no longer shows, and total_score fed a points
-- display that never shipped — the board ranks on completed lessons.
alter table public.user_profiles
  drop column if exists ai_level,
  drop column if exists ai_level_updated_at,
  drop column if exists study_session_count,
  drop column if exists total_score;

-- Auto-create empty profile row on signup so the rest of the code can
-- always upsert against an existing row.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.user_profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- v51 (20261219120000_fsrs_streak): the learner's daily goal, which the
-- browser may set, and the streak's rest-day state, which only the server
-- writes (settle_user_streak; guarded below).
alter table public.user_profiles add column if not exists daily_goal_unit text;
alter table public.user_profiles add column if not exists daily_goal_value integer;
alter table public.user_profiles add column if not exists streak_freezes integer not null default 0;
alter table public.user_profiles add column if not exists streak_goal_run integer not null default 0;
alter table public.user_profiles add column if not exists streak_goal_last_met date;
alter table public.user_profiles add column if not exists streak_frozen_through date;
alter table public.user_profiles add column if not exists streak_freeze_used_on date;
alter table public.user_profiles add column if not exists streak_checked_through date;
-- v114 (20270102150000_streak_time_zone): the zone whose midnight starts this learner's
-- streak day, and when it last changed. get_streak_status_in_zone() sets both.
alter table public.user_profiles add column if not exists streak_time_zone text not null default 'Asia/Tokyo';
alter table public.user_profiles add column if not exists streak_time_zone_at timestamptz;
alter table public.user_profiles drop constraint if exists user_profiles_daily_goal;
alter table public.user_profiles add constraint user_profiles_daily_goal check (
  (daily_goal_unit is null and daily_goal_value is null)
  or (daily_goal_unit in ('minutes', 'items') and daily_goal_value between 1 and 600)
);
alter table public.user_profiles drop constraint if exists user_profiles_streak_freezes;
alter table public.user_profiles add constraint user_profiles_streak_freezes
  check (streak_freezes between 0 and 2 and streak_goal_run between 0 and 6);

-- Local time in a zone; null for a name this Postgres does not know.
create or replace function public.zone_clock(p_zone text)
returns timestamp
language plpgsql stable set search_path = public, pg_temp as $$
begin
  return now() at time zone p_zone;
exception when invalid_parameter_value then
  return null;
end;
$$;
revoke all on function public.zone_clock(text) from public, anon, authenticated;

-- A stored name that Postgres stops knowing counts as Asia/Tokyo: it must fail neither the
-- learner's answers nor the leaderboard, which reads every profile.
create or replace function public.streak_zone(p_user uuid)
returns text
language sql stable set search_path = public, pg_temp as $$
  select coalesce((select profile.streak_time_zone from public.user_profiles as profile
    where profile.user_id = p_user and public.zone_clock(profile.streak_time_zone) is not null), 'Asia/Tokyo');
$$;
revoke all on function public.streak_zone(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 2. curriculum registry + learning_progress
-- ---------------------------------------------------------------------------
create table if not exists public.curriculum_lessons (
  lesson_id   text primary key,
  category_id text not null check (category_id in ('kanji','vocabulary','grammar','reading','listening'))
);

alter table public.user_profiles
  add column if not exists exam_target_date date;

insert into public.curriculum_lessons (lesson_id, category_id)
select prefix || week_no || 'd' || day_no, category_id
from (values
  ('k', 'kanji', 8, 7),
  ('v', 'vocabulary', 8, 7),
  ('g', 'grammar', 8, 7),
  ('r', 'reading', 6, 7)
) as regular(prefix, category_id, max_week, max_day)
cross join lateral generate_series(1, max_week) as week_no
cross join lateral generate_series(1, max_day) as day_no
union all
select 'l' || week_no || 'd' || day_no, 'listening'
from (values (1,5), (2,7), (3,5), (4,5), (5,1)) as listening(week_no, max_day)
cross join lateral generate_series(1, max_day) as day_no
on conflict (lesson_id) do update set category_id = excluded.category_id;

alter table public.curriculum_lessons enable row level security;
drop policy if exists "curriculum read" on public.curriculum_lessons;
create policy "curriculum read" on public.curriculum_lessons
  for select to anon, authenticated using (true);
grant select on public.curriculum_lessons to anon, authenticated;

create table if not exists public.learning_progress (
  user_id      uuid not null references auth.users(id) on delete cascade,
  lesson_id    text not null,
  category_id  text not null,
  completed_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);
create index if not exists learning_progress_user_completed_idx
  on public.learning_progress (user_id, completed_at desc);

-- Normalize legacy rows before adding the curriculum foreign key. Invalid
-- lesson ids were never reachable in the UI and are removed so they cannot
-- inflate leaderboard completion.
update public.learning_progress as progress
set category_id = curriculum.category_id
from public.curriculum_lessons as curriculum
where progress.lesson_id = curriculum.lesson_id
  and progress.category_id is distinct from curriculum.category_id;

delete from public.learning_progress as progress
where not exists (
  select 1 from public.curriculum_lessons as curriculum
  where curriculum.lesson_id = progress.lesson_id
);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'learning_progress_curriculum_fk') then
    alter table public.learning_progress
      add constraint learning_progress_curriculum_fk
      foreign key (lesson_id) references public.curriculum_lessons(lesson_id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2b. learning_reviews — account-owned spaced repetition and mistake log
-- ---------------------------------------------------------------------------
create table if not exists public.learning_reviews (
  user_id             uuid not null references auth.users(id) on delete cascade,
  review_key          text not null check (char_length(review_key) between 1 and 240),
  lesson_id           text not null,
  category_id         text not null check (category_id in ('kanji','vocabulary','grammar','reading','listening')),
  prompt              text not null default '' check (char_length(prompt) <= 4000),
  correct_answer      text not null default '' check (char_length(correct_answer) <= 1000),
  options             jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  correct_index       integer not null default -1 check (correct_index between -1 and 7),
  selected_answer     text not null default '' check (char_length(selected_answer) <= 1000),
  source              text not null default 'lesson' check (char_length(source) <= 32),
  attempts            integer not null default 0 check (attempts >= 0),
  correct_attempts    integer not null default 0 check (correct_attempts between 0 and attempts),
  lapses              integer not null default 0 check (lapses between 0 and attempts),
  interval_days       integer not null default 0 check (interval_days between 0 and 3650),
  last_result         text not null check (last_result in ('correct','wrong')),
  last_reviewed_at    timestamptz not null,
  due_at              timestamptz not null,
  updated_at          timestamptz not null default now(),
  primary key (user_id, review_key)
);
create index if not exists learning_reviews_user_due_idx
  on public.learning_reviews (user_id, due_at);

-- The newest answer to a card stands. One from a device whose clock is off is filed at the time it
-- was really given.
-- See supabase/migrations/20261223150000_review_clock.sql.
create or replace function public.keep_newest_learning_review() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_off interval := interval '0';
begin
  -- Every app version sends the time its own clock shows as updated_at: as far as that is off, the
  -- time of the answer is off too.
  if tg_op = 'INSERT' and auth.uid() = new.user_id then
    if new.updated_at - now() not between interval '-5 minutes' and interval '5 minutes' then
      v_off := new.updated_at - now();
    end if;
    new.updated_at := now();
  end if;
  -- Still ahead: the clock was put right after the answer, which counts as given now.
  if new.last_reviewed_at - v_off > now() + interval '5 minutes' then
    v_off := new.last_reviewed_at - now();
  end if;
  if v_off <> interval '0' then
    new.due_at := new.due_at - v_off;
    new.last_reviewed_at := date_trunc('milliseconds', new.last_reviewed_at - v_off);
    -- The memory state belongs to the answer with the same time (cardFor in js/review-sync.js).
    if new.fsrs ? 'at' then
      new.fsrs := jsonb_set(new.fsrs, '{at}', to_jsonb(to_char(new.last_reviewed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    end if;
  end if;
  if tg_op = 'UPDATE' then
    -- One stored with such a time before this migration gives way too.
    if new.last_reviewed_at < old.last_reviewed_at and old.last_reviewed_at <= now() + interval '5 minutes' then return old; end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists learning_reviews_keep_newest on public.learning_reviews;
create trigger learning_reviews_keep_newest
  before insert or update on public.learning_reviews
  for each row execute function public.keep_newest_learning_review();
revoke all on function public.keep_newest_learning_review() from public, anon, authenticated;

-- v51 (20261219120000_fsrs_streak): FSRS schedules up to a year (the check
-- allows ten), and the item's memory state travels in `fsrs`. Clients from
-- before v51 never send it and read interval_days capped at 60 on their side.
alter table public.learning_reviews drop constraint if exists learning_reviews_interval_days_check;
alter table public.learning_reviews add constraint learning_reviews_interval_days_check
  check (interval_days between 0 and 3650);

alter table public.learning_reviews add column if not exists fsrs jsonb;
alter table public.learning_reviews drop constraint if exists learning_reviews_fsrs_shape;
alter table public.learning_reviews add constraint learning_reviews_fsrs_shape
  check (fsrs is null or (jsonb_typeof(fsrs) = 'object' and pg_column_size(fsrs) <= 512));

-- v77 (20261222090000_exam_cards): a curriculum lesson, or the mock exam a wrong answer came from.
alter table public.learning_reviews drop constraint if exists learning_reviews_lesson_id_fkey;
alter table public.learning_reviews drop constraint if exists learning_reviews_lesson_id_form;
alter table public.learning_reviews add constraint learning_reviews_lesson_id_form
  check (lesson_id ~ '^([kvgrl][1-8]d[1-7]|exam:[A-Za-z0-9-]{1,27})$');

-- Answers given per learner per streak day (streak_zone), counted from the attempts the
-- server stores; the streak (settle_user_streak) reads it. Browsers cannot.
create table if not exists public.study_day_tally (
  user_id  uuid not null references auth.users(id) on delete cascade,
  day      date not null,
  answers  integer not null default 0 check (answers >= 0),
  primary key (user_id, day)
);
alter table public.study_day_tally enable row level security;
revoke all on public.study_day_tally from anon, authenticated;

-- Counts the attempts a write adds, on the learner's streak day of the answer. Only an
-- answer from today or yesterday (server clock) counts, so a first sync of old
-- records adds nothing; a new row counts one answer, an update its new
-- attempts, at most 20 per write. A stale update (keep_newest_learning_review
-- kept the stored row) adds nothing.
create or replace function public.tally_review_answers()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_zone  text := public.streak_zone(new.user_id);
  v_today date := (now() at time zone v_zone)::date;
  v_day   date := (new.last_reviewed_at at time zone v_zone)::date;
  v_added integer;
begin
  if v_day not between v_today - 1 and v_today then return null; end if;
  if tg_op = 'INSERT' then
    -- An exam card's first attempt is the exam's own answer, filed, not a review.
    v_added := least(1, greatest(0, new.attempts - (new.lesson_id like 'exam:%')::integer));
  else
    v_added := least(20, greatest(0, new.attempts - old.attempts));
  end if;
  if v_added > 0 then
    insert into public.study_day_tally as tally (user_id, day, answers)
      values (new.user_id, v_day, v_added)
      on conflict (user_id, day) do update set answers = tally.answers + excluded.answers;
  end if;
  return null;
end;
$$;
revoke all on function public.tally_review_answers() from public, anon, authenticated;
drop trigger if exists learning_reviews_tally_answers on public.learning_reviews;
create trigger learning_reviews_tally_answers
  after insert or update on public.learning_reviews
  for each row execute function public.tally_review_answers();


-- ---------------------------------------------------------------------------
-- 3. Four tables of the first schema that nothing used, dropped while empty.
-- See supabase/migrations/20261222120000_drop_unused_tables.sql.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  v_has_rows boolean;
begin
  foreach t in array array['lesson_content_cache', 'kanji_gloss_cache', 'tutor_messages', 'voice_messages'] loop
    if to_regclass('public.' || t) is not null then
      -- The lock comes first: no row can arrive between the check and the drop.
      execute format('lock table public.%I in access exclusive mode', t);
      execute format('select exists (select 1 from public.%I)', t) into v_has_rows;
      if v_has_rows then
        raise exception 'public.% is not empty: nothing was dropped', t;
      end if;
      execute format('drop table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3b. lesson_review_quiz — AI "Ôn lại" questions, shared by every learner
-- ---------------------------------------------------------------------------
-- These rows are NOT per user: the questions are a
-- property of the lesson, so generating them once and sharing them keeps the
-- Gemini free tier (a couple of dozen calls a day) from being multiplied by the
-- number of learners. Clients may read but never write — only the
-- lesson-review-quiz Edge Function does, with the service role, so a crafted
-- client cannot poison what everyone else studies.
create table if not exists public.lesson_review_quiz (
  lesson_id   text primary key references public.curriculum_lessons(lesson_id) on delete cascade,
  questions   jsonb not null check (jsonb_typeof(questions) = 'array'),
  model       text not null default '',
  created_at  timestamptz not null default now()
);
alter table public.lesson_review_quiz enable row level security;
drop policy if exists "lesson review quiz read" on public.lesson_review_quiz;
create policy "lesson review quiz read"
  on public.lesson_review_quiz for select to authenticated using (true);
revoke insert, update, delete on public.lesson_review_quiz from anon, authenticated;

-- Per-lesson cooldown before the shared set may be replaced by a refresh; the
-- lesson-review-quiz Edge Function claims it with the service role.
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
language plpgsql security definer set search_path = public, pg_temp as $$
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
-- 7. record_study_time — legacy client-timed study duration. Superseded by
-- the server-timed session heartbeat below and revoked from every browser
-- role; it exists only because supabase/rollback/ re-grants it to restore the
-- previous client. Always operates on auth.uid(), never a client-supplied
-- user_id, so even then a caller can only inflate their own stats.
-- ---------------------------------------------------------------------------
create or replace function public.record_study_time(p_duration_ms integer, p_new_session boolean default false)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Defensive bounds: ignore non-positive values and anything above a
  -- generous single-flush cap (a real flush interval is well under this;
  -- a much larger value can only be a bad client, not real study time).
  if p_duration_ms is null or p_duration_ms <= 0 or p_duration_ms > 3 * 60 * 60 * 1000 then
    return;
  end if;
  update public.user_profiles
  set total_study_ms = total_study_ms + p_duration_ms,
      updated_at = now()
  where user_id = auth.uid();
end;
$$;

grant execute on function public.record_study_time(integer, boolean) to authenticated;

-- Replace caller-supplied durations with server-timed, single-active-session
-- heartbeats. The legacy function remains for rollback compatibility but is
-- no longer executable by browser roles.
revoke execute on function public.record_study_time(integer, boolean) from public, anon, authenticated;

create table if not exists public.study_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  lesson_id      text not null references public.curriculum_lessons(lesson_id),
  started_at     timestamptz not null default now(),
  last_heartbeat timestamptz not null default now(),
  credited_ms    bigint not null default 0 check (credited_ms >= 0),
  closed_at      timestamptz
);
create index if not exists study_sessions_user_open_idx
  on public.study_sessions (user_id, last_heartbeat desc) where closed_at is null;
alter table public.study_sessions enable row level security;
drop policy if exists "study sessions read self" on public.study_sessions;
create policy "study sessions read self" on public.study_sessions
  for select to authenticated using (auth.uid() = user_id);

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

-- Credits at most once per 50 s per learner, never more than the wall-clock
-- time since their last credit on any session, and at most 12 h per Tokyo day.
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
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user     uuid := auth.uid();
  v_now      timestamptz := clock_timestamp();
  v_today    date := (clock_timestamp() at time zone public.streak_zone(auth.uid()))::date;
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

revoke all on function public.start_study_session(text) from public, anon;
revoke all on function public.heartbeat_study_session(uuid, boolean) from public, anon;
grant execute on function public.start_study_session(text) to authenticated;
grant execute on function public.heartbeat_study_session(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. leaderboard RPC — sanitized projection, gated to authenticated
-- ---------------------------------------------------------------------------
-- Defined after study_sessions because the projection reads today's credited
-- session time. A SECURITY DEFINER view bypasses RLS implicitly; this explicit,
-- narrow RPC exposes only the safe aggregate fields below.
--
-- There is deliberately no JLPT level here: the whole app is one N2 course, so
-- ranking learners by level said nothing that completion percent does not.
drop view if exists public.leaderboard cascade;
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
        when greatest(up.last_study_date, up.streak_frozen_through) >= (now() at time zone public.streak_zone(up.user_id))::date - 1
          then coalesce(up.streak, 0)
        else 0
      end as streak
    ) as standing
    left join (
      select progress.user_id, count(distinct progress.lesson_id) as completed_count
      from public.learning_progress as progress
      group by progress.user_id
    ) lp on lp.user_id = up.user_id
    -- "Today" is one Asia/Tokyo day for everyone, so the board compares the same
    -- hours. A session opened before midnight counts against the day it started,
    -- which is where the learner watched it tick.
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
      (up.streak > 0 and greatest(up.last_study_date, up.streak_frozen_through) >= (now() at time zone public.streak_zone(up.user_id))::date - 1)
      or exists (select 1 from public.learning_progress lp where lp.user_id = up.user_id)
    );
$$;
revoke all on function public.get_leaderboard_avatar(uuid) from public, anon;
grant execute on function public.get_leaderboard_avatar(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. The streak (days in streak_zone), settled day by day on the server, with
-- rest days ("ngày nghỉ"). touch_user_streak and get_streak_status always
-- operate on auth.uid(); touch_user_streak's parameter is kept for backwards
-- compatibility and must equal the caller.
-- ---------------------------------------------------------------------------
-- What one streak day shows for a learner, from server-written rows only:
-- lessons finished (set_lesson_completion), server-timed study, answers
-- (study_day_tally). Studied: any lesson, a minute of study, or an answer.
-- Goal met: the learner's goal in minutes or in answers + lessons; with no
-- goal set, a studied day.
create or replace function public.streak_day_evidence(p_user uuid, p_day date)
returns table(studied boolean, goal_met boolean, minutes integer, items integer)
language plpgsql stable set search_path = public, pg_temp as $$
declare
  v_zone    text := public.streak_zone(p_user);
  v_start   timestamptz := p_day::timestamp at time zone v_zone;
  v_end     timestamptz := (p_day + 1)::timestamp at time zone v_zone;
  v_lessons integer;
  v_ms      bigint;
  v_answers integer;
  v_unit    text;
  v_value   integer;
  v_studied boolean;
begin
  select count(*) into v_lessons from public.learning_progress
    where user_id = p_user and completed_at >= v_start and completed_at < v_end;
  select coalesce(sum(sessions.credited_ms), 0) into v_ms from public.study_sessions as sessions
    where sessions.user_id = p_user and sessions.started_at >= v_start and sessions.started_at < v_end;
  -- Time credited today on a session opened before midnight is in the guard.
  select greatest(v_ms, coalesce(max(guard.day_ms), 0)) into v_ms from public.study_time_guard as guard
    where guard.user_id = p_user and guard.day = p_day;
  select coalesce(max(tally.answers), 0) into v_answers from public.study_day_tally as tally
    where tally.user_id = p_user and tally.day = p_day;
  select profile.daily_goal_unit, profile.daily_goal_value into v_unit, v_value
    from public.user_profiles as profile where profile.user_id = p_user;
  v_studied := v_lessons > 0 or v_ms >= 60000 or v_answers > 0;
  return query select
    v_studied,
    case v_unit
      when 'minutes' then v_ms >= v_value::bigint * 60000
      when 'items' then v_answers + v_lessons >= v_value
      else v_studied
    end,
    (v_ms / 60000)::integer,
    v_answers + v_lessons;
end;
$$;
revoke all on function public.streak_day_evidence(uuid, date) from public, anon, authenticated;

-- Brings one learner's streak up to p_today. Each day since the last settled
-- one (at most 15 back) is decided from streak_day_evidence: a studied day
-- extends the streak; meeting the goal 7 days in a row earns a rest day
-- (at most 2 held); a past day without study uses a rest day when the streak
-- reached the day before, and otherwise ends the streak. Today is looked at but
-- never finalised, so a day still in progress cannot use a rest day. Runs as
-- the definer of the RPCs below; browsers cannot call it.
create or replace function public.settle_user_streak(p_user uuid, p_today date)
returns void
language plpgsql set search_path = public, pg_temp as $$
declare
  v_streak  integer;
  v_last    date;
  v_frozen  date;
  v_freezes integer;
  v_run     integer;
  v_goal    date;
  v_used    date;
  v_checked date;
  v_from    date;
  v_day     date;
  v_covered date;
  v_ev      record;
begin
  select profile.streak, profile.last_study_date, profile.streak_frozen_through, profile.streak_freezes,
         profile.streak_goal_run, profile.streak_goal_last_met, profile.streak_freeze_used_on, profile.streak_checked_through
    into v_streak, v_last, v_frozen, v_freezes, v_run, v_goal, v_used, v_checked
    from public.user_profiles as profile
    where profile.user_id = p_user
    for update;
  if not found then return; end if;
  v_streak := coalesce(v_streak, 0);

  v_from := least(coalesce(v_checked + 1, v_last + 1, p_today), p_today);
  if v_from < p_today - 14 then
    -- Away for longer than any rest days could cover.
    if greatest(v_last, v_frozen) is null or greatest(v_last, v_frozen) < p_today - 15 then v_streak := 0; end if;
    v_from := p_today - 14;
  end if;

  v_day := v_from;
  while v_day <= p_today loop
    select * into v_ev from public.streak_day_evidence(p_user, v_day);
    v_covered := greatest(v_last, v_frozen);
    if v_ev.studied then
      if v_covered is not distinct from v_day then
        null;
      elsif v_covered = v_day - 1 and v_streak > 0 then
        v_streak := v_streak + 1;
      elsif v_covered is null or v_covered < v_day then
        v_streak := 1;
      end if;
      v_last := greatest(v_last, v_day);
    end if;
    if v_ev.goal_met and (v_goal is null or v_goal < v_day) then
      v_run := case when v_goal = v_day - 1 then v_run + 1 else 1 end;
      v_goal := v_day;
      if v_run >= 7 then
        v_freezes := least(2, v_freezes + 1);
        v_run := 0;
      end if;
    end if;
    if v_day < p_today and not v_ev.studied then
      if v_covered = v_day - 1 and v_streak > 0 and v_freezes > 0 then
        v_freezes := v_freezes - 1;
        v_frozen := v_day;
        v_used := v_day;
      elsif v_covered is null or v_covered < v_day then
        v_streak := 0;
      end if;
    end if;
    v_day := v_day + 1;
  end loop;

  update public.user_profiles
    set streak = v_streak, last_study_date = v_last, streak_frozen_through = v_frozen,
        streak_freezes = v_freezes, streak_goal_run = v_run, streak_goal_last_met = v_goal,
        streak_freeze_used_on = v_used, streak_checked_through = p_today - 1,
        updated_at = now()
    where user_id = p_user;
  -- Old tallies are no longer read (the window above is 15 days).
  delete from public.study_day_tally where user_id = p_user and day < p_today - 30;
end;
$$;
revoke all on function public.settle_user_streak(uuid, date) from public, anon, authenticated;

-- Same name, arguments and result as before. It settles the caller's streak
-- (which counts today only with evidence of study, as before) and returns it;
-- last_date is the last day the streak covers, a rest day included, so a client
-- from before v51 still shows a streak bridged by a rest day.
create or replace function public.touch_user_streak(p_user_id uuid)
returns table(streak int, last_date date)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_caller     uuid := auth.uid();
  v_target     uuid := coalesce(p_user_id, auth.uid());
  v_today      date := (now() at time zone public.streak_zone(auth.uid()))::date;
begin
  -- `is distinct from`: with `<>` a NULL caller compared as unknown and was let through.
  if v_caller is null or v_target is distinct from v_caller then
    raise exception 'touch_user_streak: target must equal auth.uid()';
  end if;
  perform public.settle_user_streak(v_target, v_today);
  return query select profile.streak, greatest(profile.last_study_date, profile.streak_frozen_through)
    from public.user_profiles as profile where profile.user_id = v_target;
end;
$$;
revoke all on function public.touch_user_streak(uuid) from public, anon;
grant execute on function public.touch_user_streak(uuid) to authenticated;

-- Everything the app shows about the caller's streak, settled first.
--   covered_through: the last day the streak covers (study or a rest day)
--   freeze_progress: goal days in a row toward the next rest day (0-6)
create or replace function public.get_streak_status()
returns table(
  streak integer, last_study_date date, covered_through date, freezes integer, freeze_progress integer,
  freeze_used_on date, today date, studied_today boolean, goal_met_today boolean,
  daily_goal_unit text, daily_goal_value integer
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user  uuid := auth.uid();
  v_today date := (now() at time zone public.streak_zone(auth.uid()))::date;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  perform public.settle_user_streak(v_user, v_today);
  return query select
    profile.streak,
    profile.last_study_date,
    greatest(profile.last_study_date, profile.streak_frozen_through),
    profile.streak_freezes,
    case when profile.streak_goal_last_met >= v_today - 1 then profile.streak_goal_run else 0 end,
    profile.streak_freeze_used_on,
    v_today,
    coalesce(profile.last_study_date >= v_today, false),
    coalesce(profile.streak_goal_last_met >= v_today, false),
    profile.daily_goal_unit,
    profile.daily_goal_value
  from public.user_profiles as profile where profile.user_id = v_user;
end;
$$;
revoke all on function public.get_streak_status() from public, anon;
grant execute on function public.get_streak_status() to authenticated;

-- Moves a learner, whose profile row the caller has locked, to another zone. That must not end
-- a streak:
--   toward the west, the old day's date has not come yet: what was done since the old
--     midnight moves to the new today;
--   toward the east, the hours the move takes away are not a missed day.
create or replace function public.move_streak_zone(p_user uuid, p_zone text)
returns void
language plpgsql set search_path = public, pg_temp as $$
declare
  v_before date := (now() at time zone public.streak_zone(p_user))::date;
  v_after  date := (now() at time zone p_zone)::date;
begin
  perform public.settle_user_streak(p_user, least(v_before, v_after));
  if v_after < v_before then
    insert into public.study_day_tally as tally (user_id, day, answers)
      select moved.user_id, v_after, moved.answers from public.study_day_tally as moved
        where moved.user_id = p_user and moved.day = v_before
      on conflict (user_id, day) do update set answers = tally.answers + excluded.answers;
    delete from public.study_day_tally as moved where moved.user_id = p_user and moved.day = v_before;
    update public.study_time_guard as guard set day = v_after where guard.user_id = p_user and guard.day = v_before;
  elsif v_after > v_before then
    update public.user_profiles as profile
      set streak_frozen_through = case
            when profile.streak > 0 and greatest(profile.last_study_date, profile.streak_frozen_through) >= v_before - 1
              then greatest(profile.streak_frozen_through, v_after - 1)
            else profile.streak_frozen_through
          end,
          streak_checked_through = v_after - 1
      where profile.user_id = p_user;
  end if;
  update public.user_profiles as profile
    set streak_time_zone = p_zone, streak_time_zone_at = now()
    where profile.user_id = p_user;
end;
$$;
revoke all on function public.move_streak_zone(uuid, text) from public, anon, authenticated;

-- get_streak_status() in the learner's own time zone: keeps the zone the device sends and
-- returns the status with the zone in use. A name Postgres does not know, or another name for
-- the same clock, changes nothing.
-- shortcut: at most one change in 7 days, so after a short trip the day keeps the zone of the trip
-- for up to a week; wait for the same zone on several days instead if learners notice it.
create or replace function public.get_streak_status_in_zone(p_time_zone text)
returns table(
  streak integer, last_study_date date, covered_through date, freezes integer, freeze_progress integer,
  freeze_used_on date, today date, studied_today boolean, goal_met_today boolean,
  daily_goal_unit text, daily_goal_value integer, time_zone text
)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user    uuid := auth.uid();
  v_changed timestamptz;
begin
  if v_user is null then raise exception 'Authentication required'; end if;
  -- The two rows in the order heartbeat_study_session() locks them.
  perform 1 from public.study_time_guard as guard where guard.user_id = v_user for update;
  select profile.streak_time_zone_at into v_changed
    from public.user_profiles as profile where profile.user_id = v_user for update;
  -- The list of names is slow to read and comes last: it keeps out what Postgres also takes
  -- for a zone, such as 'X+20'.
  if found and public.zone_clock(p_time_zone) <> public.zone_clock(public.streak_zone(v_user))
     and (v_changed is null or v_changed < now() - interval '7 days')
     and exists (select 1 from pg_catalog.pg_timezone_names as known where known.name = p_time_zone) then
    perform public.move_streak_zone(v_user, p_time_zone);
  end if;
  return query select status.*, public.streak_zone(v_user) from public.get_streak_status() as status;
end;
$$;
revoke all on function public.get_streak_status_in_zone(text) from public, anon;
grant execute on function public.get_streak_status_in_zone(text) to authenticated;

-- Atomic, idempotent completion mutation. Direct progress writes are revoked
-- below so streak and progress cannot diverge and unknown lesson ids cannot
-- be used to game the leaderboard. At most 40 new completions per Tokyo day;
-- over the cap it raises, so the client keeps the mutation queued for later.
create or replace function public.set_lesson_completion(
  p_lesson_id text,
  p_category_id text,
  p_done boolean
)
returns table(done boolean, streak integer, last_date date)
language plpgsql security definer set search_path = public, pg_temp as $$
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

-- The points system it served was never surfaced anywhere in the client, so
-- the score column and this RPC are gone; ranking uses completed lessons.
drop function if exists public.bump_score(uuid, int);

-- ---------------------------------------------------------------------------
-- 10. Row Level Security
-- ---------------------------------------------------------------------------
alter table public.user_profiles        enable row level security;
alter table public.learning_progress    enable row level security;
alter table public.learning_reviews enable row level security;

-- user_profiles: only the row owner can read the raw row. get_leaderboard is
-- the public projection, and it is what shares display_name and avatar_data
-- with other learners — nothing else in the row is exposed.
drop policy if exists "profile read self or public" on public.user_profiles;
drop policy if exists "profile read self" on public.user_profiles;
create policy "profile read self"
  on public.user_profiles for select using (auth.uid() = user_id);

-- No insert policy: every account's row comes from the sign-up trigger
-- (handle_new_user), and a browser-made row could start with any counters.
drop policy if exists "profile write self" on public.user_profiles;
revoke insert, delete on public.user_profiles from authenticated;

drop policy if exists "profile update self" on public.user_profiles;
create policy "profile update self"
  on public.user_profiles for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Only user-editable columns may be written from browser sessions; server-owned
-- counters (streak, total_study_ms, last_study_date) are managed exclusively
-- through the SECURITY DEFINER RPCs above.
revoke update on public.user_profiles from authenticated;
grant update (display_name, avatar_type, avatar_data, furigana, exam_target_date, tutor_memory)
  on public.user_profiles to authenticated;
-- v51: the daily goal is the learner's own; streak_* columns are the server's.
grant update (daily_goal_unit, daily_goal_value) on public.user_profiles to authenticated;

-- Defense in depth: even a future broad grant cannot move a server-owned
-- counter from a browser session, because the trigger restores the old value.
--
-- The role check uses current_user, and the function is deliberately NOT
-- SECURITY DEFINER. That combination is what makes the two paths differ:
--
--   * A browser session issuing a direct UPDATE runs the statement as
--     'authenticated', so current_user reads 'authenticated' and the guard
--     restores the counters.
--   * The SECURITY DEFINER RPCs (touch_user_streak, heartbeat_study_session)
--     run their UPDATE as the function owner, so current_user reads
--     'postgres' inside the trigger and the guard lets it through.
--
-- The two alternatives both break: SECURITY DEFINER + current_user would
-- always read the owner ('postgres') and the guard would never fire, while
-- SECURITY DEFINER + session_user would always read the original login role
-- ('authenticated') and would also block the legitimate RPC writes.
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
      new.streak_freezes := 0;
      new.streak_goal_run := 0;
      new.streak_goal_last_met := null;
      new.streak_frozen_through := null;
      new.streak_freeze_used_on := null;
      new.streak_checked_through := null;
      new.streak_time_zone := 'Asia/Tokyo';
      new.streak_time_zone_at := null;
    else
      new.user_id := old.user_id;
      new.streak := old.streak;
      new.last_study_date := old.last_study_date;
      new.total_study_ms := old.total_study_ms;
      new.created_at := old.created_at;
      new.streak_freezes := old.streak_freezes;
      new.streak_goal_run := old.streak_goal_run;
      new.streak_goal_last_met := old.streak_goal_last_met;
      new.streak_frozen_through := old.streak_frozen_through;
      new.streak_freeze_used_on := old.streak_freeze_used_on;
      new.streak_checked_through := old.streak_checked_through;
      new.streak_time_zone := old.streak_time_zone;
      new.streak_time_zone_at := old.streak_time_zone_at;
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

-- learning_progress: read/write/delete self
drop policy if exists "progress read self"   on public.learning_progress;
drop policy if exists "progress insert self" on public.learning_progress;
drop policy if exists "progress delete self" on public.learning_progress;
create policy "progress read self"
  on public.learning_progress for select using (auth.uid() = user_id);
create policy "progress insert self"
  on public.learning_progress for insert with check (auth.uid() = user_id);
create policy "progress delete self"
  on public.learning_progress for delete using (auth.uid() = user_id);

revoke insert, update, delete on public.learning_progress from anon, authenticated;
grant select on public.learning_progress to authenticated;

drop policy if exists "reviews read self" on public.learning_reviews;
drop policy if exists "reviews insert self" on public.learning_reviews;
drop policy if exists "reviews update self" on public.learning_reviews;
drop policy if exists "reviews delete self" on public.learning_reviews;
create policy "reviews read self"
  on public.learning_reviews for select using (auth.uid() = user_id);
create policy "reviews insert self"
  on public.learning_reviews for insert with check (auth.uid() = user_id);
create policy "reviews update self"
  on public.learning_reviews for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "reviews delete self"
  on public.learning_reviews for delete using (auth.uid() = user_id);
revoke all on public.learning_reviews from anon;
grant select, insert, update, delete on public.learning_reviews to authenticated;

-- ---------------------------------------------------------------------------
-- 11. exam_content — canonical mock-exam questions + answer key, server-side
-- only. No client SELECT policy at all: the answer key and reference notes
-- live in this row, so a direct client query would leak correct answers via
-- the Network tab before/during the test. The exam-fetch Edge Function is
-- the only reader — it strips answerIndex/referenceNote before responding.
-- Populated by scripts/load-exam.mjs (service role), not by client code.
-- ---------------------------------------------------------------------------
create table if not exists public.exam_content (
  jlpt_level  text not null,
  sitting     text not null,
  content     jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (jlpt_level, sitting)
);
alter table public.exam_content enable row level security;
-- Intentionally no policies — service-role (Edge Functions, load script)
-- bypasses RLS entirely; every other role is denied by default.

-- ---------------------------------------------------------------------------
-- 12. exam_attempts — mock JLPT exam history + AI review + retest quiz.
-- Insert-only from the server: the exam-review Edge Function computes the
-- score/review itself (against exam_content's answer key, never a
-- client-supplied score) and writes with the service-role key, bypassing
-- RLS. There is deliberately NO client-facing insert/update policy — a
-- client that could insert its own row could fabricate a perfect score.
-- ---------------------------------------------------------------------------
create table if not exists public.exam_attempts (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  jlpt_level        text not null,
  source_file       text not null,
  score             jsonb not null,            -- {total, max, percentage}
  weakness_tags     text[] not null default '{}',
  detailed_review   jsonb not null,            -- [{question_id, user_answer, correct_answer, is_correct, explanation, remediation_rule}]
  retest_generated  boolean not null default false,
  retest_questions  jsonb,                      -- generated 3-5 question re-test quiz, null until generated
  created_at        timestamptz not null default now()
);
create index if not exists exam_attempts_user_created_idx
  on public.exam_attempts (user_id, created_at desc);

-- At most 20 graded attempts per learner per rolling 24 hours.
create or replace function public.limit_exam_attempts()
returns trigger
language plpgsql set search_path = public, pg_temp as $$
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

alter table public.exam_attempts enable row level security;

drop policy if exists "exam attempts read self" on public.exam_attempts;
create policy "exam attempts read self"
  on public.exam_attempts for select using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 13. ai_call_ledger — durable per-user AI quota accounting.
-- The Gemini Edge Functions previously limited callers with an in-memory Map,
-- which is per-isolate and resets on every cold start; one account could
-- therefore spend far more of the shared free-tier quota than intended. This
-- table is the authority. Learners may read their own row; every write goes
-- through consume_ai_calls(), which applies the ceiling inside the same
-- statement so concurrent calls cannot both pass it.
-- See supabase/migrations/20261022120000_ai_call_ledger.sql.
-- ---------------------------------------------------------------------------
create table if not exists public.ai_call_ledger (
  user_id     uuid not null references auth.users(id) on delete cascade,
  day         date not null,
  call_count  integer not null default 0 check (call_count >= 0),
  updated_at  timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.ai_call_ledger enable row level security;

drop policy if exists "ai ledger self read" on public.ai_call_ledger;
create policy "ai ledger self read"
  on public.ai_call_ledger for select to authenticated using (auth.uid() = user_id);

revoke insert, update, delete on public.ai_call_ledger from anon, authenticated;
grant select on public.ai_call_ledger to authenticated;

create or replace function public.consume_ai_calls(p_max integer)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := auth.uid();
  v_day  date := (now() at time zone 'Asia/Tokyo')::date;
  v_new  integer;
begin
  if v_user is null then
    raise exception 'consume_ai_calls: no authenticated user';
  end if;
  if p_max is null or p_max < 1 then
    raise exception 'consume_ai_calls: daily maximum must be at least 1';
  end if;

  insert into public.ai_call_ledger (user_id, day, call_count)
  values (v_user, v_day, 1)
  on conflict (user_id, day)
    do update set call_count = public.ai_call_ledger.call_count + 1,
                  updated_at = now()
    where public.ai_call_ledger.call_count < p_max
  returning call_count into v_new;

  if v_new is null then
    return -1;
  end if;
  return v_new;
end;
$$;

revoke all on function public.consume_ai_calls(integer) from public, anon;
grant execute on function public.consume_ai_calls(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 14. ai_global_ledger — one daily AI budget shared by every learner, on top of
-- the per-learner ledger above. consume_ai_budget() spends from both at once
-- and is service-role only: a browser calling it could burn the shared cap.
-- See supabase/migrations/20261218090000_abuse_limits.sql.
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
language plpgsql security definer set search_path = public, pg_temp as $$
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
-- 15. Security hardening — browser-role privileges, row and size caps.
-- See supabase/migrations/20261219090000_security_hardening.sql.
-- ---------------------------------------------------------------------------
-- Every account gets its row from the sign-up trigger. Backfill any account
-- that predates the trigger, so no browser ever needs to insert one.
insert into public.user_profiles (user_id)
select id from auth.users
on conflict (user_id) do nothing;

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
    'user_profiles', 'learning_progress', 'learning_reviews', 'lesson_review_quiz',
    'lesson_review_refresh', 'study_sessions', 'study_time_guard', 'exam_content',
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

-- Row and size caps on browser-writable tables.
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

-- Size cap. NOT VALID: it holds for every new or changed row without rejecting
-- the migration over a legacy row.
alter table public.learning_reviews drop constraint if exists learning_reviews_options_size;
alter table public.learning_reviews add constraint learning_reviews_options_size
  check (char_length(options::text) <= 20000) not valid;

-- ---------------------------------------------------------------------------
-- 16. user_study_state — study state that follows the learner to every device.
-- See supabase/migrations/20261219150000_study_state.sql.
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
-- Since v53 (20261219180000_activity_sync.sql) a set is merged in one pass and a
-- removal is kept until the set runs out of room.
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
revoke all on function public.merge_study_state(jsonb) from public, anon;
grant execute on function public.merge_study_state(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 17. user_activity_days — each activity log's own totals per day, so Thống kê,
-- the daily goal and the exam plan count every device. See
-- supabase/migrations/20261219180000_activity_sync.sql.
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

-- ---------------------------------------------------------------------------
-- 18. Mock exam scoring (v57) — the JLPT-style estimate stored with each attempt,
-- how the attempt was taken, and practice mode's per-question checks. See
-- supabase/migrations/20261220090000_exam_scoring.sql.
-- ---------------------------------------------------------------------------
-- 1–2. exam_attempts: estimate, mode, section_ms
-- ---------------------------------------------------------------------------
alter table public.exam_attempts add column if not exists estimate jsonb;
alter table public.exam_attempts add column if not exists mode text not null default 'real';
alter table public.exam_attempts add column if not exists section_ms jsonb not null default '{}'::jsonb;

alter table public.exam_attempts drop constraint if exists exam_attempts_mode_check;
alter table public.exam_attempts add constraint exam_attempts_mode_check
  check (mode in ('real', 'practice'));
alter table public.exam_attempts drop constraint if exists exam_attempts_estimate_shape;
alter table public.exam_attempts add constraint exam_attempts_estimate_shape
  check (estimate is null or (jsonb_typeof(estimate) = 'object' and octet_length(estimate::text) <= 2048));
alter table public.exam_attempts drop constraint if exists exam_attempts_section_ms_shape;
alter table public.exam_attempts add constraint exam_attempts_section_ms_shape
  check (jsonb_typeof(section_ms) = 'object' and octet_length(section_ms::text) <= 512);

-- The estimate of an attempt from its stored score ({bySection: {id: {correct, total}}}):
-- 60 × correct ÷ total per section, rounded half up, exactly as js/exam-score.js
-- scaledEstimate(…, { method: 'proportional' }). Anything that is not a plain
-- non-negative number counts as 0, so a malformed old row cannot stop the backfill.
create or replace function public.exam_estimate_from_score(p_score jsonb)
returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  with sections(ord, id, content_id) as (
    values (1, 'language', 'vocab_grammar'), (2, 'reading', 'reading'), (3, 'listening', 'listening')
  ), raw as (
    select ord, id,
      case when coalesce(p_score #>> array['bySection', content_id, 'correct'], '') ~ '^[0-9]{1,6}(\.[0-9]{1,4})?$'
        then (p_score #>> array['bySection', content_id, 'correct'])::numeric else 0 end as correct,
      case when coalesce(p_score #>> array['bySection', content_id, 'total'], '') ~ '^[0-9]{1,6}(\.[0-9]{1,4})?$'
        then (p_score #>> array['bySection', content_id, 'total'])::numeric else 0 end as total
    from sections
  ), scaled as (
    select ord, id, least(correct, total) as raw, total as max,
      case when total > 0 then round(60 * least(correct, total) / total)::integer end as scaled
    from raw
  ), summary as (
    select bool_and(scaled is not null) as complete,
           bool_or(scaled is not null and scaled < 19) as below_floor,
           sum(scaled) as total
    from scaled
  )
  select jsonb_build_object(
    'v', 1,
    'method', 'proportional',
    'sections', (select jsonb_object_agg(id, jsonb_build_object('raw', round(raw, 2), 'max', round(max, 2), 'scaled', scaled)) from scaled),
    'total', case when summary.complete then summary.total end,
    'pass', case when summary.below_floor then false when not summary.complete then null else summary.total >= 90 end,
    'complete', summary.complete
  )
  from summary;
$$;
revoke all on function public.exam_estimate_from_score(jsonb) from public, anon;
grant execute on function public.exam_estimate_from_score(jsonb) to authenticated, service_role;

update public.exam_attempts
   set estimate = public.exam_estimate_from_score(score)
 where estimate is null and jsonb_typeof(score -> 'bySection') = 'object';

-- ---------------------------------------------------------------------------
-- 3. Practice mode: one question's answer at a time, within a daily allowance
-- ---------------------------------------------------------------------------
create table if not exists public.exam_check_ledger (
  user_id      uuid not null references auth.users(id) on delete cascade,
  day          date not null,
  check_count  integer not null default 0 check (check_count >= 0),
  updated_at   timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.exam_check_ledger enable row level security;
revoke all on public.exam_check_ledger from public, anon, authenticated;

-- Spends one check of the learner's allowance for the Tokyo day. Returns the count
-- after the check, or -1 when the allowance was already spent. Rows older than a week
-- are dropped on the way.
create or replace function public.consume_exam_checks(p_user_id uuid, p_max integer)
returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_day   date := (now() at time zone 'Asia/Tokyo')::date;
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'consume_exam_checks: user id required';
  end if;
  if p_max is null or p_max < 1 then
    raise exception 'consume_exam_checks: limit must be at least 1';
  end if;
  delete from public.exam_check_ledger where user_id = p_user_id and day < v_day - 7;
  insert into public.exam_check_ledger (user_id, day, check_count)
  values (p_user_id, v_day, 1)
  on conflict (user_id, day)
    do update set check_count = public.exam_check_ledger.check_count + 1,
                  updated_at = now()
    where public.exam_check_ledger.check_count < p_max
  returning check_count into v_count;
  return coalesce(v_count, -1);
end;
$$;
revoke all on function public.consume_exam_checks(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_exam_checks(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 19. ai_explanation_cache — one day of shared AI explanations (v58).
-- See supabase/migrations/20261220120000_ai_tutor.sql.
-- ---------------------------------------------------------------------------
create table if not exists public.ai_explanation_cache (
  cache_key   text primary key check (cache_key ~ '^[0-9a-f]{64}$'),
  mode        text not null check (char_length(mode) between 1 and 40),
  body        text not null check (char_length(body) between 1 and 16000),
  hits        integer not null default 0 check (hits >= 0),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists ai_explanation_cache_expires_idx on public.ai_explanation_cache (expires_at);
alter table public.ai_explanation_cache enable row level security;
-- No policy: browsers never read or write it, only gemini-proxy (service role) does.
revoke all on public.ai_explanation_cache from public, anon, authenticated;

-- The cached answer for a key, or null when there is none or it has expired.
create or replace function public.ai_cache_get(p_key text)
returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_body text;
begin
  update public.ai_explanation_cache
     set hits = hits + 1
   where cache_key = p_key and expires_at > now()
  returning body into v_body;
  return v_body;
end;
$$;
revoke all on function public.ai_cache_get(text) from public, anon, authenticated;
grant execute on function public.ai_cache_get(text) to service_role;

-- Stores an answer for p_ttl_seconds (1 minute to 7 days); a later answer for the
-- same key replaces it. Expired rows are dropped on the way, a few hundred at a time.
create or replace function public.ai_cache_put(p_key text, p_mode text, p_body text, p_ttl_seconds integer)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_key is null or p_key !~ '^[0-9a-f]{64}$' then
    raise exception 'ai_cache_put: key must be a sha-256 hex digest';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 60 or p_ttl_seconds > 604800 then
    raise exception 'ai_cache_put: ttl must be between 60 and 604800 seconds';
  end if;
  delete from public.ai_explanation_cache
   where cache_key in (select cache_key from public.ai_explanation_cache where expires_at <= now() limit 500);
  insert into public.ai_explanation_cache (cache_key, mode, body, expires_at)
  values (p_key, p_mode, p_body, now() + make_interval(secs => p_ttl_seconds))
  on conflict (cache_key) do update
    set mode = excluded.mode, body = excluded.body, hits = 0,
        created_at = now(), expires_at = excluded.expires_at;
end;
$$;
revoke all on function public.ai_cache_put(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.ai_cache_put(text, text, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 20. exam_sittings — real mock-exam sittings the server started (v60).
-- Mirrors supabase/migrations/20261221090000_exam_sittings.sql.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 18. Feedback — what learners send from the app's bell dialog.
-- See supabase/migrations/20261222150000_feedback.sql.
-- ---------------------------------------------------------------------------
create table if not exists public.app_feedback (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  message     text not null check (char_length(message) <= 2000 and message ~ '[^[:space:]]'),
  context     jsonb not null default '{}'::jsonb check (jsonb_typeof(context) = 'object' and char_length(context::text) <= 4000),
  status      text not null default 'new' check (status in ('new', 'fixed', 'wontfix')),
  reply       text check (char_length(reply) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists app_feedback_user_idx on public.app_feedback (user_id, id desc);
alter table public.app_feedback enable row level security;
revoke all on public.app_feedback from public, anon, authenticated;
grant select on public.app_feedback to authenticated;
grant insert (message, context) on public.app_feedback to authenticated;
drop policy if exists "feedback read self" on public.app_feedback;
create policy "feedback read self" on public.app_feedback
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "feedback send self" on public.app_feedback;
create policy "feedback send self" on public.app_feedback
  for insert to authenticated with check (auth.uid() = user_id);
drop trigger if exists app_feedback_row_limit on public.app_feedback;
create trigger app_feedback_row_limit
  before insert on public.app_feedback
  for each row execute function public.limit_rows_per_user('200');

-- ---------------------------------------------------------------------------
-- 19. Study items — sets too big for the one study-state document, a row an item.
-- See supabase/migrations/20261223090000_study_items.sql.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- The mistake notebook, a row an entry. See supabase/migrations/20261223120000_notebook_items.sql
-- (merge_study_state above leaves the notebook out of the document).
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Feedback rate limit: 20 messages per learner in any rolling 24 hours.
-- See supabase/migrations/20270101120000_feedback_rate_limit.sql.
-- ---------------------------------------------------------------------------
create index if not exists app_feedback_user_created_idx on public.app_feedback (user_id, created_at desc);

create or replace function public.limit_feedback_rate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_count bigint;
begin
  if new.user_id is null then return new; end if;
  -- A server backfill dated outside the window is not a new send.
  if new.created_at <= now() - interval '24 hours' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('app_feedback:rate:' || new.user_id::text, 0));
  select count(*) into v_count
    from public.app_feedback
   where user_id = new.user_id
     and created_at > now() - interval '24 hours';
  if v_count >= 20 then
    raise exception 'feedback_rate_limited'
      using errcode = '54000', hint = 'At most 20 feedback messages per learner in 24 hours';
  end if;
  return new;
end;
$$;
revoke all on function public.limit_feedback_rate() from public, anon, authenticated;

drop trigger if exists app_feedback_rate_limit on public.app_feedback;
create trigger app_feedback_rate_limit
  before insert on public.app_feedback
  for each row execute function public.limit_feedback_rate();
