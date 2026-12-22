-- supabase/rollback/20261222_drop_unused_tables.sql
-- Undoes 20261222120000_drop_unused_tables.sql: the four tables come back, empty as they
-- were, with the same policies, privileges and caps. Roll this back before
-- 20261222_exam_cards.sql. Needs limit_rows_per_user() (20261219090000_security_hardening.sql).

create table public.lesson_content_cache (
  user_id    uuid not null references auth.users(id) on delete cascade,
  lesson_id  text not null,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id)
);
create table public.kanji_gloss_cache (
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        text not null,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
create table public.tutor_messages (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null check (role in ('user','model')),
  text       text not null,
  created_at timestamptz not null default now()
);
create index tutor_messages_user_created_idx
  on public.tutor_messages (user_id, created_at);
create table public.voice_messages (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  topic      text not null,
  role       text not null check (role in ('user','model')),
  text       text not null,
  created_at timestamptz not null default now()
);
create index voice_messages_user_topic_created_idx
  on public.voice_messages (user_id, topic, created_at);

alter table public.lesson_content_cache enable row level security;
alter table public.kanji_gloss_cache    enable row level security;
alter table public.tutor_messages       enable row level security;
alter table public.voice_messages       enable row level security;

create policy "cache self"
  on public.lesson_content_cache for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "gloss self"
  on public.kanji_gloss_cache for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "tutor read"
  on public.tutor_messages for select using (auth.uid() = user_id);
create policy "tutor write"
  on public.tutor_messages for insert with check (auth.uid() = user_id);
create policy "tutor delete"
  on public.tutor_messages for delete using (auth.uid() = user_id);
create policy "voice read"
  on public.voice_messages for select using (auth.uid() = user_id);
create policy "voice write"
  on public.voice_messages for insert with check (auth.uid() = user_id);
create policy "voice delete"
  on public.voice_messages for delete using (auth.uid() = user_id);

-- Supabase grants everything on a new table to the browser roles.
revoke all on public.lesson_content_cache, public.kanji_gloss_cache, public.tutor_messages, public.voice_messages from anon;
revoke truncate, references, trigger on public.lesson_content_cache, public.kanji_gloss_cache, public.tutor_messages, public.voice_messages from authenticated;

create trigger lesson_content_cache_row_limit
  before insert on public.lesson_content_cache
  for each row execute function public.limit_rows_per_user('1000', 'lesson_id');
create trigger kanji_gloss_cache_row_limit
  before insert on public.kanji_gloss_cache
  for each row execute function public.limit_rows_per_user('5000', 'key');
create trigger tutor_messages_row_limit
  before insert on public.tutor_messages
  for each row execute function public.limit_rows_per_user('5000');
create trigger voice_messages_row_limit
  before insert on public.voice_messages
  for each row execute function public.limit_rows_per_user('5000');

alter table public.lesson_content_cache add constraint lesson_content_cache_size
  check (char_length(lesson_id) <= 64 and octet_length(payload::text) <= 262144) not valid;
alter table public.kanji_gloss_cache add constraint kanji_gloss_cache_size
  check (char_length(key) <= 400 and octet_length(payload::text) <= 32768) not valid;
alter table public.tutor_messages add constraint tutor_messages_text_len
  check (char_length(text) <= 32000) not valid;
alter table public.voice_messages add constraint voice_messages_text_len
  check (char_length(text) <= 32000 and char_length(topic) <= 200) not valid;
