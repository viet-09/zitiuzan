-- supabase/rollback/20261220_exam_scoring.sql
-- Undoes 20261220090000_exam_scoring.sql, for use only if it misfires in production.
-- Roll this back before 20261219_activity_sync.sql.
--
-- Afterwards:
--   * v56 clients are unaffected (they never used the new columns or exam-check).
--   * v57 clients keep working: they compute the score estimate from the graded score
--     themselves and read history without the new columns; practice mode keeps answers
--     hidden until the sitting is handed in (exam-check answers 503).
--   * The v57 exam-review function keeps recording attempts: when the new columns are
--     missing it inserts the attempt without them.
--
-- What is lost: each attempt's stored estimate (recomputed from its score on read),
-- the mode it was taken in and its time per section, and today's practice check counts.

drop function if exists public.consume_exam_checks(uuid, integer);
drop table if exists public.exam_check_ledger;

alter table public.exam_attempts drop constraint if exists exam_attempts_mode_check;
alter table public.exam_attempts drop constraint if exists exam_attempts_estimate_shape;
alter table public.exam_attempts drop constraint if exists exam_attempts_section_ms_shape;
alter table public.exam_attempts drop column if exists estimate;
alter table public.exam_attempts drop column if exists mode;
alter table public.exam_attempts drop column if exists section_ms;

drop function if exists public.exam_estimate_from_score(jsonb);
