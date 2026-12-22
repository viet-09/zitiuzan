-- supabase/migrations/20261222150000_feedback.sql
--
-- v79: a learner reports a fault or an idea from the app's bell dialog (js/notices.js); the
-- maintainers read it with `npm run feedback` (scripts/feedback.mjs) and answer "fixed" or
-- "wontfix", which the sender sees.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Needs 20261219090000_security_hardening.sql (limit_rows_per_user).
-- Rollback: supabase/rollback/20261222_feedback.sql.
--
-- A browser writes two columns of its own rows, message and context, and reads its own rows.
-- Who sent it, when, the status and the reply are the server's: the column grant says so, so
-- there is no function to call and none to guard.
--
-- Compatibility: v78 clients never touch the table. A v79 client without it says that the
-- message was not sent and keeps the text.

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
