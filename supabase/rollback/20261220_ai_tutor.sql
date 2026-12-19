-- supabase/rollback/20261220_ai_tutor.sql
-- Undoes 20261220120000_ai_tutor.sql, for use only if it misfires in production.
-- Roll this back before 20261220_exam_scoring.sql.
--
-- Afterwards gemini-proxy keeps working: every cache read and write fails soft, so
-- each explanation goes to Gemini (and spends AI budget) as it did before v58.
-- What is lost: today's cached explanations.

drop function if exists public.ai_cache_put(text, text, text, integer);
drop function if exists public.ai_cache_get(text);
drop table if exists public.ai_explanation_cache;
