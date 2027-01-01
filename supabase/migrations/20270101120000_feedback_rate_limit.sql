-- v110 prep: at most 20 feedback messages per learner in any rolling 24 hours.
-- Idempotent. Needs 20261222150000_feedback.sql. Rollback:
-- supabase/rollback/20270101_feedback_rate_limit.sql (keeps every message).
-- The total cap of 200 rows per learner from v79 stays as it was.
-- Compatibility: older clients keep their text and show the generic failure;
-- the v110 client names this limit. Apply before/with the v110 web release.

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
