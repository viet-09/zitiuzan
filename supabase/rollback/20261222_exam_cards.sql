-- supabase/rollback/20261222_exam_cards.sql
-- Undoes 20261222090000_exam_cards.sql, for use only if it misfires in production.
-- Roll this back before 20261221_exam_sittings.sql.
--
-- The exam cards already stored stay (the key comes back NOT VALID: it refuses new ones and
-- does not look at the rows there). New ones wait in the browser again, as before v77.

alter table public.learning_reviews drop constraint if exists learning_reviews_lesson_id_form;
alter table public.learning_reviews drop constraint if exists learning_reviews_lesson_id_fkey;
alter table public.learning_reviews add constraint learning_reviews_lesson_id_fkey
  foreign key (lesson_id) references public.curriculum_lessons(lesson_id) not valid;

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
    v_added := least(1, greatest(0, new.attempts));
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
