-- supabase/migrations/20261222120000_drop_unused_tables.sql
--
-- Drops four tables of the first schema that nothing reads or writes: the tutor and the
-- voice page keep their history in the browser, and AI explanations are shared through
-- ai_explanation_cache. If one of them holds a row, nothing is dropped.
-- Idempotent: safe to run again, and safe to run after supabase/schema.sql (which holds the
-- same block). Rollback: supabase/rollback/20261222_drop_unused_tables.sql.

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
