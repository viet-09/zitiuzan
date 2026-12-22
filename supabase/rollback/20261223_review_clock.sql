-- supabase/rollback/20261223_review_clock.sql
-- Undoes 20261223150000_review_clock.sql, for use only if it misfires in production. Any app
-- version works with it. Answers it has corrected keep the time they were given on the server.

create or replace function public.keep_newest_learning_review() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.last_reviewed_at < old.last_reviewed_at then return old; end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists learning_reviews_keep_newest on public.learning_reviews;
create trigger learning_reviews_keep_newest
  before update on public.learning_reviews
  for each row execute function public.keep_newest_learning_review();
revoke all on function public.keep_newest_learning_review() from public, anon, authenticated;
