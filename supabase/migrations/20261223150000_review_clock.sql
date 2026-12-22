-- supabase/migrations/20261223150000_review_clock.sql
--
-- v90: an answer from a device whose clock is off (by nine hours, when two systems on one computer
-- read its hardware clock differently) is filed at the time it was really given. Kept with the
-- device's own time, one from a clock running ahead beat every later answer to that card, from any
-- device, until that time had come; one from a clock running behind lost to earlier ones.
-- Needs 20261219120000_fsrs_streak.sql. Idempotent: safe to run again, and safe to run after
-- supabase/schema.sql (which mirrors every statement below).
-- Rollback: supabase/rollback/20261223_review_clock.sql.
--
-- Compatibility: nothing changes for a clock less than five minutes off. Any app version may
-- send; a v90 one also takes the corrected answer over its own copy (js/review-sync.js).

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
