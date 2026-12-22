-- supabase/migrations/20261222090000_exam_cards.sql
--
-- v77: the review cards made from a mock exam's wrong answers can be stored.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which mirrors
-- every statement below). Needs 20261219120000_fsrs_streak.sql (tally_review_answers) first.
-- Rollback: supabase/rollback/20261222_exam_cards.sql.
--
-- Since v57 "Ôn lại các câu sai" files those answers as cards whose lesson_id names the
-- sitting ("exam:N2-2019-12", js/exam-review-items.js). The foreign key to
-- curriculum_lessons refused every one of them: they waited in the browser's queue for
-- good, never reached the learner's other devices and were lost at sign-out. Now lesson_id
-- is a curriculum id or an exam id, checked by its form.
-- Such a card is filed, not answered: its first write adds nothing to the day's answers
-- (study_day_tally), as in the app's own daily goal. Answering it later counts as usual.

do $$
begin
  if to_regprocedure('public.tally_review_answers()') is null then
    raise exception 'apply supabase/migrations/20261219120000_fsrs_streak.sql before 20261222090000_exam_cards.sql';
  end if;
end $$;

alter table public.learning_reviews drop constraint if exists learning_reviews_lesson_id_fkey;
alter table public.learning_reviews drop constraint if exists learning_reviews_lesson_id_form;
alter table public.learning_reviews add constraint learning_reviews_lesson_id_form
  check (lesson_id ~ '^([kvgrl][1-8]d[1-7]|exam:[A-Za-z0-9-]{1,27})$');

create or replace function public.tally_review_answers()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Tokyo')::date;
  v_day   date := (new.last_reviewed_at at time zone 'Asia/Tokyo')::date;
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
